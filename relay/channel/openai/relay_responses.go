package openai

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

func OaiResponsesHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	// read response body
	var responsesResponse dto.OpenAIResponsesResponse
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	err = common.Unmarshal(responseBody, &responsesResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if oaiError := responsesResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	info.ObserveResponseModel(responsesResponse.Model)
	responseBody = rewriteSGLangResponsesCreatedAt(info, responseBody, "created_at", responsesResponse.CreatedAt)
	responseBody = helper.MaskUpstreamErrorPayload(c, responseBody)

	// 写入新的 response body
	service.IOCopyBytesGracefully(c, resp, responseBody)

	// compute usage
	usage := &dto.Usage{}
	service.ApplyResponsesUsage(usage, responsesResponse.Usage)
	// Count actual tool invocations from Output (not tool declarations).
	for _, output := range responsesResponse.Output {
		switch output.Type {
		case dto.BuildInCallWebSearchCall:
			info.CountBillableToolCall(dto.BuildInCallWebSearchCall, "")
		case dto.BuildInCallFileSearchCall:
			info.CountBillableToolCall(dto.BuildInCallFileSearchCall, "")
		case dto.BuildInCallFunctionCall:
			info.CountBillableToolCall(dto.BuildInCallFunctionCall, output.Name)
		}
	}
	info.ApplyVendorToolUsage(responseBody)

	imageCounter := &relaycommon.ImageGenerationCallCounter{}
	for i := range responsesResponse.Output {
		imageCounter.Observe(&responsesResponse.Output[i], &i)
	}
	imageCounter.Commit(info)

	return usage, nil
}

func isResponsesPreOutputEvent(eventType string) bool {
	switch eventType {
	case "response.created", "response.in_progress", "response.queued":
		return true
	default:
		return false
	}
}

func writeMidStreamResponsesError(c *gin.Context, info *relaycommon.RelayInfo, streamErr *types.NewAPIError) {
	if c == nil || info == nil || streamErr == nil {
		return
	}
	oaiErr := streamErr.ToOpenAIError(common.UpstreamAddresses(c)...)
	payload, err := common.Marshal(gin.H{
		"type": "error",
		"error": gin.H{
			"type":    oaiErr.Type,
			"code":    oaiErr.Code,
			"message": oaiErr.Message,
		},
	})
	if err != nil {
		return
	}
	_ = helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: "error"}, string(payload))
}

func OaiResponsesStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid response or response body"))
		return nil, types.NewError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse)
	}

	defer service.CloseResponseBodyGracefully(resp)

	accumulator := service.NewResponsesUsageAccumulator(info)
	bufferPreOutput := service.CanRetryPreOutputStream(c, info.StartTime, info.RetryIndex)
	type pendingResponsesEvent struct {
		event dto.ResponsesStreamResponse
		data  string
	}
	var pending []pendingResponsesEvent
	hasDeliveredOutput := false
	var retryableErr *types.NewAPIError

	flushPending := func() error {
		for _, item := range pending {
			if err := helper.ResponseChunkData(c, item.event, item.data); err != nil {
				return err
			}
		}
		pending = nil
		return nil
	}

	flushAfter := time.Duration(0)
	var onFlush func(sr *helper.StreamResult)
	if bufferPreOutput {
		flushAfter = service.PreOutputStreamRetryRemaining(info.StartTime)
		onFlush = func(sr *helper.StreamResult) {
			bufferPreOutput = false
			if hasDeliveredOutput || len(pending) == 0 {
				return
			}
			hasDeliveredOutput = true
			if err := flushPending(); err != nil {
				sr.Stop(err)
			}
		}
	}

	helper.StreamScannerHandlerWithFlush(c, resp, info, flushAfter, onFlush, func(data string, sr *helper.StreamResult) {

		// 检查当前数据是否包含 completed 状态和 usage 信息
		var streamResponse dto.ResponsesStreamResponse
		if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
			logger.LogError(c, common.LogText("failed to unmarshal stream response: %s", err.Error()))
			sr.Error(err)
			return
		}
		if streamResponse.Response != nil {
			data = string(rewriteSGLangResponsesCreatedAt(info, []byte(data), "response.created_at", streamResponse.Response.CreatedAt))
		}
		data = helper.MaskUpstreamErrorPayloadString(c, data)
		accumulator.Observe(&streamResponse, common.StringToByteSlice(data))

		if bufferPreOutput && !hasDeliveredOutput {
			if info.StreamStatus.ResponseFailed() {
				upstreamErr := extractOpenAIStreamError(data)
				if upstreamErr == nil {
					upstreamErr = types.NewOpenAIError(errors.New("upstream responses stream failed"), types.ErrorCodeBadResponse, http.StatusBadGateway)
				}
				isClientError := upstreamErr.StatusCode >= http.StatusBadRequest &&
					upstreamErr.StatusCode < http.StatusInternalServerError &&
					upstreamErr.StatusCode != http.StatusUnauthorized &&
					upstreamErr.StatusCode != http.StatusForbidden &&
					upstreamErr.StatusCode != http.StatusNotFound &&
					upstreamErr.StatusCode != http.StatusTooManyRequests
				if !isClientError && service.CanRetryPreOutputStream(c, info.StartTime, info.RetryIndex) {
					retryableErr = upstreamErr
					pending = nil
					sr.Stop(upstreamErr)
					return
				}
				hasDeliveredOutput = true
				if err := flushPending(); err != nil {
					sr.Stop(err)
					return
				}
				if err := helper.ResponseChunkData(c, streamResponse, data); err != nil {
					sr.Stop(err)
					return
				}
				return
			}
			if isResponsesPreOutputEvent(streamResponse.Type) && len(pending) < maxPreOutputBufferedFrames {
				pending = append(pending, pendingResponsesEvent{event: streamResponse, data: data})
				return
			}
			hasDeliveredOutput = true
			if err := flushPending(); err != nil {
				sr.Stop(err)
				return
			}
		}

		if err := helper.ResponseChunkData(c, streamResponse, data); err != nil {
			sr.Stop(err)
			return
		}
		if (streamResponse.Type == "response.completed" || streamResponse.Type == "response.done") &&
			streamResponse.Response != nil && info.StreamStatus.ResponseOutcome() == string(relaycommon.ResponseOutcomeCompleted) {
			sr.Done()
		}
	})

	common.SetContextKey(c, constant.ContextKeyResponseStreamStatus, info.StreamStatus)
	info.StreamStatus.RequireTerminal()
	if retryableErr != nil {
		return nil, retryableErr
	}
	if info.StreamStatus.EndReason == relaycommon.StreamEndReasonEOF &&
		info.StreamStatus.ResponseOutcome() == "" {
		if !accumulator.HasOutput() {
			emptyErr := types.NewOpenAIError(errors.New("upstream closed responses stream before producing output"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
			info.StreamStatus.MarkFailed(string(types.ErrorCodeEmptyResponse), "upstream_error", http.StatusBadGateway)
			if !hasDeliveredOutput && (c.Writer == nil || !c.Writer.Written()) {
				return nil, emptyErr
			}
			writeMidStreamResponsesError(c, info, emptyErr)
		} else {
			info.StreamStatus.MarkIncomplete("stream_eof")
			writeMidStreamResponsesError(c, info, types.NewOpenAIError(errors.New("upstream responses stream closed unexpectedly before completion"), types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway))
		}
	}
	if info.StreamStatus.EndReason == relaycommon.StreamEndReasonTimeout || info.StreamStatus.EndReason == relaycommon.StreamEndReasonScannerErr {
		errMsg := "upstream responses stream interrupted"
		if info.StreamStatus.EndError != nil {
			errMsg = info.StreamStatus.EndError.Error()
		}
		interruptErr := types.NewOpenAIError(errors.New(errMsg), types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
		if info.StreamStatus.ResponseOutcome() == "" && !accumulator.HasOutput() {
			info.StreamStatus.MarkFailed(string(types.ErrorCodeReadResponseBodyFailed), "upstream_error", http.StatusBadGateway)
		}
		if !hasDeliveredOutput && (c.Writer == nil || !c.Writer.Written()) {
			return nil, interruptErr
		}
		writeMidStreamResponsesError(c, info, interruptErr)
	}
	usage := accumulator.Finish()
	if accumulator.UsedLocalEstimate() && usage.BillingUsage == nil {
		common.SetContextKey(c, constant.ContextKeyLocalCountTokens, true)
	}
	return usage, nil
}

func rewriteSGLangResponsesCreatedAt(info *relaycommon.RelayInfo, payload []byte, path string, createdAt dto.IntValue) []byte {
	if info.GetChannelType() != constant.ChannelTypeSGLang {
		return payload
	}
	if !ojson.GetBytes(payload, path).Exists() {
		return payload
	}
	patched, err := ojson.SetBytes(payload, path, int(createdAt))
	if err != nil {
		return payload
	}
	return patched
}
