package service

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpstreamRawDataModelMatching(t *testing.T) {
	_, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:  true,
		Dir:      t.TempDir(),
		MaxFiles: 100,
	})
	t.Cleanup(restore)

	for _, tc := range []struct {
		name     string
		origin   string
		upstream string
		wantKey  string
		wantOK   bool
	}{
		{name: "gpt-6-astra", origin: "gpt-6-astra", wantKey: "gpt-6-astra", wantOK: true},
		{name: "gpt-6-astra dated", origin: "openai/gpt-6-astra-2026-10-22", wantKey: "gpt-6-astra", wantOK: true},
		{name: "gpt-6.2-astra", origin: "gpt-6.2-astra", wantKey: "gpt-6.2-astra", wantOK: true},
		{name: "gpt-6.2-sol", origin: "gpt-6.2-sol", wantKey: "gpt-6.2-sol", wantOK: true},
		{name: "gpt-6.1-sol", origin: "gpt-6.1-sol", wantKey: "gpt-6.1-sol", wantOK: true},
		{name: "gpt-6.3-astra", origin: "gpt-6.3-astra", wantKey: "gpt-6.3-astra", wantOK: true},
		{name: "fable 5 alias", origin: "Fable5", wantKey: "claude-fable-5", wantOK: true},
		{name: "fable 5 server", origin: "claude-fable-5", wantKey: "claude-fable-5", wantOK: true},
		{name: "fable 5.1 alias", origin: "Fable5.1", wantKey: "claude-fable-5-1", wantOK: true},
		{name: "fable 5.1 server", origin: "claude-fable-5-1", wantKey: "claude-fable-5-1", wantOK: true},
		{name: "fable 5.2 alias", origin: "Fable5.2", wantKey: "claude-fable-5-2", wantOK: true},
		{name: "fable 5.2 server", origin: "claude-fable-5-2", wantKey: "claude-fable-5-2", wantOK: true},
		{name: "opus 5 alias", origin: "Opus5", wantKey: "claude-opus-5", wantOK: true},
		{name: "opus 5 server", origin: "claude-opus-5", wantKey: "claude-opus-5", wantOK: true},
		{name: "opus 5.5 alias", origin: "Opus5.5", wantKey: "claude-opus-5-5", wantOK: true},
		{name: "opus 5.5 prefixed", origin: "anthropic/claude-opus-5.5", wantKey: "claude-opus-5-5", wantOK: true},
		{name: "opus 5.5 server", origin: "claude-opus-5-5", wantKey: "claude-opus-5-5", wantOK: true},
		{name: "opus 5.6 alias", origin: "Opus5.6", wantKey: "claude-opus-5-6", wantOK: true},
		{name: "opus 5.6 server", origin: "claude-opus-5-6", wantKey: "claude-opus-5-6", wantOK: true},
		{name: "gemini carbon alias", origin: "Gemini carbon", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini carbon server", origin: "gemini-4-carbon", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini carbon tagged high", origin: "[官逆]gemini-4-carbon-high", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini carbon upstream mapped", origin: "custom-alias", upstream: "[0.03][官逆]gemini-4-carbon-low", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini neon alias", origin: "Gemini neon", wantKey: "gemini-4-neon", wantOK: true},
		{name: "gemini neon server", origin: "gemini-4-neon", wantKey: "gemini-4-neon", wantOK: true},
		{name: "gemini neon tagged medium", origin: "[官逆]gemini-4-neon-medium", wantKey: "gemini-4-neon", wantOK: true},
		// Non-matching models must be excluded.
		{name: "exclude gpt-6-sol", origin: "gpt-6-sol", wantOK: false},
		{name: "exclude sonnet-5", origin: "claude-sonnet-5", wantOK: false},
		{name: "exclude sonnet-5-5", origin: "claude-sonnet-5-5", wantOK: false},
		{name: "exclude sonnet-5-6", origin: "claude-sonnet-5-6", wantOK: false},
		{name: "exclude fable-5-3", origin: "claude-fable-5-3", wantOK: false},
		{name: "exclude opus-5-1", origin: "claude-opus-5-1", wantOK: false},
		{name: "exclude gemini-4-argon", origin: "[官逆]gemini-4-argon-high", wantOK: false},
		{name: "exclude gemini-4-hydrogen", origin: "gemini-4-hydrogen", wantOK: false},
		{name: "exclude gemini-helium", origin: "gemini-helium", wantOK: false},
		{name: "exclude deepseek", origin: "deepseek-v4.1-flash", wantOK: false},
		{name: "exclude gpt-5.4", origin: "gpt-5.4", wantOK: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			gotKey, gotOK := MatchUpstreamRawDataModel(tc.origin, tc.upstream)
			assert.Equal(t, tc.wantOK, gotOK)
			assert.Equal(t, tc.wantKey, gotKey)
		})
	}
}

