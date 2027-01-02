package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
)

const (
	emptySHA256Hex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

	defaultS3MultipartThresholdBytes int64 = 16 * 1024 * 1024 // 16 MiB
	defaultS3PartSizeBytes           int64 = 64 * 1024 * 1024 // 64 MiB (10 GiB = 160 parts)
	minS3PartSizeBytes               int64 = 5 * 1024 * 1024  // AWS S3 minimum non-final part size
)

var (
	rawDataS3BucketPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
	rawDataS3RegionPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
)

// UpstreamRawDataS3Config configures rolling JSONL uploads to Amazon S3 or an
// S3-compatible object store.
type UpstreamRawDataS3Config struct {
	Enabled         bool   `json:"enabled"`
	DryRun          bool   `json:"dry_run"`
	Provider        string `json:"provider"`
	Bucket          string `json:"bucket"`
	Region          string `json:"region"`
	Endpoint        string `json:"endpoint"`
	Prefix          string `json:"prefix"`
	AccessKeyID     string `json:"access_key_id"`
	SecretAccessKey string `json:"secret_access_key,omitempty"`
	SessionToken    string `json:"session_token,omitempty"`
}

// UpstreamRawDataS3UploadResult captures metadata returned by S3 upon upload.
type UpstreamRawDataS3UploadResult struct {
	Bucket     string
	ObjectKey  string
	S3URI      string
	ETag       string
	Parts      int
	SizeBytes  int64
	DurationMs int64
}

// UpstreamRawDataS3TestResult summarizes a read-only HeadBucket connectivity check.
type UpstreamRawDataS3TestResult struct {
	Reachable       bool   `json:"reachable"`
	ReadOnlyChecked bool   `json:"read_only_checked"`
	StatusCode      int    `json:"status_code"`
	LatencyMs       int64  `json:"latency_ms"`
	Endpoint        string `json:"endpoint"`
	Bucket          string `json:"bucket"`
	Region          string `json:"region"`
	SampleS3URI     string `json:"sample_s3_uri"`
	Message         string `json:"message"`
}

type rawDataS3Client struct {
	httpClient         *http.Client
	signer             *v4.Signer
	multipartThreshold int64
	partSize           int64
}

func newRawDataS3Client() *rawDataS3Client {
	return &rawDataS3Client{
		httpClient: &http.Client{
			Timeout: 10 * time.Minute,
		},
		signer:             v4.NewSigner(),
		multipartThreshold: defaultS3MultipartThresholdBytes,
		partSize:           defaultS3PartSizeBytes,
	}
}

// ValidateUpstreamRawDataS3Config validates S3 configuration syntax. When
// requireCredentials is true, bucket, region, endpoint, AK, and SK must all be
// present. Never contacts any remote endpoint.
func ValidateUpstreamRawDataS3Config(cfg UpstreamRawDataS3Config, requireCredentials bool) error {
	bucket := strings.TrimSpace(cfg.Bucket)
	region := strings.TrimSpace(cfg.Region)
	endpoint := strings.TrimSpace(cfg.Endpoint)
	prefix := strings.TrimSpace(cfg.Prefix)
	ak := strings.TrimSpace(cfg.AccessKeyID)
	sk := strings.TrimSpace(cfg.SecretAccessKey)
	token := strings.TrimSpace(cfg.SessionToken)

	if requireCredentials && bucket == "" {
		return errors.New("S3 bucket is required")
	}
	if bucket != "" {
		if !rawDataS3BucketPattern.MatchString(bucket) || strings.Contains(bucket, "..") || net.ParseIP(bucket) != nil {
			return errors.New("S3 bucket name syntax is invalid")
		}
	}

	if requireCredentials && region == "" {
		return errors.New("S3 region is required")
	}
	if region != "" && !rawDataS3RegionPattern.MatchString(region) {
		return errors.New("S3 region syntax is invalid")
	}

	if requireCredentials && endpoint == "" {
		return errors.New("S3 endpoint is required")
	}
	if endpoint != "" {
		parsed, err := url.Parse(endpoint)
		if err != nil || parsed == nil || parsed.Host == "" || parsed.User != nil || parsed.Opaque != "" {
			return errors.New("S3 endpoint must be a valid http or https URL")
		}
		if parsed.Scheme != "http" && parsed.Scheme != "https" {
			return errors.New("S3 endpoint must use http or https")
		}
		if parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" {
			return errors.New("S3 endpoint must not contain query parameters or fragments")
		}
	}

	if prefix != "" {
		trimmedPrefix := strings.Trim(prefix, "/")
		if len(trimmedPrefix) > 512 || strings.Contains(trimmedPrefix, "\\") {
			return errors.New("S3 prefix syntax is invalid")
		}
		for seg := range strings.SplitSeq(trimmedPrefix, "/") {
			if seg == "." || seg == ".." {
				return errors.New("S3 prefix must not contain dot segments")
			}
		}
		for _, ch := range trimmedPrefix {
			if unicode.IsControl(ch) {
				return errors.New("S3 prefix must not contain control characters")
			}
		}
	}

	if requireCredentials && ak == "" {
		return errors.New("S3 access key ID is required")
	}
	if requireCredentials && sk == "" {
		return errors.New("S3 secret access key is required")
	}
	for name, val := range map[string]string{
		"access key ID":     ak,
		"secret access key": sk,
		"session token":     token,
	} {
		for _, ch := range val {
			if unicode.IsControl(ch) {
				return fmt.Errorf("S3 %s must not contain control characters", name)
			}
		}
	}
	return nil
}

