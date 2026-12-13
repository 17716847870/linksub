package service

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
)

const (
	chatRecordMaxRawResponseBytes = 512 * 1024
	chatRecordMaxRequestBytes     = 256 * 1024
	chatRecordMaxResponseBytes    = 256 * 1024
	chatRecordMaxReasoningBytes   = 128 * 1024
)

var chatRecordBase64DataURLPattern = regexp.MustCompile(`data:[a-zA-Z0-9.+/-]+;base64,[A-Za-z0-9+/=\r\n]{64,}`)

// ChatRecordMessage is the normalized message representation stored inside the encrypted payload.
type ChatRecordMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// ChatRecordDecryptedPayload is the JSON plaintext encrypted with the vault's ECDH P-256 public key.
// Never stored in plaintext in the database.
type ChatRecordDecryptedPayload struct {
	Messages         []ChatRecordMessage `json:"messages"`
	ResponseContent  string              `json:"response_content"`
	ReasoningContent string              `json:"reasoning_content"`
	RequestPreview   string              `json:"request_preview"`
	ResponsePreview  string              `json:"response_preview"`
	MessageCount     int                 `json:"message_count"`
	HasReasoning     bool                `json:"has_reasoning"`
}

// ChatRecordCaptureSession tracks a single relay or Playground request for a monitored user.
type ChatRecordCaptureSession struct {
	userID        int
	source        string
	format        string
	requestPath   string
	requestJSON   []byte
	requestTrunc  bool
	origWriter    gin.ResponseWriter
	teeWriter     *chatRecordTeeWriter
	attachedToCtx *gin.Context
}

type chatRecordTeeWriter struct {
	gin.ResponseWriter
	buf       bytes.Buffer
	maxBytes  int
	truncated bool
	status    int
}

func (w *chatRecordTeeWriter) ResetBuffer() {
	w.buf.Reset()
	w.truncated = false
	w.status = 0
}

func (w *chatRecordTeeWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *chatRecordTeeWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	w.appendCaptured(p)
	return w.ResponseWriter.Write(p)
}

func (w *chatRecordTeeWriter) WriteString(s string) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	w.appendCaptured([]byte(s))
	return w.ResponseWriter.WriteString(s)
}

func (w *chatRecordTeeWriter) appendCaptured(p []byte) {
	if len(p) == 0 || w.truncated {
		return
	}
	remaining := w.maxBytes - w.buf.Len()
	if remaining <= 0 {
		w.truncated = true
		return
	}
	if len(p) > remaining {
		_, _ = w.buf.Write(p[:remaining])
		w.truncated = true
		return
	}
	_, _ = w.buf.Write(p)
}

func ResolveChatRecordFormat(relayFormat types.RelayFormat, requestPath string) (string, bool) {
	lowerPath := strings.ToLower(strings.TrimSpace(requestPath))
	switch relayFormat {
	case types.RelayFormatOpenAI:
		if strings.Contains(lowerPath, "/moderations") {
			return "", false
		}
		return model.ChatRecordFormatOpenAIChat, true
	case types.RelayFormatOpenAIResponses:
		return model.ChatRecordFormatOpenAIResponses, true
	case types.RelayFormatClaude:
		return model.ChatRecordFormatClaude, true
	case types.RelayFormatGemini:
		if strings.Contains(lowerPath, "embed") {
			return "", false
		}
		return model.ChatRecordFormatGemini, true
	default:
		return "", false
	}
}

// StartChatRecordCapture starts capturing a chat relay request when the user is enabled.
// Returns nil with zero allocation overhead when the user is not monitored or the route is non-chat.
func StartChatRecordCapture(c *gin.Context, relayFormat types.RelayFormat) *ChatRecordCaptureSession {
	if c == nil || c.Request == nil {
		return nil
	}
	userID := c.GetInt("id")
	if !model.IsChatRecordEnabledForUser(userID) {
		return nil
	}
	// Fail closed: never store plaintext conversations when the E2EE vault key is not configured.
	if model.GetCachedChatRecordVault() == nil {
		return nil
	}
	requestPath := c.Request.URL.Path
	format, ok := ResolveChatRecordFormat(relayFormat, requestPath)
	if !ok {
		return nil
	}

	source := model.ChatRecordSourceAPI
	if strings.HasPrefix(requestPath, "/pg/") {
		source = model.ChatRecordSourcePlayground
	}

	var reqBytes []byte
	var reqTrunc bool
	if bodyStorage, err := common.GetBodyStorage(c); err == nil && bodyStorage != nil {
		limited := io.LimitReader(bodyStorage, chatRecordMaxRequestBytes*2+1)
		raw, readErr := io.ReadAll(limited)
		if readErr == nil {
			if len(raw) > chatRecordMaxRequestBytes*2 {
				raw = raw[:chatRecordMaxRequestBytes*2]
				reqTrunc = true
			}
			reqBytes = raw
		}
		_, _ = bodyStorage.Seek(0, io.SeekStart)
	}

	tee := &chatRecordTeeWriter{
		ResponseWriter: c.Writer,
		maxBytes:       chatRecordMaxRawResponseBytes,
	}
	orig := c.Writer
	c.Writer = tee

	return &ChatRecordCaptureSession{
		userID:        userID,
		source:        source,
		format:        format,
		requestPath:   requestPath,
		requestJSON:   reqBytes,
		requestTrunc:  reqTrunc,
		origWriter:    orig,
		teeWriter:     tee,
		attachedToCtx: c,
	}
}

