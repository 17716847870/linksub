package service

import (
	"bytes"
	"cmp"
	"compress/gzip"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

const (
	defaultUpstreamRawDataMaxFiles      = 100
	defaultUpstreamRawDataMaxPerModel   = 0
	defaultUpstreamRawDataMaxPerSession = 1
	defaultUpstreamRawDataMaxBodyMB     = 64
	upstreamRawDataQueueSize            = 64
	upstreamRawDataRedacted             = "[REDACTED]"
)

var (
	rawDataDateSuffixPattern = regexp.MustCompile(`-(?:20\d{2}-?\d{2}-?\d{2}|20\d{6})$`)

	// defaultUpstreamRawDataCanonicalModels maps normalized model aliases to
	// canonical keys for the 7 requested model families.
	defaultUpstreamRawDataCanonicalModels = map[string]string{
		"gpt-6-astra":     "gpt-6-astra",
		"gpt-6.2-astra":   "gpt-6.2-astra",
		"gpt-6-2-astra":   "gpt-6.2-astra",
		"gpt-6.2-sol":     "gpt-6.2-sol",
		"gpt-6-2-sol":     "gpt-6.2-sol",
		"gpt-6.1-sol":     "gpt-6.1-sol",
		"gpt-6-1-sol":     "gpt-6.1-sol",
		"gpt-6.3-astra":   "gpt-6.3-astra",
		"gpt-6-3-astra":   "gpt-6.3-astra",
		"gemini-4-carbon": "gemini-4-carbon",
		"gemini-carbon":   "gemini-4-carbon",
		"gemini-4-neon":   "gemini-4-neon",
		"gemini-neon":     "gemini-4-neon",
	}

	rawDataSessionHeaderPriority = []string{
		"x-claude-code-session-id",
		"session-id",
		"x-session-id",
		"x-session-affinity",
		"conversation-id",
		"x-conversation-id",
		"thread-id",
	}

	rawDataExplicitProbeTexts = map[string]struct{}{
		"ping":         {},
		"healthcheck":  {},
		"health check": {},
	}

	rawDataShortProbeTexts = map[string]struct{}{
		"hi":       {},
		"hello":    {},
		"hey":      {},
		"test":     {},
		"ok":       {},
		"1":        {},
		"你好":       {},
		"测试":       {},
		"say hi":   {},
		"say ok":   {},
		"reply hi": {},
		"reply ok": {},
	}

	rawDataSensitiveHeadersExact = map[string]struct{}{
		"authorization":             {},
		"proxy-authorization":       {},
		"cookie":                    {},
		"set-cookie":                {},
		"x-api-key":                 {},
		"api-key":                   {},
		"apikey":                    {},
		"x-goog-api-key":            {},
		"x-auth-token":              {},
		"x-access-token":            {},
		"ocp-apim-subscription-key": {},
		"x-openai-api-key":          {},
		"anthropic-api-key":         {},
		"x-amz-security-token":      {},
		"x-amz-signature":           {},
		"x-csrf-token":              {},
		"x-xsrf-token":              {},
	}

	rawDataSensitiveHeaderSubstrings = []string{
		"api-key",
		"apikey",
		"api_key",
		"auth",
		"secret",
		"password",
		"credential",
		"private-key",
		"signature",
		"cookie",
		"access-token",
		"refresh-token",
		"session-token",
	}
)

type UpstreamRawDataConfig struct {
	Enabled          bool
	Dir              string
	MaxFiles         int
	MaxPerModel      int
	MaxPerSession    int
	MaxBodyBytes     int
	IncludeErrors    bool
	IncludeProbes    bool
	IncludeNonStream bool
	Models           []string
}

type upstreamRawDataRecord struct {
	CapturedAt     string                  `json:"captured_at"`
	RequestID      string                  `json:"request_id,omitempty"`
	Transport      string                  `json:"transport"`
	RequestedModel string                  `json:"requested_model"`
	UpstreamModel  string                  `json:"upstream_model"`
	MatchedModel   string                  `json:"matched_model"`
	ChannelID      int                     `json:"channel_id"`
	ChannelType    int                     `json:"channel_type"`
	IsStream       bool                    `json:"is_stream"`
	DurationMs     int64                   `json:"duration_ms"`
	Request        upstreamRawDataRequest  `json:"request"`
	Response       upstreamRawDataResponse `json:"response"`
}

type upstreamRawDataRequest struct {
	Method        string      `json:"method,omitempty"`
	URL           string      `json:"url,omitempty"`
	Headers       http.Header `json:"headers,omitempty"`
	Body          any         `json:"body"`
	BodyTruncated bool        `json:"body_truncated,omitempty"`
}

type upstreamRawDataResponse struct {
	StatusCode    int         `json:"status_code,omitempty"`
	Headers       http.Header `json:"headers,omitempty"`
	Body          any         `json:"body"`
	BodyTruncated bool        `json:"body_truncated,omitempty"`
}

type upstreamRawDataWriteJob struct {
	filename string
	record   upstreamRawDataRecord
}

type upstreamRawDataRecorder struct {
	cfg           UpstreamRawDataConfig
	allowedModels map[string]string

	mu              sync.Mutex
	reservedTotal   int
	reservedModel   map[string]int
	reservedSession map[string]int
	fileSeq         atomic.Uint64

	closed   bool
	jobs     chan upstreamRawDataWriteJob
	workerWG sync.WaitGroup
}

var (
	defaultRawDataRecorderMu sync.RWMutex
	defaultRawDataRecorder   *upstreamRawDataRecorder
)

func loadUpstreamRawDataConfigFromEnv() UpstreamRawDataConfig {
	defaultEnabled := flag.Lookup("test.v") == nil
	enabled := common.GetEnvOrDefaultBool("UPSTREAM_RAWDATA_ENABLED", defaultEnabled)
	dir := strings.TrimSpace(common.GetEnvOrDefaultString("UPSTREAM_RAWDATA_DIR", ""))
	if dir == "" {
		if info, err := os.Stat("/data"); err == nil && info.IsDir() {
			dir = filepath.Join("/data", "upstream_rawdata")
		} else if common.LogDir != nil && *common.LogDir != "" {
			dir = filepath.Join(*common.LogDir, "upstream_rawdata")
		} else {
			dir = filepath.Join(".", "logs", "upstream_rawdata")
		}
	}
	maxFiles := common.GetEnvOrDefault("UPSTREAM_RAWDATA_MAX_FILES", defaultUpstreamRawDataMaxFiles)
	maxPerModel := common.GetEnvOrDefault("UPSTREAM_RAWDATA_MAX_PER_MODEL", defaultUpstreamRawDataMaxPerModel)
	maxPerSession := common.GetEnvOrDefault("UPSTREAM_RAWDATA_MAX_PER_SESSION", defaultUpstreamRawDataMaxPerSession)
	maxBodyMB := common.GetEnvOrDefault("UPSTREAM_RAWDATA_MAX_BODY_MB", defaultUpstreamRawDataMaxBodyMB)
	if maxBodyMB <= 0 {
		maxBodyMB = defaultUpstreamRawDataMaxBodyMB
	}
	includeErrors := common.GetEnvOrDefaultBool("UPSTREAM_RAWDATA_INCLUDE_ERRORS", false)
	includeProbes := common.GetEnvOrDefaultBool("UPSTREAM_RAWDATA_INCLUDE_PROBES", false)
	includeNonStream := common.GetEnvOrDefaultBool("UPSTREAM_RAWDATA_INCLUDE_NON_STREAM", false)

	var models []string
	if rawModels := strings.TrimSpace(os.Getenv("UPSTREAM_RAWDATA_MODELS")); rawModels != "" {
		for item := range strings.SplitSeq(rawModels, ",") {
			if trimmed := strings.TrimSpace(item); trimmed != "" {
				models = append(models, trimmed)
			}
		}
	}

	return UpstreamRawDataConfig{
		Enabled:          enabled,
		Dir:              dir,
		MaxFiles:         maxFiles,
		MaxPerModel:      maxPerModel,
		MaxPerSession:    maxPerSession,
		MaxBodyBytes:     maxBodyMB * 1024 * 1024,
		IncludeErrors:    includeErrors,
		IncludeProbes:    includeProbes,
		IncludeNonStream: includeNonStream,
		Models:           models,
	}
}

func newUpstreamRawDataRecorder(cfg UpstreamRawDataConfig) *upstreamRawDataRecorder {
	if cfg.MaxBodyBytes <= 0 {
		cfg.MaxBodyBytes = defaultUpstreamRawDataMaxBodyMB * 1024 * 1024
	}
	allowed := make(map[string]string, len(defaultUpstreamRawDataCanonicalModels))
	if len(cfg.Models) == 0 {
		for alias, canonical := range defaultUpstreamRawDataCanonicalModels {
			allowed[alias] = canonical
		}
	} else {
		for _, raw := range cfg.Models {
			norm := normalizeUpstreamRawDataModel(raw)
			if norm == "" {
				continue
			}
			canonical := norm
			if known, ok := defaultUpstreamRawDataCanonicalModels[norm]; ok {
				canonical = known
			}
			allowed[norm] = canonical
			allowed[strings.ToLower(strings.TrimSpace(raw))] = canonical
		}
	}

	rec := &upstreamRawDataRecorder{
		cfg:             cfg,
		allowedModels:   allowed,
		reservedModel:   make(map[string]int),
		reservedSession: make(map[string]int),
	}
	if cfg.Enabled && cfg.Dir != "" {
		rec.seedExistingCounts()
	}
	return rec
}

func getUpstreamRawDataRecorder() *upstreamRawDataRecorder {
	defaultRawDataRecorderMu.RLock()
	rec := defaultRawDataRecorder
	defaultRawDataRecorderMu.RUnlock()
	if rec != nil {
		return rec
	}

	defaultRawDataRecorderMu.Lock()
	defer defaultRawDataRecorderMu.Unlock()
	if defaultRawDataRecorder == nil {
		defaultRawDataRecorder = newUpstreamRawDataRecorder(loadUpstreamRawDataConfigFromEnv())
	}
	return defaultRawDataRecorder
}

// ConfigureUpstreamRawDataForTest replaces the active recorder and returns a
// cleanup function that drains pending writes and restores the previous state.
func ConfigureUpstreamRawDataForTest(cfg UpstreamRawDataConfig) (flush func(), restore func()) {
	next := newUpstreamRawDataRecorder(cfg)
	defaultRawDataRecorderMu.Lock()
	prev := defaultRawDataRecorder
	defaultRawDataRecorder = next
	defaultRawDataRecorderMu.Unlock()

	return next.flushAndClose, func() {
		next.flushAndClose()
		defaultRawDataRecorderMu.Lock()
		defaultRawDataRecorder = prev
		defaultRawDataRecorderMu.Unlock()
	}
}

func (r *upstreamRawDataRecorder) seedExistingCounts() {
	entries, err := os.ReadDir(r.cfg.Dir)
	if err != nil {
		return
	}
	canonicalSet := make(map[string]struct{}, len(r.allowedModels))
	for _, canonical := range r.allowedModels {
		canonicalSet[canonical] = struct{}{}
	}
	var jsonNames []string
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		name := entry.Name()
		jsonNames = append(jsonNames, name)
		r.reservedTotal++
		for canonical := range canonicalSet {
			if strings.Contains(name, "_"+canonical+"_") {
				r.reservedModel[canonical]++
				break
			}
		}
	}
	if r.cfg.MaxPerSession <= 0 || r.reservedTotal >= r.cfg.MaxFiles {
		return
	}
	for _, name := range jsonNames {
		raw, readErr := os.ReadFile(filepath.Join(r.cfg.Dir, name))
		if readErr != nil {
			continue
		}
		if sessionKey := extractUpstreamRawDataSessionKeyFromRecord(raw); sessionKey != "" {
			r.reservedSession[sessionKey]++
		}
	}
}

