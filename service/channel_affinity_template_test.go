package service

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func buildChannelAffinityTemplateContextForTest(meta channelAffinityMeta) *gin.Context {
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	setChannelAffinityContext(ctx, meta)
	return ctx
}

func TestApplyChannelAffinityOverrideTemplate_NoTemplate(t *testing.T) {
	ctx := buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
		RuleName: "rule-no-template",
	})
	base := map[string]any{
		"temperature": 0.7,
	}

	merged, applied := ApplyChannelAffinityOverrideTemplate(ctx, base)
	require.False(t, applied)
	require.Equal(t, base, merged)
}

func TestApplyChannelAffinityOverrideTemplate_MergeTemplate(t *testing.T) {
	ctx := buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
		RuleName: "rule-with-template",
		ParamTemplate: map[string]any{
			"temperature": 0.2,
			"top_p":       0.95,
		},
		UsingGroup:     "default",
		ModelName:      "gpt-4.1",
		RequestPath:    "/v1/responses",
		KeySourceType:  "gjson",
		KeySourcePath:  "prompt_cache_key",
		KeyHint:        "abcd...wxyz",
		KeyFingerprint: "abcd1234",
	})
	base := map[string]any{
		"temperature": 0.7,
		"max_tokens":  2000,
	}

	merged, applied := ApplyChannelAffinityOverrideTemplate(ctx, base)
	require.True(t, applied)
	require.Equal(t, 0.7, merged["temperature"])
	require.Equal(t, 0.95, merged["top_p"])
	require.Equal(t, 2000, merged["max_tokens"])
	require.Equal(t, 0.7, base["temperature"])

	anyInfo, ok := ctx.Get(ginKeyChannelAffinityLogInfo)
	require.True(t, ok)
	info, ok := anyInfo.(map[string]any)
	require.True(t, ok)
	overrideInfoAny, ok := info["override_template"]
	require.True(t, ok)
	overrideInfo, ok := overrideInfoAny.(map[string]any)
	require.True(t, ok)
	require.Equal(t, true, overrideInfo["applied"])
	require.Equal(t, "rule-with-template", overrideInfo["rule_name"])
	require.EqualValues(t, 2, overrideInfo["param_override_keys"])
}

func TestApplyChannelAffinityOverrideTemplate_MergeOperations(t *testing.T) {
	ctx := buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
		RuleName: "rule-with-ops-template",
		ParamTemplate: map[string]any{
			"operations": []map[string]any{
				{
					"mode":  "pass_headers",
					"value": []string{"Originator"},
				},
			},
		},
	})
	base := map[string]any{
		"temperature": 0.7,
		"operations": []map[string]any{
			{
				"path":  "model",
				"mode":  "trim_prefix",
				"value": "openai/",
			},
		},
	}

	merged, applied := ApplyChannelAffinityOverrideTemplate(ctx, base)
	require.True(t, applied)
	require.Equal(t, 0.7, merged["temperature"])

	opsAny, ok := merged["operations"]
	require.True(t, ok)
	ops, ok := opsAny.([]any)
	require.True(t, ok)
	require.Len(t, ops, 2)

	firstOp, ok := ops[0].(map[string]any)
	require.True(t, ok)
	require.Equal(t, "pass_headers", firstOp["mode"])

	secondOp, ok := ops[1].(map[string]any)
	require.True(t, ok)
	require.Equal(t, "trim_prefix", secondOp["mode"])
}

