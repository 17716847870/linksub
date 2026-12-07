package controller

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/service"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

const (
	studioVideoCacheSubdir          = "videos"
	studioVideoCacheMaxBytes        = 150 << 20 // 150 MiB per video
	studioVideoCacheDownloadTimeout = 2 * time.Minute
	studioVideoCacheTempMaxAge      = 10 * time.Minute
	studioVideoWarmConcurrency      = 3
)

var (
	errStudioVideoCacheSkipped = errors.New("studio video cache skipped")
	studioVideoCacheGroup      singleflight.Group
	studioVideoWarmSem         = make(chan struct{}, studioVideoWarmConcurrency)
	studioVideoCacheExtensions = []struct {
		ext         string
		contentType string
	}{
		{ext: ".mp4", contentType: "video/mp4"},
		{ext: ".webm", contentType: "video/webm"},
		{ext: ".mov", contentType: "video/quicktime"},
		{ext: ".ogv", contentType: "video/ogg"},
	}
)

type studioCachedVideoEntry struct {
	path        string
	contentType string
	cacheKey    string
}

func studioVideoCacheDir() string {
	return filepath.Join(studioMediaDir(), studioVideoCacheSubdir)
}

func studioVideoTaskHash(taskID string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(taskID)))
	return hex.EncodeToString(sum[:8])
}

func studioVideoCacheKey(taskID, artifactKey string) string {
	keySum := sha256.Sum256([]byte(strings.TrimSpace(artifactKey)))
	return studioVideoTaskHash(taskID) + "_" + hex.EncodeToString(keySum[:4])
}

func studioVideoExtAndType(rawContentType string, sniff []byte) (string, string) {
	mediaType := ""
	if trimmed := strings.TrimSpace(rawContentType); trimmed != "" {
		if parsed, _, err := mime.ParseMediaType(trimmed); err == nil {
			mediaType = strings.ToLower(strings.TrimSpace(parsed))
		}
	}
	if (mediaType == "" || mediaType == "application/octet-stream") && len(sniff) > 0 {
		mediaType = strings.ToLower(http.DetectContentType(sniff))
	}
	switch mediaType {
	case "video/webm":
		return ".webm", "video/webm"
	case "video/quicktime":
		return ".mov", "video/quicktime"
	case "video/ogg", "application/ogg":
		return ".ogv", "video/ogg"
	default:
		return ".mp4", "video/mp4"
	}
}

func findStudioCachedVideo(taskID, artifactKey string) (studioCachedVideoEntry, bool) {
	cacheKey := studioVideoCacheKey(taskID, artifactKey)
	dir := studioVideoCacheDir()
	retention := time.Duration(model.StudioRetentionSeconds) * time.Second
	for _, candidate := range studioVideoCacheExtensions {
		fullPath := filepath.Join(dir, cacheKey+candidate.ext)
		info, err := os.Stat(fullPath)
		if err != nil || info.IsDir() || info.Size() <= 0 {
			continue
		}
		if time.Since(info.ModTime()) >= retention {
			_ = os.Remove(fullPath)
			continue
		}
		return studioCachedVideoEntry{
			path:        fullPath,
			contentType: candidate.contentType,
			cacheKey:    cacheKey,
		}, true
	}
	return studioCachedVideoEntry{}, false
}

func removeStudioCachedTaskVideos(taskID string) {
	trimmed := strings.TrimSpace(taskID)
	if trimmed == "" {
		return
	}
	prefix := studioVideoTaskHash(trimmed) + "_"
	dir := studioVideoCacheDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		if strings.HasPrefix(entry.Name(), prefix) {
			_ = os.Remove(filepath.Join(dir, entry.Name()))
		}
	}
}