func (r *upstreamRawDataRecorder) flushAndClose() {
	r.mu.Lock()
	r.closed = true
	jobs := r.jobs
	r.jobs = nil
	r.mu.Unlock()
	if jobs != nil {
		close(jobs)
		r.workerWG.Wait()
	}
}

func (r *upstreamRawDataRecorder) matchModel(originModel, upstreamModel string) (string, bool) {
	for _, candidate := range [2]string{originModel, upstreamModel} {
		trimmed := strings.TrimSpace(candidate)
		if trimmed == "" {
			continue
		}
		if canonical, ok := r.allowedModels[strings.ToLower(trimmed)]; ok {
			return canonical, true
		}
		norm := normalizeUpstreamRawDataModel(trimmed)
		if canonical, ok := r.allowedModels[norm]; ok {
			return canonical, true
		}
	}
	return "", false
}

// MatchUpstreamRawDataModel reports whether a model matches the active rawdata
// model filter and returns its canonical model key.
func MatchUpstreamRawDataModel(originModel, upstreamModel string) (string, bool) {
	return getUpstreamRawDataRecorder().matchModel(originModel, upstreamModel)
}

func normalizeUpstreamRawDataModel(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	// Strip leading bracket tags such as "[0.03][官逆]gemini-4-carbon-high".
	for strings.HasPrefix(s, "[") {
		end := strings.IndexByte(s, ']')
		if end < 0 {
			break
		}
		s = strings.TrimSpace(s[end+1:])
	}
	// Strip trailing colon modifiers before extracting provider namespace.
	for _, suffix := range []string{":thinking", ":nothinking", ":online", ":free", ":exacto"} {
		s = strings.TrimSuffix(s, suffix)
	}
	if idx := strings.LastIndexAny(s, "/:"); idx >= 0 && idx+1 < len(s) {
		s = s[idx+1:]
	}
	s = strings.ReplaceAll(s, " ", "-")
	s = strings.ReplaceAll(s, "_", "-")
	for strings.Contains(s, "--") {
		s = strings.ReplaceAll(s, "--", "-")
	}
	s = strings.Trim(s, "-")

	// Strip trailing dated snapshots and reasoning/variant suffixes.
	for {
		prev := s
		s = rawDataDateSuffixPattern.ReplaceAllString(s, "")
		for _, suffix := range []string{
			"-thinking", "-nothinking",
			"-minimal", "-low", "-medium", "-high", "-xhigh", "-max",
			"-preview", "-exp", "-latest",
		} {
			s = strings.TrimSuffix(s, suffix)
		}
		if s == prev {
			break
		}
	}
	return s
}