// ResetAttempt clears any partial output from a failed upstream attempt before retry.
func (s *ChatRecordCaptureSession) ResetAttempt() {
	if s == nil || s.teeWriter == nil {
		return
	}
	s.teeWriter.ResetBuffer()
}

// Finish restores the original writer and saves the captured conversation on success.
func (s *ChatRecordCaptureSession) Finish(c *gin.Context, relayInfo *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if s == nil {
		return
	}
	if s.attachedToCtx != nil && s.origWriter != nil {
		s.attachedToCtx.Writer = s.origWriter
	}
	if apiErr != nil || s.teeWriter == nil {
		return
	}

	rawResp := maybeGunzip(s.teeWriter.buf.Bytes())
	isStream := relayInfo != nil && relayInfo.IsStream
	if !isStream && c != nil {
		ct := strings.ToLower(c.Writer.Header().Get("Content-Type"))
		if strings.Contains(ct, "text/event-stream") {
			isStream = true
		}
	}

	messages, msgTrunc := ParseChatRecordRequestMessages(s.format, s.requestJSON)
	respText, reasoningText, promptTokens, completionTokens, respTrunc := ParseChatRecordResponse(s.format, isStream, rawResp)

	if len(messages) == 0 && strings.TrimSpace(respText) == "" && strings.TrimSpace(reasoningText) == "" {
		return
	}

	if promptTokens == 0 && relayInfo != nil && relayInfo.GetEstimatePromptTokens() > 0 {
		promptTokens = relayInfo.GetEstimatePromptTokens()
	}
	if completionTokens == 0 && relayInfo != nil && relayInfo.PerformanceOutputTokens > 0 {
		completionTokens = int(relayInfo.PerformanceOutputTokens)
	}

	vault := model.GetCachedChatRecordVault()
	if vault == nil {
		return
	}

	messagesJSONBytes, err := common.Marshal(messages)
	if err != nil {
		messagesJSONBytes = []byte("[]")
	}
	_, mTrunc2 := truncateUTF8(string(messagesJSONBytes), chatRecordMaxRequestBytes)
	storedMessages := messages
	if mTrunc2 {
		trimmedJSON := marshalTruncatedMessages(messages, chatRecordMaxRequestBytes)
		var parsed []ChatRecordMessage
		if unmarshalErr := common.Unmarshal([]byte(trimmedJSON), &parsed); unmarshalErr == nil {
			storedMessages = parsed
		}
	}
	if storedMessages == nil {
		storedMessages = []ChatRecordMessage{}
	}
	respText, rTrunc2 := truncateUTF8(sanitizeChatRecordText(respText), chatRecordMaxResponseBytes)
	reasoningText, reTrunc2 := truncateUTF8(sanitizeChatRecordText(reasoningText), chatRecordMaxReasoningBytes)

	statusCode := s.teeWriter.status
	if statusCode == 0 {
		statusCode = http.StatusOK
	}

	username := ""
	tokenID := 0
	tokenName := ""
	channelID := 0
	modelName := ""
	requestID := ""
	if c != nil {
		username = c.GetString("username")
		tokenID = c.GetInt("token_id")
		tokenName = c.GetString("token_name")
		channelID = c.GetInt("channel_id")
		modelName = c.GetString("original_model")
		requestID = c.GetString(common.RequestIdKey)
		if username == "" {
			if userCache, cacheErr := model.GetUserCache(s.userID); cacheErr == nil && userCache != nil {
				username = userCache.Username
			}
		}
		if modelName == "" {
			modelName = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
		}
	}
	if relayInfo != nil {
		if modelName == "" {
			modelName = relayInfo.OriginModelName
		}
		if channelID == 0 {
			channelID = relayInfo.ChannelId
		}
		if tokenID == 0 {
			tokenID = relayInfo.TokenId
		}
	}

	reqPreview := ""
	for i := len(storedMessages) - 1; i >= 0; i-- {
		if storedMessages[i].Role == "user" && strings.TrimSpace(storedMessages[i].Content) != "" {
			reqPreview = chatRecordPreviewText(storedMessages[i].Content, 160)
			break
		}
	}
	if reqPreview == "" && len(storedMessages) > 0 {
		reqPreview = chatRecordPreviewText(storedMessages[len(storedMessages)-1].Content, 160)
	}

	decryptedPayload := ChatRecordDecryptedPayload{
		Messages:         storedMessages,
		ResponseContent:  respText,
		ReasoningContent: reasoningText,
		RequestPreview:   reqPreview,
		ResponsePreview:  chatRecordPreviewText(respText, 160),
		MessageCount:     len(storedMessages),
		HasReasoning:     strings.TrimSpace(reasoningText) != "",
	}
	plaintextBytes, err := common.Marshal(decryptedPayload)
	if err != nil {
		common.SysError("failed to marshal chat record payload: " + err.Error())
		return
	}

	record := &model.ChatRecord{
		UserId:           s.userID,
		Username:         username,
		TokenId:          tokenID,
		TokenName:        tokenName,
		ChannelId:        channelID,
		ModelName:        modelName,
		Source:           s.source,
		Format:           s.format,
		RequestPath:      s.requestPath,
		RequestId:        requestID,
		IsStream:         isStream,
		StatusCode:       statusCode,
		PromptTokens:     promptTokens,
		CompletionTokens: completionTokens,
		KeyFingerprint:   vault.Fingerprint,
		Truncated:        s.requestTrunc || s.teeWriter.truncated || msgTrunc || respTrunc || mTrunc2 || rTrunc2 || reTrunc2,
		CreatedAt:        common.GetTimestamp(),
	}

	encryptedEnvelope, err := EncryptChatRecordPayload(vault, record, plaintextBytes)
	if err != nil {
		common.SysError("failed to encrypt chat record: " + err.Error())
		return
	}
	record.EncryptedPayload = model.LongText(encryptedEnvelope)

	if err := model.CreateChatRecord(record); err != nil {
		common.SysError("failed to save chat record: " + err.Error())
	}
}