func TestUpstreamRawDataHTTPCapturePreservesRawFieldsAndRedactsAPIKeys(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	flush, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:     true,
		Dir:         dir,
		MaxFiles:    10,
		MaxPerModel: 5,
	})
	t.Cleanup(restore)

	const secretKey = "sk-live-super-secret-upstream-key-987654"
	const reqJSON = `{"model":"claude-opus-5-6","messages":[{"role":"user","content":"Email me at alice@example.com phone 13800138000"}],"metadata":{"custom_field":"keep-me"},"max_tokens":128}`
	const respJSON = `{"id":"msg_123","type":"message","model":"claude-opus-5-6-20261101","content":[{"type":"text","text":"Reply to alice@example.com"}],"stop_reason":"end_turn","usage":{"input_tokens":12,"output_tokens":8},"upstream_extra":{"trace":42}}`

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set(common.RequestIdKey, "req-json-001")
	info := &relaycommon.RelayInfo{
		OriginModelName: "claude-opus-5-6",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:         168,
			ChannelType:       constant.ChannelTypeSub2API,
			UpstreamModelName: "claude-opus-5-6",
			ApiKey:            secretKey,
		},
	}

	req, err := http.NewRequest(http.MethodPost, "https://user:pass@upstream.example.com/v1/messages?key="+secretKey+"&api_key=another-secret&alt=sse", strings.NewReader(reqJSON))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+secretKey)
	req.Header.Set("X-Api-Key", secretKey)
	req.Header.Set("X-Goog-Api-Key", secretKey)
	req.Header.Set("Cookie", "session=secret-cookie")
	req.Header.Set("X-Custom-Echo", "prefix-"+secretKey)
	req.Header.Set("Anthropic-Version", "2023-06-01")

	capture := BeginUpstreamRawDataHTTP(c, req, info)
	require.NotNil(t, capture)

	resp := &http.Response{
		StatusCode: http.StatusOK,
		Header: http.Header{
			"Content-Type":                 []string{"application/json"},
			"Set-Cookie":                   []string{"sid=topsecret"},
			"X-Ratelimit-Remaining-Tokens": []string{"99999"},
		},
		Body: io.NopCloser(strings.NewReader(respJSON)),
	}
	capture.AttachResponse(resp)

	gotBody, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	assert.Equal(t, respJSON, string(gotBody))

	// Also test SSE stream + request without GetBody (tee reader path).
	const ssePayload = "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\",\"model\":\"gpt-6-astra\"}}\n\nevent: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"model\":\"gpt-6-astra\",\"usage\":{\"input_tokens\":5,\"output_tokens\":7}}}\n\n"
	cStream, _ := gin.CreateTestContext(httptest.NewRecorder())
	cStream.Set(common.RequestIdKey, "req-sse-002")
	infoStream := &relaycommon.RelayInfo{
		OriginModelName: "gpt-6-astra",
		IsStream:        true,
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:         159,
			ChannelType:       constant.ChannelTypeOpenAI,
			UpstreamModelName: "gpt-6-astra",
			ApiKey:            secretKey,
		},
	}
	reqNoGetBody, err := http.NewRequest(http.MethodPost, "https://api.openai.com/v1/responses", io.NopCloser(strings.NewReader(`{"model":"gpt-6-astra","stream":true,"input":"hello"}`)))
	require.NoError(t, err)
	reqNoGetBody.GetBody = nil
	reqNoGetBody.Header.Set("Authorization", "Bearer "+secretKey)

	streamCapture := BeginUpstreamRawDataHTTP(cStream, reqNoGetBody, infoStream)
	require.NotNil(t, streamCapture)
	// Simulate http.Transport consuming req.Body.
	sentReqBytes, err := io.ReadAll(reqNoGetBody.Body)
	require.NoError(t, err)
	require.NoError(t, reqNoGetBody.Body.Close())
	assert.Contains(t, string(sentReqBytes), `"gpt-6-astra"`)

	streamResp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
		Body:       io.NopCloser(strings.NewReader(ssePayload)),
	}
	streamCapture.AttachResponse(streamResp)
	gotSSE, err := io.ReadAll(streamResp.Body)
	require.NoError(t, err)
	require.NoError(t, streamResp.Body.Close())
	assert.Equal(t, ssePayload, string(gotSSE))

	// Also test gzip-compressed upstream JSON response.
	var gzBuf bytes.Buffer
	gw := gzip.NewWriter(&gzBuf)
	_, err = gw.Write([]byte(`{"modelVersion":"gemini-4-neon","candidates":[{"content":{"parts":[{"text":"hi"}]}}]}`))
	require.NoError(t, err)
	require.NoError(t, gw.Close())

	cGzip, _ := gin.CreateTestContext(httptest.NewRecorder())
	cGzip.Set(common.RequestIdKey, "req-gz-003")
	infoGzip := &relaycommon.RelayInfo{
		OriginModelName: "[官逆]gemini-4-neon-high",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:         190,
			ChannelType:       constant.ChannelTypeGemini,
			UpstreamModelName: "[0.03][官逆]gemini-4-neon-high",
			ApiKey:            secretKey,
		},
	}
	reqGzip, err := http.NewRequest(http.MethodPost, "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent?key="+secretKey, strings.NewReader(`{"contents":[{"parts":[{"text":"hi"}]}]}`))
	require.NoError(t, err)
	gzCapture := BeginUpstreamRawDataHTTP(cGzip, reqGzip, infoGzip)
	require.NotNil(t, gzCapture)
	gzResp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}, "Content-Encoding": []string{"gzip"}},
		Body:       io.NopCloser(bytes.NewReader(gzBuf.Bytes())),
	}
	gzCapture.AttachResponse(gzResp)
	_, err = io.ReadAll(gzResp.Body)
	require.NoError(t, err)
	require.NoError(t, gzResp.Body.Close())

	flush()

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, entries, 3)

	byReqID := make(map[string][]byte, len(entries))
	for _, entry := range entries {
		require.True(t, strings.HasSuffix(entry.Name(), ".json"))
		raw, readErr := os.ReadFile(filepath.Join(dir, entry.Name()))
		require.NoError(t, readErr)
		assert.NotContains(t, string(raw), secretKey, "API key must never appear in %s", entry.Name())
		assert.NotContains(t, string(raw), "another-secret")
		assert.NotContains(t, string(raw), "secret-cookie")
		assert.NotContains(t, string(raw), "sid=topsecret")
		assert.NotContains(t, string(raw), "user:pass")
		byReqID[ojson.GetBytes(raw, "request_id").Str] = raw
	}

	// Verify non-stream JSON preserved original fields without masking user data.
	nonStreamRaw := byReqID["req-json-001"]
	require.NotEmpty(t, nonStreamRaw)
	assert.Equal(t, "http", ojson.GetBytes(nonStreamRaw, "transport").Str)
	assert.Equal(t, "claude-opus-5-6", ojson.GetBytes(nonStreamRaw, "matched_model").Str)
	assert.Equal(t, "keep-me", ojson.GetBytes(nonStreamRaw, "request.body.metadata.custom_field").Str)
	assert.Equal(t, "Email me at alice@example.com phone 13800138000", ojson.GetBytes(nonStreamRaw, "request.body.messages.0.content").Str)
	assert.Equal(t, "claude-opus-5-6-20261101", ojson.GetBytes(nonStreamRaw, "response.body.model").Str)
	assert.Equal(t, int64(42), ojson.GetBytes(nonStreamRaw, "response.body.upstream_extra.trace").Int())
	assert.Equal(t, upstreamRawDataRedacted, ojson.GetBytes(nonStreamRaw, "request.headers.Authorization.0").Str)
	assert.Equal(t, upstreamRawDataRedacted, ojson.GetBytes(nonStreamRaw, "request.headers.X-Api-Key.0").Str)
	assert.Equal(t, upstreamRawDataRedacted, ojson.GetBytes(nonStreamRaw, "request.headers.X-Goog-Api-Key.0").Str)
	assert.Equal(t, upstreamRawDataRedacted, ojson.GetBytes(nonStreamRaw, "request.headers.Cookie.0").Str)
	assert.Equal(t, "prefix-"+upstreamRawDataRedacted, ojson.GetBytes(nonStreamRaw, "request.headers.X-Custom-Echo.0").Str)
	assert.Equal(t, "2023-06-01", ojson.GetBytes(nonStreamRaw, "request.headers.Anthropic-Version.0").Str)
	assert.Equal(t, "99999", ojson.GetBytes(nonStreamRaw, "response.headers.X-Ratelimit-Remaining-Tokens.0").Str)
	assert.Equal(t, upstreamRawDataRedacted, ojson.GetBytes(nonStreamRaw, "response.headers.Set-Cookie.0").Str)
	assert.Contains(t, ojson.GetBytes(nonStreamRaw, "request.url").Str, "alt=sse")

	// Verify SSE stream preserved raw wire payload verbatim.
	sseRaw := byReqID["req-sse-002"]
	require.NotEmpty(t, sseRaw)
	assert.Equal(t, "gpt-6-astra", ojson.GetBytes(sseRaw, "request.body.model").Str)
	assert.Equal(t, ssePayload, ojson.GetBytes(sseRaw, "response.body").Str)

	// Verify gzipped Gemini response was decompressed into native JSON.
	gzSaved := byReqID["req-gz-003"]
	require.NotEmpty(t, gzSaved)
	assert.Equal(t, "gemini-4-neon", ojson.GetBytes(gzSaved, "matched_model").Str)
	assert.Equal(t, "gemini-4-neon", ojson.GetBytes(gzSaved, "response.body.modelVersion").Str)
}