// BuildUpstreamRawDataS3ObjectKey constructs the target S3 object key:
// [prefix/]<YYYY-MM-DD>/<model>/<filename>.
func BuildUpstreamRawDataS3ObjectKey(prefix, dateStr, modelDir, filename string) string {
	var parts []string
	if cleanPrefix := strings.Trim(strings.TrimSpace(prefix), "/"); cleanPrefix != "" {
		parts = append(parts, cleanPrefix)
	}
	parts = append(parts, strings.Trim(dateStr, "/"), strings.Trim(modelDir, "/"), strings.Trim(filename, "/"))
	return strings.Join(parts, "/")
}

// BuildUpstreamRawDataS3URI formats an s3://bucket/key URI for display.
func BuildUpstreamRawDataS3URI(bucket, objectKey string) string {
	bucket = strings.TrimSpace(bucket)
	objectKey = strings.TrimLeft(strings.TrimSpace(objectKey), "/")
	if bucket == "" {
		return "s3://<bucket>/" + objectKey
	}
	if objectKey == "" {
		return "s3://" + bucket + "/"
	}
	return "s3://" + bucket + "/" + objectKey
}

func buildS3RequestURL(endpoint, bucket, objectKey string, query url.Values) (string, error) {
	parsed, err := url.Parse(strings.TrimRight(strings.TrimSpace(endpoint), "/"))
	if err != nil {
		return "", err
	}
	hostLower := strings.ToLower(parsed.Hostname())
	useVirtualHosted := (hostLower == "s3.amazonaws.com" || (strings.HasPrefix(hostLower, "s3.") && strings.HasSuffix(hostLower, ".amazonaws.com"))) &&
		!strings.Contains(bucket, ".")

	escapedKey := escapeS3ObjectKey(objectKey)
	basePath := strings.TrimRight(parsed.Path, "/")

	if useVirtualHosted {
		port := parsed.Port()
		parsed.Host = bucket + "." + parsed.Hostname()
		if port != "" {
			parsed.Host += ":" + port
		}
		if escapedKey == "" {
			parsed.Path = basePath + "/"
			parsed.RawPath = parsed.Path
		} else {
			parsed.Path = basePath + "/" + objectKey
			parsed.RawPath = basePath + "/" + escapedKey
		}
	} else {
		if escapedKey == "" {
			parsed.Path = basePath + "/" + bucket
			parsed.RawPath = basePath + "/" + url.PathEscape(bucket)
		} else {
			parsed.Path = basePath + "/" + bucket + "/" + objectKey
			parsed.RawPath = basePath + "/" + url.PathEscape(bucket) + "/" + escapedKey
		}
	}
	if len(query) > 0 {
		parsed.RawQuery = query.Encode()
	}
	return parsed.String(), nil
}