func chatRecordPreviewText(text string, maxRunes int) string {
	collapsed := strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(collapsed) <= maxRunes {
		return collapsed
	}
	runes := []rune(collapsed)
	return string(runes[:maxRunes]) + "..."
}

func maybeGunzip(data []byte) []byte {
	if len(data) < 2 || data[0] != 0x1f || data[1] != 0x8b {
		return data
	}
	reader, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return data
	}
	defer reader.Close()
	decompressed, err := io.ReadAll(io.LimitReader(reader, chatRecordMaxRawResponseBytes*2))
	if err != nil || len(decompressed) == 0 {
		return data
	}
	return decompressed
}

func sanitizeChatRecordText(s string) string {
	if strings.Contains(s, ";base64,") {
		s = chatRecordBase64DataURLPattern.ReplaceAllString(s, "[base64 data omitted]")
	}
	return s
}

func truncateUTF8(s string, maxBytes int) (string, bool) {
	if maxBytes <= 0 || len(s) <= maxBytes {
		return s, false
	}
	end := maxBytes
	for end > 0 && !utf8.RuneStart(s[end]) {
		end--
	}
	return s[:end], true
}

func marshalTruncatedMessages(messages []ChatRecordMessage, maxBytes int) string {
	if len(messages) == 0 {
		return "[]"
	}
	perMsgBudget := max(maxBytes/max(len(messages), 1)-64, 128)
	trimmed := make([]ChatRecordMessage, 0, len(messages))
	used := 2
	for _, msg := range messages {
		content, _ := truncateUTF8(msg.Content, perMsgBudget)
		entry := ChatRecordMessage{Role: msg.Role, Content: content}
		encoded, err := common.Marshal(entry)
		if err != nil {
			continue
		}
		if used+len(encoded)+1 > maxBytes {
			break
		}
		trimmed = append(trimmed, entry)
		used += len(encoded) + 1
	}
	out, err := common.Marshal(trimmed)
	if err != nil {
		return "[]"
	}
	return string(out)
}

