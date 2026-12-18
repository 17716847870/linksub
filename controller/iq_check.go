package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/MoeForge/moego/ojson"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

const (
	iqCheckPerChannelTimeout = 180 * time.Second
	iqCheckMaxConcurrency    = 3
	iqCheckMaxResponseBytes  = 2 << 20
	iqCheckCleanupInterval   = 30 * time.Minute
	iqCheckCleanupBatchSize  = 200
	iqCheckConfigCacheTTL    = 15 * time.Second
	iqCheckMaxErrorRunes     = 500
)

var iqCheckUnsupportedChannelTypes = []int{
	constant.ChannelTypeMidjourney,
	constant.ChannelTypeMidjourneyPlus,
	constant.ChannelTypeSunoAPI,
	constant.ChannelTypeKling,
	constant.ChannelTypeJimeng,
	constant.ChannelTypeDoubaoVideo,
	constant.ChannelTypeVidu,
	constant.ChannelTypeTaskPlugin,
}

var (
	iqCheckCleanupOnce    sync.Once
	iqCheckCleanupRunning atomic.Bool

	iqCheckConfigCacheMu sync.RWMutex
	iqCheckConfigCache   *model.IQCheckConfig
	iqCheckConfigCacheAt time.Time

	iqCheckInvokeChannel = invokeChannelForIQCheck
)

var (
	iqCheckCodeFencePattern = regexp.MustCompile("(?is)```([a-zA-Z0-9_-]*)\\s*\\r?\\n(.*?)```")
	iqCheckDoctypePattern   = regexp.MustCompile(`(?is)<!doctype\s+html[^>]*>.*?</html>`)
	iqCheckHTMLTagPattern   = regexp.MustCompile(`(?is)<html\b[^>]*>.*?</html>`)
	iqCheckSVGTagPattern    = regexp.MustCompile(`(?is)<svg\b[^>]*>.*?</svg>`)
	iqCheckMarkupHintRe     = regexp.MustCompile(`(?i)<(html|head|body|div|canvas|svg|style|script|section|main|header|article|table|h1|h2|p)\b`)
)

type iqCheckTaskPayload struct {
	Manual     bool  `json:"manual,omitempty"`
	ChannelIDs []int `json:"channel_ids,omitempty"`
}

type iqCheckTaskSummary struct {
	RunID     string `json:"run_id"`
	Tested    int    `json:"tested"`
	Succeeded int    `json:"succeeded"`
	Failed    int    `json:"failed"`
	Cleaned   int64  `json:"cleaned"`
}

type iqCheckActiveTaskView struct {
	TaskID    string                 `json:"task_id"`
	Status    model.SystemTaskStatus `json:"status"`
	Processed int                    `json:"processed"`
	Total     int                    `json:"total"`
	Progress  int                    `json:"progress"`
	CreatedAt int64                  `json:"created_at"`
	UpdatedAt int64                  `json:"updated_at"`
}

type iqCheckResultItemView struct {
	ID           int64  `json:"id"`
	RunID        string `json:"run_id"`
	ChannelID    int    `json:"channel_id"`
	ChannelName  string `json:"channel_name"`
	Model        string `json:"model"`
	Prompt       string `json:"prompt"`
	Status       string `json:"status"`
	HTMLContent  string `json:"html_content"`
	ErrorMessage string `json:"error_message,omitempty"`
	DurationMs   int64  `json:"duration_ms"`
	CreatedAt    int64  `json:"created_at"`
	ExpiresAt    int64  `json:"expires_at"`
}

type iqCheckChannelOptionView struct {
	ID        int      `json:"id"`
	Name      string   `json:"name"`
	Type      int      `json:"type"`
	Status    int      `json:"status"`
	TestModel string   `json:"test_model"`
	Models    []string `json:"models"`
	Group     string   `json:"group"`
}

type updateIQCheckConfigRequest struct {
	Enabled         bool                  `json:"enabled"`
	IntervalMinutes int                   `json:"interval_minutes"`
	Prompt          string                `json:"prompt"`
	Targets         []model.IQCheckTarget `json:"targets"`
}

type triggerIQCheckRequest struct {
	ChannelIDs []int `json:"channel_ids"`
}

func isIQCheckChannelSupported(channel *model.Channel) bool {
	return channel != nil && !slices.Contains(iqCheckUnsupportedChannelTypes, channel.Type)
}