func TestShouldSkipRetryAfterChannelAffinityFailure(t *testing.T) {
	tests := []struct {
		name string
		ctx  func() *gin.Context
		want bool
	}{
		{
			name: "nil context",
			ctx: func() *gin.Context {
				return nil
			},
			want: false,
		},
		{
			name: "explicit skip retry flag in context",
			ctx: func() *gin.Context {
				ctx := buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
					RuleName:   "rule-explicit-flag",
					SkipRetry:  false,
					UsingGroup: "default",
					ModelName:  "gpt-5",
				})
				ctx.Set(ginKeyChannelAffinitySkipRetry, true)
				return ctx
			},
			want: true,
		},
		{
			name: "fallback to matched rule meta",
			ctx: func() *gin.Context {
				return buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
					RuleName:   "rule-skip-retry",
					SkipRetry:  true,
					UsingGroup: "default",
					ModelName:  "gpt-5",
				})
			},
			want: true,
		},
		{
			name: "no flag and no skip retry meta",
			ctx: func() *gin.Context {
				return buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
					RuleName:   "rule-no-skip-retry",
					SkipRetry:  false,
					UsingGroup: "default",
					ModelName:  "gpt-5",
				})
			},
			want: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			require.Equal(t, tt.want, ShouldSkipRetryAfterChannelAffinityFailure(tt.ctx()))
		})
	}
}

func TestExtractChannelAffinityValue_RequestHeader(t *testing.T) {
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	ctx.Request.Header.Set("X-Affinity-Key", " tenant-123 ")

	value := extractChannelAffinityValue(ctx, operation_setting.ChannelAffinityKeySource{
		Type: "request_header",
		Key:  "X-Affinity-Key",
	})

	require.Equal(t, "tenant-123", value)
}

func TestGetPreferredChannelByAffinity_RequestHeaderKeySource(t *testing.T) {
	gin.SetMode(gin.TestMode)

	rule := operation_setting.ChannelAffinityRule{
		Name:       "header-affinity",
		ModelRegex: []string{"^gpt-.*$"},
		PathRegex:  []string{"/v1/responses"},
		KeySources: []operation_setting.ChannelAffinityKeySource{
			{Type: "request_header", Key: "X-Affinity-Key"},
		},
		IncludeRuleName:  true,
		IncludeModelName: true,
	}

	affinityValue := fmt.Sprintf("header-hit-%d", time.Now().UnixNano())
	cacheKeySuffix := buildChannelAffinityCacheKeySuffix(rule, "gpt-5", "default", affinityValue)

	cache := getChannelAffinityCache()
	require.NoError(t, cache.SetWithTTL(cacheKeySuffix, 9528, time.Minute))
	t.Cleanup(func() {
		_, _ = cache.DeleteMany([]string{cacheKeySuffix})
	})

	setting := operation_setting.GetChannelAffinitySetting()
	originalRules := setting.Rules
	setting.Rules = append([]operation_setting.ChannelAffinityRule{rule}, originalRules...)
	t.Cleanup(func() {
		setting.Rules = originalRules
	})

	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	ctx.Request.Header.Set("X-Affinity-Key", affinityValue)

	channelID, found := GetPreferredChannelByAffinity(ctx, "gpt-5", "default")
	require.True(t, found)
	require.Equal(t, 9528, channelID)

	meta, ok := getChannelAffinityMeta(ctx)
	require.True(t, ok)
	require.Equal(t, "request_header", meta.KeySourceType)
	require.Equal(t, "X-Affinity-Key", meta.KeySourceKey)
	require.Equal(t, buildChannelAffinityKeyHint(affinityValue), meta.KeyHint)
}

func TestClearCurrentChannelAffinityCache(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cacheKeySuffix := fmt.Sprintf("codex cli trace:default:clear-current-%d", time.Now().UnixNano())
	cacheKeyFull := channelAffinityCacheNamespace + ":" + cacheKeySuffix
	cache := getChannelAffinityCache()
	require.NoError(t, cache.SetWithTTL(cacheKeySuffix, 9527, time.Minute))
	t.Cleanup(func() {
		_, _ = cache.DeleteMany([]string{cacheKeySuffix})
	})

	ctx := buildChannelAffinityTemplateContextForTest(channelAffinityMeta{
		CacheKey:   cacheKeyFull,
		TTLSeconds: 60,
		RuleName:   "codex cli trace",
		SkipRetry:  true,
	})
	require.True(t, ShouldSkipRetryAfterChannelAffinityFailure(ctx))

	deleted := ClearCurrentChannelAffinityCache(ctx)
	require.True(t, deleted)
	_, found, err := cache.Get(cacheKeySuffix)
	require.NoError(t, err)
	require.False(t, found)
	require.False(t, ShouldSkipRetryAfterChannelAffinityFailure(ctx))
}