// ParseChatRecordRequestMessages normalizes incoming chat request JSON across OpenAI, Responses, Claude, and Gemini.
func ParseChatRecordRequestMessages(format string, body []byte) ([]ChatRecordMessage, bool) {
	if len(bytes.TrimSpace(body)) == 0 {
		return nil, false
	}
	var root map[string]any
	if err := common.Unmarshal(body, &root); err != nil {
		return nil, false
	}

	var messages []ChatRecordMessage
	switch format {
	case model.ChatRecordFormatOpenAIChat:
		if rawMsgs, ok := root["messages"].([]any); ok {
			for _, item := range rawMsgs {
				obj, ok := item.(map[string]any)
				if !ok {
					continue
				}
				role := stringField(obj["role"])
				if role == "" {
					role = "user"
				}
				content := extractOpenAIContent(obj["content"])
				if toolSummary := summarizeToolCalls(obj["tool_calls"]); toolSummary != "" {
					content = joinNonEmpty(content, toolSummary, "\n")
				}
				if content != "" {
					messages = append(messages, ChatRecordMessage{Role: role, Content: sanitizeChatRecordText(content)})
				}
			}
		} else if promptText := extractOpenAIContent(root["prompt"]); promptText != "" {
			messages = append(messages, ChatRecordMessage{Role: "user", Content: sanitizeChatRecordText(promptText)})
		}

	case model.ChatRecordFormatOpenAIResponses:
		if instructions := strings.TrimSpace(stringField(root["instructions"])); instructions != "" {
			messages = append(messages, ChatRecordMessage{Role: "system", Content: sanitizeChatRecordText(instructions)})
		}
		switch input := root["input"].(type) {
		case string:
			if strings.TrimSpace(input) != "" {
				messages = append(messages, ChatRecordMessage{Role: "user", Content: sanitizeChatRecordText(input)})
			}
		case []any:
			for _, item := range input {
				if text, ok := item.(string); ok {
					if strings.TrimSpace(text) != "" {
						messages = append(messages, ChatRecordMessage{Role: "user", Content: sanitizeChatRecordText(text)})
					}
					continue
				}
				obj, ok := item.(map[string]any)
				if !ok {
					continue
				}
				itemType := stringField(obj["type"])
				switch itemType {
				case "function_call":
					name := stringField(obj["name"])
					args := stringField(obj["arguments"])
					messages = append(messages, ChatRecordMessage{
						Role:    "assistant",
						Content: sanitizeChatRecordText(fmt.Sprintf("[tool_call: %s(%s)]", name, args)),
					})
				case "function_call_output":
					output := extractOpenAIContent(obj["output"])
					if output != "" {
						messages = append(messages, ChatRecordMessage{Role: "tool", Content: sanitizeChatRecordText(output)})
					}
				default:
					role := stringField(obj["role"])
					if role == "" {
						role = "user"
					}
					content := extractOpenAIContent(obj["content"])
					if content == "" {
						content = stringField(obj["text"])
					}
					if content != "" {
						messages = append(messages, ChatRecordMessage{Role: role, Content: sanitizeChatRecordText(content)})
					}
				}
			}
		}

	case model.ChatRecordFormatClaude:
		if sysText := extractClaudeContent(root["system"]); sysText != "" {
			messages = append(messages, ChatRecordMessage{Role: "system", Content: sanitizeChatRecordText(sysText)})
		}
		if rawMsgs, ok := root["messages"].([]any); ok {
			for _, item := range rawMsgs {
				obj, ok := item.(map[string]any)
				if !ok {
					continue
				}
				role := stringField(obj["role"])
				if role == "" {
					role = "user"
				}
				content := extractClaudeContent(obj["content"])
				if content != "" {
					messages = append(messages, ChatRecordMessage{Role: role, Content: sanitizeChatRecordText(content)})
				}
			}
		}

	case model.ChatRecordFormatGemini:
		sysObj := root["systemInstruction"]
		if sysObj == nil {
			sysObj = root["system_instruction"]
		}
		if sysMap, ok := sysObj.(map[string]any); ok {
			if text, _ := extractGeminiParts(sysMap["parts"]); text != "" {
				messages = append(messages, ChatRecordMessage{Role: "system", Content: sanitizeChatRecordText(text)})
			}
		}
		if contents, ok := root["contents"].([]any); ok {
			for _, item := range contents {
				obj, ok := item.(map[string]any)
				if !ok {
					continue
				}
				role := stringField(obj["role"])
				switch role {
				case "", "user":
					role = "user"
				case "model":
					role = "assistant"
				}
				text, _ := extractGeminiParts(obj["parts"])
				if text != "" {
					messages = append(messages, ChatRecordMessage{Role: role, Content: sanitizeChatRecordText(text)})
				}
			}
		}
	}

	return messages, false
}