func invalidateIQCheckConfigCache() {
	iqCheckConfigCacheMu.Lock()
	iqCheckConfigCache = nil
	iqCheckConfigCacheAt = time.Time{}
	iqCheckConfigCacheMu.Unlock()
}

func getCachedIQCheckConfig() (*model.IQCheckConfig, error) {
	iqCheckConfigCacheMu.RLock()
	if iqCheckConfigCache != nil && time.Since(iqCheckConfigCacheAt) < iqCheckConfigCacheTTL {
		copyCfg := *iqCheckConfigCache
		copyCfg.Targets = append([]model.IQCheckTarget(nil), iqCheckConfigCache.Targets...)
		iqCheckConfigCacheMu.RUnlock()
		return &copyCfg, nil
	}
	iqCheckConfigCacheMu.RUnlock()

	cfg, err := model.GetIQCheckConfig()
	if err != nil {
		return nil, err
	}
	iqCheckConfigCacheMu.Lock()
	copyCfg := *cfg
	copyCfg.Targets = append([]model.IQCheckTarget(nil), cfg.Targets...)
	iqCheckConfigCache = &copyCfg
	iqCheckConfigCacheAt = time.Now()
	iqCheckConfigCacheMu.Unlock()
	return cfg, nil
}

func StartIQCheckCleanupTask() {
	iqCheckCleanupOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), common.LogText("iq check expired results cleanup task started: retention=%dd, interval=%s", model.IQCheckRetentionDays, iqCheckCleanupInterval))
			ticker := time.NewTicker(iqCheckCleanupInterval)
			defer ticker.Stop()

			runIQCheckCleanupOnce()
			for range ticker.C {
				runIQCheckCleanupOnce()
			}
		})
	})
}

func runIQCheckCleanupOnce() {
	if !iqCheckCleanupRunning.CompareAndSwap(false, true) {
		return
	}
	defer iqCheckCleanupRunning.Store(false)

	deleted, err := CleanupExpiredIQCheckResults()
	if err != nil {
		logger.LogWarn(context.Background(), common.LogText("iq check expired results cleanup failed: %v", err))
		return
	}
	if deleted > 0 {
		logger.LogInfo(context.Background(), common.LogText("iq check expired results cleanup removed %d expired records", deleted))
	}
}

func CleanupExpiredIQCheckResults() (int64, error) {
	cutoff := model.IQCheckRetentionCutoff(common.GetTimestamp())
	var totalDeleted int64
	for {
		deleted, err := model.DeleteExpiredIQCheckResults(cutoff, iqCheckCleanupBatchSize)
		if err != nil {
			return totalDeleted, err
		}
		if deleted == 0 {
			break
		}
		totalDeleted += deleted
		if deleted < iqCheckCleanupBatchSize {
			break
		}
	}
	return totalDeleted, nil
}

func resolveIQCheckModel(channel *model.Channel, overrideModel string) string {
	if trimmed := strings.TrimSpace(overrideModel); trimmed != "" {
		return trimmed
	}
	if channel != nil {
		if channel.TestModel != nil && strings.TrimSpace(*channel.TestModel) != "" {
			return strings.TrimSpace(*channel.TestModel)
		}
		for _, m := range channel.GetModels() {
			if trimmed := strings.TrimSpace(m); trimmed != "" {
				return trimmed
			}
		}
	}
	return "gpt-4o-mini"
}

func buildIQCheckRequest(modelName, prompt string, channel *model.Channel) (string, types.RelayFormat, bool, dto.Request, error) {
	useResponses := (channel != nil && channel.Type == constant.ChannelTypeCodex) ||
		strings.Contains(strings.ToLower(modelName), "codex")
	if useResponses {
		isStream := channel != nil && channel.Type == constant.ChannelTypeCodex
		inputBytes, err := common.Marshal([]map[string]any{
			{
				"role":    "user",
				"content": prompt,
			},
		})
		if err != nil {
			return "", "", false, nil, err
		}
		return "/v1/responses", types.RelayFormatOpenAIResponses, isStream, &dto.OpenAIResponsesRequest{
			Model:  modelName,
			Input:  json.RawMessage(inputBytes),
			Stream: lo.ToPtr(isStream),
		}, nil
	}

	return "/v1/chat/completions", types.RelayFormatOpenAI, false, &dto.GeneralOpenAIRequest{
		Model:  modelName,
		Stream: lo.ToPtr(false),
		Messages: []dto.Message{
			{
				Role:    "user",
				Content: prompt,
			},
		},
	}, nil
}