func TestChannelAffinityHitCodexTemplatePassHeadersEffective(t *testing.T) {
	gin.SetMode(gin.TestMode)

	setting := operation_setting.GetChannelAffinitySetting()
	require.NotNil(t, setting)

	var codexRule *operation_setting.ChannelAffinityRule
	for i := range setting.Rules {
		rule := &setting.Rules[i]
		if strings.EqualFold(strings.TrimSpace(rule.Name), "codex cli trace") {
			codexRule = rule
			break
		}
	}
	require.NotNil(t, codexRule)

	affinityValue := fmt.Sprintf("pc-hit-%d", time.Now().UnixNano())
	cacheKeySuffix := buildChannelAffinityCacheKeySuffix(*codexRule, "gpt-5", "default", affinityValue)

	cache := getChannelAffinityCache()
	require.NoError(t, cache.SetWithTTL(cacheKeySuffix, 9527, time.Minute))
	t.Cleanup(func() {
		_, _ = cache.DeleteMany([]string{cacheKeySuffix})
	})

	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(fmt.Sprintf(`{"prompt_cache_key":"%s"}`, affinityValue)))
	ctx.Request.Header.Set("Content-Type", "application/json")

	channelID, found := GetPreferredChannelByAffinity(ctx, "gpt-5", "default")
	require.True(t, found)
	require.Equal(t, 9527, channelID)

	baseOverride := map[string]any{
		"temperature": 0.2,
	}
	mergedOverride, applied := ApplyChannelAffinityOverrideTemplate(ctx, baseOverride)
	require.True(t, applied)
	require.Equal(t, 0.2, mergedOverride["temperature"])

	info := &relaycommon.RelayInfo{
		RequestHeaders: map[string]string{
			"Originator": "Codex CLI",
			"Session_id": "sess-123",
			"User-Agent": "codex-cli-test",
		},
		ChannelMeta: &relaycommon.ChannelMeta{
			ParamOverride: mergedOverride,
			HeadersOverride: map[string]any{
				"X-Static": "legacy-static",
			},
		},
	}

	_, err := relaycommon.ApplyParamOverrideWithRelayInfo([]byte(`{"model":"gpt-5"}`), info)
	require.NoError(t, err)
	require.True(t, info.UseRuntimeHeadersOverride)

	require.Equal(t, "legacy-static", info.RuntimeHeadersOverride["x-static"])
	require.Equal(t, "Codex CLI", info.RuntimeHeadersOverride["originator"])
	require.Equal(t, "sess-123", info.RuntimeHeadersOverride["session_id"])
	require.Equal(t, "codex-cli-test", info.RuntimeHeadersOverride["user-agent"])

	_, exists := info.RuntimeHeadersOverride["x-codex-beta-features"]
	require.False(t, exists)
	_, exists = info.RuntimeHeadersOverride["x-codex-turn-metadata"]
	require.False(t, exists)
}

func TestMidjourneyPolicyAcceptance(t *testing.T) {
	for _, tc := range []struct {
		name       string
		status     int
		code       int
		properties map[string]any
		requestErr error
		accepted   bool
		reason     string
	}{
		{name: "submitted", status: 200, code: 1, accepted: true},
		{name: "existing task", status: 200, code: 21, accepted: true},
		{name: "queued", status: 200, code: 22, accepted: true},
		{name: "HTTP 200 with rejected prompt", status: 200, code: 24, reason: "non_retryable_error"},
		{name: "failed existing task", status: 200, code: 21, properties: map[string]any{"status": "FAILURE"}, reason: "task_accepted"},
		{name: "HTTP failure", status: 502, code: 1, reason: "non_retryable_error"},
		{name: "ambiguous transport failure", status: 502, requestErr: errors.New("connection reset"), reason: "non_retryable_error"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/imagine", strings.NewReader(`{}`))
			ctx.Set("channel_id", 7)
			state := RequestPolicy(ctx)
			state.BeginAttempt(&model.Channel{Id: 7}, "default")
			response := &dto.MidjourneyResponseWithStatusCode{StatusCode: tc.status, Response: dto.MidjourneyResponse{Code: tc.code, Properties: tc.properties}}
			accepted := RecordMidjourneyPolicyResponse(ctx, response, tc.requestErr)
			assert.Equal(t, tc.accepted, accepted)
			assert.False(t, state.Successful, "acceptance alone must not bind before local processing finishes")
			if accepted {
				MarkRequestPolicySuccess(ctx, nil)
				assert.True(t, state.Successful)
				return
			}
			events := state.Events()
			require.Len(t, events, 3)
			assert.Equal(t, PolicyDecision{Action: "failure", Reason: "upstream_failure", Source: "upstream"}, events[1].Decision)
			assert.Equal(t, tc.status, events[1].Status)
			assert.Equal(t, PolicyDecision{Action: "stop", Reason: tc.reason, Source: "system"}, events[2].Decision, "submissions are never replayed")
		})
	}
}