func (r *upstreamRawDataRecorder) tryReserve(canonicalModel, sessionKey string) bool {
	if !r.cfg.Enabled || r.cfg.MaxFiles <= 0 {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.reservedTotal >= r.cfg.MaxFiles {
		return false
	}
	if r.cfg.MaxPerModel > 0 && r.reservedModel[canonicalModel] >= r.cfg.MaxPerModel {
		return false
	}
	if sessionKey != "" && r.cfg.MaxPerSession > 0 && r.reservedSession[sessionKey] >= r.cfg.MaxPerSession {
		return false
	}
	r.reservedTotal++
	r.reservedModel[canonicalModel]++
	if sessionKey != "" {
		r.reservedSession[sessionKey]++
	}
	return true
}

func (r *upstreamRawDataRecorder) tryAttachSession(sessionKey string) bool {
	if sessionKey == "" {
		return true
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.cfg.MaxPerSession > 0 && r.reservedSession[sessionKey] >= r.cfg.MaxPerSession {
		return false
	}
	r.reservedSession[sessionKey]++
	return true
}

func (r *upstreamRawDataRecorder) release(canonicalModel, sessionKey string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.reservedTotal > 0 {
		r.reservedTotal--
	}
	if r.reservedModel[canonicalModel] > 0 {
		r.reservedModel[canonicalModel]--
	}
	if sessionKey != "" && r.reservedSession[sessionKey] > 0 {
		r.reservedSession[sessionKey]--
	}
}

func (r *upstreamRawDataRecorder) enqueue(canonicalModel, sessionKey, requestID string, record upstreamRawDataRecord) {
	seq := r.fileSeq.Add(1)
	safeModel := sanitizeRawDataFileSegment(canonicalModel)
	safeReqID := strconv.FormatUint(seq, 10)
	if strings.TrimSpace(requestID) != "" {
		safeReqID = sanitizeRawDataFileSegment(requestID)
	}
	ts := time.Now().Format("20060102_150405.000000")
	filename := fmt.Sprintf("%s_%s_%s_%04d.json", strings.ReplaceAll(ts, ".", "_"), safeModel, safeReqID, seq)

	r.mu.Lock()
	if r.closed {
		if r.reservedTotal > 0 {
			r.reservedTotal--
		}
		if r.reservedModel[canonicalModel] > 0 {
			r.reservedModel[canonicalModel]--
		}
		if sessionKey != "" && r.reservedSession[sessionKey] > 0 {
			r.reservedSession[sessionKey]--
		}
		r.mu.Unlock()
		return
	}
	if r.jobs == nil {
		jobs := make(chan upstreamRawDataWriteJob, upstreamRawDataQueueSize)
		r.jobs = jobs
		r.workerWG.Go(func() {
			for job := range jobs {
				if err := r.writeRecordFile(job.filename, job.record); err != nil {
					common.SysError(common.LogText("failed to write upstream rawdata file %s: %s", job.filename, err.Error()))
				}
			}
		})
	}
	enqueued := false
	select {
	case r.jobs <- upstreamRawDataWriteJob{filename: filename, record: record}:
		enqueued = true
	default:
	}
	if !enqueued {
		if r.reservedTotal > 0 {
			r.reservedTotal--
		}
		if r.reservedModel[canonicalModel] > 0 {
			r.reservedModel[canonicalModel]--
		}
		if sessionKey != "" && r.reservedSession[sessionKey] > 0 {
			r.reservedSession[sessionKey]--
		}
	}
	r.mu.Unlock()
}

func (r *upstreamRawDataRecorder) writeRecordFile(filename string, record upstreamRawDataRecord) error {
	if err := os.MkdirAll(r.cfg.Dir, 0o700); err != nil {
		return err
	}
	data, err := common.Marshal(record)
	if err != nil {
		// Fall back to string bodies if a raw body somehow fails JSON re-encoding.
		if raw, ok := record.Request.Body.(common.RawMessage); ok {
			record.Request.Body = string(raw)
		}
		if raw, ok := record.Response.Body.(common.RawMessage); ok {
			record.Response.Body = string(raw)
		}
		data, err = common.Marshal(record)
		if err != nil {
			return err
		}
	}

	tmp, err := os.CreateTemp(r.cfg.Dir, ".rawdata-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	finalPath := filepath.Join(r.cfg.Dir, filename)
	if err := os.Rename(tmpPath, finalPath); err != nil {
		return err
	}
	cleanupTmp = false
	return nil
}

// UpstreamRawDataHTTPCapture records one gateway-to-upstream HTTP exchange.
type UpstreamRawDataHTTPCapture struct {
	recorder       *upstreamRawDataRecorder
	canonicalModel string
	sessionKey     string
	requestedModel string
	upstreamModel  string
	requestID      string
	channelID      int
	channelType    int
	isStream       bool
	apiKey         string
	startedAt      time.Time

	method       string
	sanitizedURL string
	reqHeaders   http.Header
	reqBody      []byte
	reqTruncated bool
	reqTee       *rawDataRequestTeeReadCloser
	doneOnce     sync.Once
}

// BeginUpstreamRawDataHTTP starts capturing a gateway-to-upstream HTTP request
// when enabled, within quota, and matching a target model. Returns nil with
// near-zero overhead otherwise.
func BeginUpstreamRawDataHTTP(c *gin.Context, req *http.Request, info *relaycommon.RelayInfo) *UpstreamRawDataHTTPCapture {
	if req == nil || info == nil || info.IsChannelTest || (c != nil && common.GetContextKeyBool(c, constant.ContextKeyIsChannelTest)) {
		return nil
	}
	rec := getUpstreamRawDataRecorder()
	if !rec.cfg.Enabled {
		return nil
	}
	if !rec.cfg.IncludeNonStream && !info.IsStream {
		return nil
	}
	canonicalModel, ok := rec.matchModel(info.OriginModelName, info.UpstreamModelName)
	if !ok {
		return nil
	}
	sessionKey := extractUpstreamRawDataSessionKey(req.Header, nil)
	if !rec.tryReserve(canonicalModel, sessionKey) {
		return nil
	}

	reqID := ""
	if c != nil {
		reqID = c.GetString(common.RequestIdKey)
	}
	rawURL := ""
	if req.URL != nil {
		rawURL = req.URL.String()
	}

	capture := &UpstreamRawDataHTTPCapture{
		recorder:       rec,
		canonicalModel: canonicalModel,
		sessionKey:     sessionKey,
		requestedModel: info.OriginModelName,
		upstreamModel:  info.UpstreamModelName,
		requestID:      reqID,
		channelID:      info.ChannelId,
		channelType:    info.ChannelType,
		isStream:       info.IsStream,
		apiKey:         info.ApiKey,
		startedAt:      time.Now(),
		method:         req.Method,
		sanitizedURL:   sanitizeRawDataURL(rawURL, info.ApiKey),
		reqHeaders:     sanitizeRawDataHeaders(req.Header, info.ApiKey),
	}

	if req.GetBody != nil {
		if rc, err := req.GetBody(); err == nil && rc != nil {
			capture.reqBody, capture.reqTruncated = readBoundedBytes(rc, rec.cfg.MaxBodyBytes)
			_ = rc.Close()
		}
		if !rec.cfg.IncludeProbes && isUpstreamRawDataProbeRequest(capture.reqBody) {
			rec.release(canonicalModel, capture.sessionKey)
			return nil
		}
		if capture.sessionKey == "" {
			if bodySession := extractUpstreamRawDataSessionKey(nil, capture.reqBody); bodySession != "" {
				if !rec.tryAttachSession(bodySession) {
					rec.release(canonicalModel, "")
					return nil
				}
				capture.sessionKey = bodySession
			}
		}
	} else if req.Body != nil && req.Body != http.NoBody {
		tee := &rawDataRequestTeeReadCloser{
			rc:       req.Body,
			maxBytes: rec.cfg.MaxBodyBytes,
		}
		capture.reqTee = tee
		req.Body = tee
	}

	return capture
}

// Cancel releases the reserved slot if no response will be recorded.
func (cap *UpstreamRawDataHTTPCapture) Cancel() {
	if cap == nil {
		return
	}
	cap.doneOnce.Do(func() {
		cap.recorder.release(cap.canonicalModel, cap.sessionKey)
	})
}

// AttachResponse wraps resp.Body to tee upstream response bytes without adding
// buffering latency to streaming responses.
func (cap *UpstreamRawDataHTTPCapture) AttachResponse(resp *http.Response) {
	if cap == nil {
		return
	}
	if resp == nil || resp.Body == nil {
		cap.Cancel()
		return
	}
	if !cap.recorder.cfg.IncludeErrors && resp.StatusCode >= http.StatusBadRequest {
		cap.Cancel()
		return
	}

	statusCode := resp.StatusCode
	respHeaders := sanitizeRawDataHeaders(resp.Header, cap.apiKey)
	contentEncoding := resp.Header.Get("Content-Encoding")
	contentType := resp.Header.Get("Content-Type")

	resp.Body = &rawDataResponseReadCloser{
		rc:       resp.Body,
		maxBytes: cap.recorder.cfg.MaxBodyBytes,
		onDone: func(rawResp []byte, respTruncated bool, readErr error, eof bool) {
			cap.finish(statusCode, respHeaders, contentEncoding, contentType, rawResp, respTruncated, readErr, eof)
		},
	}
}

func (cap *UpstreamRawDataHTTPCapture) finish(statusCode int, respHeaders http.Header, contentEncoding, contentType string, rawResp []byte, respTruncated bool, readErr error, eof bool) {
	cap.doneOnce.Do(func() {
		if !cap.recorder.cfg.IncludeErrors && readErr != nil {
			cap.recorder.release(cap.canonicalModel, cap.sessionKey)
			return
		}
		if len(rawResp) == 0 && statusCode >= http.StatusOK && statusCode < http.StatusMultipleChoices {
			cap.recorder.release(cap.canonicalModel, cap.sessionKey)
			return
		}
		reqBody := cap.reqBody
		reqTruncated := cap.reqTruncated
		if cap.reqTee != nil {
			reqBody, reqTruncated = cap.reqTee.snapshot()
			if !cap.recorder.cfg.IncludeProbes && isUpstreamRawDataProbeRequest(reqBody) {
				cap.recorder.release(cap.canonicalModel, cap.sessionKey)
				return
			}
			if cap.sessionKey == "" {
				if bodySession := extractUpstreamRawDataSessionKey(nil, reqBody); bodySession != "" {
					if !cap.recorder.tryAttachSession(bodySession) {
						cap.recorder.release(cap.canonicalModel, "")
						return
					}
					cap.sessionKey = bodySession
				}
			}
		}

		decodedResp := maybeDecompressRawDataResponse(contentEncoding, rawResp, cap.recorder.cfg.MaxBodyBytes)
		isStreamResp := cap.isStream || strings.Contains(strings.ToLower(contentType), "text/event-stream")
		if isStreamResp && !cap.recorder.cfg.IncludeErrors {
			if !eof || respTruncated || !hasValidRawDataStreamSequence(decodedResp) {
				cap.recorder.release(cap.canonicalModel, cap.sessionKey)
				return
			}
		}
		reqBody = scrubChannelAPIKeyInBytes(reqBody, cap.apiKey)
		decodedResp = scrubChannelAPIKeyInBytes(decodedResp, cap.apiKey)

		record := upstreamRawDataRecord{
			CapturedAt:     cap.startedAt.Format(time.RFC3339Nano),
			RequestID:      cap.requestID,
			Transport:      "http",
			RequestedModel: cap.requestedModel,
			UpstreamModel:  cap.upstreamModel,
			MatchedModel:   cap.canonicalModel,
			ChannelID:      cap.channelID,
			ChannelType:    cap.channelType,
			IsStream:       cap.isStream,
			DurationMs:     time.Since(cap.startedAt).Milliseconds(),
			Request: upstreamRawDataRequest{
				Method:        cap.method,
				URL:           cap.sanitizedURL,
				Headers:       cap.reqHeaders,
				Body:          rawBytesToJSONValue(reqBody),
				BodyTruncated: reqTruncated,
			},
			Response: upstreamRawDataResponse{
				StatusCode:    statusCode,
				Headers:       respHeaders,
				Body:          rawBytesToJSONValue(decodedResp),
				BodyTruncated: respTruncated,
			},
		}
		cap.recorder.enqueue(cap.canonicalModel, cap.sessionKey, cap.requestID, record)
	})
}

// UpstreamRawDataWSCapture records one gateway-to-upstream Responses WebSocket turn.
type UpstreamRawDataWSCapture struct {
	recorder       *upstreamRawDataRecorder
	canonicalModel string
	sessionKey     string
	requestedModel string
	upstreamModel  string
	requestID      string
	channelID      int
	channelType    int
	apiKey         string
	sanitizedURL   string
	startedAt      time.Time
	reqBody        []byte
	reqTruncated   bool

	framesMu        sync.Mutex
	frames          [][]byte
	framesBytes     int
	framesTruncated bool
	doneOnce        sync.Once
}

// BeginUpstreamRawDataWS starts capturing a gateway-to-upstream Responses
// WebSocket turn. Returns nil when disabled, full, or non-matching.
func BeginUpstreamRawDataWS(c *gin.Context, info *relaycommon.RelayInfo, outboundPayload []byte) *UpstreamRawDataWSCapture {
	if info == nil || info.IsChannelTest || (c != nil && common.GetContextKeyBool(c, constant.ContextKeyIsChannelTest)) {
		return nil
	}
	rec := getUpstreamRawDataRecorder()
	if !rec.cfg.Enabled {
		return nil
	}
	canonicalModel, ok := rec.matchModel(info.OriginModelName, info.UpstreamModelName)
	if !ok {
		return nil
	}
	if !rec.cfg.IncludeProbes && isUpstreamRawDataProbeRequest(outboundPayload) {
		return nil
	}
	var reqHeaders http.Header
	if c != nil && c.Request != nil {
		reqHeaders = c.Request.Header
	}
	sessionKey := extractUpstreamRawDataSessionKey(reqHeaders, outboundPayload)
	if !rec.tryReserve(canonicalModel, sessionKey) {
		return nil
	}

	reqID := ""
	upstreamURL := ""
	if c != nil {
		reqID = c.GetString(common.RequestIdKey)
		if origin := common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestOrigin); origin != "" {
			upstreamURL = origin + info.RequestURLPath
		}
	}
	if upstreamURL == "" && info.ChannelBaseUrl != "" {
		upstreamURL = info.ChannelBaseUrl + info.RequestURLPath
	}

	reqBody := bytes.Clone(outboundPayload)
	reqTruncated := false
	if len(reqBody) > rec.cfg.MaxBodyBytes {
		reqBody = reqBody[:rec.cfg.MaxBodyBytes]
		reqTruncated = true
	}

	return &UpstreamRawDataWSCapture{
		recorder:       rec,
		canonicalModel: canonicalModel,
		sessionKey:     sessionKey,
		requestedModel: info.OriginModelName,
		upstreamModel:  info.UpstreamModelName,
		requestID:      reqID,
		channelID:      info.ChannelId,
		channelType:    info.ChannelType,
		apiKey:         info.ApiKey,
		sanitizedURL:   sanitizeRawDataURL(upstreamURL, info.ApiKey),
		startedAt:      time.Now(),
		reqBody:        reqBody,
		reqTruncated:   reqTruncated,
	}
}

// AddFrame appends one raw upstream WebSocket event frame before any masking or
// downstream rewriting.
func (cap *UpstreamRawDataWSCapture) AddFrame(frame []byte) {
	if cap == nil || len(frame) == 0 {
		return
	}
	cap.framesMu.Lock()
	defer cap.framesMu.Unlock()
	if cap.framesTruncated {
		return
	}
	if cap.framesBytes+len(frame) > cap.recorder.cfg.MaxBodyBytes {
		cap.framesTruncated = true
		return
	}
	cap.frames = append(cap.frames, bytes.Clone(frame))
	cap.framesBytes += len(frame)
}

// Finish persists the captured WebSocket turn if completed (or if errors are
// included), otherwise releases the reserved slot.
func (cap *UpstreamRawDataWSCapture) Finish(succeeded bool) {
	if cap == nil {
		return
	}
	cap.doneOnce.Do(func() {
		if !succeeded && !cap.recorder.cfg.IncludeErrors {
			cap.recorder.release(cap.canonicalModel, cap.sessionKey)
			return
		}
		cap.framesMu.Lock()
		frames := cap.frames
		truncated := cap.framesTruncated
		cap.framesMu.Unlock()
		if len(frames) == 0 {
			cap.recorder.release(cap.canonicalModel, cap.sessionKey)
			return
		}
		if !cap.recorder.cfg.IncludeErrors && (truncated || !hasValidRawDataWSFrames(frames)) {
			cap.recorder.release(cap.canonicalModel, cap.sessionKey)
			return
		}

		reqBody := scrubChannelAPIKeyInBytes(cap.reqBody, cap.apiKey)
		respFrames := make([]any, 0, len(frames))
		for _, frame := range frames {
			cleaned := scrubChannelAPIKeyInBytes(frame, cap.apiKey)
			respFrames = append(respFrames, rawBytesToJSONValue(cleaned))
		}

		record := upstreamRawDataRecord{
			CapturedAt:     cap.startedAt.Format(time.RFC3339Nano),
			RequestID:      cap.requestID,
			Transport:      "websocket",
			RequestedModel: cap.requestedModel,
			UpstreamModel:  cap.upstreamModel,
			MatchedModel:   cap.canonicalModel,
			ChannelID:      cap.channelID,
			ChannelType:    cap.channelType,
			IsStream:       true,
			DurationMs:     time.Since(cap.startedAt).Milliseconds(),
			Request: upstreamRawDataRequest{
				URL:           cap.sanitizedURL,
				Body:          rawBytesToJSONValue(reqBody),
				BodyTruncated: cap.reqTruncated,
			},
			Response: upstreamRawDataResponse{
				Body:          respFrames,
				BodyTruncated: truncated,
			},
		}
		cap.recorder.enqueue(cap.canonicalModel, cap.sessionKey, cap.requestID, record)
	})
}

// Cancel releases the reserved slot if Finish was not called.
func (cap *UpstreamRawDataWSCapture) Cancel() {
	if cap == nil {
		return
	}
	cap.doneOnce.Do(func() {
		cap.recorder.release(cap.canonicalModel, cap.sessionKey)
	})
}

type rawDataRequestTeeReadCloser struct {
	rc        io.ReadCloser
	mu        sync.Mutex
	buf       bytes.Buffer
	maxBytes  int
	truncated bool
}

func (r *rawDataRequestTeeReadCloser) Read(p []byte) (int, error) {
	n, err := r.rc.Read(p)
	if n > 0 {
		r.mu.Lock()
		if !r.truncated {
			remaining := r.maxBytes - r.buf.Len()
			if n <= remaining {
				_, _ = r.buf.Write(p[:n])
			} else {
				if remaining > 0 {
					_, _ = r.buf.Write(p[:remaining])
				}
				r.truncated = true
			}
		}
		r.mu.Unlock()
	}
	return n, err
}

func (r *rawDataRequestTeeReadCloser) Close() error {
	return r.rc.Close()
}

func (r *rawDataRequestTeeReadCloser) snapshot() ([]byte, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return bytes.Clone(r.buf.Bytes()), r.truncated
}

type rawDataResponseReadCloser struct {
	rc        io.ReadCloser
	mu        sync.Mutex
	buf       bytes.Buffer
	maxBytes  int
	truncated bool
	readErr   error
	eof       bool
	once      sync.Once
	onDone    func(raw []byte, truncated bool, readErr error, eof bool)
}

func (r *rawDataResponseReadCloser) Read(p []byte) (int, error) {
	n, err := r.rc.Read(p)
	if n > 0 || err != nil {
		r.mu.Lock()
		if n > 0 && !r.truncated {
			remaining := r.maxBytes - r.buf.Len()
			if n <= remaining {
				_, _ = r.buf.Write(p[:n])
			} else {
				if remaining > 0 {
					_, _ = r.buf.Write(p[:remaining])
				}
				r.truncated = true
			}
		}
		if err == io.EOF {
			r.eof = true
		} else if err != nil && r.readErr == nil {
			r.readErr = err
		}
		r.mu.Unlock()
	}
	if err == io.EOF {
		r.emit()
	}
	return n, err
}

func (r *rawDataResponseReadCloser) Close() error {
	err := r.rc.Close()
	r.emit()
	return err
}

func (r *rawDataResponseReadCloser) emit() {
	r.once.Do(func() {
		r.mu.Lock()
		raw := bytes.Clone(r.buf.Bytes())
		truncated := r.truncated
		readErr := r.readErr
		eof := r.eof
		r.mu.Unlock()
		if r.onDone != nil {
			r.onDone(raw, truncated, readErr, eof)
		}
	})
}

func readBoundedBytes(r io.Reader, maxBytes int) ([]byte, bool) {
	limited := io.LimitReader(r, int64(maxBytes)+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		logger.LogWarn(nil, "upstream rawdata read request body warning: %s", err.Error())
	}
	if len(data) > maxBytes {
		return data[:maxBytes], true
	}
	return data, false
}

func maybeDecompressRawDataResponse(contentEncoding string, raw []byte, maxBytes int) []byte {
	if len(raw) < 2 || raw[0] != 0x1f || raw[1] != 0x8b {
		return raw
	}
	if contentEncoding != "" && !strings.Contains(strings.ToLower(contentEncoding), "gzip") {
		return raw
	}
	gr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return raw
	}
	defer gr.Close()
	decoded, err := io.ReadAll(io.LimitReader(gr, int64(maxBytes)))
	if err != nil {
		return raw
	}
	return decoded
}

func rawBytesToJSONValue(raw []byte) any {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return ""
	}
	if (trimmed[0] == '{' || trimmed[0] == '[') && ojson.ValidBytes(trimmed) {
		return common.RawMessage(bytes.Clone(trimmed))
	}
	return string(raw)
}