func invokeChannelForIQCheck(ctx context.Context, channel *model.Channel, testUserID int, modelName string, prompt string) (string, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if !isIQCheckChannelSupported(channel) {
		channelTypeName := "unknown"
		if channel != nil {
			channelTypeName = constant.GetChannelTypeName(channel.Type)
		}
		return "", fmt.Errorf("%s channel is not supported for IQ check", channelTypeName)
	}

	reqCtx, cancel := context.WithTimeout(ctx, iqCheckPerChannelTimeout)
	defer cancel()

	requestPath, relayFormat, isStream, request, err := buildIQCheckRequest(modelName, prompt, channel)
	if err != nil {
		return "", err
	}

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequestWithContext(reqCtx, http.MethodPost, requestPath, nil)
	c.Request.Header.Set("Content-Type", "application/json")

	cache, err := model.GetUserCache(testUserID)
	if err != nil {
		return "", err
	}
	cache.WriteContext(c)
	c.Set("id", testUserID)
	c.Set("channel", channel.Type)
	c.Set("base_url", channel.GetBaseURL())
	group, _ := model.GetUserGroup(testUserID, false)
	c.Set("group", group)

	if setupErr := middleware.SetupContextForSelectedChannel(c, channel, modelName); setupErr != nil {
		return "", setupErr
	}

	info, err := relaycommon.GenRelayInfo(c, relayFormat, request, nil)
	if err != nil {
		return "", err
	}
	info.IsChannelTest = true
	info.InitChannelMeta(c)

	if err := helper.ModelMappedHelper(c, info, request); err != nil {
		return "", err
	}
	if err := helper.ApplyReasoningModelSuffix(c, info, request); err != nil {
		return "", err
	}
	request.SetModelName(info.UpstreamModelName)

	apiType, _ := common.ChannelType2APIType(channel.Type)
	adaptor := relay.GetAdaptor(apiType)
	if adaptor == nil {
		return "", fmt.Errorf("invalid api type: %d, adaptor is nil", apiType)
	}
	adaptor.Init(info)

	var convertedRequest any
	switch info.RelayMode {
	case relayconstant.RelayModeResponses:
		responseReq, ok := request.(*dto.OpenAIResponsesRequest)
		if !ok {
			return "", errors.New("invalid responses request type")
		}
		convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, *responseReq)
	default:
		chatReq, ok := request.(*dto.GeneralOpenAIRequest)
		if !ok {
			return "", errors.New("invalid chat request type")
		}
		convertedRequest, err = adaptor.ConvertOpenAIRequest(c, info, chatReq)
	}
	if err != nil {
		return "", err
	}

	jsonData, err := common.Marshal(convertedRequest)
	if err != nil {
		return "", err
	}

	if len(info.ParamOverride) > 0 {
		jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
		if err != nil {
			return "", err
		}
	}

	c.Request.Body = io.NopCloser(bytes.NewBuffer(jsonData))
	resp, err := adaptor.DoRequest(c, info, bytes.NewBuffer(jsonData))
	if err != nil {
		return "", err
	}

	var httpResp *http.Response
	if resp != nil {
		var ok bool
		httpResp, ok = resp.(*http.Response)
		if !ok {
			return "", fmt.Errorf("unexpected upstream response type: %T", resp)
		}
		if httpResp.StatusCode != http.StatusOK {
			relayErr := service.RelayErrorHandler(c.Request.Context(), httpResp, true)
			return "", relayErr
		}
	}

	if _, respErr := adaptor.DoResponse(c, httpResp, info); respErr != nil {
		return "", respErr
	}

	result := w.Result()
	defer func() { _ = result.Body.Close() }()
	respBody, err := io.ReadAll(io.LimitReader(result.Body, iqCheckMaxResponseBytes+1))
	if err != nil {
		return "", err
	}
	if len(respBody) > iqCheckMaxResponseBytes {
		return "", errors.New("upstream response exceeded maximum allowed size")
	}
	if bodyErr := detectErrorFromTestResponseBody(respBody); bodyErr != nil {
		return "", bodyErr
	}

	text := extractIQCheckText(respBody, isStream)
	if strings.TrimSpace(text) == "" {
		return "", errors.New("model returned an empty response")
	}

	htmlDoc, ok := extractIQCheckHTML(text)
	if !ok {
		return "", errors.New("model response did not contain valid HTML")
	}
	if len(htmlDoc) > model.IQCheckMaxHTMLBytes {
		return "", errors.New("generated HTML exceeded maximum allowed size")
	}
	return htmlDoc, nil
}