func TestSessionRulesInheritOrOverrideGlobalDefault(t *testing.T) {
	setting := operation_setting.GetChannelAffinitySetting()
	previous := *setting
	t.Cleanup(func() { *setting = previous })
	for _, globalMode := range []string{"", "off", "prefer", "strict"} {
		for _, tc := range []struct {
			name, mode, expected string
			skipRetry            bool
		}{
			{name: "inherit", mode: "inherit", expected: globalMode},
			{name: "override-strict", mode: "strict", expected: "strict"},
			{name: "override-prefer", mode: "prefer", expected: "prefer", skipRetry: true},
			{name: "override-off", mode: "off", expected: "off", skipRetry: true},
			{name: "legacy-strict", expected: "strict", skipRetry: true},
			{name: "legacy-prefer", expected: "prefer"},
		} {
			t.Run(globalMode+"/"+tc.name, func(t *testing.T) {
				expected := tc.expected
				if expected == "" {
					expected = "prefer"
				}
				source := "session_rule"
				if tc.mode == "inherit" {
					source = "global"
				}
				rule := operation_setting.ChannelAffinityRule{
					Name: tc.name, ModelRegex: []string{"^test-model$"},
					KeySources:  []operation_setting.ChannelAffinityKeySource{{Type: "request_header", Key: "X-Session"}},
					SessionMode: tc.mode, SkipRetryOnFailure: tc.skipRetry,
					ParamOverrideTemplate: map[string]any{"temperature": 0}, IncludeRuleName: true,
				}
				encoded, err := common.Marshal([]operation_setting.ChannelAffinityRule{rule})
				require.NoError(t, err)
				snapshot, err := model.BuildRequestPolicy(map[string]string{"RetryTimes": "2", "channel_affinity_setting.enabled": "true", "channel_affinity_setting.session_mode": globalMode, "channel_affinity_setting.rules": string(encoded)})
				require.NoError(t, err)
				*setting = snapshot.Affinity
				key := t.Name()
				cacheKey := buildChannelAffinityCacheKeySuffix(rule, "test-model", "default", key)
				cache := getChannelAffinityCache()
				require.NoError(t, cache.SetWithTTL(cacheKey, 1, time.Minute))
				t.Cleanup(func() { _, err := cache.DeleteMany([]string{cacheKey}); assert.NoError(t, err) })
				ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
				ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
				ctx.Request.Header.Set("X-Session", key)
				state := RequestPolicy(ctx)
				channelID, found := GetPreferredChannelByAffinity(ctx, "test-model", "default")
				assert.Equal(t, expected != "off", found)
				if found {
					assert.Equal(t, 1, channelID)
				}
				assert.Equal(t, expected, state.SessionMode)
				assert.Equal(t, source, state.SessionModeSource)
				assert.Equal(t, expected == "strict", ShouldSkipRetryAfterChannelAffinityFailure(ctx))
				decision := DecideRelayRetry(ctx, types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, http.StatusTooManyRequests), 2)
				if expected == "strict" {
					assert.Equal(t, PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}, decision)
				} else {
					assert.Equal(t, "retry", decision.Action)
				}
				events := state.Events()
				require.Len(t, events, 1)
				assert.Equal(t, PolicyDecision{Action: "match", Reason: "session_rule_matched", Source: "session_rule"}, events[0].Decision)
				assert.Equal(t, tc.name, events[0].Rule)
				transformed, applied := ApplyChannelAffinityOverrideTemplate(ctx, nil)
				assert.True(t, applied, "session behavior does not disable request transforms")
				assert.EqualValues(t, 0, transformed["temperature"])
				if expected == "off" {
					ctx.Set("channel_id", 9)
					RecordChannelAffinity(ctx, 9)
					cached, found, err := cache.Get(cacheKey)
					require.NoError(t, err)
					assert.True(t, found)
					assert.Equal(t, 1, cached, "off does not refresh session bindings")
					_, err = cache.DeleteMany([]string{cacheKey})
					require.NoError(t, err)
					RecordChannelAffinity(ctx, 9)
					_, found, err = cache.Get(cacheKey)
					require.NoError(t, err)
					assert.False(t, found, "off does not establish session bindings")
				}
			})
		}
	}
}

