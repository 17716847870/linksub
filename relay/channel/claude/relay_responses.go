package claude

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func ClaudeResponsesStreamHandler(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (*dto.Usage, *types.NewAPIError) {
	responseID := helper.GetResponseID(c)
	created := common.GetTimestamp()
	state, err := relayconvert.NewResponseStreamState(types.RelayFormatClaude, types.RelayFormatOpenAIResponses, relayconvert.ResponseStreamOptions{
		ID:                 responseID,
		Model:              info.UpstreamModelName,
		Created:            created,
		EmitSequenceNumber: true,
	})
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}
	hostedBridge := relayconvert.NewClaudeHostedStreamBridge()

	claudeInfo := &ClaudeResponseInfo{
		ResponseId:   responseID,
		Created:      created,
		Model:        info.UpstreamModelName,
		ResponseText: strings.Builder{},
		Usage:        &dto.Usage{},
	}
	var streamErr *types.NewAPIError
	// streamFailed means a Responses-native terminal error was sent successfully.
	// In that case the scanner stops without a transport error and the partial
	// upstream usage remains billable.
	streamFailed := false

	sendResponsesEvent := func(eventType string, payload dto.ResponsesStreamResponse) bool {
		payload.Type = eventType
		data, err := common.Marshal(payload)
		if err != nil {
			streamErr = types.NewOpenAIError(err, types.ErrorCodeJsonMarshalFailed, http.StatusInternalServerError)
			return false
		}
		if err := helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: eventType}, string(data)); err != nil {
			if c.Request != nil && c.Request.Context().Err() != nil {
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, err)
				return false
			}
			streamErr = types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusInternalServerError)
			return false
		}
		return true
	}
	sendResult := func(result relayconvert.ResponseResult) bool {
		event, ok := result.Value.(relayconvert.ChatToResponsesStreamEvent)
		if !ok {
			streamErr = types.NewOpenAIError(
				fmt.Errorf("expected OpenAI Responses stream event, got %T", result.Value),
				types.ErrorCodeBadResponse,
				http.StatusInternalServerError,
			)
			return false
		}
		return sendResponsesEvent(event.Type, event.Payload)
	}
	failResponsesStream := func(err error) bool {
		failureResults, handled := state.FailResponsesStream("server_error", err.Error(), "")
		if !handled {
			return false
		}
		for _, result := range failureResults {
			if !sendResult(result) {
				return true
			}
		}
		streamFailed = true
		return true
	}
	writeMidStreamError := func(apiErr *types.NewAPIError) {
		if apiErr == nil {
			return
		}
		if failResponsesStream(apiErr) {
			return
		}
		oaiErr := apiErr.ToOpenAIError(common.UpstreamAddresses(c)...)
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
	stopScanner := func(sr *helper.StreamResult, err *types.NewAPIError) {
		if err == nil {
			sr.Stop(nil)
			return
		}
		sr.Stop(err)
	}

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		var claudeResponse dto.ClaudeResponse
		if err := common.UnmarshalJsonStr(data, &claudeResponse); err != nil {
			logger.LogError(c, common.LogText("failed to unmarshal Claude stream event: %s", err.Error()))
			info.StreamStatus.MarkFailed(string(types.ErrorCodeBadResponseBody), "upstream_error", http.StatusBadGateway)
			apiErr := types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusBadGateway)
			if failResponsesStream(err) {
				sr.Stop(apiErr)
				return
			}
			streamErr = apiErr
			sr.Stop(streamErr)
			return
		}
		if claudeError := claudeResponse.GetClaudeError(); claudeError != nil && claudeError.Type != "" {
			status := inferClaudeStreamErrorStatus(claudeError.Type)
			info.StreamStatus.MarkFailed(claudeError.Type, claudeError.Type, status)
			apiErr := types.WithClaudeError(*claudeError, status)
			if failResponsesStream(fmt.Errorf("%s", claudeError.Message)) {
				sr.Stop(apiErr)
				return
			}
			streamErr = apiErr
			sr.Stop(streamErr)
			return
		}

		if claudeResponse.StopReason != "" {
			maybeMarkClaudeRefusal(c, info, claudeResponse.StopReason)
		}
		if claudeResponse.Delta != nil && claudeResponse.Delta.StopReason != nil {
			maybeMarkClaudeRefusal(c, info, *claudeResponse.Delta.StopReason)
		}
		if claudeResponse.Type == "message_stop" {
			info.StreamStatus.MarkCompleted()
		}
		if claudeResponse.Type == "message_start" && claudeResponse.Message != nil {
			info.ObserveResponseModel(claudeResponse.Message.Model)
			info.UpstreamModelName = claudeResponse.Message.Model
		}
		FormatClaudeResponseInfo(&claudeResponse, nil, claudeInfo)
		countClaudeStreamBillableTools(info, &claudeResponse)
		hostedEvents, consumed, err := hostedBridge.Convert(&claudeResponse, state)
		if err != nil {
			info.StreamStatus.MarkFailed(string(types.ErrorCodeBadResponse), "upstream_error", http.StatusBadGateway)
			apiErr := types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
			if failResponsesStream(err) {
				sr.Stop(apiErr)
				return
			}
			streamErr = apiErr
			sr.Stop(streamErr)
			return
		}
		for _, event := range hostedEvents {
			if !sendResponsesEvent(event.Type, event.Payload) {
				stopScanner(sr, streamErr)
				return
			}
		}
		if consumed {
			return
		}

		results, err := service.ConvertStreamResponseChunk(c, info, state, &claudeResponse)
		if err != nil {
			info.StreamStatus.MarkFailed(string(types.ErrorCodeBadResponse), "upstream_error", http.StatusBadGateway)
			apiErr := types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
			if failResponsesStream(err) {
				sr.Stop(apiErr)
				return
			}
			streamErr = apiErr
			sr.Stop(streamErr)
			return
		}
		for _, result := range results {
			if !sendResult(result) {
				stopScanner(sr, streamErr)
				return
			}
		}
	})

	info.StreamStatus.RequireTerminal()

	if streamErr != nil {
		if c.Writer == nil || !c.Writer.Written() {
			return nil, streamErr
		}
		finalizeClaudeStreamUsage(c, info, claudeInfo)
		writeMidStreamError(streamErr)
		return claudeInfo.Usage, nil
	}
	if streamFailed {
		finalizeClaudeStreamUsage(c, info, claudeInfo)
		return claudeInfo.Usage, nil
	}

	var interruptErr *types.NewAPIError
	if info.StreamStatus.EndReason == relaycommon.StreamEndReasonTimeout || info.StreamStatus.EndReason == relaycommon.StreamEndReasonScannerErr {
		errMsg := "upstream claude stream interrupted"
		if info.StreamStatus.EndError != nil {
			errMsg = info.StreamStatus.EndError.Error()
		}
		interruptErr = types.NewOpenAIError(errors.New(errMsg), types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
		if info.StreamStatus.ResponseOutcome() == "" {
			info.StreamStatus.MarkFailed(string(types.ErrorCodeReadResponseBodyFailed), "upstream_error", http.StatusBadGateway)
		}
	} else if info.StreamStatus.EndReason == relaycommon.StreamEndReasonEOF && info.StreamStatus.ResponseOutcome() == "" {
		hasDeliveredText := claudeInfo.ResponseText.Len() > 0 || claudeInfo.ToolUseCount > 0 || claudeInfo.Usage.CompletionTokens > 0
		if !hasDeliveredText {
			info.StreamStatus.MarkFailed(string(types.ErrorCodeEmptyResponse), "upstream_error", http.StatusBadGateway)
			interruptErr = types.NewOpenAIError(errors.New("upstream closed claude stream before producing output"), types.ErrorCodeEmptyResponse, http.StatusBadGateway)
		} else {
			info.StreamStatus.MarkIncomplete("stream_eof")
			interruptErr = types.NewOpenAIError(errors.New("upstream claude stream closed unexpectedly before completion"), types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
		}
	}
	if interruptErr != nil {
		if c.Writer == nil || !c.Writer.Written() {
			return nil, interruptErr
		}
		finalizeClaudeStreamUsage(c, info, claudeInfo)
		writeMidStreamError(interruptErr)
		return claudeInfo.Usage, nil
	}

	if info.StreamStatus.EndReason == relaycommon.StreamEndReasonClientGone {
		finalizeClaudeStreamUsage(c, info, claudeInfo)
		return claudeInfo.Usage, nil
	}

	HandleStreamFinalResponse(c, info, claudeInfo)
	openAIUsage := buildOpenAIStyleUsageFromClaudeUsage(claudeInfo.Usage)
	state.SetUsage(&openAIUsage)
	finalResults, err := service.FinalizeStreamResponse(c, info, state)
	if err != nil {
		if c.Writer != nil && c.Writer.Written() {
			writeMidStreamError(types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway))
			return claudeInfo.Usage, nil
		}
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}
	for _, result := range finalResults {
		if !sendResult(result) {
			if c.Writer != nil && c.Writer.Written() {
				return claudeInfo.Usage, nil
			}
			return nil, streamErr
		}
	}
	return claudeInfo.Usage, nil
}
