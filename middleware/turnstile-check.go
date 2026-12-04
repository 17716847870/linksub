package middleware

import (
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	captcha "github.com/alibabacloud-go/captcha-20230305/client"
	openapi "github.com/alibabacloud-go/darabonba-openapi/v2/utils"
	"github.com/alibabacloud-go/tea/dara"
	"github.com/gin-gonic/gin"
)

var botProtectionHTTPClient = &http.Client{Timeout: 8 * time.Second}
var newAliyunCaptchaClient = captcha.NewClient

// TurnstileCheck retains the existing middleware API while selecting the provider
// exclusively from server configuration. A browser cannot choose a weaker provider.
func TurnstileCheck() gin.HandlerFunc {
	return func(c *gin.Context) {
		settings := common.GetBotProtectionSettings()
		if !settings.Enabled {
			c.Next()
			return
		}
		if !settings.Configured() {
			common.SysLog(common.LogText("Bot protection configuration unavailable: path=%s ip=%s", c.FullPath(), c.ClientIP()))
			common.ApiErrorT(c, "Human verification is unavailable. Please try again later.")
			c.Abort()
			return
		}
		token := c.GetHeader("X-Captcha-Token")
		// Compatibility for existing Turnstile clients only. New clients use a header
		// so usable proof values do not appear in request URLs and access logs.
		if token == "" && settings.Provider == "turnstile" {
			token = c.Query("turnstile")
		}
		if token == "" || len(token) > 16384 || strings.ContainsAny(token, "\r\n") {
			common.SysLog(common.LogText("Bot protection proof missing or invalid: path=%s ip=%s", c.FullPath(), c.ClientIP()))
			common.ApiErrorT(c, "Human verification is required")
			c.Abort()
			return
		}

		verified := false
		switch settings.Provider {
		case "aliyun":
			endpoint := "captcha.cn-shanghai.aliyuncs.com"
			if settings.Region == "sgp" {
				endpoint = "captcha.ap-southeast-1.aliyuncs.com"
			}
			client, err := newAliyunCaptchaClient(&openapi.Config{
				AccessKeyId:     &settings.AccessKeyID,
				AccessKeySecret: &settings.AccessKeySecret,
				Endpoint:        &endpoint,
			})
			if err == nil {
				response, verifyErr := client.VerifyIntelligentCaptchaWithOptions(&captcha.VerifyIntelligentCaptchaRequest{
					CaptchaVerifyParam: &token,
					SceneId:            &settings.SceneID,
				}, &dara.RuntimeOptions{
					ConnectTimeout: dara.Int(3000), ReadTimeout: dara.Int(5000), Autoretry: dara.Bool(false),
				})
				// T002 is the provider's fail-open QPS fallback and T005 is test mode.
				// Neither is evidence of a successful production challenge.
				verified = verifyErr == nil && response != nil && response.Body != nil &&
					dara.BoolValue(response.Body.Success) && response.Body.Result != nil &&
					dara.BoolValue(response.Body.Result.VerifyResult) && dara.StringValue(response.Body.Result.VerifyCode) == "T001"
			}
		case "turnstile":
			body := url.Values{"secret": {settings.SecretKey}, "response": {token}, "remoteip": {c.ClientIP()}}
			request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost,
				"https://challenges.cloudflare.com/turnstile/v0/siteverify", strings.NewReader(body.Encode()))
			if err == nil {
				request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
				response, requestErr := botProtectionHTTPClient.Do(request)
				if requestErr == nil {
					defer response.Body.Close()
					var result struct {
						Success bool `json:"success"`
					}
					verified = response.StatusCode == http.StatusOK &&
						common.DecodeJson(io.LimitReader(response.Body, 65536), &result) == nil && result.Success
				}
			}
		}
		if !verified {
			// Never log the proof, cloud credentials, request body, or provider error text.
			common.SysLog(common.LogText("Bot protection rejected request: provider=%s path=%s ip=%s", settings.Provider, c.FullPath(), c.ClientIP()))
			common.ApiErrorT(c, "Human verification failed or expired. Please verify again.")
			c.Abort()
			return
		}
		c.Next()
	}
}