func TestUpstreamRawDataWSCapture(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	flush, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:     true,
		Dir:         dir,
		MaxFiles:    10,
		MaxPerModel: 5,
	})
	t.Cleanup(restore)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set(common.RequestIdKey, "req-ws-001")
	common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, "wss://upstream.example.com")
	info := &relaycommon.RelayInfo{
		OriginModelName: "gpt-6.3-astra",
		RequestURLPath:  "/v1/responses",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:         201,
			ChannelType:       constant.ChannelTypeOpenAI,
			UpstreamModelName: "gpt-6.3-astra",
			ApiKey:            "sk-ws-secret-12345678",
		},
	}

	wsCap := BeginUpstreamRawDataWS(c, info, []byte(`{"type":"response.create","model":"gpt-6.3-astra","input":"hello ws"}`))
	require.NotNil(t, wsCap)
	wsCap.AddFrame([]byte(`{"type":"response.created","response":{"id":"resp_ws","model":"gpt-6.3-astra-2026"}}`))
	wsCap.AddFrame([]byte(`{"type":"response.completed","response":{"id":"resp_ws","status":"completed"}}`))
	wsCap.Finish(true)
	wsCap.Cancel() // must be idempotent no-op after Finish

	flush()

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, entries, 1)

	raw, err := os.ReadFile(filepath.Join(dir, entries[0].Name()))
	require.NoError(t, err)
	assert.Equal(t, "websocket", ojson.GetBytes(raw, "transport").Str)
	assert.Equal(t, "wss://upstream.example.com/v1/responses", ojson.GetBytes(raw, "request.url").Str)
	assert.Equal(t, "hello ws", ojson.GetBytes(raw, "request.body.input").Str)
	assert.Equal(t, "gpt-6.3-astra-2026", ojson.GetBytes(raw, "response.body.0.response.model").Str)
	assert.Equal(t, "completed", ojson.GetBytes(raw, "response.body.1.response.status").Str)
}