func extractIQCheckText(respBody []byte, isStream bool) string {
	trimmed := bytes.TrimSpace(respBody)
	if len(trimmed) == 0 {
		return ""
	}
	if isStream || bytes.HasPrefix(trimmed, []byte("data:")) || bytes.Contains(trimmed, []byte("\ndata:")) {
		if text := extractTextFromSSEBody(trimmed); text != "" {
			return text
		}
	}
	return extractTextFromJSONBody(trimmed)
}

func extractTextFromSSEBody(body []byte) string {
	var deltaBuilder strings.Builder
	var completedFallback string

	for line := range bytes.SplitSeq(body, []byte{'\n'}) {
		line = bytes.TrimSpace(line)
		if !bytes.HasPrefix(line, []byte("data:")) {
			continue
		}
		payload := bytes.TrimSpace(bytes.TrimPrefix(line, []byte("data:")))
		if len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) {
			continue
		}

		eventType := ojson.GetBytes(payload, "type").String()
		switch eventType {
		case "response.output_text.delta":
			deltaBuilder.WriteString(ojson.GetBytes(payload, "delta").String())
			continue
		case "response.completed":
			if resp := ojson.GetBytes(payload, "response"); resp.Exists() {
				if extracted := extractTextFromJSONBody([]byte(resp.Raw)); extracted != "" {
					completedFallback = extracted
				}
			}
			continue
		case "content_block_delta":
			deltaBuilder.WriteString(ojson.GetBytes(payload, "delta.text").String())
			continue
		}

		if delta := ojson.GetBytes(payload, "choices.0.delta.content"); delta.Exists() && delta.Type == ojson.String {
			deltaBuilder.WriteString(delta.String())
			continue
		}
		if parts := ojson.GetBytes(payload, "candidates.0.content.parts"); parts.Exists() && parts.IsArray() {
			parts.ForEach(func(_, value ojson.Result) bool {
				if value.Get("thought").Bool() {
					return true
				}
				deltaBuilder.WriteString(value.Get("text").String())
				return true
			})
		}
	}

	if text := strings.TrimSpace(deltaBuilder.String()); text != "" {
		return text
	}
	return strings.TrimSpace(completedFallback)
}

func extractTextFromJSONBody(body []byte) string {
	if len(body) == 0 || body[0] != '{' {
		return ""
	}

	// OpenAI Chat Completions
	if content := ojson.GetBytes(body, "choices.0.message.content"); content.Exists() {
		if content.Type == ojson.String {
			if text := strings.TrimSpace(content.String()); text != "" {
				return text
			}
		}
		if content.IsArray() {
			var sb strings.Builder
			content.ForEach(func(_, part ojson.Result) bool {
				partType := part.Get("type").String()
				if partType == "" || partType == "text" || partType == "output_text" {
					sb.WriteString(part.Get("text").String())
				}
				return true
			})
			if text := strings.TrimSpace(sb.String()); text != "" {
				return text
			}
		}
	}

	// OpenAI Responses API
	if outputText := ojson.GetBytes(body, "output_text"); outputText.Exists() && outputText.Type == ojson.String {
		if text := strings.TrimSpace(outputText.String()); text != "" {
			return text
		}
	}
	if output := ojson.GetBytes(body, "output"); output.Exists() && output.IsArray() {
		var sb strings.Builder
		output.ForEach(func(_, item ojson.Result) bool {
			contentArr := item.Get("content")
			if !contentArr.IsArray() {
				return true
			}
			contentArr.ForEach(func(_, part ojson.Result) bool {
				partType := part.Get("type").String()
				if partType == "output_text" || partType == "text" {
					sb.WriteString(part.Get("text").String())
				}
				return true
			})
			return true
		})
		if text := strings.TrimSpace(sb.String()); text != "" {
			return text
		}
	}

	// Anthropic Messages API
	if content := ojson.GetBytes(body, "content"); content.Exists() && content.IsArray() {
		var sb strings.Builder
		content.ForEach(func(_, part ojson.Result) bool {
			if part.Get("type").String() == "text" {
				sb.WriteString(part.Get("text").String())
			}
			return true
		})
		if text := strings.TrimSpace(sb.String()); text != "" {
			return text
		}
	}

	// Gemini GenerateContent API
	if parts := ojson.GetBytes(body, "candidates.0.content.parts"); parts.Exists() && parts.IsArray() {
		var sb strings.Builder
		parts.ForEach(func(_, part ojson.Result) bool {
			if part.Get("thought").Bool() {
				return true
			}
			sb.WriteString(part.Get("text").String())
			return true
		})
		if text := strings.TrimSpace(sb.String()); text != "" {
			return text
		}
	}

	return ""
}