func TestChannelAffinityFailureUnbindAndCooldown(t *testing.T) {
	setting := operation_setting.GetChannelAffinitySetting()
	previous := *setting
	oldRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() {
		*setting = previous
		common.RedisEnabled = oldRedis
		ClearChannelAffinityCacheAll()
	})
	ClearChannelAffinityCacheAll()

	rule := operation_setting.ChannelAffinityRule{
		Name:            "ds-harness",
		ModelRegex:      []string{"^gpt-6\\.3-astra$"},
		KeySources:      []operation_setting.ChannelAffinityKeySource{{Type: "request_header", Key: "X-Session-ID"}},
		SessionMode:     "prefer",
		IncludeRuleName: true,
	}
	*setting = operation_setting.ChannelAffinitySetting{
		Enabled:                true,
		DefaultTTLSeconds:      3600,
		MaxEntries:             1000,
		FailureUnbindThreshold: 2,
		FailureCooldownSeconds: 300,
		FallbackTTLSeconds:     600,
		Rules:                  []operation_setting.ChannelAffinityRule{rule},
	}

	newReqCtx := func(sessionID string) *gin.Context {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		ctx.Request.Header.Set("X-Session-ID", sessionID)
		return ctx
	}

	seed := newReqCtx("sess-unbind")
	_, _ = GetPreferredChannelByAffinity(seed, "gpt-6.3-astra", "default")
	RecordChannelAffinity(seed, 159)

	// Non-upstream rejections (Chinese moderation 403, client_gone) do not count.
	nonUpstream := newReqCtx("sess-unbind")
	chID, found := GetPreferredChannelByAffinity(nonUpstream, "gpt-6.3-astra", "default")
	require.True(t, found)
	assert.Equal(t, 159, chID)
	RecordChannelAffinityFailure(nonUpstream, 159, types.NewOpenAIError(errors.New("内容审计命中风险规则"), "upstream", http.StatusForbidden), nil)
	clientGone := relaycommon.NewStreamStatus()
	clientGone.SetEndReason(relaycommon.StreamEndReasonClientGone, errors.New("canceled"))
	RecordChannelAffinityFailure(nonUpstream, 159, nil, clientGone)
	assert.False(t, IsChannelInAffinityCooldown(nonUpstream, 159))

	// First upstream failure preserves binding (protects cache on single blip).
	firstFail := newReqCtx("sess-unbind")
	chID, found = GetPreferredChannelByAffinity(firstFail, "gpt-6.3-astra", "default")
	require.True(t, found)
	assert.Equal(t, 159, chID)
	failedStream := relaycommon.NewStreamStatus()
	failedStream.SetEndReason(relaycommon.StreamEndReasonEOF, nil)
	failedStream.MarkFailed(string(types.ErrorCodeEmptyResponse), "upstream_error", http.StatusBadGateway)
	RecordChannelAffinityFailure(firstFail, 159, nil, failedStream)
	chID, found = GetPreferredChannelByAffinity(newReqCtx("sess-unbind"), "gpt-6.3-astra", "default")
	require.True(t, found, "first failure keeps affinity binding to preserve cache")
	assert.Equal(t, 159, chID)
	assert.False(t, IsChannelInAffinityCooldown(firstFail, 159))

	// A success resets the consecutive failure counter.
	recoverCtx := newReqCtx("sess-unbind")
	_, _ = GetPreferredChannelByAffinity(recoverCtx, "gpt-6.3-astra", "default")
	RecordChannelAffinity(recoverCtx, 159)

	// After reset, one failure still keeps binding; second consecutive failure unbinds + cools down.
	fail1 := newReqCtx("sess-unbind")
	_, _ = GetPreferredChannelByAffinity(fail1, "gpt-6.3-astra", "default")
	RecordChannelAffinityFailure(fail1, 159, types.NewOpenAIError(errors.New("bad gateway"), "upstream", http.StatusBadGateway), nil)
	_, found = GetPreferredChannelByAffinity(newReqCtx("sess-unbind"), "gpt-6.3-astra", "default")
	require.True(t, found)

	fail2 := newReqCtx("sess-unbind")
	_, _ = GetPreferredChannelByAffinity(fail2, "gpt-6.3-astra", "default")
	RecordChannelAffinityFailure(fail2, 159, nil, failedStream)
	_, found = GetPreferredChannelByAffinity(newReqCtx("sess-unbind"), "gpt-6.3-astra", "default")
	assert.False(t, found, "second consecutive failure clears affinity binding")
	assert.True(t, IsChannelInAffinityCooldown(fail2, 159))
	assert.Equal(t, []int{159}, GetChannelAffinityCooldownExcluded(fail2))

	// Strict session mode never unbinds or cools down.
	strictRule := rule
	strictRule.Name = "strict-rule"
	strictRule.SessionMode = "strict"
	setting.Rules = []operation_setting.ChannelAffinityRule{strictRule}
	strictSeed := newReqCtx("sess-strict")
	_, _ = GetPreferredChannelByAffinity(strictSeed, "gpt-6.3-astra", "default")
	RecordChannelAffinity(strictSeed, 159)
	for range 3 {
		strictFail := newReqCtx("sess-strict")
		_, _ = GetPreferredChannelByAffinity(strictFail, "gpt-6.3-astra", "default")
		RecordChannelAffinityFailure(strictFail, 159, nil, failedStream)
	}
	chID, found = GetPreferredChannelByAffinity(newReqCtx("sess-strict"), "gpt-6.3-astra", "default")
	require.True(t, found)
	assert.Equal(t, 159, chID)
	assert.False(t, IsChannelInAffinityCooldown(newReqCtx("sess-strict"), 159))
}