func TestUpstreamRawDataCapsConcurrencyErrorsAndRestartSeeding(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	flush, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:       true,
		Dir:           dir,
		MaxFiles:      5,
		MaxPerModel:   2,
		IncludeErrors: false,
	})

	// Channel test calls must never be captured.
	cTest, _ := gin.CreateTestContext(httptest.NewRecorder())
	testReq, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", strings.NewReader(`{"model":"gpt-6-astra"}`))
	assert.Nil(t, BeginUpstreamRawDataHTTP(cTest, testReq, &relaycommon.RelayInfo{
		OriginModelName: "gpt-6-astra",
		IsChannelTest:   true,
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6-astra"},
	}))

	// 500 error responses must release reserved slots so later 200s still succeed.
	errInfo := &relaycommon.RelayInfo{
		OriginModelName: "gpt-6-astra",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6-astra"},
	}
	errCap := BeginUpstreamRawDataHTTP(cTest, testReq, errInfo)
	require.NotNil(t, errCap)
	errCap.AttachResponse(&http.Response{
		StatusCode: http.StatusInternalServerError,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(`{"error":"boom"}`)),
	})

	// Concurrent captures across 3 target models: per-model cap = 2, total cap = 5.
	models := []string{"gpt-6-astra", "claude-fable-5-2", "gemini-4-carbon"}
	var wg sync.WaitGroup
	for _, m := range models {
		for range 8 {
			wg.Go(func() {
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				req, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", strings.NewReader(`{"model":"`+m+`"}`))
				cap := BeginUpstreamRawDataHTTP(c, req, &relaycommon.RelayInfo{
					OriginModelName: m,
					ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: m},
				})
				if cap == nil {
					return
				}
				resp := &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(strings.NewReader(`{"model":"` + m + `","ok":true}`)),
				}
				cap.AttachResponse(resp)
				_, _ = io.ReadAll(resp.Body)
				_ = resp.Body.Close()
			})
		}
	}
	wg.Wait()
	flush()
	restore()

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, entries, 5)

	perModel := make(map[string]int)
	for _, entry := range entries {
		raw, readErr := os.ReadFile(filepath.Join(dir, entry.Name()))
		require.NoError(t, readErr)
		perModel[ojson.GetBytes(raw, "matched_model").Str]++
	}
	for modelName, count := range perModel {
		assert.LessOrEqual(t, count, 2, "model %s exceeded per-model cap", modelName)
	}

	// Restarting with the same dir and MaxFiles=6 must seed the 5 existing files
	// and allow only 1 more file.
	flush2, restore2 := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:     true,
		Dir:         dir,
		MaxFiles:    6,
		MaxPerModel: 5,
	})
	t.Cleanup(restore2)

	for range 3 {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		req, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", strings.NewReader(`{"model":"gpt-6.2-sol"}`))
		cap := BeginUpstreamRawDataHTTP(c, req, &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.2-sol",
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.2-sol"},
		})
		if cap != nil {
			resp := &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(`{"model":"gpt-6.2-sol"}`)),
			}
			cap.AttachResponse(resp)
			_, _ = io.ReadAll(resp.Body)
			_ = resp.Body.Close()
		}
	}
	flush2()

	entriesAfterRestart, err := os.ReadDir(dir)
	require.NoError(t, err)
	assert.Len(t, entriesAfterRestart, 6)
}
