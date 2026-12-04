package logger

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type typedNilContext struct {
	context.Context
}

func (c *typedNilContext) Value(key any) any {
	return c.Context.Value(key)
}

func TestLogHandlesTypedNilContexts(t *testing.T) {
	gin.SetMode(gin.TestMode)

	prevDebug := common.DebugEnabled
	common.LogWriterMu.Lock()
	prevOut, prevErr := gin.DefaultWriter, gin.DefaultErrorWriter
	var outBuf, errBuf bytes.Buffer
	gin.DefaultWriter = &outBuf
	gin.DefaultErrorWriter = &errBuf
	common.LogWriterMu.Unlock()
	common.DebugEnabled = true
	t.Cleanup(func() {
		common.DebugEnabled = prevDebug
		common.LogWriterMu.Lock()
		gin.DefaultWriter, gin.DefaultErrorWriter = prevOut, prevErr
		common.LogWriterMu.Unlock()
	})

	validCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	validCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	validCtx.Set(common.RequestIdKey, "req-logger-123")

	var typedNilGin *gin.Context
	var typedNilCustom *typedNilContext

	cases := []struct {
		name   string
		ctx    context.Context
		wantID string
	}{
		{name: "untyped nil", ctx: nil, wantID: "SYSTEM"},
		{name: "typed nil gin context", ctx: typedNilGin, wantID: "SYSTEM"},
		{name: "typed nil custom context", ctx: typedNilCustom, wantID: "SYSTEM"},
		{name: "valid gin context", ctx: validCtx, wantID: "req-logger-123"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			outBuf.Reset()
			errBuf.Reset()

			require.NotPanics(t, func() {
				LogDebug(tc.ctx, "debug message %s", tc.name)
				LogInfo(tc.ctx, "info message")
				LogWarn(tc.ctx, "warn message %d", 1)
				LogError(tc.ctx, "error message")
			})

			assert.Contains(t, outBuf.String(), "| "+tc.wantID+" | info message")
			assert.Contains(t, errBuf.String(), "| "+tc.wantID+" | debug message "+tc.name)
			assert.Contains(t, errBuf.String(), "| "+tc.wantID+" | warn message 1")
			assert.Contains(t, errBuf.String(), "| "+tc.wantID+" | error message")
		})
	}
}