func sanitizeRawDataURL(rawURL string, apiKey string) string {
	if rawURL == "" {
		return ""
	}
	sanitized := relaycommon.SanitizeURLForLog(rawURL)
	if parsed, err := url.Parse(sanitized); err == nil {
		if parsed.User != nil {
			parsed.User = url.User(upstreamRawDataRedacted)
		}
		query := parsed.Query()
		changed := false
		for key, values := range query {
			lower := strings.ToLower(strings.TrimSpace(key))
			redact := false
			for _, part := range []string{"key", "token", "secret", "auth", "pass", "sig", "credential"} {
				if strings.Contains(lower, part) {
					redact = true
					break
				}
			}
			if !redact && len(apiKey) >= 8 {
				for _, val := range values {
					if strings.Contains(val, apiKey) {
						redact = true
						break
					}
				}
			}
			if redact {
				query.Set(key, upstreamRawDataRedacted)
				changed = true
			}
		}
		if changed {
			parsed.RawQuery = query.Encode()
		}
		sanitized = parsed.String()
	}
	if len(apiKey) >= 8 {
		sanitized = strings.ReplaceAll(sanitized, apiKey, upstreamRawDataRedacted)
	}
	return sanitized
}

func sanitizeRawDataHeaders(headers http.Header, apiKey string) http.Header {
	if len(headers) == 0 {
		return nil
	}
	cloned := make(http.Header, len(headers))
	for name, values := range headers {
		if isSensitiveRawDataHeader(name) {
			cloned[name] = []string{upstreamRawDataRedacted}
			continue
		}
		copied := make([]string, len(values))
		for i, val := range values {
			cleaned := val
			if len(apiKey) >= 8 && strings.Contains(cleaned, apiKey) {
				cleaned = strings.ReplaceAll(cleaned, apiKey, upstreamRawDataRedacted)
			}
			if len(cleaned) >= 7 && strings.EqualFold(cleaned[:7], "bearer ") {
				cleaned = "Bearer " + upstreamRawDataRedacted
			}
			copied[i] = cleaned
		}
		cloned[name] = copied
	}
	return cloned
}