func escapeS3ObjectKey(objectKey string) string {
	trimmed := strings.TrimLeft(objectKey, "/")
	if trimmed == "" {
		return ""
	}
	segments := strings.Split(trimmed, "/")
	for i, seg := range segments {
		segments[i] = url.PathEscape(seg)
	}
	return strings.Join(segments, "/")
}

func (c *rawDataS3Client) signAndDo(ctx context.Context, cfg UpstreamRawDataS3Config, req *http.Request, payloadHash string) (*http.Response, error) {
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)
	if strings.TrimSpace(cfg.SessionToken) != "" {
		req.Header.Set("X-Amz-Security-Token", strings.TrimSpace(cfg.SessionToken))
	}
	creds := aws.Credentials{
		AccessKeyID:     strings.TrimSpace(cfg.AccessKeyID),
		SecretAccessKey: strings.TrimSpace(cfg.SecretAccessKey),
		SessionToken:    strings.TrimSpace(cfg.SessionToken),
	}
	if err := c.signer.SignHTTP(ctx, creds, req, payloadHash, "s3", strings.TrimSpace(cfg.Region), time.Now().UTC()); err != nil {
		return nil, fmt.Errorf("sign S3 request: %w", err)
	}
	return c.httpClient.Do(req)
}

// HeadBucket performs a strictly read-only HEAD request against the configured
// bucket. It never uploads or writes any objects.
func (c *rawDataS3Client) HeadBucket(ctx context.Context, cfg UpstreamRawDataS3Config) (*UpstreamRawDataS3TestResult, error) {
	if err := ValidateUpstreamRawDataS3Config(cfg, true); err != nil {
		return nil, err
	}
	reqURL, err := buildS3RequestURL(cfg.Endpoint, strings.TrimSpace(cfg.Bucket), "", nil)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, reqURL, nil)
	if err != nil {
		return nil, err
	}

	started := time.Now()
	resp, err := c.signAndDo(ctx, cfg, req, emptySHA256Hex)
	latencyMs := time.Since(started).Milliseconds()
	if err != nil {
		return &UpstreamRawDataS3TestResult{
			Reachable:       false,
			ReadOnlyChecked: true,
			LatencyMs:       latencyMs,
			Endpoint:        strings.TrimSpace(cfg.Endpoint),
			Bucket:          strings.TrimSpace(cfg.Bucket),
			Region:          strings.TrimSpace(cfg.Region),
			Message:         err.Error(),
		}, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	result := &UpstreamRawDataS3TestResult{
		Reachable:       resp.StatusCode >= http.StatusOK && resp.StatusCode < http.StatusMultipleChoices,
		ReadOnlyChecked: true,
		StatusCode:      resp.StatusCode,
		LatencyMs:       latencyMs,
		Endpoint:        strings.TrimSpace(cfg.Endpoint),
		Bucket:          strings.TrimSpace(cfg.Bucket),
		Region:          strings.TrimSpace(cfg.Region),
	}
	if result.Reachable {
		result.Message = "Bucket reachable via read-only HeadBucket (no data uploaded)"
		return result, nil
	}
	result.Message = fmt.Sprintf("S3 HeadBucket returned HTTP %d", resp.StatusCode)
	return result, errors.New(result.Message)
}

// UploadFile uploads a local JSONL file to S3, automatically switching to S3
// multipart upload when the file size exceeds the multipart threshold (required
// for 10 GB rolling shards since PutObject caps at 5 GB).
func (c *rawDataS3Client) UploadFile(ctx context.Context, cfg UpstreamRawDataS3Config, localPath, objectKey string) (*UpstreamRawDataS3UploadResult, error) {
	if err := ValidateUpstreamRawDataS3Config(cfg, true); err != nil {
		return nil, err
	}
	info, err := os.Stat(localPath)
	if err != nil {
		return nil, fmt.Errorf("stat local JSONL file: %w", err)
	}
	if info.IsDir() {
		return nil, fmt.Errorf("local path %q is a directory", localPath)
	}

	started := time.Now()
	sizeBytes := info.Size()
	threshold := c.multipartThreshold
	if threshold <= 0 {
		threshold = defaultS3MultipartThresholdBytes
	}

	var etag string
	var parts int
	if sizeBytes <= threshold {
		etag, err = c.putSingleObject(ctx, cfg, localPath, sizeBytes, objectKey)
		parts = 1
	} else {
		etag, parts, err = c.uploadMultipart(ctx, cfg, localPath, sizeBytes, objectKey)
	}
	if err != nil {
		return nil, err
	}

	bucket := strings.TrimSpace(cfg.Bucket)
	return &UpstreamRawDataS3UploadResult{
		Bucket:     bucket,
		ObjectKey:  objectKey,
		S3URI:      BuildUpstreamRawDataS3URI(bucket, objectKey),
		ETag:       strings.Trim(etag, `"`),
		Parts:      parts,
		SizeBytes:  sizeBytes,
		DurationMs: time.Since(started).Milliseconds(),
	}, nil
}