// ParseChatRecordResponse extracts assistant text, reasoning text, and token usage from captured client output.
func ParseChatRecordResponse(format string, isStream bool, raw []byte) (string, string, int, int, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return "", "", 0, 0, false
	}
	if !isStream && (bytes.HasPrefix(trimmed, []byte("data:")) || bytes.HasPrefix(trimmed, []byte("event:"))) {
		isStream = true
	}

	switch format {
	case model.ChatRecordFormatOpenAIChat:
		if isStream {
			return parseOpenAIChatStream(trimmed)
		}
		return parseOpenAIChatJSON(trimmed)
	case model.ChatRecordFormatOpenAIResponses:
		if isStream {
			return parseOpenAIResponsesStream(trimmed)
		}
		return parseOpenAIResponsesJSON(trimmed)
	case model.ChatRecordFormatClaude:
		if isStream {
			return parseClaudeStream(trimmed)
		}
		return parseClaudeJSON(trimmed)
	case model.ChatRecordFormatGemini:
		if isStream {
			return parseGeminiStream(trimmed)
		}
		return parseGeminiJSON(trimmed)
	default:
		return "", "", 0, 0, false
	}
}

func parseOpenAIChatJSON(raw []byte) (string, string, int, int, bool) {
	var root map[string]any
	if err := common.Unmarshal(raw, &root); err != nil {
		return "", "", 0, 0, false
	}
	promptTokens, completionTokens := extractUsageCounts(root["usage"], "prompt_tokens", "completion_tokens")
	choices, ok := root["choices"].([]any)
	if !ok || len(choices) == 0 {
		return "", "", promptTokens, completionTokens, false
	}
	first, ok := choices[0].(map[string]any)
	if !ok {
		return "", "", promptTokens, completionTokens, false
	}
	if msg, ok := first["message"].(map[string]any); ok {
		content := extractOpenAIContent(msg["content"])
		if toolSummary := summarizeToolCalls(msg["tool_calls"]); toolSummary != "" {
			content = joinNonEmpty(content, toolSummary, "\n")
		}
		reasoning := stringField(msg["reasoning_content"])
		if reasoning == "" {
			reasoning = stringField(msg["reasoning"])
		}
		return content, reasoning, promptTokens, completionTokens, false
	}
	return stringField(first["text"]), "", promptTokens, completionTokens, false
}

func parseOpenAIChatStream(raw []byte) (string, string, int, int, bool) {
	var contentBuf, reasoningBuf strings.Builder
	var promptTokens, completionTokens int
	toolNames := make(map[int]string)
	toolArgs := make(map[int]*strings.Builder)
	var toolOrder []int

	for _, payload := range iterSSEDataPayloads(raw) {
		if payload == "[DONE]" {
			continue
		}
		var chunk map[string]any
		if err := common.Unmarshal([]byte(payload), &chunk); err != nil {
			continue
		}
		if p, c := extractUsageCounts(chunk["usage"], "prompt_tokens", "completion_tokens"); p > 0 || c > 0 {
			promptTokens, completionTokens = p, c
		}
		choices, ok := chunk["choices"].([]any)
		if !ok || len(choices) == 0 {
			continue
		}
		first, ok := choices[0].(map[string]any)
		if !ok {
			continue
		}
		if delta, ok := first["delta"].(map[string]any); ok {
			if text := extractOpenAIContent(delta["content"]); text != "" {
				contentBuf.WriteString(text)
			}
			if r := stringField(delta["reasoning_content"]); r != "" {
				reasoningBuf.WriteString(r)
			} else if r := stringField(delta["reasoning"]); r != "" {
				reasoningBuf.WriteString(r)
			}
			if rawCalls, ok := delta["tool_calls"].([]any); ok {
				for _, item := range rawCalls {
					call, ok := item.(map[string]any)
					if !ok {
						continue
					}
					idx := intField(call["index"])
					if _, exists := toolArgs[idx]; !exists {
						toolArgs[idx] = &strings.Builder{}
						toolOrder = append(toolOrder, idx)
					}
					if fn, ok := call["function"].(map[string]any); ok {
						if name := stringField(fn["name"]); name != "" {
							toolNames[idx] += name
						}
						if args := stringField(fn["arguments"]); args != "" {
							toolArgs[idx].WriteString(args)
						}
					}
				}
			}
		} else if text := stringField(first["text"]); text != "" {
			contentBuf.WriteString(text)
		}
	}

	content := contentBuf.String()
	if len(toolOrder) > 0 {
		var parts []string
		for _, idx := range toolOrder {
			parts = append(parts, fmt.Sprintf("[tool_call: %s(%s)]", toolNames[idx], toolArgs[idx].String()))
		}
		content = joinNonEmpty(content, strings.Join(parts, "\n"), "\n")
	}
	return content, reasoningBuf.String(), promptTokens, completionTokens, false
}

