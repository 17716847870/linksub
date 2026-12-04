package service

import (
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func ConvertResponse(c *gin.Context, info *relaycommon.RelayInfo, target types.RelayFormat, response any) (*relayconvert.ResponseResult, error) {
	ctx := converterContext(c)
	result, err := relayconvert.ConvertResponse(ctx, info, target, response)
	if result != nil {
		info.RecordConversionDiagnostics(ctx, result.Diagnostics)
	}
	return result, err
}

func ConvertStreamResponse(c *gin.Context, info *relaycommon.RelayInfo, target types.RelayFormat, response any) (*relayconvert.ResponseResult, error) {
	ctx := converterContext(c)
	result, err := relayconvert.ConvertStreamResponse(ctx, info, target, response)
	if result != nil {
		info.RecordConversionDiagnostics(ctx, result.Diagnostics)
	}
	return result, err
}

func ConvertStreamResponseChunk(c *gin.Context, info *relaycommon.RelayInfo, state *relayconvert.ResponseStreamState, response any) ([]relayconvert.ResponseResult, error) {
	ctx := converterContext(c)
	results, err := relayconvert.ConvertStreamResponseChunk(ctx, info, state, response)
	if state != nil {
		info.RecordConversionDiagnostics(ctx, state.Diagnostics())
	}
	return results, err
}

func FinalizeStreamResponse(c *gin.Context, info *relaycommon.RelayInfo, state *relayconvert.ResponseStreamState) ([]relayconvert.ResponseResult, error) {
	ctx := converterContext(c)
	results, err := relayconvert.FinalizeStreamResponse(ctx, info, state)
	if state != nil {
		info.RecordConversionDiagnostics(ctx, state.Diagnostics())
	}
	return results, err
}