func (c *rawDataS3Client) putSingleObject(ctx context.Context, cfg UpstreamRawDataS3Config, localPath string, sizeBytes int64, objectKey string) (string, error) {
	f, err := os.Open(localPath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	hashHex, err := hashReaderSHA256(f)
	if err != nil {
		return "", err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return "", err
	}

	reqURL, err := buildS3RequestURL(cfg.Endpoint, strings.TrimSpace(cfg.Bucket), objectKey, nil)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, reqURL, f)
	if err != nil {
		return "", err
	}
	req.ContentLength = sizeBytes
	req.Header.Set("Content-Type", "application/x-ndjson")

	resp, err := c.signAndDo(ctx, cfg, req, hashHex)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", readS3Error("PutObject", resp)
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	return resp.Header.Get("ETag"), nil
}

type s3InitiateMultipartUploadResult struct {
	UploadID string `xml:"UploadId"`
}

type s3CompleteMultipartUpload struct {
	XMLName xml.Name          `xml:"CompleteMultipartUpload"`
	Parts   []s3CompletedPart `xml:"Part"`
}

type s3CompletedPart struct {
	PartNumber int    `xml:"PartNumber"`
	ETag       string `xml:"ETag"`
}

type s3CompleteMultipartUploadResult struct {
	ETag string `xml:"ETag"`
}

func (c *rawDataS3Client) uploadMultipart(ctx context.Context, cfg UpstreamRawDataS3Config, localPath string, sizeBytes int64, objectKey string) (string, int, error) {
	partSize := c.partSize
	if partSize <= 0 {
		partSize = defaultS3PartSizeBytes
	}
	// Ensure total parts never exceed AWS S3's 10,000-part limit.
	if maxParts := int64(10000); sizeBytes/partSize >= maxParts {
		partSize = (sizeBytes / (maxParts - 1)) + 1
		if partSize < minS3PartSizeBytes {
			partSize = minS3PartSizeBytes
		}
	}

	uploadID, err := c.createMultipartUpload(ctx, cfg, objectKey)
	if err != nil {
		return "", 0, err
	}

	f, err := os.Open(localPath)
	if err != nil {
		_ = c.abortMultipartUpload(context.Background(), cfg, objectKey, uploadID)
		return "", 0, err
	}
	defer f.Close()

	var completedParts []s3CompletedPart
	partNumber := 1
	for offset := int64(0); offset < sizeBytes; offset += partSize {
		chunkLen := min(partSize, sizeBytes-offset)
		etag, partErr := c.uploadPart(ctx, cfg, objectKey, uploadID, partNumber, f, offset, chunkLen)
		if partErr != nil {
			_ = c.abortMultipartUpload(context.Background(), cfg, objectKey, uploadID)
			return "", 0, partErr
		}
		completedParts = append(completedParts, s3CompletedPart{
			PartNumber: partNumber,
			ETag:       etag,
		})
		partNumber++
	}

	finalETag, err := c.completeMultipartUpload(ctx, cfg, objectKey, uploadID, completedParts)
	if err != nil {
		_ = c.abortMultipartUpload(context.Background(), cfg, objectKey, uploadID)
		return "", 0, err
	}
	return finalETag, len(completedParts), nil
}