func cleanupExpiredStudioVideoCacheFiles(cutoff time.Time) {
	dir := studioVideoCacheDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	staleTempCutoff := time.Now().Add(-studioVideoCacheTempMaxAge)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, infoErr := entry.Info()
		if infoErr != nil {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".tmp-video-") {
			if !info.ModTime().After(staleTempCutoff) {
				_ = os.Remove(filepath.Join(dir, name))
			}
			continue
		}
		if !info.ModTime().After(cutoff) {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func serveCachedStudioTaskVideo(c *gin.Context, task *model.Task, artifactKey string) {
	if service.GetTaskArtifactStore().Enabled() {
		serveTaskArtifactContent(c, task, artifactKey)
		return
	}
	entry, err := ensureStudioTaskVideoCached(c.Request.Context(), task, artifactKey)
	if err != nil {
		if errors.Is(err, context.Canceled) && c.Request.Context().Err() != nil {
			return
		}
		serveTaskArtifactContent(c, task, artifactKey)
		return
	}
	file, openErr := os.Open(entry.path)
	if openErr != nil {
		serveTaskArtifactContent(c, task, artifactKey)
		return
	}
	defer file.Close()

	info, statErr := file.Stat()
	if statErr != nil || info.IsDir() || info.Size() <= 0 {
		serveTaskArtifactContent(c, task, artifactKey)
		return
	}

	c.Header("Content-Type", entry.contentType)
	c.Header("ETag", fmt.Sprintf("\"%s-%d\"", entry.cacheKey, info.Size()))
	c.Header("Cache-Control", "private, no-cache")
	c.Header("Content-Security-Policy", "sandbox; default-src 'none'")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Content-Type-Options", "nosniff")
	http.ServeContent(c.Writer, c.Request, filepath.Base(entry.path), info.ModTime(), file)
}

func warmStudioTaskVideoCacheAsync(task *model.Task, artifactKey string) {
	if task == nil || task.Status != model.TaskStatusSuccess || !task.ResultRetrievable() || strings.TrimSpace(artifactKey) == "" {
		return
	}
	if service.GetTaskArtifactStore().Enabled() {
		return
	}
	if task.ChannelId <= 0 {
		resultURL := strings.TrimSpace(task.GetResultURL())
		if !strings.HasPrefix(resultURL, "data:") && !strings.HasPrefix(resultURL, "http://") && !strings.HasPrefix(resultURL, "https://") {
			return
		}
	}
	if _, ok := findStudioCachedVideo(task.TaskID, artifactKey); ok {
		return
	}
	select {
	case studioVideoWarmSem <- struct{}{}:
	default:
		return
	}
	taskCopy := *task
	gopool.Go(func() {
		defer func() { <-studioVideoWarmSem }()
		_, _ = ensureStudioTaskVideoCached(context.Background(), &taskCopy, artifactKey)
	})
}

func ensureStudioTaskVideoCached(reqCtx context.Context, task *model.Task, artifactKey string) (studioCachedVideoEntry, error) {
	if task == nil || !taskArtifactKeyPattern.MatchString(artifactKey) || !task.ResultRetrievable() || task.Status != model.TaskStatusSuccess {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if entry, ok := findStudioCachedVideo(task.TaskID, artifactKey); ok {
		return entry, nil
	}

	cacheKey := studioVideoCacheKey(task.TaskID, artifactKey)
	ch := studioVideoCacheGroup.DoChan(cacheKey, func() (any, error) {
		if entry, ok := findStudioCachedVideo(task.TaskID, artifactKey); ok {
			return entry, nil
		}
		downloadCtx, cancel := context.WithTimeout(context.Background(), studioVideoCacheDownloadTimeout)
		defer cancel()
		return downloadStudioTaskVideoToCache(downloadCtx, task, artifactKey, cacheKey)
	})

	select {
	case <-reqCtx.Done():
		return studioCachedVideoEntry{}, reqCtx.Err()
	case res := <-ch:
		if res.Err != nil {
			return studioCachedVideoEntry{}, res.Err
		}
		entry, ok := res.Val.(studioCachedVideoEntry)
		if !ok {
			return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
		}
		return entry, nil
	}
}

func buildStudioVideoUpstreamDescriptor(ctx context.Context, task *model.Task, artifactKey string) (*relaychannel.TaskContentRequest, error) {
	if !taskHasPluginExecution(task) {
		if artifactKey != "video" || !legacyVideoAvailable(task) {
			return nil, errStudioVideoCacheSkipped
		}
		return &relaychannel.TaskContentRequest{
			URL:            task.GetResultURL(),
			Method:         http.MethodGet,
			Credentialless: true,
		}, nil
	}

	artifacts, err := projectTaskArtifacts(task)
	if err != nil {
		return nil, err
	}
	found := false
	for _, artifact := range artifacts {
		if artifact.Key == artifactKey {
			found = true
			break
		}
	}
	if !found {
		return nil, errStudioVideoCacheSkipped
	}

	adaptor, err := initTaskArtifactAdaptor(task)
	if err != nil {
		return nil, err
	}
	provider, ok := adaptor.(relaychannel.TaskContentRequestProvider)
	if !ok {
		return nil, errStudioVideoCacheSkipped
	}
	descriptor, err := provider.BuildContentRequest(ctx, task, artifactKey, relaychannel.TaskArtifactClientRequest{
		Method: http.MethodGet,
	})
	if err != nil || descriptor == nil {
		return nil, errStudioVideoCacheSkipped
	}
	return descriptor, nil
}

func downloadStudioTaskVideoToCache(ctx context.Context, task *model.Task, artifactKey, cacheKey string) (studioCachedVideoEntry, error) {
	descriptor, err := buildStudioVideoUpstreamDescriptor(ctx, task, artifactKey)
	if err != nil || descriptor == nil {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if len(descriptor.ContentPath) > 0 {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}

	rawURL := strings.TrimSpace(descriptor.URL)
	if rawURL == "" {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if strings.HasPrefix(rawURL, "data:") {
		return saveStudioDataURLVideoToCache(rawURL, cacheKey)
	}
	if len(rawURL) > 64<<10 {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}

	parsedURL, err := url.Parse(rawURL)
	if err != nil || parsedURL == nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") ||
		parsedURL.Host == "" || parsedURL.User != nil || parsedURL.Fragment != "" {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if isTaskMediaFallbackLoop(rawURL, task.TaskID) {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}

	method := strings.ToUpper(strings.TrimSpace(descriptor.Method))
	if method == "" {
		method = http.MethodGet
	}
	if method != http.MethodGet && method != http.MethodPost {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if len(descriptor.Body) > 1<<20 {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if descriptor.Credentialless && (method != http.MethodGet || descriptor.Body != nil || len(descriptor.Headers) != 0) {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}

	var proxy string
	client := service.GetSSRFProtectedHTTPClient()
	if task.ChannelId > 0 {
		channel, chErr := model.CacheGetChannel(task.ChannelId)
		if chErr != nil {
			return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
		}
		setting := channel.GetSetting()
		proxy = strings.TrimSpace(setting.Proxy)
		if proxy != "" {
			client, err = service.GetHttpClientWithProxySettings(proxy, setting)
			if err != nil {
				return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
			}
		}
	}
	if err := validateTaskMediaURL(rawURL, proxy); err != nil {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if client == nil {
		client = http.DefaultClient
	}

	req, err := http.NewRequestWithContext(ctx, method, parsedURL.String(), bytes.NewReader(descriptor.Body))
	if err != nil {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if err := applyTaskMediaRequestHeaders(req.Header, descriptor.Headers); err != nil {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}

	client = taskMediaRedirectClient(client, proxy, nil, nil, descriptor.Credentialless)
	clientWithoutBodyTimeout := *client
	clientWithoutBodyTimeout.Timeout = 0
	resp, err := doTaskMediaRequest(&clientWithoutBodyTimeout, req, taskMediaResponseHeaderTimeout)
	if err != nil {
		logger.LogWarn(ctx, fmt.Sprintf("studio video cache fetch failed for task %s: %v", task.TaskID, err))
		return studioCachedVideoEntry{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK || resp.ContentLength > studioVideoCacheMaxBytes {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}

	return writeStudioVideoCacheStream(resp.Body, resp.Header.Get("Content-Type"), resp.ContentLength, cacheKey)
}

func saveStudioDataURLVideoToCache(rawURL, cacheKey string) (studioCachedVideoEntry, error) {
	if len(rawURL) > taskMediaDataURLMaxEncodedBytes {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	header, payload, ok := strings.Cut(rawURL, ",")
	if !ok || !strings.HasPrefix(header, "data:") || !strings.Contains(header, ";base64") {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	mimeType := strings.TrimSuffix(strings.TrimPrefix(header, "data:"), ";base64")
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(payload))
	if err != nil {
		decoded, err = base64.RawStdEncoding.DecodeString(strings.TrimSpace(payload))
		if err != nil {
			return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
		}
	}
	return writeStudioVideoCacheStream(bytes.NewReader(decoded), mimeType, int64(len(decoded)), cacheKey)
}

func writeStudioVideoCacheStream(body io.Reader, rawContentType string, expectedLen int64, cacheKey string) (studioCachedVideoEntry, error) {
	dir := studioVideoCacheDir()
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return studioCachedVideoEntry{}, err
	}
	tmpFile, err := os.CreateTemp(dir, ".tmp-video-*")
	if err != nil {
		return studioCachedVideoEntry{}, err
	}
	tmpPath := tmpFile.Name()
	committed := false
	defer func() {
		if !committed {
			_ = tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	var sniff [512]byte
	sniffN, sniffErr := io.ReadFull(body, sniff[:])
	if sniffErr != nil && !errors.Is(sniffErr, io.EOF) && !errors.Is(sniffErr, io.ErrUnexpectedEOF) {
		return studioCachedVideoEntry{}, sniffErr
	}
	if sniffN == 0 {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if _, err := tmpFile.Write(sniff[:sniffN]); err != nil {
		return studioCachedVideoEntry{}, err
	}

	remainingLimit := int64(studioVideoCacheMaxBytes) - int64(sniffN) + 1
	copied, copyErr := io.Copy(tmpFile, io.LimitReader(body, remainingLimit))
	if copyErr != nil {
		return studioCachedVideoEntry{}, copyErr
	}
	totalWritten := int64(sniffN) + copied
	if totalWritten <= 0 || totalWritten > studioVideoCacheMaxBytes {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if expectedLen > 0 && totalWritten != expectedLen {
		return studioCachedVideoEntry{}, errStudioVideoCacheSkipped
	}
	if err := tmpFile.Close(); err != nil {
		return studioCachedVideoEntry{}, err
	}
	_ = os.Chmod(tmpPath, 0o640)

	ext, contentType := studioVideoExtAndType(rawContentType, sniff[:sniffN])
	finalPath := filepath.Join(dir, cacheKey+ext)
	if err := os.Rename(tmpPath, finalPath); err != nil {
		return studioCachedVideoEntry{}, err
	}
	committed = true
	return studioCachedVideoEntry{
		path:        finalPath,
		contentType: contentType,
		cacheKey:    cacheKey,
	}, nil
}