func parseOpenAIResponsesJSON(raw []byte) (string, string, int, int, bool) {
	var root map[string]any
	if err := common.Unmarshal(raw, &root); err != nil {
		return "", "", 0, 0, false
	}
	content, reasoning, promptTokens, completionTokens := extractResponsesObject(root)
	return content, reasoning, promptTokens, completionTokens, false
}

func extractResponsesObject(obj map[string]any) (string, string, int, int) {
	promptTokens, completionTokens := extractUsageCounts(obj["usage"], "input_tokens", "output_tokens")
	var contentParts, reasoningParts []string

	if outputs, ok := obj["output"].([]any); ok {
		for _, item := range outputs {
			entry, ok := item.(map[string]any)
			if !ok {
				continue
			}
			switch stringField(entry["type"]) {
			case "reasoning":
				if summary, ok := entry["summary"].([]any); ok {
					for _, s := range summary {
						if sm, ok := s.(map[string]any); ok {
							if txt := stringField(sm["text"]); txt != "" {
								reasoningParts = append(reasoningParts, txt)
							}
						}
					}
				}
				if txt := extractOpenAIContent(entry["content"]); txt != "" {
					reasoningParts = append(reasoningParts, txt)
				}
			case "function_call":
				name := stringField(entry["name"])
				args := stringField(entry["arguments"])
				contentParts = append(contentParts, fmt.Sprintf("[tool_call: %s(%s)]", name, args))
			default:
				if txt := extractOpenAIContent(entry["content"]); txt != "" {
					contentParts = append(contentParts, txt)
				} else if txt := stringField(entry["text"]); txt != "" {
					contentParts = append(contentParts, txt)
				}
			}
		}
	}
	if len(contentParts) == 0 {
		if text := stringField(obj["output_text"]); text != "" {
			contentParts = append(contentParts, text)
		}
	}
	return strings.Join(contentParts, "\n"), strings.Join(reasoningParts, "\n"), promptTokens, completionTokens
}

func parseOpenAIResponsesStream(raw []byte) (string, string, int, int, bool) {
	var contentBuf, reasoningBuf strings.Builder
	var promptTokens, completionTokens int
	var fallbackContent, fallbackReasoning string

	for _, payload := range iterSSEDataPayloads(raw) {
		if payload == "[DONE]" {
			continue
		}
		var evt map[string]any
		if err := common.Unmarshal([]byte(payload), &evt); err != nil {
			continue
		}
		evtType := stringField(evt["type"])
		switch evtType {
		case "response.output_text.delta":
			if delta := stringField(evt["delta"]); delta != "" {
				contentBuf.WriteString(delta)
			}
		case "response.reasoning_summary_text.delta", "response.reasoning_text.delta":
			if delta := stringField(evt["delta"]); delta != "" {
				reasoningBuf.WriteString(delta)
			}
		case "response.completed", "response.incomplete", "response.done":
			if respObj, ok := evt["response"].(map[string]any); ok {
				fc, fr, pt, ct := extractResponsesObject(respObj)
				if fc != "" {
					fallbackContent = fc
				}
				if fr != "" {
					fallbackReasoning = fr
				}
				if pt > 0 || ct > 0 {
					promptTokens, completionTokens = pt, ct
				}
			}
		}
	}

	content := contentBuf.String()
	if content == "" {
		content = fallbackContent
	}
	reasoning := reasoningBuf.String()
	if reasoning == "" {
		reasoning = fallbackReasoning
	}
	return content, reasoning, promptTokens, completionTokens, false
}

func parseClaudeJSON(raw []byte) (string, string, int, int, bool) {
	var root map[string]any
	if err := common.Unmarshal(raw, &root); err != nil {
		return "", "", 0, 0, false
	}
	promptTokens, completionTokens := extractUsageCounts(root["usage"], "input_tokens", "output_tokens")
	var contentParts, reasoningParts []string
	if blocks, ok := root["content"].([]any); ok {
		for _, item := range blocks {
			block, ok := item.(map[string]any)
			if !ok {
				continue
			}
			switch stringField(block["type"]) {
			case "thinking":
				if txt := stringField(block["thinking"]); txt != "" {
					reasoningParts = append(reasoningParts, txt)
				}
			case "text":
				if txt := stringField(block["text"]); txt != "" {
					contentParts = append(contentParts, txt)
				}
			case "tool_use":
				name := stringField(block["name"])
				inputBytes, _ := common.Marshal(block["input"])
				contentParts = append(contentParts, fmt.Sprintf("[tool_call: %s(%s)]", name, string(inputBytes)))
			}
		}
	}
	return strings.Join(contentParts, "\n"), strings.Join(reasoningParts, "\n"), promptTokens, completionTokens, false
}