func isSensitiveRawDataHeader(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if _, ok := rawDataSensitiveHeadersExact[lower]; ok {
		return true
	}
	if strings.Contains(lower, "ratelimit") || strings.Contains(lower, "rate-limit") {
		return false
	}
	for _, sub := range rawDataSensitiveHeaderSubstrings {
		if strings.Contains(lower, sub) {
			return true
		}
	}
	return false
}

// scrubChannelAPIKeyInBytes removes only exact occurrences of the gateway's own
// upstream channel API key if a provider ever embeds or echoes it inside a body.
// User prompt data and model outputs are otherwise left completely untouched.
func scrubChannelAPIKeyInBytes(raw []byte, apiKey string) []byte {
	if len(raw) == 0 || len(apiKey) < 8 || strings.ContainsAny(apiKey, "\"\\\r\n") {
		return raw
	}
	keyBytes := []byte(apiKey)
	if !bytes.Contains(raw, keyBytes) {
		return raw
	}
	return bytes.ReplaceAll(raw, keyBytes, []byte(upstreamRawDataRedacted))
}

func sanitizeRawDataFileSegment(s string) string {
	s = cmp.Or(strings.TrimSpace(s), "unknown")
	var b strings.Builder
	b.Grow(len(s))
	for i := range len(s) {
		ch := s[i]
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '.' {
			b.WriteByte(ch)
		} else {
			b.WriteByte('_')
		}
	}
	out := strings.Trim(b.String(), "_")
	if len(out) > 64 {
		out = out[:64]
	}
	return out
}

