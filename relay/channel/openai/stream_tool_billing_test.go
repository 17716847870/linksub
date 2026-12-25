package openai

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestObserveStreamChoicesDedupesFunctionCallNames(t *testing.T) {
	info := &relaycommon.RelayInfo{StreamStatus: relaycommon.NewStreamStatus()}
	seen := make(map[string]struct{})
	var names []string

	chunks := []string{
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"q\":"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"x\"}"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"c2","type":"function","function":{"name":"get_time","arguments":""}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"{}"}}]}}]}`,
	}
	for _, chunk := range chunks {
		observeStreamChoices(info, chunk, seen, &names)
	}

	require.Len(t, names, 2)
	assert.Equal(t, []string{"get_weather", "get_time"}, names)
	assert.Empty(t, info.StreamStatus.ResponseOutcome(), "tool call deltas carry no finish reason")

	observeStreamChoices(info, `{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}`, seen, &names)
	assert.Equal(t, "completed", info.StreamStatus.ResponseOutcome())
	assert.False(t, info.PerformanceBusinessRejection)

	filtered := &relaycommon.RelayInfo{StreamStatus: relaycommon.NewStreamStatus()}
	observeStreamChoices(filtered, `{"choices":[{"index":0,"delta":{},"finish_reason":"content_filter"}]}`, map[string]struct{}{}, &names)
	assert.True(t, filtered.PerformanceBusinessRejection)
}

type flushNotifyRecorder struct {
	*httptest.ResponseRecorder
	flushed chan struct{}
	once    sync.Once
}

func (r *flushNotifyRecorder) Flush() {
	r.ResponseRecorder.Flush()
	r.once.Do(func() { close(r.flushed) })
}

func TestOaiStreamHandlerErrorsAndPreOutputBuffering(t *testing.T) {
	gin.SetMode(gin.TestMode)
	oldTimeout, oldRetries := constant.StreamingTimeout, common.RetryTimes
	constant.StreamingTimeout = 30
	common.RetryTimes = 2
	t.Cleanup(func() {
		constant.StreamingTimeout = oldTimeout
		common.RetryTimes = oldRetries
	})

	tests := []struct {
		name           string
		sse            string
		wantErr        bool
		wantErrCode    types.ErrorCode
		wantWritten    bool
		wantSuccessful bool
		wantFailed     bool
		wantContain    []string
	}{
		{
			name: "in-stream error after role chunk stays unwritten for retry or refund",
			sse: "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n" +
				"data: {\"error\":{\"message\":\"Upstream request failed\",\"type\":\"server_error\"}}\n\n",
			wantErr:        true,
			wantWritten:    false,
			wantSuccessful: false,
			wantFailed:     true,
		},
		{
			name: "premature bare eof with only role and whitespace returns empty error",
			sse: "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n" +
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\" \"}}]}\n\n",
			wantErr:        true,
			wantErrCode:    types.ErrorCodeEmptyResponse,
			wantWritten:    false,
			wantSuccessful: false,
			wantFailed:     true,
		},
		{
			name: "in-stream error after real content settles delivered output and marks failed",
			sse: "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n" +
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello\"}}]}\n\n" +
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\" world\"}}]}\n\n" +
				"data: {\"error\":{\"message\":\"upstream crashed\",\"type\":\"server_error\"}}\n\n",
			wantErr:        false,
			wantWritten:    true,
			wantSuccessful: false,
			wantFailed:     true,
			wantContain:    []string{`"role":"assistant"`, `"content":"Hello"`, "upstream crashed"},
		},
		{
			name: "premature bare eof after real content marks incomplete and preserves text",
			sse: "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n" +
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello\"}}]}\n\n",
			wantErr:        false,
			wantWritten:    true,
			wantSuccessful: false,
			wantFailed:     false,
			wantContain:    []string{`"role":"assistant"`, `"content":"Hello"`},
		},
		{
			name: "normal stream flushes buffered role chunk together with content",
			sse: "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n" +
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hi\"},\"finish_reason\":\"stop\"}]}\n\n" +
				"data: [DONE]\n\n",
			wantErr:        false,
			wantWritten:    true,
			wantSuccessful: true,
			wantFailed:     false,
			wantContain:    []string{`"role":"assistant"`, `"content":"Hi"`, "[DONE]"},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

			info := &relaycommon.RelayInfo{
				OriginModelName: "gpt-6.3-astra",
				RelayMode:       relayconstant.RelayModeChatCompletions,
				RelayFormat:     types.RelayFormatOpenAI,
				IsStream:        true,
				DisablePing:     true,
				StartTime:       time.Now(),
				ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
			}
			info.SetEstimatePromptTokens(100)

			resp := &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": {"text/event-stream"}},
				Body:       io.NopCloser(strings.NewReader(tc.sse)),
			}

			usage, apiErr := OaiStreamHandler(c, info, resp)
			if tc.wantErr {
				require.NotNil(t, apiErr)
				assert.Nil(t, usage)
				if tc.wantErrCode != "" {
					assert.Equal(t, tc.wantErrCode, apiErr.GetErrorCode())
				}
			} else {
				require.Nil(t, apiErr)
				require.NotNil(t, usage)
			}
			assert.Equal(t, tc.wantWritten, c.Writer.Written())
			assert.Equal(t, tc.wantSuccessful, info.StreamStatus.IsSuccessful())
			assert.Equal(t, tc.wantFailed, info.StreamStatus.ResponseFailed())
			for _, want := range tc.wantContain {
				assert.Contains(t, rec.Body.String(), want)
			}
		})
	}

	t.Run("non-retryable attempt skips multi-frame pre-output buffering", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now(),
			RetryIndex:      common.RetryTimes,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)

		sse := "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n" +
			"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\" \"}}]}\n\n"
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(sse)),
		}

		usage, apiErr := OaiStreamHandler(c, info, resp)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.True(t, c.Writer.Written())
		assert.Contains(t, rec.Body.String(), `"role":"assistant"`)
		assert.True(t, info.StreamStatus.ResponseFailed())
	})

	t.Run("buffered chat frames flush automatically when retry budget expires", func(t *testing.T) {
		rec := &flushNotifyRecorder{ResponseRecorder: httptest.NewRecorder(), flushed: make(chan struct{})}
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now().Add(-(service.PreOutputStreamRetryBudget - 30*time.Millisecond)),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)

		pr, pw := io.Pipe()
		writerErr := make(chan error, 1)
		go func() {
			if _, err := io.WriteString(pw, "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n"); err != nil {
				writerErr <- err
				_ = pw.Close()
				return
			}
			select {
			case <-rec.flushed:
			case <-time.After(2 * time.Second):
				writerErr <- io.ErrShortWrite
				_ = pw.Close()
				return
			}
			_, err := io.WriteString(pw,
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello\"},\"finish_reason\":\"stop\"}]}\n\n"+
					"data: [DONE]\n\n")
			writerErr <- err
			_ = pw.Close()
		}()

		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       pr,
		}
		usage, apiErr := OaiStreamHandler(c, info, resp)
		require.NoError(t, <-writerErr)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.True(t, info.StreamStatus.IsSuccessful())
		assert.Equal(t, 1, strings.Count(rec.Body.String(), `"role":"assistant"`))
		assert.Contains(t, rec.Body.String(), `"content":"Hello"`)
	})

	t.Run("zero-output stream error after auto-flush writes error event and bills prompt conservatively", func(t *testing.T) {
		rec := &flushNotifyRecorder{ResponseRecorder: httptest.NewRecorder(), flushed: make(chan struct{})}
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now().Add(-(service.PreOutputStreamRetryBudget - 30*time.Millisecond)),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(120000)

		pr, pw := io.Pipe()
		writerErr := make(chan error, 1)
		go func() {
			if _, err := io.WriteString(pw,
				"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n"+
					"data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\" \"}}]}\n\n"); err != nil {
				writerErr <- err
				_ = pw.Close()
				return
			}
			select {
			case <-rec.flushed:
			case <-time.After(2 * time.Second):
				writerErr <- io.ErrShortWrite
				_ = pw.Close()
				return
			}
			_, err := io.WriteString(pw, "data: {\"error\":{\"message\":\"Upstream request failed\",\"type\":\"server_error\"}}\n\n")
			writerErr <- err
			_ = pw.Close()
		}()

		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       pr,
		}
		usage, apiErr := OaiStreamHandler(c, info, resp)
		require.NoError(t, <-writerErr)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 120000, usage.PromptTokens)
		assert.GreaterOrEqual(t, usage.TotalTokens, 120000)
		assert.True(t, info.StreamStatus.ResponseFailed())
		assert.Contains(t, rec.Body.String(), "Upstream request failed")
	})

	t.Run("zero-output scanner error after auto-flush marks failed and bills prompt conservatively", func(t *testing.T) {
		rec := &flushNotifyRecorder{ResponseRecorder: httptest.NewRecorder(), flushed: make(chan struct{})}
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now().Add(-(service.PreOutputStreamRetryBudget - 30*time.Millisecond)),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(120000)

		pr, pw := io.Pipe()
		writerErr := make(chan error, 1)
		go func() {
			if _, err := io.WriteString(pw, "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n"); err != nil {
				writerErr <- err
				_ = pw.Close()
				return
			}
			select {
			case <-rec.flushed:
			case <-time.After(2 * time.Second):
				writerErr <- io.ErrShortWrite
				_ = pw.Close()
				return
			}
			writerErr <- nil
			_ = pw.CloseWithError(errors.New("stream reset by peer"))
		}()

		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       pr,
		}
		usage, apiErr := OaiStreamHandler(c, info, resp)
		require.NoError(t, <-writerErr)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 120000, usage.PromptTokens)
		assert.Zero(t, usage.CompletionTokens)
		assert.Equal(t, 120000, usage.TotalTokens)
		assert.True(t, info.StreamStatus.ResponseFailed())
		assert.Contains(t, rec.Body.String(), `"error"`)
		assert.Contains(t, rec.Body.String(), "stream reset by peer")
	})

	t.Run("mid-stream bare EOF emits SSE error instead of normal completion and bills conservatively", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-4o",
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now(),
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o"},
		}
		info.SetEstimatePromptTokens(500)
		body := "data: {\"id\":\"c1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"half\"}}]}\n\n"
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(body)),
		}
		usage, apiErr := OaiStreamHandler(c, info, resp)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 500, usage.PromptTokens)
		assert.Positive(t, usage.CompletionTokens)
		assert.False(t, info.StreamStatus.IsSuccessful())
		assert.Contains(t, rec.Body.String(), `"error"`)
		assert.Contains(t, rec.Body.String(), "closed unexpectedly")
	})
}

func TestOaiResponsesStreamHandlerPreOutputRetryAndEmptyEOF(t *testing.T) {
	gin.SetMode(gin.TestMode)
	oldTimeout, oldRetries := constant.StreamingTimeout, common.RetryTimes
	constant.StreamingTimeout = 30
	t.Cleanup(func() {
		constant.StreamingTimeout = oldTimeout
		common.RetryTimes = oldRetries
	})

	createdThenFailed := "event: response.created\n" +
		`data: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}` + "\n\n" +
		"event: response.failed\n" +
		`data: {"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"code":"server_error","message":"upstream failed"}}}` + "\n\n"

	t.Run("retryable pre-output response.failed stays unwritten for transparent switch", func(t *testing.T) {
		common.RetryTimes = 2
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeResponses,
			RelayFormat:     types.RelayFormatOpenAIResponses,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now(),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(createdThenFailed)),
		}
		usage, apiErr := OaiResponsesStreamHandler(c, info, resp)
		require.NotNil(t, apiErr)
		assert.Nil(t, usage)
		assert.False(t, c.Writer.Written())
		assert.True(t, info.StreamStatus.ResponseFailed())
	})

	t.Run("expired retry budget flushes failed event and bills prompt conservatively", func(t *testing.T) {
		common.RetryTimes = 2
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeResponses,
			RelayFormat:     types.RelayFormatOpenAIResponses,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now().Add(-35 * time.Second),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(createdThenFailed)),
		}
		usage, apiErr := OaiResponsesStreamHandler(c, info, resp)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 100, usage.PromptTokens)
		assert.Equal(t, 100, usage.TotalTokens)
		assert.True(t, info.StreamStatus.ResponseFailed())
		assert.Contains(t, rec.Body.String(), "upstream failed")
	})

	t.Run("bare empty eof after response.created marks failed and returns empty error", func(t *testing.T) {
		common.RetryTimes = 2
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeResponses,
			RelayFormat:     types.RelayFormatOpenAIResponses,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now(),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)
		body := "event: response.created\n" +
			`data: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}` + "\n\n"
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(body)),
		}
		usage, apiErr := OaiResponsesStreamHandler(c, info, resp)
		require.NotNil(t, apiErr)
		assert.Nil(t, usage)
		assert.Equal(t, types.ErrorCodeEmptyResponse, apiErr.GetErrorCode())
		assert.False(t, c.Writer.Written())
		assert.True(t, info.StreamStatus.ResponseFailed())
	})

	t.Run("client error response.failed flushes original SSE without retrying", func(t *testing.T) {
		common.RetryTimes = 2
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeResponses,
			RelayFormat:     types.RelayFormatOpenAIResponses,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now(),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)
		clientFailed := "event: response.created\n" +
			`data: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}` + "\n\n" +
			"event: response.failed\n" +
			`data: {"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"code":"invalid_prompt","message":"prompt rejected"}}}` + "\n\n"
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(clientFailed)),
		}
		usage, apiErr := OaiResponsesStreamHandler(c, info, resp)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 100, usage.PromptTokens)
		assert.Contains(t, rec.Body.String(), "response.created")
		assert.Contains(t, rec.Body.String(), "invalid_prompt")
	})

	t.Run("extractOpenAIStreamError maps client errors to 400 and substantive handles extensions", func(t *testing.T) {
		err400 := extractOpenAIStreamError(`{"error":{"type":"invalid_request_error","code":"context_length_exceeded","message":"too long"}}`)
		require.NotNil(t, err400)
		assert.Equal(t, http.StatusBadRequest, err400.StatusCode)

		err429 := extractOpenAIStreamError(`{"error":{"code":"rate_limit_exceeded","message":"slow down"}}`)
		require.NotNil(t, err429)
		assert.Equal(t, http.StatusTooManyRequests, err429.StatusCode)

		chatInfo := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeChatCompletions}
		assert.False(t, isSubstantiveOpenAIChunk(chatInfo, `{"choices":[{"delta":{"role":"assistant","content":""}}]}`))
		assert.False(t, isSubstantiveOpenAIChunk(chatInfo, `{"choices":[{"delta":{"content":"\n"}}]}`))
		assert.True(t, isSubstantiveOpenAIChunk(chatInfo, `{"choices":[{"delta":{"function_call":{"name":"f"}}}]}`))
		assert.True(t, isSubstantiveOpenAIChunk(chatInfo, `{"choices":[{"delta":{"refusal":"cannot comply"}}]}`))
		assert.True(t, isSubstantiveOpenAIChunk(chatInfo, `{"choices":[{"delta":{"audio":{"data":"abc"}}}]}`))
	})

	t.Run("buffered responses pre-output events flush automatically when retry budget expires", func(t *testing.T) {
		common.RetryTimes = 2
		rec := &flushNotifyRecorder{ResponseRecorder: httptest.NewRecorder(), flushed: make(chan struct{})}
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeResponses,
			RelayFormat:     types.RelayFormatOpenAIResponses,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now().Add(-(service.PreOutputStreamRetryBudget - 30*time.Millisecond)),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(100)

		pr, pw := io.Pipe()
		writerErr := make(chan error, 1)
		go func() {
			if _, err := io.WriteString(pw,
				"event: response.created\n"+
					`data: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}`+"\n\n"); err != nil {
				writerErr <- err
				_ = pw.Close()
				return
			}
			select {
			case <-rec.flushed:
			case <-time.After(2 * time.Second):
				writerErr <- io.ErrShortWrite
				_ = pw.Close()
				return
			}
			_, err := io.WriteString(pw,
				"event: response.output_text.delta\n"+
					`data: {"type":"response.output_text.delta","delta":"hello"}`+"\n\n"+
					"event: response.completed\n"+
					`data: {"type":"response.completed","response":{"id":"resp_1","status":"completed","usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}}`+"\n\n")
			writerErr <- err
			_ = pw.Close()
		}()

		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       pr,
		}
		usage, apiErr := OaiResponsesStreamHandler(c, info, resp)
		require.NoError(t, <-writerErr)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.True(t, info.StreamStatus.IsSuccessful())
		assert.Equal(t, 1, strings.Count(rec.Body.String(), `"type":"response.created"`))
		assert.Contains(t, rec.Body.String(), `"delta":"hello"`)
	})

	t.Run("zero-output scanner error after auto-flush marks failed, writes error event, and bills prompt conservatively", func(t *testing.T) {
		common.RetryTimes = 2
		rec := &flushNotifyRecorder{ResponseRecorder: httptest.NewRecorder(), flushed: make(chan struct{})}
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeResponses,
			RelayFormat:     types.RelayFormatOpenAIResponses,
			IsStream:        true,
			DisablePing:     true,
			StartTime:       time.Now().Add(-(service.PreOutputStreamRetryBudget - 30*time.Millisecond)),
			RetryIndex:      0,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(140000)

		pr, pw := io.Pipe()
		writerErr := make(chan error, 1)
		go func() {
			if _, err := io.WriteString(pw,
				"event: response.created\n"+
					`data: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}`+"\n\n"); err != nil {
				writerErr <- err
				_ = pw.Close()
				return
			}
			select {
			case <-rec.flushed:
			case <-time.After(2 * time.Second):
				writerErr <- io.ErrShortWrite
				_ = pw.Close()
				return
			}
			writerErr <- nil
			_ = pw.CloseWithError(errors.New("stream error: INTERNAL_ERROR"))
		}()

		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       pr,
		}
		usage, apiErr := OaiResponsesStreamHandler(c, info, resp)
		require.NoError(t, <-writerErr)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 140000, usage.PromptTokens)
		assert.Zero(t, usage.CompletionTokens)
		assert.Equal(t, 140000, usage.TotalTokens)
		assert.True(t, info.StreamStatus.ResponseFailed())
		assert.Contains(t, rec.Body.String(), "event: error")
		assert.Contains(t, rec.Body.String(), "INTERNAL_ERROR")
	})

	t.Run("responses-to-chat bare EOF truncation emits SSE error, marks unsuccessful, and bills conservatively", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			IsStream:        true,
			DisablePing:     true,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		}
		info.SetEstimatePromptTokens(600)
		body := strings.Join([]string{
			`data: {"type":"response.created","response":{"id":"resp_1","model":"gpt-6.3-astra","created_at":1710000000}}`,
			`data: {"type":"response.output_text.delta","output_index":0,"content_index":0,"delta":"partial output"}`,
			``,
		}, "\n")
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(body)),
		}
		usage, apiErr := OaiResponsesToChatStreamHandler(c, info, resp)
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		assert.Equal(t, 600, usage.PromptTokens)
		assert.Positive(t, usage.CompletionTokens)
		assert.False(t, info.StreamStatus.IsSuccessful())
		assert.Contains(t, rec.Body.String(), `"error"`)
		assert.Contains(t, rec.Body.String(), "closed unexpectedly")
	})
}
