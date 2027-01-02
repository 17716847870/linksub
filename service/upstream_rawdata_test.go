package service

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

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
		{name: "gemini carbon alias", origin: "Gemini carbon", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini carbon server", origin: "gemini-4-carbon", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini carbon tagged high", origin: "[官逆]gemini-4-carbon-high", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini carbon upstream mapped", origin: "custom-alias", upstream: "[0.03][官逆]gemini-4-carbon-low", wantKey: "gemini-4-carbon", wantOK: true},
		{name: "gemini neon alias", origin: "Gemini neon", wantKey: "gemini-4-neon", wantOK: true},
		{name: "gemini neon server", origin: "gemini-4-neon", wantKey: "gemini-4-neon", wantOK: true},
		{name: "gemini neon tagged medium", origin: "[官逆]gemini-4-neon-medium", wantKey: "gemini-4-neon", wantOK: true},
		// Non-matching models (including Claude models) must be excluded by default.
		{name: "exclude claude-opus-5", origin: "claude-opus-5", wantOK: false},
		{name: "exclude claude-opus-5-5", origin: "claude-opus-5-5", wantOK: false},
		{name: "exclude claude-opus-5-6", origin: "claude-opus-5-6", wantOK: false},
		{name: "exclude claude-fable-5", origin: "claude-fable-5", wantOK: false},
		{name: "exclude claude-fable-5-1", origin: "claude-fable-5-1", wantOK: false},
		{name: "exclude claude-fable-5-2", origin: "claude-fable-5-2", wantOK: false},
		{name: "exclude gpt-6-sol", origin: "gpt-6-sol", wantOK: false},
		{name: "exclude sonnet-5", origin: "claude-sonnet-5", wantOK: false},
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
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         10,
		MaxPerModel:      5,
		IncludeNonStream: true,
	})
	t.Cleanup(restore)

	const secretKey = "sk-live-super-secret-upstream-key-987654"
	const reqJSON = `{"model":"gpt-6.2-sol","messages":[{"role":"user","content":"Email me at alice@example.com phone 13800138000"}],"metadata":{"custom_field":"keep-me"},"max_tokens":128}`
	const respJSON = `{"id":"msg_123","type":"message","model":"gpt-6.2-sol-20261101","content":[{"type":"text","text":"Reply to alice@example.com"}],"stop_reason":"end_turn","usage":{"input_tokens":12,"output_tokens":8},"upstream_extra":{"trace":42}}`

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set(common.RequestIdKey, "req-json-001")
	info := &relaycommon.RelayInfo{
		OriginModelName: "gpt-6.2-sol",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:         168,
			ChannelType:       constant.ChannelTypeSub2API,
			UpstreamModelName: "gpt-6.2-sol",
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
	assert.Equal(t, "gpt-6.2-sol", ojson.GetBytes(nonStreamRaw, "matched_model").Str)
	assert.Equal(t, "keep-me", ojson.GetBytes(nonStreamRaw, "request.body.metadata.custom_field").Str)
	assert.Equal(t, "Email me at alice@example.com phone 13800138000", ojson.GetBytes(nonStreamRaw, "request.body.messages.0.content").Str)
	assert.Equal(t, "gpt-6.2-sol-20261101", ojson.GetBytes(nonStreamRaw, "response.body.model").Str)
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
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         10,
		MaxPerModel:      5,
		IncludeNonStream: true,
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
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         5,
		MaxPerModel:      2,
		IncludeErrors:    false,
		IncludeNonStream: true,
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
	models := []string{"gpt-6-astra", "gpt-6.2-astra", "gemini-4-carbon"}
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
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         6,
		MaxPerModel:      5,
		IncludeNonStream: true,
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

func TestUpstreamRawDataStreamSequenceIntegrityAndPrematureClose(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	flush, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:       true,
		Dir:           dir,
		MaxFiles:      3,
		MaxPerModel:   3,
		IncludeErrors: false,
	})
	t.Cleanup(restore)

	captureStream := func(reqID, sseBody string, readToEOF bool) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set(common.RequestIdKey, reqID)
		req, err := http.NewRequest(http.MethodPost, "https://api.example.com/v1/responses", strings.NewReader(`{"model":"gpt-6.3-astra","stream":true,"input":"explain quicksort"}`))
		require.NoError(t, err)
		cap := BeginUpstreamRawDataHTTP(c, req, &relaycommon.RelayInfo{
			OriginModelName: "gpt-6.3-astra",
			IsStream:        true,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
		})
		require.NotNil(t, cap)
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(sseBody)),
		}
		cap.AttachResponse(resp)
		if readToEOF {
			_, err = io.ReadAll(resp.Body)
			require.NoError(t, err)
		} else {
			buf := make([]byte, 32)
			_, _ = resp.Body.Read(buf)
		}
		require.NoError(t, resp.Body.Close())
	}

	// 0. Non-stream HTTP request must be skipped by default (IncludeNonStream=false).
	cNonStream, _ := gin.CreateTestContext(httptest.NewRecorder())
	reqNonStream, err := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", strings.NewReader(`{"model":"gpt-6.3-astra","stream":false,"messages":[{"role":"user","content":"hello"}]}`))
	require.NoError(t, err)
	assert.Nil(t, BeginUpstreamRawDataHTTP(cNonStream, reqNonStream, &relaycommon.RelayInfo{
		OriginModelName: "gpt-6.3-astra",
		IsStream:        false,
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
	}))

	// 1. Sequence skip (1 -> 3, missing 2) must be rejected and release its slot.
	skippedSSE := "event: response.created\ndata: {\"type\":\"response.created\",\"sequence_number\":0}\n\n" +
		"event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"sequence_number\":1}\n\n" +
		"event: response.completed\ndata: {\"type\":\"response.completed\",\"sequence_number\":3}\n\n"
	captureStream("req-seq-skip", skippedSSE, true)

	// 2. Out-of-order keepalive (2 -> 0 -> 1 -> 3) must be rejected and release its slot.
	outOfOrderSSE := "event: keepalive\ndata: {\"type\":\"keepalive\",\"sequence_number\":2}\n\n" +
		"event: response.created\ndata: {\"type\":\"response.created\",\"sequence_number\":0}\n\n" +
		"event: response.in_progress\ndata: {\"type\":\"response.in_progress\",\"sequence_number\":1}\n\n" +
		"event: response.completed\ndata: {\"type\":\"response.completed\",\"sequence_number\":3}\n\n"
	captureStream("req-seq-ooo", outOfOrderSSE, true)

	// 3. Premature close before EOF must be rejected and release its slot.
	validSSE := "event: response.created\ndata: {\"type\":\"response.created\",\"sequence_number\":0}\n\n" +
		"event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"sequence_number\":1}\n\n" +
		"event: response.completed\ndata: {\"type\":\"response.completed\",\"sequence_number\":2}\n\n"
	captureStream("req-premature-close", validSSE, false)

	// 4. WebSocket stream with sequence skip (0 -> 2) must be rejected and release its slot.
	cWS, _ := gin.CreateTestContext(httptest.NewRecorder())
	cWS.Set(common.RequestIdKey, "req-ws-skip")
	wsCap := BeginUpstreamRawDataWS(cWS, &relaycommon.RelayInfo{
		OriginModelName: "gpt-6.3-astra",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6.3-astra"},
	}, []byte(`{"type":"response.create","model":"gpt-6.3-astra","input":"write tests"}`))
	require.NotNil(t, wsCap)
	wsCap.AddFrame([]byte(`{"type":"response.created","sequence_number":0}`))
	wsCap.AddFrame([]byte(`{"type":"response.completed","sequence_number":2}`))
	wsCap.Finish(true)

	// 5. Valid contiguous SSE stream (0, 1, 2) must succeed and be persisted.
	captureStream("req-seq-valid", validSSE, true)

	flush()

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, entries, 1)
	raw, err := os.ReadFile(filepath.Join(dir, entries[0].Name()))
	require.NoError(t, err)
	assert.Equal(t, "req-seq-valid", ojson.GetBytes(raw, "request_id").Str)
}