func parseClaudeStream(raw []byte) (string, string, int, int, bool) {
	var contentBuf, reasoningBuf strings.Builder
	var promptTokens, completionTokens int

	for _, payload := range iterSSEDataPayloads(raw) {
		if payload == "[DONE]" {
			continue
		}
		var evt map[string]any
		if err := common.Unmarshal([]byte(payload), &evt); err != nil {
			continue
		}
		switch stringField(evt["type"]) {
		case "message_start":
			if msg, ok := evt["message"].(map[string]any); ok {
				p, c := extractUsageCounts(msg["usage"], "input_tokens", "output_tokens")
				if p > 0 {
					promptTokens = p
				}
				if c > 0 {
					completionTokens = c
				}
			}
		case "message_delta":
			p, c := extractUsageCounts(evt["usage"], "input_tokens", "output_tokens")
			if p > 0 {
				promptTokens = p
			}
			if c > 0 {
				completionTokens = c
			}
		case "content_block_delta":
			if delta, ok := evt["delta"].(map[string]any); ok {
				switch stringField(delta["type"]) {
				case "text_delta":
					contentBuf.WriteString(stringField(delta["text"]))
				case "thinking_delta":
					reasoningBuf.WriteString(stringField(delta["thinking"]))
				}
			}
		}
	}
	return contentBuf.String(), reasoningBuf.String(), promptTokens, completionTokens, false
}

func parseGeminiJSON(raw []byte) (string, string, int, int, bool) {
	// Gemini stream endpoints can also return a JSON array of response chunks.
	if bytes.HasPrefix(raw, []byte("[")) {
		var chunks []map[string]any
		if err := common.Unmarshal(raw, &chunks); err != nil {
			return "", "", 0, 0, false
		}
		var contentBuf, reasoningBuf strings.Builder
		var promptTokens, completionTokens int
		for _, chunk := range chunks {
			c, r, pt, ct := extractGeminiChunk(chunk)
			contentBuf.WriteString(c)
			reasoningBuf.WriteString(r)
			if pt > 0 {
				promptTokens = pt
			}
			if ct > 0 {
				completionTokens = ct
			}
		}
		return contentBuf.String(), reasoningBuf.String(), promptTokens, completionTokens, false
	}

	var root map[string]any
	if err := common.Unmarshal(raw, &root); err != nil {
		return "", "", 0, 0, false
	}
	c, r, pt, ct := extractGeminiChunk(root)
	return c, r, pt, ct, false
}

func parseGeminiStream(raw []byte) (string, string, int, int, bool) {
	if bytes.HasPrefix(raw, []byte("[")) {
		return parseGeminiJSON(raw)
	}
	var contentBuf, reasoningBuf strings.Builder
	var promptTokens, completionTokens int
	for _, payload := range iterSSEDataPayloads(raw) {
		if payload == "[DONE]" {
			continue
		}
		var chunk map[string]any
		if err := common.Unmarshal([]byte(payload), &chunk); err != nil {
			continue
		}
		c, r, pt, ct := extractGeminiChunk(chunk)
		contentBuf.WriteString(c)
		reasoningBuf.WriteString(r)
		if pt > 0 {
			promptTokens = pt
		}
		if ct > 0 {
			completionTokens = ct
		}
	}
	return contentBuf.String(), reasoningBuf.String(), promptTokens, completionTokens, false
}

func extractGeminiChunk(chunk map[string]any) (string, string, int, int) {
	promptTokens, completionTokens := extractUsageCounts(chunk["usageMetadata"], "promptTokenCount", "candidatesTokenCount")
	candidates, ok := chunk["candidates"].([]any)
	if !ok || len(candidates) == 0 {
		return "", "", promptTokens, completionTokens
	}
	first, ok := candidates[0].(map[string]any)
	if !ok {
		return "", "", promptTokens, completionTokens
	}
	contentObj, ok := first["content"].(map[string]any)
	if !ok {
		return "", "", promptTokens, completionTokens
	}
	text, reasoning := extractGeminiParts(contentObj["parts"])
	return text, reasoning, promptTokens, completionTokens
}