func extractUpstreamRawDataSessionKey(headers http.Header, body []byte) string {
	if len(headers) > 0 {
		normalized := make(map[string]string, len(headers))
		for name, values := range headers {
			key := strings.ReplaceAll(strings.ToLower(strings.TrimSpace(name)), "_", "-")
			for _, val := range values {
				if trimmed := strings.TrimSpace(val); trimmed != "" {
					normalized[key] = trimmed
					break
				}
			}
		}
		for _, key := range rawDataSessionHeaderPriority {
			if val := normalized[key]; val != "" {
				return val
			}
		}
	}
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '{' || !ojson.ValidBytes(trimmed) {
		return ""
	}
	for _, path := range []string{"session_id", "prompt_cache_key", "conversation_id", "metadata.session_id"} {
		if res := ojson.GetBytes(trimmed, path); res.Exists() && res.Type == ojson.String {
			if val := strings.TrimSpace(res.String()); val != "" {
				return val
			}
		}
	}
	if userID := ojson.GetBytes(trimmed, "metadata.user_id"); userID.Exists() && userID.Type == ojson.String {
		if _, after, ok := strings.Cut(userID.String(), "_session_"); ok {
			if val := strings.TrimSpace(after); val != "" {
				return val
			}
		}
	}
	return ""
}

