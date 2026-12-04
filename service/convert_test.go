package service

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestResponseConverterFacades(t *testing.T) {
	cache5m, cache1h := NormalizeCacheCreationSplit(10, 3, 2)
	assert.Equal(t, 8, cache5m)
	assert.Equal(t, 2, cache1h)

	chatResp := &dto.OpenAITextResponse{
		Id:    "chatcmpl_1",
		Model: "gpt-test",
		Choices: []dto.OpenAITextResponseChoice{
			{
				Message: dto.Message{
					Role:    "assistant",
					Content: "hello",
				},
				FinishReason: "stop",
			},
		},
	}

	claudeResp := ResponseOpenAI2Claude(chatResp, &relaycommon.RelayInfo{})
	require.NotNil(t, claudeResp)
	assert.Equal(t, "message", claudeResp.Type)

	geminiResp := ResponseOpenAI2Gemini(chatResp, &relaycommon.RelayInfo{})
	require.NotNil(t, geminiResp)
	require.Len(t, geminiResp.Candidates, 1)
}

func TestStreamResponseConverterFacades(t *testing.T) {
	info := &relaycommon.RelayInfo{
		SendResponseCount: 1,
		ClaudeConvertInfo: &relaycommon.ClaudeConvertInfo{
			LastMessagesType: relaycommon.LastMessageTypeNone,
		},
	}
	streamResp := &dto.ChatCompletionsStreamResponse{
		Id:    "chatcmpl_1",
		Model: "gpt-test",
		Choices: []dto.ChatCompletionsStreamResponseChoice{
			{
				Delta: dto.ChatCompletionsStreamResponseChoiceDelta{
					Content: ptrValue("hello"),
				},
			},
		},
	}

	claudeResponses := StreamResponseOpenAI2Claude(streamResp, info)
	require.NotEmpty(t, claudeResponses)

	geminiResp := StreamResponseOpenAI2Gemini(streamResp, &relaycommon.RelayInfo{})
	require.NotNil(t, geminiResp)
	require.Len(t, geminiResp.Candidates, 1)
}

func TestRequestConverterFacadeAcceptsTypedNilRelayInfo(t *testing.T) {
	for _, target := range []types.RelayFormat{types.RelayFormatClaude, types.RelayFormatGemini} {
		t.Run(string(target), func(t *testing.T) {
			var info *relaycommon.RelayInfo
			request := &dto.GeneralOpenAIRequest{
				Model: "test-model",
				Messages: []dto.Message{
					{Role: "user", Content: "hello"},
				},
			}

			result, err := ConvertRequest(nil, info, target, request)

			require.NoError(t, err)
			require.NotNil(t, result)
			assert.Equal(t, target, result.To)
		})
	}
}

func TestStreamResponseConverterFacadesAcceptTypedNilRelayInfo(t *testing.T) {
	var info *relaycommon.RelayInfo
	streamResp := &dto.ChatCompletionsStreamResponse{
		Id:    "chatcmpl_typed_nil",
		Model: "gpt-test",
		Choices: []dto.ChatCompletionsStreamResponseChoice{
			{
				Delta: dto.ChatCompletionsStreamResponseChoiceDelta{
					Content: ptrValue("hello"),
				},
			},
		},
	}

	claudeResponses := StreamResponseOpenAI2Claude(streamResp, info)
	require.NotEmpty(t, claudeResponses)
	assert.Equal(t, "content_block_start", claudeResponses[0].Type)

	geminiResp := StreamResponseOpenAI2Gemini(streamResp, info)
	require.NotNil(t, geminiResp)
	require.Len(t, geminiResp.Candidates, 1)
	assert.Zero(t, geminiResp.UsageMetadata.PromptTokenCount)
}

func TestConvertResponsesImageToClaudePreservesGinContextAndHandlesDebug(t *testing.T) {
	gin.SetMode(gin.TestMode)

	prevDebug := common.DebugEnabled
	common.LogWriterMu.Lock()
	prevErrWriter := gin.DefaultErrorWriter
	var errBuf bytes.Buffer
	gin.DefaultErrorWriter = &errBuf
	common.LogWriterMu.Unlock()
	common.DebugEnabled = true
	t.Cleanup(func() {
		common.DebugEnabled = prevDebug
		common.LogWriterMu.Lock()
		gin.DefaultErrorWriter = prevErrWriter
		common.LogWriterMu.Unlock()
	})

	// 1x1 transparent PNG data URI.
	const pngDataURI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
	inputJSON := json.RawMessage(`[{"role":"user","content":[{"type":"input_image","image_url":"` + pngDataURI + `"}]}]`)
	maxOut := uint(128)
	req := &dto.OpenAIResponsesRequest{
		Model:           "claude-sonnet-4-5",
		MaxOutputTokens: &maxOut,
		Input:           inputJSON,
	}

	t.Run("recovers wrapped gin context for file cleanup and request-correlated debug log", func(t *testing.T) {
		errBuf.Reset()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		c.Set(common.RequestIdKey, "req-responses-img-1")

		var result *relayconvert.RequestResult
		var err error
		require.NotPanics(t, func() {
			result, err = ConvertRequest(c, &relaycommon.RelayInfo{}, types.RelayFormatClaude, req)
		})
		require.NoError(t, err)
		require.NotNil(t, result)

		claudeReq, ok := result.Value.(*dto.ClaudeRequest)
		require.True(t, ok)
		require.Len(t, claudeReq.Messages, 1)

		sources, exists := c.Get(string(constant.ContextKeyFileSourcesToCleanup))
		require.True(t, exists, "recovered gin context should register loaded FileSource for request cleanup")
		assert.NotEmpty(t, sources.([]types.FileSource))
		assert.Contains(t, errBuf.String(), "| req-responses-img-1 | LoadFileSource starting for:")
		CleanupFileSources(c)
	})

	t.Run("nil gin context does not panic when debug logging is enabled", func(t *testing.T) {
		errBuf.Reset()
		var result *relayconvert.RequestResult
		var err error
		require.NotPanics(t, func() {
			result, err = ConvertRequest(nil, &relaycommon.RelayInfo{}, types.RelayFormatClaude, req)
		})
		require.NoError(t, err)
		require.NotNil(t, result)
		assert.Contains(t, errBuf.String(), "| SYSTEM | LoadFileSource starting for:")
	})
}

func ptrValue[T any](value T) *T {
	return &value
}