func extractIQCheckHTML(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", false
	}

	// 1. Prefer fenced code blocks (```html / ```htm > ```svg > untagged/xml with HTML markup).
	bestPriority := 0
	bestBlock := ""
	for _, match := range iqCheckCodeFencePattern.FindAllStringSubmatch(trimmed, -1) {
		if len(match) < 3 {
			continue
		}
		lang := strings.ToLower(strings.TrimSpace(match[1]))
		body := strings.TrimSpace(match[2])
		if body == "" {
			continue
		}

		priority := 0
		switch lang {
		case "html", "htm":
			if iqCheckMarkupHintRe.MatchString(body) || strings.Contains(strings.ToLower(body), "<!doctype") {
				priority = 3
			}
		case "svg":
			if strings.Contains(strings.ToLower(body), "<svg") {
				priority = 2
			}
		case "", "xml":
			if iqCheckMarkupHintRe.MatchString(body) || strings.Contains(strings.ToLower(body), "<!doctype") {
				priority = 1
			}
		}

		if priority > bestPriority || (priority == bestPriority && priority > 0 && len(body) > len(bestBlock)) {
			bestPriority = priority
			bestBlock = body
		}
	}
	if bestBlock != "" {
		return wrapIQCheckHTMLDocument(bestBlock), true
	}

	// 2. Fallback to raw HTML / SVG document inside the response.
	if found := iqCheckDoctypePattern.FindString(trimmed); found != "" {
		return strings.TrimSpace(found), true
	}
	if found := iqCheckHTMLTagPattern.FindString(trimmed); found != "" {
		return strings.TrimSpace(found), true
	}
	if found := iqCheckSVGTagPattern.FindString(trimmed); found != "" {
		return wrapIQCheckHTMLDocument(strings.TrimSpace(found)), true
	}

	// 3. Partial HTML fragment (e.g., <style>...<div>...<script>...) without outer <html>.
	if iqCheckMarkupHintRe.MatchString(trimmed) {
		start := strings.IndexByte(trimmed, '<')
		end := strings.LastIndexByte(trimmed, '>')
		if start >= 0 && end > start {
			fragment := strings.TrimSpace(trimmed[start : end+1])
			if iqCheckMarkupHintRe.MatchString(fragment) {
				return wrapIQCheckHTMLDocument(fragment), true
			}
		}
	}

	return "", false
}

func wrapIQCheckHTMLDocument(fragment string) string {
	lower := strings.ToLower(fragment)
	if strings.Contains(lower, "<html") || strings.Contains(lower, "<!doctype") {
		return fragment
	}
	if strings.HasPrefix(lower, "<svg") && strings.Contains(lower, "</svg>") {
		return "<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<style>html,body{margin:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#ffffff;overflow:hidden;}svg{max-width:100%;max-height:100%;width:auto;height:auto;}</style>\n</head>\n<body>\n" + fragment + "\n</body>\n</html>"
	}
	return "<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n</head>\n<body>\n" + fragment + "\n</body>\n</html>"
}

func truncateErrorMessage(msg string) string {
	trimmed := strings.TrimSpace(msg)
	if utf8.RuneCountInString(trimmed) <= iqCheckMaxErrorRunes {
		return trimmed
	}
	runes := []rune(trimmed)
	return string(runes[:iqCheckMaxErrorRunes]) + "..."
}