func iterSSEDataPayloads(raw []byte) []string {
	var payloads []string
	var current bytes.Buffer
	flush := func() {
		if current.Len() == 0 {
			return
		}
		payloads = append(payloads, strings.TrimSpace(current.String()))
		current.Reset()
	}
	for line := range bytes.SplitSeq(raw, []byte("\n")) {
		line = bytes.TrimRight(line, "\r")
		if len(bytes.TrimSpace(line)) == 0 {
			flush()
			continue
		}
		if after, ok := bytes.CutPrefix(line, []byte("data:")); ok {
			if current.Len() > 0 {
				current.WriteByte('\n')
			}
			current.Write(bytes.TrimSpace(after))
		}
	}
	flush()
	return payloads
}

func extractOpenAIContent(value any) string {
	switch v := value.(type) {
	case string:
		return v
	case []any:
		var parts []string
		for _, item := range v {
			if str, ok := item.(string); ok {
				if str != "" {
					parts = append(parts, str)
				}
				continue
			}
			obj, ok := item.(map[string]any)
			if !ok {
				continue
			}
			partType := stringField(obj["type"])
			switch partType {
			case "text", "input_text", "output_text":
				if txt := stringField(obj["text"]); txt != "" {
					parts = append(parts, txt)
				}
			case "refusal":
				if txt := stringField(obj["refusal"]); txt != "" {
					parts = append(parts, txt)
				}
			case "image_url", "input_image":
				parts = append(parts, "[image]")
			case "input_audio", "audio":
				parts = append(parts, "[audio]")
			case "file", "input_file":
				parts = append(parts, "[file]")
			default:
				if txt := stringField(obj["text"]); txt != "" {
					parts = append(parts, txt)
				}
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

func extractClaudeContent(value any) string {
	switch v := value.(type) {
	case string:
		return v
	case []any:
		var parts []string
		for _, item := range v {
			obj, ok := item.(map[string]any)
			if !ok {
				continue
			}
			switch stringField(obj["type"]) {
			case "text":
				if txt := stringField(obj["text"]); txt != "" {
					parts = append(parts, txt)
				}
			case "thinking":
				if txt := stringField(obj["thinking"]); txt != "" {
					parts = append(parts, "[thinking] "+txt)
				}
			case "image":
				parts = append(parts, "[image]")
			case "document":
				parts = append(parts, "[document]")
			case "tool_use":
				name := stringField(obj["name"])
				inputBytes, _ := common.Marshal(obj["input"])
				parts = append(parts, fmt.Sprintf("[tool_call: %s(%s)]", name, string(inputBytes)))
			case "tool_result":
				resText := extractClaudeContent(obj["content"])
				if resText != "" {
					parts = append(parts, "[tool_result] "+resText)
				}
			default:
				if txt := stringField(obj["text"]); txt != "" {
					parts = append(parts, txt)
				}
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

func extractGeminiParts(value any) (string, string) {
	parts, ok := value.([]any)
	if !ok {
		return "", ""
	}
	var textParts, reasoningParts []string
	for _, item := range parts {
		obj, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if txt := stringField(obj["text"]); txt != "" {
			if thought, _ := obj["thought"].(bool); thought {
				reasoningParts = append(reasoningParts, txt)
			} else {
				textParts = append(textParts, txt)
			}
			continue
		}
		if obj["inlineData"] != nil || obj["inline_data"] != nil {
			textParts = append(textParts, "[media]")
			continue
		}
		if obj["fileData"] != nil || obj["file_data"] != nil {
			textParts = append(textParts, "[file]")
			continue
		}
		if fc, ok := obj["functionCall"].(map[string]any); ok {
			name := stringField(fc["name"])
			argsBytes, _ := common.Marshal(fc["args"])
			textParts = append(textParts, fmt.Sprintf("[tool_call: %s(%s)]", name, string(argsBytes)))
		}
	}
	return strings.Join(textParts, ""), strings.Join(reasoningParts, "")
}

func summarizeToolCalls(value any) string {
	calls, ok := value.([]any)
	if !ok || len(calls) == 0 {
		return ""
	}
	var parts []string
	for _, item := range calls {
		call, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if fn, ok := call["function"].(map[string]any); ok {
			name := stringField(fn["name"])
			args := stringField(fn["arguments"])
			parts = append(parts, fmt.Sprintf("[tool_call: %s(%s)]", name, args))
		}
	}
	return strings.Join(parts, "\n")
}

func extractUsageCounts(usage any, promptKey string, completionKey string) (int, int) {
	obj, ok := usage.(map[string]any)
	if !ok {
		return 0, 0
	}
	return intField(obj[promptKey]), intField(obj[completionKey])
}

func stringField(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func intField(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case int64:
		return int(n)
	default:
		return 0
	}
}

func joinNonEmpty(a, b, sep string) string {
	if a == "" {
		return b
	}
	if b == "" {
		return a
	}
	return a + sep + b
}