func (c *rawDataS3Client) createMultipartUpload(ctx context.Context, cfg UpstreamRawDataS3Config, objectKey string) (string, error) {
	query := url.Values{"uploads": []string{""}}
	reqURL, err := buildS3RequestURL(cfg.Endpoint, strings.TrimSpace(cfg.Bucket), objectKey, query)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, reqURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-ndjson")

	resp, err := c.signAndDo(ctx, cfg, req, emptySHA256Hex)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", readS3Error("CreateMultipartUpload", resp)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if err != nil {
		return "", err
	}
	var parsed s3InitiateMultipartUploadResult
	if err := xml.Unmarshal(body, &parsed); err != nil {
		return "", fmt.Errorf("parse CreateMultipartUpload response: %w", err)
	}
	if strings.TrimSpace(parsed.UploadID) == "" {
		return "", errors.New("CreateMultipartUpload returned empty UploadId")
	}
	return parsed.UploadID, nil
}

func (c *rawDataS3Client) uploadPart(ctx context.Context, cfg UpstreamRawDataS3Config, objectKey, uploadID string, partNumber int, file *os.File, offset, length int64) (string, error) {
	hashSection := io.NewSectionReader(file, offset, length)
	hashHex, err := hashReaderSHA256(hashSection)
	if err != nil {
		return "", err
	}

	query := url.Values{
		"partNumber": []string{fmt.Sprintf("%d", partNumber)},
		"uploadId":   []string{uploadID},
	}
	reqURL, err := buildS3RequestURL(cfg.Endpoint, strings.TrimSpace(cfg.Bucket), objectKey, query)
	if err != nil {
		return "", err
	}
	bodyReader := io.NewSectionReader(file, offset, length)
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, reqURL, bodyReader)
	if err != nil {
		return "", err
	}
	req.ContentLength = length

	resp, err := c.signAndDo(ctx, cfg, req, hashHex)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", readS3Error(fmt.Sprintf("UploadPart(%d)", partNumber), resp)
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	etag := resp.Header.Get("ETag")
	if etag == "" {
		return "", fmt.Errorf("UploadPart(%d) returned empty ETag", partNumber)
	}
	return etag, nil
}

func (c *rawDataS3Client) completeMultipartUpload(ctx context.Context, cfg UpstreamRawDataS3Config, objectKey, uploadID string, parts []s3CompletedPart) (string, error) {
	payload, err := xml.Marshal(s3CompleteMultipartUpload{Parts: parts})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(payload)
	hashHex := hex.EncodeToString(sum[:])

	query := url.Values{"uploadId": []string{uploadID}}
	reqURL, err := buildS3RequestURL(cfg.Endpoint, strings.TrimSpace(cfg.Bucket), objectKey, query)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, reqURL, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.ContentLength = int64(len(payload))
	req.Header.Set("Content-Type", "application/xml")

	resp, err := c.signAndDo(ctx, cfg, req, hashHex)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", readS3Error("CompleteMultipartUpload", resp)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if err != nil {
		return "", err
	}
	var parsed s3CompleteMultipartUploadResult
	_ = xml.Unmarshal(body, &parsed)
	if parsed.ETag != "" {
		return parsed.ETag, nil
	}
	return resp.Header.Get("ETag"), nil
}

func (c *rawDataS3Client) abortMultipartUpload(ctx context.Context, cfg UpstreamRawDataS3Config, objectKey, uploadID string) error {
	query := url.Values{"uploadId": []string{uploadID}}
	reqURL, err := buildS3RequestURL(cfg.Endpoint, strings.TrimSpace(cfg.Bucket), objectKey, query)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, reqURL, nil)
	if err != nil {
		return err
	}
	resp, err := c.signAndDo(ctx, cfg, req, emptySHA256Hex)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	return nil
}

func hashReaderSHA256(r io.Reader) (string, error) {
	h := sha256.New()
	if _, err := io.Copy(h, r); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func readS3Error(op string, resp *http.Response) error {
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
	msg := strings.TrimSpace(string(snippet))
	if msg != "" {
		return fmt.Errorf("S3 %s failed (HTTP %d): %s", op, resp.StatusCode, msg)
	}
	return fmt.Errorf("S3 %s failed (HTTP %d)", op, resp.StatusCode)
}