func extractUpstreamRawDataSessionKeyFromRecord(raw []byte) string {
	if len(raw) == 0 || !ojson.ValidBytes(raw) {
		return ""
	}
	var headers http.Header
	if hdrRes := ojson.GetBytes(raw, "request.headers"); hdrRes.Exists() && hdrRes.IsObject() {
		headers = make(http.Header)
		hdrRes.ForEach(func(key, val ojson.Result) bool {
			if val.IsArray() {
				for _, elem := range val.Array() {
					if elem.Type == ojson.String {
						headers.Add(key.String(), elem.String())
					}
				}
			} else if val.Type == ojson.String {
				headers.Add(key.String(), val.String())
			}
			return true
		})
	}
	var body []byte
	if bodyRes := ojson.GetBytes(raw, "request.body"); bodyRes.Exists() && bodyRes.IsObject() {
		body = []byte(bodyRes.Raw)
	}
	return extractUpstreamRawDataSessionKey(headers, body)
}

// isUpstreamRawDataProbeRequest identifies synthetic health-check/ping probes
// (such as external 5-minute `{"messages":[{"role":"user","content":"hi"}],"max_tokens":16}`
// checks) so they do not pollute captured upstream rawdata samples.
func isUpstreamRawDataProbeRequest(reqBody []byte) bool {
	trimmed := bytes.TrimSpace(reqBody)
	if len(trimmed) == 0 || trimmed[0] != '{' || !ojson.ValidBytes(trimmed) {
		return false
	}
	if tools := ojson.GetBytes(trimmed, "tools"); tools.Exists() && tools.IsArray() && len(tools.Array()) > 0 {
		return false
	}
	for _, sysPath := range []string{"system", "instructions", "systemInstruction", "system_instruction", "previous_response_id"} {
		res := ojson.GetBytes(trimmed, sysPath)
		if !res.Exists() || res.Type == ojson.Null {
			continue
		}
		if res.Type == ojson.String && strings.TrimSpace(res.String()) != "" {
			return false
		}
		if (res.IsArray() && len(res.Array()) > 0) || (res.IsObject() && len(strings.TrimSpace(res.Raw)) > 2) {
			return false
		}
	}

	var maxTokens int64
	for _, tokPath := range []string{"max_tokens", "max_completion_tokens", "max_output_tokens", "generationConfig.maxOutputTokens", "generation_config.max_output_tokens"} {
		if res := ojson.GetBytes(trimmed, tokPath); res.Exists() && res.Type == ojson.Number && res.Int() > 0 {
			maxTokens = res.Int()
			break
		}
	}

	var promptText string
	var singleTurn bool
	switch {
	case ojson.GetBytes(trimmed, "messages").IsArray():
		items := ojson.GetBytes(trimmed, "messages").Array()
		if len(items) == 1 {
			role := strings.ToLower(strings.TrimSpace(items[0].Get("role").String()))
			if role == "" || role == "user" {
				content := items[0].Get("content")
				if content.Type == ojson.String {
					promptText = content.String()
					singleTurn = true
				} else if content.IsArray() {
					parts := content.Array()
					if len(parts) == 1 {
						partType := strings.ToLower(strings.TrimSpace(parts[0].Get("type").String()))
						if partType == "" || partType == "text" || partType == "input_text" {
							if txt := parts[0].Get("text"); txt.Type == ojson.String {
								promptText = txt.String()
								singleTurn = true
							}
						}
					}
				}
			}
		}
	case ojson.GetBytes(trimmed, "input").Exists():
		inp := ojson.GetBytes(trimmed, "input")
		if inp.Type == ojson.String {
			promptText = inp.String()
			singleTurn = true
		} else if inp.IsArray() {
			items := inp.Array()
			if len(items) == 1 {
				role := strings.ToLower(strings.TrimSpace(items[0].Get("role").String()))
				if role == "" || role == "user" {
					content := items[0].Get("content")
					if content.Type == ojson.String {
						promptText = content.String()
						singleTurn = true
					} else if content.IsArray() {
						parts := content.Array()
						if len(parts) == 1 {
							partType := strings.ToLower(strings.TrimSpace(parts[0].Get("type").String()))
							if partType == "" || partType == "text" || partType == "input_text" {
								if txt := parts[0].Get("text"); txt.Type == ojson.String {
									promptText = txt.String()
									singleTurn = true
								}
							}
						}
					}
				}
			}
		}
	case ojson.GetBytes(trimmed, "contents").IsArray():
		items := ojson.GetBytes(trimmed, "contents").Array()
		if len(items) == 1 {
			role := strings.ToLower(strings.TrimSpace(items[0].Get("role").String()))
			if role == "" || role == "user" {
				parts := items[0].Get("parts").Array()
				if len(parts) == 1 && !parts[0].Get("inlineData").Exists() && !parts[0].Get("fileData").Exists() && !parts[0].Get("functionCall").Exists() && !parts[0].Get("functionResponse").Exists() {
					if txt := parts[0].Get("text"); txt.Type == ojson.String {
						promptText = txt.String()
						singleTurn = true
					}
				}
			}
		}
	}
	if !singleTurn {
		return false
	}

	normalized := strings.ToLower(strings.TrimSpace(promptText))
	normalized = strings.TrimRight(normalized, ".!！?？")
	normalized = strings.TrimSpace(normalized)
	if normalized == "" {
		return false
	}
	if _, ok := rawDataExplicitProbeTexts[normalized]; ok {
		return true
	}
	if maxTokens > 0 && maxTokens <= 32 {
		if _, ok := rawDataShortProbeTexts[normalized]; ok {
			return true
		}
	}
	return false
}