func TestUpstreamRawDataSessionCapAndRestartSeeding(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	flush, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         10,
		MaxPerModel:      5,
		MaxPerSession:    1,
		IncludeNonStream: true,
	})

	sendReq := func(reqID, model string, headers map[string]string, body string, useTee bool) bool {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set(common.RequestIdKey, reqID)
		var bodyReader io.Reader = strings.NewReader(body)
		if useTee {
			bodyReader = io.NopCloser(strings.NewReader(body))
		}
		req, err := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", bodyReader)
		require.NoError(t, err)
		if useTee {
			req.GetBody = nil
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		cap := BeginUpstreamRawDataHTTP(c, req, &relaycommon.RelayInfo{
			OriginModelName: model,
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: model},
		})
		if cap == nil {
			return false
		}
		if useTee {
			_, err = io.ReadAll(req.Body)
			require.NoError(t, err)
			require.NoError(t, req.Body.Close())
		}
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(strings.NewReader(`{"id":"ok","model":"` + model + `"}`)),
		}
		cap.AttachResponse(resp)
		_, err = io.ReadAll(resp.Body)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		return true
	}

	const sharedSession = "b1a7e0d9-2c29-4eb2-b693-6d5263d08dd3"
	// Same X-Claude-Code-Session-Id across 3 GPT models: only the first must be captured.
	assert.True(t, sendReq("req-s1-sol", "gpt-6.2-sol", map[string]string{"X-Claude-Code-Session-Id": sharedSession}, `{"model":"gpt-6.2-sol","messages":[{"role":"user","content":"refactor auth"}]}`, false))
	assert.False(t, sendReq("req-s1-astra62", "gpt-6.2-astra", map[string]string{"X-Claude-Code-Session-Id": sharedSession}, `{"model":"gpt-6.2-astra","messages":[{"role":"user","content":"security check"}]}`, false))
	assert.False(t, sendReq("req-s1-astra6", "gpt-6-astra", map[string]string{"X-Claude-Code-Session-Id": sharedSession}, `{"model":"gpt-6-astra","messages":[{"role":"user","content":"summarize page"}]}`, false))

	// Body prompt_cache_key session cap across both GetBody and reqTee paths.
	assert.True(t, sendReq("req-pck-1", "gpt-6.3-astra", nil, `{"model":"gpt-6.3-astra","prompt_cache_key":"ses_abc","input":"first turn"}`, false))
	assert.False(t, sendReq("req-pck-2", "gpt-6.3-astra", nil, `{"model":"gpt-6.3-astra","prompt_cache_key":"ses_abc","input":"second turn"}`, false))
	// reqTee path reserves initially and drops on finish when body session is already seen.
	assert.True(t, sendReq("req-pck-3-tee", "gpt-6.3-astra", nil, `{"model":"gpt-6.3-astra","prompt_cache_key":"ses_abc","input":"third turn"}`, true))

	flush()
	restore()

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, entries, 2)

	// Restarting must seed session counts from existing JSON files on disk.
	flush2, restore2 := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         10,
		MaxPerModel:      5,
		MaxPerSession:    1,
		IncludeNonStream: true,
	})
	t.Cleanup(restore2)

	assert.False(t, sendReq("req-s1-after-restart", "gpt-6-astra", map[string]string{"X-Claude-Code-Session-Id": sharedSession}, `{"model":"gpt-6-astra","messages":[{"role":"user","content":"after restart"}]}`, false))
	assert.False(t, sendReq("req-pck-after-restart", "gpt-6.3-astra", nil, `{"model":"gpt-6.3-astra","prompt_cache_key":"ses_abc","input":"after restart"}`, false))
	assert.True(t, sendReq("req-new-session", "gpt-6-astra", map[string]string{"X-Claude-Code-Session-Id": "fresh-session-id"}, `{"model":"gpt-6-astra","messages":[{"role":"user","content":"different user session"}]}`, false))

	flush2()

	entriesAfter, err := os.ReadDir(dir)
	require.NoError(t, err)
	assert.Len(t, entriesAfter, 3)
}

