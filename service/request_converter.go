package service

import (
	"context"
	"fmt"
	"reflect"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func init() {
	relayconvert.SetMediaResolver(relayconvert.MediaResolver{
		// relayconvert is gin-free and wraps ctx (e.g. with convdiag); recover
		// the gin context via gin.ContextKey so file caching/cleanup keeps working.
		GetBase64Data: func(ctx context.Context, source types.FileSource, reason ...string) (string, string, error) {
			var ginCtx *gin.Context
			if ctx != nil {
				if direct, ok := ctx.(*gin.Context); ok {
					ginCtx = direct
				} else {
					nonNil := true
					switch v := reflect.ValueOf(ctx); v.Kind() {
					case reflect.Chan, reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice:
						nonNil = !v.IsNil()
					}
					if nonNil {
						ginCtx, _ = ctx.Value(gin.ContextKey).(*gin.Context)
					}
				}
			}
			return GetBase64Data(ginCtx, source, reason...)
		},
		DecodeBase64FileData: DecodeBase64FileData,
	})
}

func converterContext(c *gin.Context) context.Context {
	if c == nil {
		return context.Background()
	}
	return c
}

func ConvertRequest(c *gin.Context, info *relaycommon.RelayInfo, target types.RelayFormat, request any) (*relayconvert.RequestResult, error) {
	ctx := converterContext(c)
	result, err := relayconvert.ConvertRequest(ctx, info, target, request)
	if result != nil {
		info.RecordConversionDiagnostics(ctx, result.Diagnostics)
	}
	return result, err
}

func ConvertRequestByID(c *gin.Context, info *relaycommon.RelayInfo, converter string, request any) (*relayconvert.RequestResult, error) {
	ctx := converterContext(c)
	result, err := relayconvert.ConvertRequestByID(ctx, info, converter, request)
	if result != nil {
		info.RecordConversionDiagnostics(ctx, result.Diagnostics)
	}
	return result, err
}

func ConvertRequestVia(c *gin.Context, info *relaycommon.RelayInfo, request any, path ...types.RelayFormat) (*relayconvert.RequestResult, error) {
	ctx := converterContext(c)
	result, err := relayconvert.ConvertRequestVia(ctx, info, request, path...)
	if result != nil {
		info.RecordConversionDiagnostics(ctx, result.Diagnostics)
	}
	return result, err
}

func ClaudeToOpenAIRequest(claudeRequest dto.ClaudeRequest, info *relaycommon.RelayInfo) (*dto.GeneralOpenAIRequest, error) {
	result, err := ConvertRequest(nil, info, types.RelayFormatOpenAI, &claudeRequest)
	if err != nil {
		return nil, err
	}
	openAIRequest, ok := result.Value.(*dto.GeneralOpenAIRequest)
	if !ok {
		return nil, fmt.Errorf("expected OpenAI chat completions request, got %T", result.Value)
	}
	return openAIRequest, nil
}

func GeminiToOpenAIRequest(geminiRequest *dto.GeminiChatRequest, info *relaycommon.RelayInfo) (*dto.GeneralOpenAIRequest, error) {
	result, err := ConvertRequest(nil, info, types.RelayFormatOpenAI, geminiRequest)
	if err != nil {
		return nil, err
	}
	openAIRequest, ok := result.Value.(*dto.GeneralOpenAIRequest)
	if !ok {
		return nil, fmt.Errorf("expected OpenAI chat completions request, got %T", result.Value)
	}
	return openAIRequest, nil
}