func runIQCheckTask(ctx context.Context, payload iqCheckTaskPayload, report func(processed, total int)) (iqCheckTaskSummary, error) {
	if ctx == nil {
		ctx = context.Background()
	}

	cfg, err := model.GetIQCheckConfig()
	if err != nil {
		return iqCheckTaskSummary{}, err
	}
	prompt := strings.TrimSpace(cfg.Prompt)
	if prompt == "" {
		return iqCheckTaskSummary{}, errors.New("IQ check prompt is not configured")
	}

	targets := selectIQCheckTargets(cfg.Targets, payload.ChannelIDs)
	if len(targets) == 0 {
		return iqCheckTaskSummary{}, errors.New("no channels selected for IQ check")
	}

	testUserID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return iqCheckTaskSummary{}, err
	}

	runKey, err := common.GenerateRandomCharsKey(16)
	if err != nil {
		return iqCheckTaskSummary{}, err
	}
	runID := "iqrun_" + runKey

	summary := iqCheckTaskSummary{RunID: runID}
	total := len(targets)
	if report != nil {
		report(0, total)
	}

	workerCount := min(iqCheckMaxConcurrency, total)
	jobs := make(chan model.IQCheckTarget)
	outcomes := make(chan bool)

	var workers sync.WaitGroup
	for range workerCount {
		workers.Go(func() {
			for {
				select {
				case <-ctx.Done():
					return
				case target, ok := <-jobs:
					if !ok {
						return
					}
					if ctx.Err() != nil {
						return
					}
					succeeded := executeSingleIQCheckTarget(ctx, runID, testUserID, prompt, target)
					select {
					case outcomes <- succeeded:
					case <-ctx.Done():
						return
					}
				}
			}
		})
	}

	go func() {
		defer close(jobs)
		for _, target := range targets {
			select {
			case <-ctx.Done():
				return
			case jobs <- target:
			}
		}
	}()

	go func() {
		workers.Wait()
		close(outcomes)
	}()

	processed := 0
	for succeeded := range outcomes {
		summary.Tested++
		if succeeded {
			summary.Succeeded++
		} else {
			summary.Failed++
		}
		processed++
		if report != nil && ctx.Err() == nil {
			report(processed, total)
		}
	}

	if cleaned, cleanupErr := CleanupExpiredIQCheckResults(); cleanupErr == nil {
		summary.Cleaned = cleaned
	} else {
		logger.LogWarn(ctx, common.LogText("iq check post-run cleanup failed: %v", cleanupErr))
	}

	return summary, nil
}

func selectIQCheckTargets(configured []model.IQCheckTarget, filterChannelIDs []int) []model.IQCheckTarget {
	if len(filterChannelIDs) == 0 {
		return configured
	}
	byID := make(map[int]model.IQCheckTarget, len(configured))
	for _, target := range configured {
		byID[target.ChannelID] = target
	}
	seen := make(map[int]struct{}, len(filterChannelIDs))
	selected := make([]model.IQCheckTarget, 0, len(filterChannelIDs))
	for _, channelID := range filterChannelIDs {
		if channelID <= 0 {
			continue
		}
		if _, dup := seen[channelID]; dup {
			continue
		}
		seen[channelID] = struct{}{}
		if target, ok := byID[channelID]; ok {
			selected = append(selected, target)
		} else {
			selected = append(selected, model.IQCheckTarget{ChannelID: channelID})
		}
	}
	return selected
}