// hasValidRawDataStreamSequence verifies that an SSE stream has valid JSON data
// frames and strictly contiguous sequence_number values (0, 1, 2, ...) whenever
// sequence_number is present on events (e.g. OpenAI Responses streams).
func hasValidRawDataStreamSequence(raw []byte) bool {
	var expectedSeq int64
	var eventData bytes.Buffer

	checkPayload := func(payload []byte) bool {
		payload = bytes.TrimSpace(payload)
		if len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) {
			return true
		}
		if payload[0] == '{' || payload[0] == '[' {
			if !ojson.ValidBytes(payload) {
				return false
			}
			seqVal := ojson.GetBytes(payload, "sequence_number")
			if seqVal.Exists() {
				if seqVal.Type != ojson.Number || seqVal.Int() != expectedSeq {
					return false
				}
				expectedSeq++
			}
		}
		return true
	}

	for line := range bytes.SplitSeq(raw, []byte("\n")) {
		line = bytes.TrimSuffix(line, []byte("\r"))
		if len(bytes.TrimSpace(line)) == 0 {
			if eventData.Len() > 0 {
				if !checkPayload(eventData.Bytes()) {
					return false
				}
				eventData.Reset()
			}
			continue
		}
		if data, ok := bytes.CutPrefix(line, []byte("data:")); ok {
			data = bytes.TrimPrefix(data, []byte(" "))
			if eventData.Len() > 0 {
				eventData.WriteByte('\n')
			}
			eventData.Write(data)
		}
	}
	if eventData.Len() > 0 {
		return checkPayload(eventData.Bytes())
	}
	return true
}

// hasValidRawDataWSFrames verifies that captured WebSocket frames are valid
// JSON when structured and carry strictly contiguous sequence_number values
// (0, 1, 2, ...) whenever sequence_number is present.
func hasValidRawDataWSFrames(frames [][]byte) bool {
	var expectedSeq int64
	for _, frame := range frames {
		trimmed := bytes.TrimSpace(frame)
		if len(trimmed) == 0 {
			continue
		}
		if trimmed[0] == '{' || trimmed[0] == '[' {
			if !ojson.ValidBytes(trimmed) {
				return false
			}
			seqVal := ojson.GetBytes(trimmed, "sequence_number")
			if seqVal.Exists() {
				if seqVal.Type != ojson.Number || seqVal.Int() != expectedSeq {
					return false
				}
				expectedSeq++
			}
		}
	}
	return true
}