func TestUpstreamRawDataFiltersProbesAndContextChannelTests(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	flush, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:          true,
		Dir:              dir,
		MaxFiles:         10,
		MaxPerModel:      5,
		IncludeProbes:    false,
		IncludeNonStream: true,
	})
	t.Cleanup(restore)

	// External periodic health-check probe: {"messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":16}.
	for _, tc := range []struct {
		name     string
		body     string
		wantDrop bool
	}{
		{
			name:     "chat hi max_tokens 16 probe",
			body:     `{"model":"gpt-6-astra","messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":16}`,
			wantDrop: true,
		},
		{
			name:     "responses hi max_output_tokens 16 probe",
			body:     `{"model":"gpt-6.3-astra","input":[{"role":"user","content":"hi"}],"max_output_tokens":16}`,
			wantDrop: true,
		},
		{
			name:     "explicit ping probe without max_tokens",
			body:     `{"model":"gpt-6-astra","messages":[{"role":"user","content":"ping"}],"stream":false}`,
			wantDrop: true,
		},
		{
			name:     "gemini hi maxOutputTokens 16 probe",
			body:     `{"contents":[{"role":"user","parts":[{"text":"hi"}]}],"generationConfig":{"maxOutputTokens":16}}`,
			wantDrop: true,
		},
		{
			name:     "real user request with normal max_tokens",
			body:     `{"model":"gpt-6-astra","messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":4096}`,
			wantDrop: false,
		},
		{
			name:     "real request with tools even if short prompt",
			body:     `{"model":"gpt-6-astra","messages":[{"role":"user","content":"hi"}],"tools":[{"type":"function","function":{"name":"f"}}],"max_tokens":16}`,
			wantDrop: false,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.wantDrop, isUpstreamRawDataProbeRequest([]byte(tc.body)))
		})
	}

	// Verify BeginUpstreamRawDataHTTP skips probes (both GetBody and tee paths) and ContextKeyIsChannelTest.
	cCtxTest, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(cCtxTest, constant.ContextKeyIsChannelTest, true)
	reqCtxTest, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", strings.NewReader(`{"model":"gpt-6-astra","messages":[{"role":"user","content":"real question"}]}`))
	assert.Nil(t, BeginUpstreamRawDataHTTP(cCtxTest, reqCtxTest, &relaycommon.RelayInfo{
		OriginModelName: "gpt-6-astra",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6-astra"},
	}))

	cProbe, _ := gin.CreateTestContext(httptest.NewRecorder())
	reqProbe, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", strings.NewReader(`{"model":"gpt-6-astra","messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":16}`))
	assert.Nil(t, BeginUpstreamRawDataHTTP(cProbe, reqProbe, &relaycommon.RelayInfo{
		OriginModelName: "gpt-6-astra",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6-astra"},
	}))

	// Tee path probe must also be dropped in finish() without writing a file.
	cTeeProbe, _ := gin.CreateTestContext(httptest.NewRecorder())
	reqTeeProbe, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat/completions", io.NopCloser(strings.NewReader(`{"model":"gpt-6-astra","messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":16}`)))
	reqTeeProbe.GetBody = nil
	teeCap := BeginUpstreamRawDataHTTP(cTeeProbe, reqTeeProbe, &relaycommon.RelayInfo{
		OriginModelName: "gpt-6-astra",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "gpt-6-astra"},
	})
	require.NotNil(t, teeCap)
	_, err := io.ReadAll(reqTeeProbe.Body)
	require.NoError(t, err)
	resp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"Hi!"}}]}`)),
	}
	teeCap.AttachResponse(resp)
	_, err = io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())

	flush()

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	assert.Empty(t, entries)
}

func TestUpstreamRawDataJSONLRollingAndMockS3MultipartUpload(t *testing.T) {
	// Mock S3 server (local httptest only — never contacts real AWS S3).
	var (
		mockMu           sync.Mutex
		headCount        int
		putCount         int
		initMultipart    int
		uploadPartCount  int
		completeCount    int
		uploadedObjects  = make(map[string][]byte)
		multipartBuffers = make(map[string]map[int][]byte)
		uploadIDSeq      atomic.Int64
	)

	mockS3 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Contains(t, r.Header.Get("Authorization"), "AWS4-HMAC-SHA256")
		assert.NotEmpty(t, r.Header.Get("X-Amz-Content-Sha256"))

		mockMu.Lock()
		defer mockMu.Unlock()

		switch r.Method {
		case http.MethodHead:
			headCount++
			w.WriteHeader(http.StatusOK)
		case http.MethodPost:
			if r.URL.Query().Has("uploads") {
				initMultipart++
				uid := fmt.Sprintf("mock-upload-%d", uploadIDSeq.Add(1))
				multipartBuffers[uid] = make(map[int][]byte)
				w.Header().Set("Content-Type", "application/xml")
				_, _ = fmt.Fprintf(w, `<InitiateMultipartUploadResult><UploadId>%s</UploadId></InitiateMultipartUploadResult>`, uid)
				return
			}
			if uid := r.URL.Query().Get("uploadId"); uid != "" {
				completeCount++
				var req s3CompleteMultipartUpload
				bodyBytes, _ := io.ReadAll(r.Body)
				require.NoError(t, xml.Unmarshal(bodyBytes, &req))
				var assembled bytes.Buffer
				for _, part := range req.Parts {
					assembled.Write(multipartBuffers[uid][part.PartNumber])
				}
				uploadedObjects[r.URL.Path] = assembled.Bytes()
				w.Header().Set("ETag", `"mock-multipart-etag"`)
				_, _ = w.Write([]byte(`<CompleteMultipartUploadResult><ETag>"mock-multipart-etag"</ETag></CompleteMultipartUploadResult>`))
				return
			}
			w.WriteHeader(http.StatusBadRequest)
		case http.MethodPut:
			bodyBytes, _ := io.ReadAll(r.Body)
			if uid := r.URL.Query().Get("uploadId"); uid != "" {
				uploadPartCount++
				var partNum int
				_, _ = fmt.Sscanf(r.URL.Query().Get("partNumber"), "%d", &partNum)
				multipartBuffers[uid][partNum] = bodyBytes
				w.Header().Set("ETag", fmt.Sprintf(`"part-etag-%d"`, partNum))
				w.WriteHeader(http.StatusOK)
				return
			}
			putCount++
			uploadedObjects[r.URL.Path] = bodyBytes
			w.Header().Set("ETag", `"mock-put-etag"`)
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	defer mockS3.Close()

	// 1. Verify S3 key & URI structure matches bucket/<date>/<model>/<model>-<date>-<HHMMSS>.jsonl
	key := BuildUpstreamRawDataS3ObjectKey("", "2026-06-25", "gpt-6-astra", "gpt-6-astra-2026-06-25-091530.jsonl")
	assert.Equal(t, "2026-06-25/gpt-6-astra/gpt-6-astra-2026-06-25-091530.jsonl", key)
	assert.Equal(t, "s3://incoming-test-bucket/2026-06-25/gpt-6-astra/gpt-6-astra-2026-06-25-091530.jsonl", BuildUpstreamRawDataS3URI("incoming-test-bucket", key))

	s3Cfg := UpstreamRawDataS3Config{
		Enabled:         true,
		DryRun:          false,
		Provider:        "Amazon Web Services / Amazon S3",
		Bucket:          "incoming-test-bucket",
		Region:          "ap-southeast-1",
		Endpoint:        mockS3.URL,
		AccessKeyID:     "AKIATESTKEY000000001",
		SecretAccessKey: "mock-secret-access-key-never-real",
	}

	// 2. Read-only HeadBucket test must NEVER send PUT or POST requests.
	client := newRawDataS3Client()
	client.multipartThreshold = 200 // small threshold so multipart path is exercised locally
	client.partSize = 150
	headRes, err := client.HeadBucket(context.Background(), s3Cfg)
	require.NoError(t, err)
	require.NotNil(t, headRes)
	assert.True(t, headRes.Reachable)
	assert.True(t, headRes.ReadOnlyChecked)
	mockMu.Lock()
	assert.Equal(t, 1, headCount)
	assert.Equal(t, 0, putCount)
	assert.Equal(t, 0, initMultipart)
	mockMu.Unlock()

	// 3. Dry-Run JSONL manager must roll locally and send ZERO HTTP requests.
	dryDir := t.TempDir()
	dryS3Cfg := s3Cfg
	dryS3Cfg.DryRun = true
	dryMgr := newUpstreamRawDataJSONLManager(dryDir, UpstreamRawDataJSONLConfig{
		MaxFileSizeBytes:       400,
		Timezone:               "Asia/Shanghai",
		DeleteLocalAfterUpload: true,
	}, dryS3Cfg, client)
	fixedNow := time.Date(2027, 1, 2, 9, 15, 30, 0, time.FixedZone("CST", 8*3600))
	dryMgr.nowFunc = func() time.Time { return fixedNow }

	sampleRec := upstreamRawDataRecord{
		CapturedAt:     fixedNow.Format(time.RFC3339Nano),
		RequestID:      "req-jsonl-1",
		Transport:      "http",
		RequestedModel: "gpt-6-astra",
		UpstreamModel:  "gpt-6-astra",
		MatchedModel:   "gpt-6-astra",
		IsStream:       true,
		Request:        upstreamRawDataRequest{Body: map[string]any{"model": "gpt-6-astra", "input": strings.Repeat("a", 180)}},
		Response:       upstreamRawDataResponse{StatusCode: 200, Body: "data: ok\n\n"},
	}
	require.NoError(t, dryMgr.appendRecord("gpt-6-astra", sampleRec))
	require.NoError(t, dryMgr.appendRecord("gpt-6-astra", sampleRec))
	flushRes := dryMgr.flushAll(true)
	assert.True(t, flushRes.DryRun)
	dryMgr.close()

	drySummary, _, dryHistory := dryMgr.snapshot()
	assert.GreaterOrEqual(t, drySummary.DryRunFiles, int64(1))
	require.NotEmpty(t, dryHistory)
	assert.Equal(t, "dry_run", dryHistory[0].Status)
	assert.True(t, dryHistory[0].LocalExists)
	assert.Contains(t, dryHistory[0].S3URI, "s3://incoming-test-bucket/2027-01-02/gpt-6-astra/gpt-6-astra-2027-01-02-")

	mockMu.Lock()
	assert.Equal(t, 0, putCount, "dry-run must never PUT to S3")
	assert.Equal(t, 0, initMultipart, "dry-run must never initiate multipart upload")
	mockMu.Unlock()

	// 4. Live rolling with mock S3: size rollover + date rollover + multipart upload + local deletion.
	liveDir := t.TempDir()
	liveMgr := newUpstreamRawDataJSONLManager(liveDir, UpstreamRawDataJSONLConfig{
		MaxFileSizeBytes:       450,
		Timezone:               "Asia/Shanghai",
		DeleteLocalAfterUpload: true,
	}, s3Cfg, client)
	curTime := fixedNow
	liveMgr.nowFunc = func() time.Time { return curTime }

	require.NoError(t, liveMgr.appendRecord("gpt-6-astra", sampleRec))
	// Second record exceeds 450B -> rolls shard 1 via multipart upload.
	curTime = curTime.Add(5 * time.Second)
	require.NoError(t, liveMgr.appendRecord("gpt-6-astra", sampleRec))
	// Next day record -> seals 2027-01-02 active shard and writes 2027-01-03 shard.
	curTime = curTime.Add(24 * time.Hour)
	require.NoError(t, liveMgr.appendRecord("gpt-6-astra", sampleRec))
	liveMgr.flushAll(false)
	liveMgr.close()

	liveSummary, _, liveHistory := liveMgr.snapshot()
	assert.Equal(t, int64(3), liveSummary.UploadedFiles)
	assert.Equal(t, 0, liveSummary.FailedUploads)
	require.Len(t, liveHistory, 3)
	for _, item := range liveHistory {
		assert.Equal(t, "uploaded", item.Status)
		assert.False(t, item.LocalExists, "local shard should be deleted after verified S3 upload")
		assert.NotEmpty(t, item.ETag)
	}

	mockMu.Lock()
	assert.Equal(t, 3, initMultipart)
	assert.GreaterOrEqual(t, uploadPartCount, 6)
	assert.Equal(t, 3, completeCount)
	assert.Len(t, uploadedObjects, 3)
	var sawDay1, sawDay2 bool
	for objPath, payload := range uploadedObjects {
		if strings.Contains(objPath, "/incoming-test-bucket/2027-01-02/gpt-6-astra/") {
			sawDay1 = true
		}
		if strings.Contains(objPath, "/incoming-test-bucket/2027-01-03/gpt-6-astra/") {
			sawDay2 = true
		}
		lines := strings.Split(strings.TrimSpace(string(payload)), "\n")
		require.NotEmpty(t, lines)
		for _, ln := range lines {
			assert.True(t, ojson.ValidBytes([]byte(ln)), "every JSONL line must be valid JSON")
		}
	}
	assert.True(t, sawDay1)
	assert.True(t, sawDay2)
	mockMu.Unlock()

	// 5. Status view must NEVER expose plaintext SecretAccessKey.
	_, restore := ConfigureUpstreamRawDataForTest(UpstreamRawDataConfig{
		Enabled:     true,
		StorageMode: UpstreamRawDataStorageModeJSONL,
		Dir:         t.TempDir(),
		S3:          s3Cfg,
	})
	t.Cleanup(restore)
	status := GetUpstreamRawDataStatus()
	rawStatus, err := common.Marshal(status)
	require.NoError(t, err)
	assert.True(t, status.Config.HasSecretAccessKey)
	assert.NotContains(t, string(rawStatus), s3Cfg.SecretAccessKey)
}
