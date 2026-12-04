package middleware

import (
	"context"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	captcha "github.com/alibabacloud-go/captcha-20230305/client"
	openapi "github.com/alibabacloud-go/darabonba-openapi/v2/utils"
	"github.com/alibabacloud-go/tea/dara"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupBotProtection(t *testing.T, provider string) {
	t.Helper()
	common.OptionMapRWMutex.Lock()
	oldMap := maps.Clone(common.OptionMap)
	oldEnabled, oldSite, oldSecret := common.TurnstileCheckEnabled, common.TurnstileSiteKey, common.TurnstileSecretKey
	common.OptionMap = map[string]string{
		"BotProtectionProvider": provider, "AliyunCaptchaRegion": "cn",
		"AliyunCaptchaPrefix": "test-prefix", "AliyunCaptchaSceneId": "server-scene",
		"AliyunCaptchaAccessKeyId": "test-access-id", "AliyunCaptchaAccessKeySecret": "private-cloud-secret",
	}
	common.TurnstileCheckEnabled = true
	common.TurnstileSiteKey, common.TurnstileSecretKey = "site", "cloudflare-secret"
	common.OptionMapRWMutex.Unlock()
	factory, httpClient := newAliyunCaptchaClient, botProtectionHTTPClient
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = oldMap
		common.TurnstileCheckEnabled, common.TurnstileSiteKey, common.TurnstileSecretKey = oldEnabled, oldSite, oldSecret
		common.OptionMapRWMutex.Unlock()
		newAliyunCaptchaClient, botProtectionHTTPClient = factory, httpClient
	})
}

func protectedCaptchaRequest(token, query string) *httptest.ResponseRecorder {
	router := gin.New()
	router.POST("/send-email", TurnstileCheck(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	req := httptest.NewRequest(http.MethodPost, "/send-email"+query, nil)
	if token != "" {
		req.Header.Set("X-Captcha-Token", token)
	}
	result := httptest.NewRecorder()
	router.ServeHTTP(result, req)
	return result
}

func TestAliyunCaptchaProtectsBusinessAction(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		status     int
		allowed    bool
	}{
		{"verified production proof", `{"Success":true,"Result":{"VerifyResult":true,"VerifyCode":"T001"}}`, 200, true},
		{"risk rejected", `{"Success":true,"Result":{"VerifyResult":false,"VerifyCode":"F001"}}`, 200, false},
		{"expired proof", `{"Success":true,"Result":{"VerifyResult":false,"VerifyCode":"F019"}}`, 200, false},
		{"replayed V3 proof", `{"Success":true,"Result":{"VerifyResult":false,"VerifyCode":"F018"}}`, 200, false},
		{"different scene", `{"Success":true,"Result":{"VerifyResult":false,"VerifyCode":"F012"}}`, 200, false},
		{"fail open fallback", `{"Success":true,"Result":{"VerifyResult":true,"VerifyCode":"T002"}}`, 200, false},
		{"test mode", `{"Success":true,"Result":{"VerifyResult":true,"VerifyCode":"T005"}}`, 200, false},
		{"request failed", `{"Success":false,"Result":{"VerifyResult":true,"VerifyCode":"T001"}}`, 200, false},
		{"missing result", `{"Success":true}`, 200, false},
		{"malformed response", `{`, 200, false},
		{"provider unavailable", `{"Message":"private-cloud-secret"}`, 503, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupBotProtection(t, "aliyun")
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodPost, r.Method)
				require.NoError(t, r.ParseForm())
				assert.Equal(t, "server-scene", r.Form.Get("SceneId"))
				assert.Equal(t, "opaque-proof", r.Form.Get("CaptchaVerifyParam"))
				assert.NotEmpty(t, r.Header.Get("Authorization"))
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()
			newAliyunCaptchaClient = func(config *openapi.Config) (*captcha.Client, error) {
				assert.Equal(t, "captcha.cn-shanghai.aliyuncs.com", dara.StringValue(config.Endpoint))
				config.Endpoint = dara.String(strings.TrimPrefix(server.URL, "http://"))
				config.Protocol = dara.String("HTTP")
				return captcha.NewClient(config)
			}
			result := protectedCaptchaRequest("opaque-proof", "?provider=turnstile")
			if tc.allowed {
				assert.Equal(t, http.StatusNoContent, result.Code)
			} else {
				assert.NotEqual(t, http.StatusNoContent, result.Code)
				assert.Contains(t, result.Body.String(), "Human verification failed")
			}
			assert.NotContains(t, result.Body.String(), "opaque-proof")
			assert.NotContains(t, result.Body.String(), "private-cloud-secret")
		})
	}
}