func executeSingleIQCheckTarget(ctx context.Context, runID string, testUserID int, prompt string, target model.IQCheckTarget) bool {
	start := time.Now()
	channel, err := model.GetChannelById(target.ChannelID, true)
	if err != nil || channel == nil {
		record := &model.IQCheckResult{
			RunID:        runID,
			ChannelID:    target.ChannelID,
			ChannelName:  fmt.Sprintf("#%d", target.ChannelID),
			Model:        strings.TrimSpace(target.Model),
			Prompt:       model.LongText(prompt),
			Status:       model.IQCheckStatusFailed,
			HTMLContent:  "",
			ErrorMessage: "Channel not found",
			DurationMs:   time.Since(start).Milliseconds(),
			CreatedAt:    common.GetTimestamp(),
		}
		if createErr := model.CreateIQCheckResult(record); createErr != nil {
			logger.LogWarn(ctx, common.LogText("failed to record missing channel iq check result: channel_id=%d err=%v", target.ChannelID, createErr))
		}
		return false
	}

	modelName := resolveIQCheckModel(channel, target.Model)
	htmlDoc, invokeErr := iqCheckInvokeChannel(ctx, channel, testUserID, modelName, prompt)
	durationMs := time.Since(start).Milliseconds()

	if ctx.Err() != nil {
		return false
	}

	record := &model.IQCheckResult{
		RunID:       runID,
		ChannelID:   channel.Id,
		ChannelName: channel.Name,
		Model:       modelName,
		Prompt:      model.LongText(prompt),
		DurationMs:  durationMs,
		CreatedAt:   common.GetTimestamp(),
	}
	if invokeErr != nil {
		record.Status = model.IQCheckStatusFailed
		record.ErrorMessage = truncateErrorMessage(invokeErr.Error())
		logger.LogWarn(ctx, common.LogText("iq check failed: channel_id=%d name=%s model=%s err=%v", channel.Id, channel.Name, modelName, invokeErr))
	} else {
		record.Status = model.IQCheckStatusSucceeded
		record.HTMLContent = model.LongText(htmlDoc)
	}

	if createErr := model.CreateIQCheckResult(record); createErr != nil {
		logger.LogWarn(ctx, common.LogText("failed to persist iq check result: channel_id=%d err=%v", channel.Id, createErr))
		return false
	}
	return invokeErr == nil
}

func buildActiveIQCheckTaskView() *iqCheckActiveTaskView {
	active, err := model.GetActiveSystemTask(model.SystemTaskTypeIQCheck)
	if err != nil || active == nil {
		return nil
	}
	var state struct {
		Processed int `json:"processed"`
		Total     int `json:"total"`
		Progress  int `json:"progress"`
	}
	_ = active.DecodeState(&state)
	return &iqCheckActiveTaskView{
		TaskID:    active.TaskID,
		Status:    active.Status,
		Processed: state.Processed,
		Total:     state.Total,
		Progress:  state.Progress,
		CreatedAt: active.CreatedAt,
		UpdatedAt: active.UpdatedAt,
	}
}

func GetIQCheckResults(c *gin.Context) {
	isAdmin := c.GetInt("role") >= common.RoleAdminUser
	hours, _ := strconv.Atoi(c.Query("hours"))
	channelID, _ := strconv.Atoi(c.Query("channel_id"))
	page, _ := strconv.Atoi(c.Query("p"))
	pageSize, _ := strconv.Atoi(c.Query("page_size"))
	keyword := strings.TrimSpace(c.Query("keyword"))
	includeFailed := false
	if isAdmin {
		includeFailed, _ = strconv.ParseBool(c.Query("include_failed"))
	}

	list, err := model.ListIQCheckResults(model.IQCheckResultQuery{
		Hours:         hours,
		ChannelID:     channelID,
		Keyword:       keyword,
		IncludeFailed: includeFailed,
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	cfg, err := getCachedIQCheckConfig()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	items := make([]iqCheckResultItemView, 0, len(list.Items))
	for _, item := range list.Items {
		view := iqCheckResultItemView{
			ID:          item.ID,
			RunID:       item.RunID,
			ChannelID:   item.ChannelID,
			ChannelName: item.ChannelName,
			Model:       item.Model,
			Prompt:      string(item.Prompt),
			Status:      item.Status,
			HTMLContent: string(item.HTMLContent),
			DurationMs:  item.DurationMs,
			CreatedAt:   item.CreatedAt,
			ExpiresAt:   item.CreatedAt + model.IQCheckRetentionSeconds,
		}
		if isAdmin {
			view.ErrorMessage = item.ErrorMessage
		}
		items = append(items, view)
	}

	resolvedPage := max(page, 1)
	resolvedPageSize := pageSize
	if resolvedPageSize <= 0 {
		resolvedPageSize = 24
	}
	resolvedPageSize = min(resolvedPageSize, 60)

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":          items,
			"total":          list.Total,
			"page":           resolvedPage,
			"page_size":      resolvedPageSize,
			"window_hours":   list.WindowHours,
			"retention_days": model.IQCheckRetentionDays,
			"channels":       list.AvailableChannels,
			"summary": gin.H{
				"enabled":          cfg.Enabled,
				"interval_minutes": cfg.IntervalMinutes,
				"target_count":     len(cfg.Targets),
				"prompt":           cfg.Prompt,
				"last_run_at":      list.LatestCreatedAt,
				"active_task":      buildActiveIQCheckTaskView(),
			},
		},
	})
}

