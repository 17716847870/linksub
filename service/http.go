package service

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"

	"github.com/gin-gonic/gin"
)

var (
	responseModelMarker        = []byte(`"model"`)
	responseModelVersionMarker = []byte(`"modelVersion"`)
	responseFieldMarker        = []byte(`"response"`)
	messageFieldMarker         = []byte(`"message"`)
	sessionFieldMarker         = []byte(`"session"`)
)

// RewriteResponseModelPayload ensures downstream responses declare the exact
// model name requested by the client instead of an upstream or mapped model
// name. It runs at downstream write boundaries after upstream model
// observation, so internal logs, routing, and billing keep the raw upstream
// declaration.
func RewriteResponseModelPayload(c *gin.Context, payload []byte) []byte {
	if c == nil || len(payload) == 0 {
		return payload
	}
	requestedModel := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	if requestedModel == "" {
		return payload
	}
	trimmed := bytes.TrimLeft(payload, " \t\r\n")
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return payload
	}
	hasModel := bytes.Contains(trimmed, responseModelMarker)
	hasModelVersion := bytes.Contains(trimmed, responseModelVersionMarker)
	if !hasModel && !hasModelVersion {
		return payload
	}

	patched := payload
	rewritePath := func(path string) {
		res := ojson.GetBytesNoCopy(patched, path)
		if res.Type != ojson.String || res.Str == "" || res.Str == requestedModel {
			return
		}
		if next, err := ojson.SetBytes(patched, path, requestedModel); err == nil {
			patched = next
		}
	}

	if hasModel {
		rewritePath("model")
		if bytes.Contains(trimmed, responseFieldMarker) {
			rewritePath("response.model")
		}
		if bytes.Contains(trimmed, messageFieldMarker) {
			rewritePath("message.model")
		}
		if bytes.Contains(trimmed, sessionFieldMarker) {
			rewritePath("session.model")
		}
	}
	if hasModelVersion {
		rewritePath("modelVersion")
	}
	return patched
}

// RewriteResponseModelPayloadString is the string fast path for SSE frames.
// It inspects fields in place before allocating so matching or model-free
// chunks perform zero allocations.
func RewriteResponseModelPayloadString(c *gin.Context, data string) string {
	if c == nil || data == "" {
		return data
	}
	requestedModel := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	if requestedModel == "" {
		return data
	}
	trimmed := strings.TrimLeft(data, " \t\r\n")
	if trimmed == "" || trimmed[0] != '{' {
		return data
	}
	hasModel := strings.Contains(trimmed, `"model"`)
	hasModelVersion := strings.Contains(trimmed, `"modelVersion"`)
	if !hasModel && !hasModelVersion {
		return data
	}

	patched := data
	rewritePath := func(path string) {
		res := ojson.Get(patched, path)
		if res.Type != ojson.String || res.Str == "" || res.Str == requestedModel {
			return
		}
		if next, err := ojson.Set(patched, path, requestedModel); err == nil {
			patched = next
		}
	}

	if hasModel {
		rewritePath("model")
		if strings.Contains(trimmed, `"response"`) {
			rewritePath("response.model")
		}
		if strings.Contains(trimmed, `"message"`) {
			rewritePath("message.model")
		}
		if strings.Contains(trimmed, `"session"`) {
			rewritePath("session.model")
		}
	}
	if hasModelVersion {
		rewritePath("modelVersion")
	}
	return patched
}

func CloseResponseBodyGracefully(httpResponse *http.Response) {
	if httpResponse == nil || httpResponse.Body == nil {
		return
	}
	err := httpResponse.Body.Close()
	if err != nil {
		common.SysError(common.LogText("failed to close response body: %s", err.Error()))
	}
}

// ShouldCopyUpstreamHeader checks whether a given upstream response header
// should be copied to the client response. It returns false for Content-Length
// (managed separately) and X-Oneapi-Request-Id (to preserve the local instance
// ID). When the upstream header is X-Oneapi-Request-Id, the value is captured
// into the Gin context for later logging.
func ShouldCopyUpstreamHeader(c *gin.Context, k string, v []string) bool {
	if strings.EqualFold(k, "Content-Length") {
		return false
	}
	if strings.EqualFold(k, common.RequestIdKey) {
		if c != nil && len(v) > 0 {
			c.Set(common.UpstreamRequestIdKey, v[0])
		}
		return false
	}
	return true
}

func IOCopyBytesGracefully(c *gin.Context, src *http.Response, data []byte) {
	if c.Writer == nil {
		return
	}

	data = RewriteResponseModelPayload(c, data)
	body := io.NopCloser(bytes.NewBuffer(data))

	// We shouldn't set the header before we parse the response body, because the parse part may fail.
	// And then we will have to send an error response, but in this case, the header has already been set.
	// So the httpClient will be confused by the response.
	// For example, Postman will report error, and we cannot check the response at all.
	if src != nil {
		for k, v := range src.Header {
			if !ShouldCopyUpstreamHeader(c, k, v) {
				continue
			}
			c.Writer.Header().Set(k, v[0])
		}
	}

	// set Content-Length header manually BEFORE calling WriteHeader
	c.Writer.Header().Set("Content-Length", fmt.Sprintf("%d", len(data)))

	// Write header with status code (this sends the headers)
	if src != nil {
		c.Writer.WriteHeader(src.StatusCode)
	} else {
		c.Writer.WriteHeader(http.StatusOK)
	}

	_, err := io.Copy(c.Writer, body)
	if err != nil {
		logger.LogError(c, common.LogText("failed to copy response body: %s", err.Error()))
	}
	c.Writer.Flush()
}