func TestChannelAffinityCooldownSelectionAndFallbackTTL(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "affinity_test_"}})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)

	oldDB, oldCache, oldRedis := model.DB, common.MemoryCacheEnabled, common.RedisEnabled
	setting := operation_setting.GetChannelAffinitySetting()
	previous := *setting
	model.DB = db
	common.RedisEnabled = false
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	t.Cleanup(func() {
		ClearChannelAffinityCacheAll()
		*setting = previous
		model.DB = oldDB
		common.MemoryCacheEnabled = oldCache
		common.RedisEnabled = oldRedis
		require.NoError(t, sqlDB.Close())
	})

	highPrio, lowPrio := int64(10), int64(0)
	primary := &model.Channel{Id: 182, Name: "primary", Type: 1, Key: "k1", Status: common.ChannelStatusEnabled, Priority: &highPrio, Models: "gpt-6.3-astra", Group: "default"}
	backup := &model.Channel{Id: 159, Name: "backup", Type: 1, Key: "k2", Status: common.ChannelStatusEnabled, Priority: &lowPrio, Models: "gpt-6.3-astra", Group: "default"}
	require.NoError(t, primary.Insert())
	require.NoError(t, backup.Insert())

	rule := operation_setting.ChannelAffinityRule{
		Name:            "ds-harness",
		ModelRegex:      []string{"^gpt-6\\.3-astra$"},
		KeySources:      []operation_setting.ChannelAffinityKeySource{{Type: "request_header", Key: "X-Session-ID"}},
		SessionMode:     "prefer",
		IncludeRuleName: true,
	}
	*setting = operation_setting.ChannelAffinitySetting{
		Enabled:                true,
		DefaultTTLSeconds:      3600,
		MaxEntries:             1000,
		FailureUnbindThreshold: 2,
		FailureCooldownSeconds: 300,
		FallbackTTLSeconds:     600,
		Rules:                  []operation_setting.ChannelAffinityRule{rule},
	}

	for _, cached := range []bool{false, true} {
		t.Run(fmt.Sprintf("cache=%t", cached), func(t *testing.T) {
			ClearChannelAffinityCacheAll()
			common.MemoryCacheEnabled = cached
			if cached {
				model.InitChannelCache()
			}

			newReqCtx := func(sessionID string) *gin.Context {
				ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
				ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
				ctx.Request.Header.Set("X-Session-ID", sessionID)
				return ctx
			}

			// Binding to lower-priority channel records fallback TTL event.
			fallbackCtx := newReqCtx("sess-fallback")
			_, _ = GetPreferredChannelByAffinity(fallbackCtx, "gpt-6.3-astra", "default")
			RequestPolicy(fallbackCtx).SelectedGroup = "default"
			RecordChannelAffinity(fallbackCtx, backup.Id)
			events := RequestPolicy(fallbackCtx).Events()
			hasFallbackEvent := false
			for _, e := range events {
				if e.Decision.Reason == "affinity_fallback_ttl" {
					hasFallbackEvent = true
					break
				}
			}
			assert.True(t, hasFallbackEvent, "lower-priority binding uses fallback TTL")

			// Binding to highest-priority channel keeps regular TTL (no fallback event).
			primaryCtx := newReqCtx("sess-primary")
			_, _ = GetPreferredChannelByAffinity(primaryCtx, "gpt-6.3-astra", "default")
			RequestPolicy(primaryCtx).SelectedGroup = "default"
			RecordChannelAffinity(primaryCtx, primary.Id)
			for _, e := range RequestPolicy(primaryCtx).Events() {
				assert.NotEqual(t, "affinity_fallback_ttl", e.Decision.Reason)
			}

			// After 2 consecutive failures on primary, session cooldown skips primary and selects backup.
			failErr := types.NewOpenAIError(errors.New("bad gateway"), "upstream", http.StatusBadGateway)
			for range 2 {
				fc := newReqCtx("sess-primary")
				_, _ = GetPreferredChannelByAffinity(fc, "gpt-6.3-astra", "default")
				RecordChannelAffinityFailure(fc, primary.Id, failErr, nil)
			}
			selectCtx := newReqCtx("sess-primary")
			selected, _, selErr := SelectChannelForRequest(selectCtx, "gpt-6.3-astra", &RetryParam{Ctx: selectCtx, TokenGroup: "default", ModelName: "gpt-6.3-astra", Retry: common.GetPointer(0)})
			require.Nil(t, selErr)
			require.NotNil(t, selected)
			assert.Equal(t, backup.Id, selected.Id, "session cooldown skips cooled-down primary and selects backup")

			// If backup also enters session cooldown, selection falls back gracefully instead of returning 503.
			for range 2 {
				fc := newReqCtx("sess-primary")
				_, _ = GetPreferredChannelByAffinity(fc, "gpt-6.3-astra", "default")
				RecordChannelAffinityFailure(fc, backup.Id, failErr, nil)
			}
			fallbackSelect := newReqCtx("sess-primary")
			selected, _, selErr = SelectChannelForRequest(fallbackSelect, "gpt-6.3-astra", &RetryParam{Ctx: fallbackSelect, TokenGroup: "default", ModelName: "gpt-6.3-astra", Retry: common.GetPointer(0)})
			require.Nil(t, selErr)
			require.NotNil(t, selected, "all-cooled-down session gracefully falls back instead of failing with 503")
		})
	}
}