func TestBotProtectionCannotBeBypassedWithMissingProofOrProvider(t *testing.T) {
	for _, tc := range []struct{ name, provider, token, query string }{
		{"missing proof", "aliyun", "", ""},
		{"legacy query cannot satisfy aliyun", "aliyun", "", "?turnstile=legacy-proof"},
		{"oversized proof", "aliyun", strings.Repeat("x", 16385), ""},
		{"unknown provider", "unexpected", "proof", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupBotProtection(t, tc.provider)
			newAliyunCaptchaClient = func(*openapi.Config) (*captcha.Client, error) {
				t.Error("invalid proof must not call the verification service")
				return nil, errors.New("unexpected call")
			}
			result := protectedCaptchaRequest(tc.token, tc.query)
			assert.NotEqual(t, http.StatusNoContent, result.Code)
		})
	}
}

func TestAliyunUnavailableFailsClosedAndUsesRegionalEndpoint(t *testing.T) {
	setupBotProtection(t, "aliyun")
	common.OptionMap["AliyunCaptchaRegion"] = "sgp"
	newAliyunCaptchaClient = func(config *openapi.Config) (*captcha.Client, error) {
		assert.Equal(t, "captcha.ap-southeast-1.aliyuncs.com", dara.StringValue(config.Endpoint))
		return nil, errors.New("cloud request failed: private-cloud-secret")
	}
	result := protectedCaptchaRequest("proof", "")
	assert.NotEqual(t, http.StatusNoContent, result.Code)
	assert.NotContains(t, result.Body.String(), "private-cloud-secret")
	common.TurnstileCheckEnabled = false
	assert.Equal(t, http.StatusNoContent, protectedCaptchaRequest("", "").Code)
}

func TestBotProtectionConfiguration(t *testing.T) {
	setupBotProtection(t, "turnstile")
	require.NoError(t, common.ValidateBotProtectionOption("BotProtectionProvider", "aliyun"))
	delete(common.OptionMap, "AliyunCaptchaAccessKeySecret")
	require.Error(t, common.ValidateBotProtectionOption("BotProtectionProvider", "aliyun"))
	require.Error(t, common.ValidateBotProtectionOption("TurnstileSecretKey", ""))
	require.Error(t, common.ValidateBotProtectionOption("BotProtectionProvider", "unknown"))
	require.Error(t, common.ValidateBotProtectionOption("AliyunCaptchaRegion", "unknown"))
	common.TurnstileCheckEnabled = false
	require.NoError(t, common.ValidateBotProtectionOption("BotProtectionProvider", "aliyun"))
	common.OptionMap["BotProtectionProvider"] = "aliyun"
	require.Error(t, common.ValidateBotProtectionOption("TurnstileCheckEnabled", "true"))
	common.OptionMap["AliyunCaptchaAccessKeySecret"] = "restored-secret"
	require.NoError(t, common.ValidateBotProtectionOption("TurnstileCheckEnabled", "true"))
}

type captchaRoundTripper func(*http.Request) (*http.Response, error)

func (f captchaRoundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestTurnstileCompatibilityAndUnavailableResponse(t *testing.T) {
	setupBotProtection(t, "turnstile")
	botProtectionHTTPClient = &http.Client{Transport: captchaRoundTripper(func(r *http.Request) (*http.Response, error) {
		require.NoError(t, r.ParseForm())
		assert.Equal(t, "legacy-proof", r.Form.Get("response"))
		assert.Equal(t, "cloudflare-secret", r.Form.Get("secret"))
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"success":true}`)), Header: make(http.Header)}, nil
	})}
	assert.Equal(t, http.StatusNoContent, protectedCaptchaRequest("", "?turnstile=legacy-proof").Code)
	botProtectionHTTPClient = &http.Client{Transport: captchaRoundTripper(func(*http.Request) (*http.Response, error) {
		return nil, context.DeadlineExceeded
	})}
	assert.NotEqual(t, http.StatusNoContent, protectedCaptchaRequest("proof", "").Code)
}