func GetIQCheckConfig(c *gin.Context) {
	cfg, err := model.GetIQCheckConfig()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	channels, err := model.ListChannelsForIQCheck()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	options := make([]iqCheckChannelOptionView, 0, len(channels))
	for _, ch := range channels {
		if !isIQCheckChannelSupported(ch) {
			continue
		}
		testModel := ""
		if ch.TestModel != nil {
			testModel = strings.TrimSpace(*ch.TestModel)
		}
		models := ch.GetModels()
		if models == nil {
			models = []string{}
		}
		options = append(options, iqCheckChannelOptionView{
			ID:        ch.Id,
			Name:      ch.Name,
			Type:      ch.Type,
			Status:    ch.Status,
			TestModel: testModel,
			Models:    models,
			Group:     ch.Group,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"config":             cfg,
			"active_task":        buildActiveIQCheckTaskView(),
			"available_channels": options,
			"retention_days":     model.IQCheckRetentionDays,
		},
	})
}

func UpdateIQCheckConfig(c *gin.Context) {
	var req updateIQCheckConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}

	if req.IntervalMinutes < model.IQCheckMinIntervalMinutes || req.IntervalMinutes > model.IQCheckMaxIntervalMinutes {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Check interval must be between 10 and 10080 minutes"))
		return
	}

	prompt := strings.TrimSpace(req.Prompt)
	if utf8.RuneCountInString(prompt) > model.IQCheckMaxPromptRunes {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("IQ check prompt is too long"))
		return
	}

	targets := model.NormalizeIQCheckTargets(req.Targets)
	if len(targets) > model.IQCheckMaxTargets {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Too many channels selected for IQ check"))
		return
	}

	if req.Enabled {
		if prompt == "" {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Prompt is required when scheduled IQ check is enabled"))
			return
		}
		if len(targets) == 0 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("At least one channel must be selected when scheduled IQ check is enabled"))
			return
		}
	}

	for _, target := range targets {
		ch, err := model.GetChannelById(target.ChannelID, false)
		if err != nil || ch == nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Selected channel does not exist"))
			return
		}
		if !isIQCheckChannelSupported(ch) {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Selected channel type is not supported for IQ check"))
			return
		}
	}

	saved, err := model.SaveIQCheckConfig(&model.IQCheckConfig{
		Enabled:         req.Enabled,
		IntervalMinutes: req.IntervalMinutes,
		Prompt:          prompt,
		Targets:         targets,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	invalidateIQCheckConfigCache()

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    saved,
	})
}

func TriggerIQCheckRun(c *gin.Context) {
	var req triggerIQCheckRequest
	if c.Request != nil && c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
			common.ApiError(c, err)
			return
		}
	}

	cfg, err := model.GetIQCheckConfig()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if strings.TrimSpace(cfg.Prompt) == "" {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Please configure an IQ check prompt first"))
		return
	}

	targets := selectIQCheckTargets(cfg.Targets, req.ChannelIDs)
	if len(targets) == 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Please select at least one channel first"))
		return
	}
	for _, target := range targets {
		ch, chErr := model.GetChannelById(target.ChannelID, false)
		if chErr != nil || ch == nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Selected channel does not exist"))
			return
		}
		if !isIQCheckChannelSupported(ch) {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Selected channel type is not supported for IQ check"))
			return
		}
	}

	task, created, err := service.EnqueueSystemTask(model.SystemTaskTypeIQCheck, iqCheckTaskPayload{
		Manual:     true,
		ChannelIDs: req.ChannelIDs,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !created {
		msg := common.NewMessage("An IQ check task is already running or queued")
		common.ApiErrorStatus(c, http.StatusConflict, msg, gin.H{"data": gin.H{
			"task_id": task.TaskID,
			"status":  task.Status,
			"type":    task.Type,
		}})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"task_id": task.TaskID,
			"status":  task.Status,
		},
	})
}

func DeleteIQCheckResult(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid IQ check result ID"))
		return
	}

	deleted, err := model.DeleteIQCheckResult(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !deleted {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("IQ check result not found"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}
