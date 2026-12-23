package controller

import (
	"errors"
	"fmt"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestShouldRetryHonorsPinRetryMode(t *testing.T) {
	openaiErr := types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, http.StatusInternalServerError)

	c := newPinRetryContext()
	assert.True(t, service.ShouldRetryRelayError(c, openaiErr, 1))

	origin := newPinRetryContext()
	service.GetChannelConstraints(origin).AddPin(dto.ChannelPin{
		ChannelId: 2,
		Source:    dto.PinSourceOriginTask,
		Rank:      dto.PinRankOriginTask,
		RetryMode: dto.PinRetrySameChannel,
	})
	assert.True(t, service.ShouldRetryRelayError(origin, openaiErr, 1), "origin pin retries on the same channel")

	token := newPinRetryContext()
	service.GetChannelConstraints(token).AddPin(dto.ChannelPin{
		ChannelId: 1,
		Source:    dto.PinSourceToken,
		Rank:      dto.PinRankToken,
		RetryMode: dto.PinRetrySingleAttempt,
	})
	assert.Equal(t, service.PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}, service.DecideRelayRetry(token, openaiErr, 1), "token pin suppresses retry")
}

func TestShouldRetryTaskRelayHonorsPinRetryMode(t *testing.T) {
	taskErr := &dto.TaskError{StatusCode: http.StatusInternalServerError}

	c := newPinRetryContext()
	assert.Equal(t, "retry", decideTaskRetry(c, taskErr, 1).Action)

	origin := newPinRetryContext()
	service.GetChannelConstraints(origin).AddPin(dto.ChannelPin{
		ChannelId: 2,
		Source:    dto.PinSourceOriginTask,
		Rank:      dto.PinRankOriginTask,
		RetryMode: dto.PinRetrySameChannel,
	})
	assert.Equal(t, "retry", decideTaskRetry(origin, taskErr, 1).Action)

	token := newPinRetryContext()
	service.GetChannelConstraints(token).AddPin(dto.ChannelPin{
		ChannelId: 1,
		Source:    dto.PinSourceToken,
		Rank:      dto.PinRankToken,
		RetryMode: dto.PinRetrySingleAttempt,
	})
	assert.Equal(t, service.PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}, decideTaskRetry(token, taskErr, 1))
}

func TestSameChannelPinsMergeToStricterRetryMode(t *testing.T) {
	c := newPinRetryContext()
	constraints := service.GetChannelConstraints(c)
	constraints.AddPin(dto.ChannelPin{
		ChannelId: 7,
		Source:    dto.PinSourceOriginTask,
		Rank:      dto.PinRankOriginTask,
		RetryMode: dto.PinRetrySameChannel,
	})
	constraints.AddPin(dto.ChannelPin{
		ChannelId: 7,
		Source:    dto.PinSourceToken,
		Rank:      dto.PinRankToken,
		RetryMode: dto.PinRetrySingleAttempt,
	})
	pin, found, overridden := constraints.ResolvedPin()
	require.True(t, found)
	assert.Equal(t, 7, pin.ChannelId)
	assert.Equal(t, dto.PinRetrySingleAttempt, pin.RetryMode)
	assert.Empty(t, overridden)
	assert.False(t, service.ShouldRetryRelayError(c, types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, http.StatusInternalServerError), 1))
}

func newPinRetryContext() *gin.Context {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	return c
}

func TestRequestPolicyConfigReturnsSettingsWithoutMigration(t *testing.T) {
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	GetRequestPolicy(ctx)
	assert.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.True(t, response.Success)
	assert.Contains(t, response.Data, "options")
	assert.NotContains(t, response.Data, "migration")
	assert.NotContains(t, response.Data, "differences")
}

func TestChannelAffinityRetryPriorities(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			dsn := ""
			if dialect.env != "" {
				dsn = os.Getenv(dialect.env)
				if dsn == "" {
					t.Skipf("%s not configured", dialect.env)
				}
			}
			db := modelManagementDB(t, dialect.kind, dsn)
			previousRetryTimes := common.RetryTimes
			previousGroups := setting.UserUsableGroups2JSONString()
			previousMaxGroups := setting.GetMaxTokenAutoGroups()
			affinity := operation_setting.GetChannelAffinitySetting()
			previousAffinity := *affinity
			t.Cleanup(func() {
				common.RetryTimes = previousRetryTimes
				*affinity = previousAffinity
				require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousGroups))
				require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprint(previousMaxGroups)))
			})
			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP","empty":"Empty"}`))
			require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"empty":1}`))
			const modelName = "affinity-retry-test"
			for _, spec := range []struct {
				id       int
				priority int64
				group    string
			}{{24, 4, "default"}, {27, 3, "default"}, {30, 2, "default"}, {34, 4, "vip"}, {37, 3, "vip"}} {
				channel := model.Channel{
					Id: spec.id, Name: fmt.Sprintf("channel-%d", spec.id), Type: constant.ChannelTypeOpenAI,
					Key: "test-only", Status: common.ChannelStatusEnabled, Models: modelName, Group: spec.group,
					Priority: common.GetPointer(spec.priority), Weight: common.GetPointer(uint(1)),
				}
				require.NoError(t, db.Create(&channel).Error)
				require.NoError(t, channel.AddAbilities(db))
			}
			for _, cached := range []bool{false, true} {
				common.MemoryCacheEnabled = cached
				model.InitChannelCache()
				for _, tc := range []struct {
					name, mode string
					binding    int
					retries    int
					autoGroups []string
					crossGroup bool
					want       []int
				}{
					{name: "ordinary routing", mode: "off", retries: 2, want: []int{24, 27, 30}},
					{name: "affinity miss", mode: "prefer", retries: 2, want: []int{24, 27, 30}},
					{name: "affinity hit", mode: "prefer", binding: 27, retries: 2, want: []int{27, 24, 27}},
					{name: "no retry budget", mode: "prefer", binding: 27, want: []int{27}},
					{name: "one retry", mode: "prefer", binding: 27, retries: 1, want: []int{27, 24}},
					{name: "strict session", mode: "strict", binding: 27, retries: 2, want: []int{27}},
					{name: "auto group", mode: "prefer", binding: 27, retries: 1, autoGroups: []string{"default", "vip"}, want: []int{27, 24}},
					{name: "cross group", mode: "prefer", binding: 27, retries: 1, autoGroups: []string{"default", "vip"}, crossGroup: true, want: []int{27, 24, 34, 37}},
					{name: "skip empty group", mode: "prefer", binding: 27, retries: 1, autoGroups: []string{"empty", "default"}, want: []int{27, 24, 27}},
				} {
					t.Run(fmt.Sprintf("cache=%t/%s", cached, tc.name), func(t *testing.T) {
						common.RetryTimes = tc.retries
						*affinity = operation_setting.ChannelAffinitySetting{
							Enabled: true, DefaultTTLSeconds: 60, MaxEntries: 100,
							Rules: []operation_setting.ChannelAffinityRule{{
								Name: t.Name(), ModelRegex: []string{"^" + modelName + "$"}, SessionMode: tc.mode,
								KeySources: []operation_setting.ChannelAffinityKeySource{{Type: "request_header", Key: "X-Session"}},
							}},
						}
						ctx := newPinRetryContext()
						ctx.Request.Header.Set("X-Session", t.Name())
						group := "default"
						common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
						if tc.autoGroups != nil {
							group = "auto"
							common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, tc.autoGroups)
							common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, tc.crossGroup)
						}
						if tc.binding != 0 {
							_, found := service.GetPreferredChannelByAffinity(ctx, modelName, group)
							require.False(t, found)
							service.RecordChannelAffinity(ctx, tc.binding)
							t.Cleanup(func() { service.ClearCurrentChannelAffinityCache(ctx) })
						}
						// HTTP distribution and the relay loop use separate RetryParam values.
						channel, _, selectionErr := service.SelectChannelForRequest(ctx, modelName, &service.RetryParam{Ctx: ctx, TokenGroup: group, ModelName: modelName})
						require.Nil(t, selectionErr)
						require.NotNil(t, channel)
						retry := &service.RetryParam{Ctx: ctx, TokenGroup: group, ModelName: modelName}
						upstreamErr := types.NewOpenAIError(errors.New("upstream failure"), types.ErrorCodeBadResponseStatusCode, http.StatusInternalServerError)
						var attempts []int
						for ; retry.GetRetry() <= common.RetryTimes; retry.IncreaseRetry() {
							if len(attempts) > 0 {
								var err error
								channel, _, err = service.CacheGetRandomSatisfiedChannel(retry)
								require.NoError(t, err)
								if channel == nil {
									break
								}
							}
							service.AppendUsedChannel(ctx, channel.Id)
							attempts = append(attempts, channel.Id)
							require.LessOrEqual(t, len(attempts), len(tc.want), "retry budget must not increase")
							if service.DecideRelayRetry(ctx, upstreamErr, common.RetryTimes-retry.GetRetry()).Action != "retry" {
								break
							}
						}
						assert.Equal(t, tc.want, attempts)
					})
				}
			}
		})
	}
}

func TestRequestPolicyRoutingDatabaseMatrix(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			dsn := ""
			if dialect.env != "" {
				dsn = os.Getenv(dialect.env)
				if dsn == "" {
					t.Skipf("%s not configured", dialect.env)
				}
			}
			db := modelManagementDB(t, dialect.kind, dsn)
			previousGroups := setting.UserUsableGroups2JSONString()
			previousRatios, err := common.Marshal(ratio_setting.GetGroupRatioCopy())
			require.NoError(t, err)
			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1}`))
			t.Cleanup(func() {
				require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousGroups))
				require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(string(previousRatios)))
			})
			// Channel 1 holds the session binding but is no longer usable.
			channels := []model.Channel{
				{Id: 1, Name: "A", Type: 1, Key: "test-only", Status: common.ChannelStatusAutoDisabled, Models: "policy-test", Group: "default", Priority: common.GetPointer(int64(10))},
				{Id: 2, Name: "B", Type: 1, Key: "test-only", Status: common.ChannelStatusEnabled, Models: "policy-test", Group: "default", Priority: common.GetPointer(int64(5))},
			}
			for i := range channels {
				require.NoError(t, db.Create(&channels[i]).Error)
				require.NoError(t, channels[i].AddAbilities(db))
			}
			affinity := operation_setting.GetChannelAffinitySetting()
			previousAffinity := *affinity
			t.Cleanup(func() { *affinity = previousAffinity })
			for _, cached := range []bool{false, true} {
				for _, keep := range []bool{false, true} {
					for _, tc := range []struct {
						globalMode, ruleMode string
						blocked              bool
					}{
						{"strict", "inherit", true},
						{"prefer", "strict", true},
						{"prefer", "inherit", false},
						{"strict", "prefer", false},
					} {
						t.Run(fmt.Sprintf("cache=%t/keep=%t/global=%s/rule=%s", cached, keep, tc.globalMode, tc.ruleMode), func(t *testing.T) {
							common.MemoryCacheEnabled = cached
							model.InitChannelCache()
							snapshot, err := model.BuildRequestPolicy(map[string]string{
								"channel_affinity_setting.enabled":                  "true",
								"channel_affinity_setting.session_mode":             tc.globalMode,
								"channel_affinity_setting.keep_on_channel_disabled": fmt.Sprint(keep),
								"channel_affinity_setting.rules":                    fmt.Sprintf(`[{"name":"session","model_regex":[".*"],"key_sources":[{"type":"request_header","key":"X-Session"}],"session_mode":%q}]`, tc.ruleMode),
							})
							require.NoError(t, err)
							*affinity = snapshot.Affinity
							seed := newPinRetryContext()
							seed.Request.Header.Set("X-Session", t.Name())
							_, found := service.GetPreferredChannelByAffinity(seed, "policy-test", "default")
							require.False(t, found)
							seed.Set("channel_id", 1)
							service.RecordChannelAffinity(seed, 1)
							t.Cleanup(func() { service.ClearCurrentChannelAffinityCache(seed) })
							bound, found := service.GetPreferredChannelByAffinity(seed, "policy-test", "default")
							require.True(t, found)
							require.Equal(t, 1, bound)

							request := newPinRetryContext()
							request.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"policy-test"}`))
							request.Request.Header.Set("Content-Type", "application/json")
							request.Request.Header.Set("X-Session", t.Name())
							common.SetContextKey(request, constant.ContextKeyUsingGroup, "default")
							middleware.Distribute()(request)
							events := service.RequestPolicy(request).Events()
							assert.True(t, slices.ContainsFunc(events, func(event service.PolicyEvent) bool { return event.Decision.Reason == "session_rule_matched" }), "decision events are recorded for every request")
							bound, found = service.GetPreferredChannelByAffinity(seed, "policy-test", "default")
							if tc.blocked {
								assert.Equal(t, http.StatusServiceUnavailable, request.Writer.Status())
								assert.True(t, request.IsAborted())
								assert.Equal(t, keep, found, "binding retention is independent of strict request handling")
								if found {
									assert.Equal(t, 1, bound)
								}
								return
							}
							assert.False(t, request.IsAborted())
							assert.Equal(t, 2, common.GetContextKeyInt(request, constant.ContextKeyChannelId), "prefer falls back to the next eligible channel")
							require.True(t, found)
							assert.Equal(t, 2, bound, "a successful fallback rebinds the session")
						})
					}
				}
			}
		})
	}
}

func TestChannelOpsReportsDynamicProtectionSwitch(t *testing.T) {
	for _, channelSwitch := range []string{"true", "false"} {
		t.Run(channelSwitch, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/ops?auto_ban="+channelSwitch, nil)
			GetChannelOps(ctx)
			var response struct {
				Success bool
				Data    struct {
					RequestPolicy struct {
						Enabled bool `json:"dynamic_protection_enabled"`
					} `json:"request_policy"`
				}
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			require.True(t, response.Success)
			assert.Equal(t, model.CurrentRequestPolicy().DynamicChannelProtectionEnabled && channelSwitch == "true", response.Data.RequestPolicy.Enabled)
		})
	}
}

func TestUserGroupChannelPinningDatabaseMatrix(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			dsn := ""
			if dialect.env != "" {
				dsn = os.Getenv(dialect.env)
				if dsn == "" {
					t.Skipf("%s not configured", dialect.env)
				}
			}
			db := modelManagementDB(t, dialect.kind, dsn)
			// Verify upgrade from legacy (user_id, group_name) schema without weight column,
			// preserving existing rows and allowing multiple channels per (user_id, group_name).
			stmt := &gorm.Statement{DB: db}
			require.NoError(t, stmt.Parse(&model.UserGroupChannel{}))
			ugTable := stmt.Schema.Table
			require.NoError(t, db.Migrator().DropTable(&model.UserGroupChannel{}))
			switch dialect.kind {
			case "sqlite":
				require.NoError(t, db.Exec(fmt.Sprintf("CREATE TABLE `%s` (user_id integer NOT NULL, group_name varchar(64) NOT NULL, channel_id integer NOT NULL, updated_by integer DEFAULT 0, created_at bigint NOT NULL, updated_at bigint NOT NULL, PRIMARY KEY (user_id, group_name))", ugTable)).Error)
			case "mysql":
				require.NoError(t, db.Exec(fmt.Sprintf("CREATE TABLE `%s` (`user_id` bigint NOT NULL, `group_name` varchar(64) NOT NULL, `channel_id` bigint NOT NULL, `updated_by` bigint DEFAULT 0, `created_at` bigint NOT NULL, `updated_at` bigint NOT NULL, PRIMARY KEY (`user_id`, `group_name`))", ugTable)).Error)
			case "postgres":
				require.NoError(t, db.Exec(fmt.Sprintf(`CREATE TABLE "%s" ("user_id" bigint NOT NULL, "group_name" varchar(64) NOT NULL, "channel_id" bigint NOT NULL, "updated_by" bigint DEFAULT 0, "created_at" bigint NOT NULL, "updated_at" bigint NOT NULL, PRIMARY KEY ("user_id", "group_name"))`, ugTable)).Error)
			}
			require.NoError(t, db.Exec(fmt.Sprintf("INSERT INTO %s (user_id, group_name, channel_id, updated_by, created_at, updated_at) VALUES (201, 'default', 101, 1, 1000, 1000)", ugTable)).Error)
			// Run AutoMigrate + EnsureUserGroupChannelSchema twice to prove upgrade & idempotency.
			for range 2 {
				require.NoError(t, db.AutoMigrate(&model.UserGroupChannel{}, &model.CasbinRule{}, &model.AuthzRole{}))
				require.NoError(t, model.EnsureUserGroupChannelSchema(db))
			}
			upgraded, err := model.GetUserGroupChannelsFromDB(201)
			require.NoError(t, err)
			assert.Equal(t, map[string]model.UserGroupChannelBindings{"default": {{ChannelId: 101, Weight: 1}}}, upgraded)
			require.NoError(t, db.Create(&model.UserGroupChannel{UserId: 201, GroupName: "default", ChannelId: 100, Weight: 70, UpdatedBy: 1, CreatedAt: 1000, UpdatedAt: 1000}).Error)
			require.NoError(t, db.Where("user_id = ?", 201).Delete(&model.UserGroupChannel{}).Error)
			require.NoError(t, authz.Init(db))

			previousGroups := setting.UserUsableGroups2JSONString()
			previousMaxGroups := setting.GetMaxTokenAutoGroups()
			previousRatios, err := common.Marshal(ratio_setting.GetGroupRatioCopy())
			require.NoError(t, err)
			t.Cleanup(func() {
				require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousGroups))
				require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprint(previousMaxGroups)))
				require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(string(previousRatios)))
				model.SyncUserGroupChannelCache()
			})
			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
			require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1}`))

			// Seed channels:
			// #100 (default, high priority 100): supports gpt-4o and gemini-2.5-pro
			// #101 (default, low priority 1): supports gpt-4o only (will be pinned for user)
			// #102 (vip, priority 50): supports claude-sonnet-4 only
			ch100 := model.Channel{
				Id: 100, Name: "default-primary", Type: constant.ChannelTypeOpenAI,
				Key: "secret-key-100", Status: common.ChannelStatusEnabled,
				Models: "gpt-4o,gemini-2.5-pro", Group: "default",
				Priority: common.GetPointer(int64(100)), Weight: common.GetPointer(uint(1)),
			}
			ch101 := model.Channel{
				Id: 101, Name: "default-pinned", Type: constant.ChannelTypeOpenAI,
				Key: "secret-key-101", Status: common.ChannelStatusEnabled,
				Models: "gpt-4o", Group: "default",
				Priority: common.GetPointer(int64(1)), Weight: common.GetPointer(uint(1)),
			}
			ch102 := model.Channel{
				Id: 102, Name: "vip-only", Type: constant.ChannelTypeOpenAI,
				Key: "secret-key-102", Status: common.ChannelStatusEnabled,
				Models: "claude-sonnet-4", Group: "vip",
				Priority: common.GetPointer(int64(50)), Weight: common.GetPointer(uint(1)),
			}
			for _, ch := range []*model.Channel{&ch100, &ch101, &ch102} {
				require.NoError(t, db.Create(ch).Error)
				require.NoError(t, ch.AddAbilities(db))
			}

			// Seed bound user (#201) and unbound user (#202)
			boundUser := model.User{
				Id: 201, Username: "pinned_user", Password: "hashed-password",
				DisplayName: "Pinned User", Role: common.RoleCommonUser, Status: common.UserStatusEnabled,
				Group: "default", AffCode: "PIN1",
			}
			unboundUser := model.User{
				Id: 202, Username: "normal_user", Password: "hashed-password",
				DisplayName: "Normal User", Role: common.RoleCommonUser, Status: common.UserStatusEnabled,
				Group: "default", AffCode: "NOR1",
			}
			require.NoError(t, db.Create(&boundUser).Error)
			require.NoError(t, db.Create(&unboundUser).Error)

			// 1) Admin API: GET /api/user/channel_options excludes secrets
			optW := httptest.NewRecorder()
			optC, _ := gin.CreateTestContext(optW)
			optC.Request = httptest.NewRequest(http.MethodGet, "/api/user/channel_options", nil)
			GetUserChannelOptions(optC)
			require.Equal(t, http.StatusOK, optW.Code)
			assert.NotContains(t, optW.Body.String(), "secret-key-100")
			assert.NotContains(t, optW.Body.String(), "secret-key-101")
			var optResp struct {
				Success bool                         `json:"success"`
				Data    []model.ChannelOptionSummary `json:"data"`
			}
			require.NoError(t, common.Unmarshal(optW.Body.Bytes(), &optResp))
			require.True(t, optResp.Success)
			require.Len(t, optResp.Data, 3)

			// 2) Admin API: PUT /api/user/ rejects invalid bindings
			for _, badBody := range []string{
				`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"auto":101}}`,
				`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":99999}}`,
				`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":102}}`,
				`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":[]}}`,
				`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":[{"channel_id":101,"weight":50},{"channel_id":101,"weight":50}]}}`,
				`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":[{"channel_id":101,"weight":10001}]}}`,
			} {
				badW := httptest.NewRecorder()
				badC, _ := gin.CreateTestContext(badW)
				badC.Set("id", 1)
				badC.Set("role", common.RoleRootUser)
				badC.Request = httptest.NewRequest(http.MethodPut, "/api/user/", strings.NewReader(badBody))
				badC.Request.Header.Set("Content-Type", "application/json")
				UpdateUser(badC)
				var badResp struct {
					Success bool `json:"success"`
				}
				require.NoError(t, common.Unmarshal(badW.Body.Bytes(), &badResp))
				assert.False(t, badResp.Success, "expected invalid payload rejected: %s", badBody)
			}

			// 3) Admin API: PUT /api/user/ saves valid default -> #101 binding
			saveW := httptest.NewRecorder()
			saveC, _ := gin.CreateTestContext(saveW)
			saveC.Set("id", 1)
			saveC.Set("role", common.RoleRootUser)
			saveC.Request = httptest.NewRequest(http.MethodPut, "/api/user/", strings.NewReader(`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":101}}`))
			saveC.Request.Header.Set("Content-Type", "application/json")
			UpdateUser(saveC)
			var saveResp struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
			require.NoError(t, common.Unmarshal(saveW.Body.Bytes(), &saveResp))
			require.True(t, saveResp.Success, saveResp.Message)

			// Re-run AutoMigrate with existing rows to prove upgrade idempotency & data preservation.
			require.NoError(t, db.AutoMigrate(&model.UserGroupChannel{}))

			// 4) Admin GET /api/user/:id returns bindings; regular user buildSelfUserData NEVER exposes bindings
			getW := httptest.NewRecorder()
			getC, _ := gin.CreateTestContext(getW)
			getC.Set("id", 1)
			getC.Set("role", common.RoleRootUser)
			getC.Params = gin.Params{{Key: "id", Value: "201"}}
			getC.Request = httptest.NewRequest(http.MethodGet, "/api/user/201", nil)
			GetUser(getC)
			var getResp struct {
				Success bool       `json:"success"`
				Data    model.User `json:"data"`
			}
			require.NoError(t, common.Unmarshal(getW.Body.Bytes(), &getResp))
			require.True(t, getResp.Success)
			assert.Equal(t, map[string]model.UserGroupChannelBindings{"default": {{ChannelId: 101, Weight: 1}}}, getResp.Data.GroupChannelBindings)

			selfData := buildSelfUserData(&getResp.Data)
			_, leaked := selfData["group_channel_bindings"]
			assert.False(t, leaked, "GET /api/user/self must never expose group_channel_bindings")

			// Target user's own /api/audit/self must never show admin channel binding edits.
			selfAuditLogs, _, err := model.GetAuditLogs(model.AuditLogFilter{UserId: boundUser.Id, SelfView: true}, 0, 20, common.RoleCommonUser)
			require.NoError(t, err)
			assert.Empty(t, selfAuditLogs, "target user self audit log must not expose admin group channel pinning")

			// 5) Routing behavior across both MemoryCacheEnabled = false and true
			upstreamErr := types.NewOpenAIError(errors.New("upstream 500"), types.ErrorCodeBadResponseStatusCode, http.StatusInternalServerError)
			for _, cached := range []bool{false, true} {
				t.Run(fmt.Sprintf("cache=%t", cached), func(t *testing.T) {
					common.MemoryCacheEnabled = cached
					model.InitChannelCache()
					model.SyncUserGroupChannelCache()

					// 5a. Unbound user gets highest-priority channel #100
					ctxNormal := newPinRetryContext()
					ctxNormal.Set("id", unboundUser.Id)
					common.SetContextKey(ctxNormal, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxNormal, constant.ContextKeyUsingGroup, "default")
					selected, _, selectErr := service.SelectChannelForRequest(ctxNormal, "gpt-4o", &service.RetryParam{Ctx: ctxNormal, TokenGroup: "default", ModelName: "gpt-4o"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 100, selected.Id)

					// 5b. Bound user requesting supported model (gpt-4o) strictly locks to #101 & suppresses retries
					ctxPinned := newPinRetryContext()
					ctxPinned.Set("id", boundUser.Id)
					common.SetContextKey(ctxPinned, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxPinned, constant.ContextKeyUsingGroup, "default")
					selected, _, selectErr = service.SelectChannelForRequest(ctxPinned, "gpt-4o", &service.RetryParam{Ctx: ctxPinned, TokenGroup: "default", ModelName: "gpt-4o"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 101, selected.Id)
					assert.Equal(t, service.PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}, service.DecideRelayRetry(ctxPinned, upstreamErr, 2))

					// 5c. Bound user requesting UNSUPPORTED model (gemini-2.5-pro) falls back to sibling #100 & retries work
					ctxFallback := newPinRetryContext()
					ctxFallback.Set("id", boundUser.Id)
					common.SetContextKey(ctxFallback, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxFallback, constant.ContextKeyUsingGroup, "default")
					selected, _, selectErr = service.SelectChannelForRequest(ctxFallback, "gemini-2.5-pro", &service.RetryParam{Ctx: ctxFallback, TokenGroup: "default", ModelName: "gemini-2.5-pro"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 100, selected.Id)
					assert.Equal(t, "retry", service.DecideRelayRetry(ctxFallback, upstreamErr, 2).Action)

					// 5d. Multi-turn context reuse (Responses WebSocket): pinned turn then fallback turn on same context
					selected, _, selectErr = service.SelectChannelForRequest(ctxPinned, "gemini-2.5-pro", &service.RetryParam{Ctx: ctxPinned, TokenGroup: "default", ModelName: "gemini-2.5-pro"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 100, selected.Id, "stale user-group pin must clear on subsequent model selection")

					// 5e. Unbound group ("vip") routes normally
					ctxVIP := newPinRetryContext()
					ctxVIP.Set("id", boundUser.Id)
					common.SetContextKey(ctxVIP, constant.ContextKeyUserGroup, "vip")
					common.SetContextKey(ctxVIP, constant.ContextKeyUsingGroup, "vip")
					selected, _, selectErr = service.SelectChannelForRequest(ctxVIP, "claude-sonnet-4", &service.RetryParam{Ctx: ctxVIP, TokenGroup: "vip", ModelName: "claude-sonnet-4"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 102, selected.Id)

					// 5f. Auto group: [vip, default] -> gpt-4o skips vip (unsupported) and locks to default's #101
					ctxAutoPin := newPinRetryContext()
					ctxAutoPin.Set("id", boundUser.Id)
					common.SetContextKey(ctxAutoPin, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxAutoPin, constant.ContextKeyUsingGroup, "auto")
					common.SetContextKey(ctxAutoPin, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
					selected, selectGroup, selectErr := service.SelectChannelForRequest(ctxAutoPin, "gpt-4o", &service.RetryParam{Ctx: ctxAutoPin, TokenGroup: "auto", ModelName: "gpt-4o"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 101, selected.Id)
					assert.Equal(t, "default", selectGroup)
					assert.Equal(t, "default", common.GetContextKeyString(ctxAutoPin, constant.ContextKeyAutoGroup))

					// 5g. Auto group: [vip, default] -> claude-sonnet-4 stays in higher-priority vip (#102)
					ctxAutoVip := newPinRetryContext()
					ctxAutoVip.Set("id", boundUser.Id)
					common.SetContextKey(ctxAutoVip, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxAutoVip, constant.ContextKeyUsingGroup, "auto")
					common.SetContextKey(ctxAutoVip, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
					selected, _, selectErr = service.SelectChannelForRequest(ctxAutoVip, "claude-sonnet-4", &service.RetryParam{Ctx: ctxAutoVip, TokenGroup: "auto", ModelName: "claude-sonnet-4"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 102, selected.Id)

					// 5h. Explicit PinSourceToken (Rank 0) overrides user-group pin (Rank 20)
					ctxTokenPin := newPinRetryContext()
					ctxTokenPin.Set("id", boundUser.Id)
					common.SetContextKey(ctxTokenPin, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxTokenPin, constant.ContextKeyUsingGroup, "default")
					service.GetChannelConstraints(ctxTokenPin).AddPin(dto.ChannelPin{
						ChannelId: 100,
						Source:    dto.PinSourceToken,
						Rank:      dto.PinRankToken,
						RetryMode: dto.PinRetrySingleAttempt,
					})
					selected, _, selectErr = service.SelectChannelForRequest(ctxTokenPin, "gpt-4o", &service.RetryParam{Ctx: ctxTokenPin, TokenGroup: "default", ModelName: "gpt-4o"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 100, selected.Id)

					// 5i. Strict lock when pinned channel is DISABLED: NEVER fall back to enabled sibling #100!
					require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 101).Update("status", common.ChannelStatusManuallyDisabled).Error)
					require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ?", 101).Update("enabled", false).Error)
					model.InitChannelCache()

					ctxDisabled := newPinRetryContext()
					ctxDisabled.Set("id", boundUser.Id)
					common.SetContextKey(ctxDisabled, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxDisabled, constant.ContextKeyUsingGroup, "default")
					selected, _, selectErr = service.SelectChannelForRequest(ctxDisabled, "gpt-4o", &service.RetryParam{Ctx: ctxDisabled, TokenGroup: "default", ModelName: "gpt-4o"})
					assert.Nil(t, selected)
					require.NotNil(t, selectErr, "disabled pinned channel must fail directly instead of failing over to sibling #100")
					assert.Equal(t, http.StatusServiceUnavailable, selectErr.StatusCode, "must return generic 503 instead of 403 channel-disabled")
					assert.Equal(t, i18n.MsgDistributorNoAvailableChannel, selectErr.MessageID, "must not reveal that user was pinned to a disabled channel")
					assert.True(t, selectErr.NoAvailableChannel)

					// Unsupported model STILL falls back to sibling #100 even while pinned #101 is disabled!
					ctxDisabledFallback := newPinRetryContext()
					ctxDisabledFallback.Set("id", boundUser.Id)
					common.SetContextKey(ctxDisabledFallback, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(ctxDisabledFallback, constant.ContextKeyUsingGroup, "default")
					selected, _, selectErr = service.SelectChannelForRequest(ctxDisabledFallback, "gemini-2.5-pro", &service.RetryParam{Ctx: ctxDisabledFallback, TokenGroup: "default", ModelName: "gemini-2.5-pro"})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					assert.Equal(t, 100, selected.Id)

					// Restore #101 enabled for next cache iteration
					require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 101).Update("status", common.ChannelStatusEnabled).Error)
					require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ?", 101).Update("enabled", true).Error)
				})
			}

			// 6) Omitting group_channel_bindings on PUT /api/user/ preserves existing bindings; sending {} clears them
			keepW := httptest.NewRecorder()
			keepC, _ := gin.CreateTestContext(keepW)
			keepC.Set("id", 1)
			keepC.Set("role", common.RoleRootUser)
			keepC.Request = httptest.NewRequest(http.MethodPut, "/api/user/", strings.NewReader(`{"id":201,"username":"pinned_user","display_name":"Pinned User Updated","group":"default"}`))
			keepC.Request.Header.Set("Content-Type", "application/json")
			UpdateUser(keepC)
			preserved, err := model.GetUserGroupChannelsFromDB(201)
			require.NoError(t, err)
			assert.Equal(t, map[string]model.UserGroupChannelBindings{"default": {{ChannelId: 101, Weight: 1}}}, preserved)

			// 6b) Multi-channel weighted pool allocates active concurrency proportionally and fails over within bound pool only
			ch103 := model.Channel{
				Id: 103, Name: "default-unbound-sibling", Type: constant.ChannelTypeOpenAI,
				Key: "secret-key-103", Status: common.ChannelStatusEnabled,
				Models: "gpt-4o", Group: "default",
				Priority: common.GetPointer(int64(200)), Weight: common.GetPointer(uint(1)),
			}
			require.NoError(t, db.Create(&ch103).Error)
			require.NoError(t, ch103.AddAbilities(db))
			require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{"monitor_setting.dynamic_channel_protection_enabled": "true"}))
			on := 1
			require.NoError(t, db.Model(&model.Channel{}).Where("id IN ?", []int{100, 101, 103}).Update("auto_ban", on).Error)
			model.InitChannelCache()

			poolW := httptest.NewRecorder()
			poolC, _ := gin.CreateTestContext(poolW)
			poolC.Set("id", 1)
			poolC.Set("role", common.RoleRootUser)
			poolC.Request = httptest.NewRequest(http.MethodPut, "/api/user/", strings.NewReader(`{"id":201,"username":"pinned_user","display_name":"Pinned User","group":"default","group_channel_bindings":{"default":[{"channel_id":100,"weight":70},{"channel_id":101,"weight":30}]}}`))
			poolC.Request.Header.Set("Content-Type", "application/json")
			UpdateUser(poolC)
			var poolResp struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
			require.NoError(t, common.Unmarshal(poolW.Body.Bytes(), &poolResp))
			require.True(t, poolResp.Success, poolResp.Message)
			model.SyncUserGroupChannelCache()

			var activeContexts []*gin.Context
			counts := map[int]int{}
			for range 10 {
				reqCtx := newPinRetryContext()
				reqCtx.Set("id", boundUser.Id)
				common.SetContextKey(reqCtx, constant.ContextKeyUserGroup, "default")
				common.SetContextKey(reqCtx, constant.ContextKeyUsingGroup, "default")
				selected, _, selectErr := service.SelectChannelForRequest(reqCtx, "gpt-4o", &service.RetryParam{Ctx: reqCtx, TokenGroup: "default", ModelName: "gpt-4o"})
				require.Nil(t, selectErr)
				require.NotNil(t, selected)
				assert.Contains(t, []int{100, 101}, selected.Id, "weighted pool must never route to unbound channel #103")
				counts[selected.Id]++
				activeContexts = append(activeContexts, reqCtx)
			}
			assert.Equal(t, 7, counts[100], "70:30 weights must allocate 7 concurrent requests to #100")
			assert.Equal(t, 3, counts[101], "70:30 weights must allocate 3 concurrent requests to #101")
			for _, reqCtx := range activeContexts {
				service.ReleaseUserGroupChannelSlot(reqCtx)
				service.AbandonChannelCircuit(reqCtx)
			}

			// Failover inside bound pool when #100 is excluded by dynamic protection.
			failoverCtx := newPinRetryContext()
			failoverCtx.Set("id", boundUser.Id)
			common.SetContextKey(failoverCtx, constant.ContextKeyUserGroup, "default")
			common.SetContextKey(failoverCtx, constant.ContextKeyUsingGroup, "default")
			service.GetChannelConstraints(failoverCtx).AddFilter(dto.ChannelFilter{Kind: dto.FilterDynamicProtection, ExcludedChannelIDs: []int{100}})
			selectedFailover, _, failErr := service.SelectChannelForRequest(failoverCtx, "gpt-4o", &service.RetryParam{Ctx: failoverCtx, TokenGroup: "default", ModelName: "gpt-4o"})
			require.Nil(t, failErr)
			require.NotNil(t, selectedFailover)
			assert.Equal(t, 101, selectedFailover.Id)
			service.ReleaseUserGroupChannelSlot(failoverCtx)
			service.AbandonChannelCircuit(failoverCtx)

			// When BOTH bound channels are excluded by dynamic protection, return 503 instead of leaking to #103.
			allBlockedCtx := newPinRetryContext()
			allBlockedCtx.Set("id", boundUser.Id)
			common.SetContextKey(allBlockedCtx, constant.ContextKeyUserGroup, "default")
			common.SetContextKey(allBlockedCtx, constant.ContextKeyUsingGroup, "default")
			service.GetChannelConstraints(allBlockedCtx).AddFilter(dto.ChannelFilter{Kind: dto.FilterDynamicProtection, ExcludedChannelIDs: []int{100, 101}})
			blockedSel, _, blockedErr := service.SelectChannelForRequest(allBlockedCtx, "gpt-4o", &service.RetryParam{Ctx: allBlockedCtx, TokenGroup: "default", ModelName: "gpt-4o"})
			assert.Nil(t, blockedSel)
			require.NotNil(t, blockedErr)
			assert.Equal(t, http.StatusServiceUnavailable, blockedErr.StatusCode)
			require.NoError(t, db.Where("channel_id = ?", 103).Delete(&model.Ability{}).Error)
			require.NoError(t, db.Delete(&model.Channel{}, 103).Error)

			clearW := httptest.NewRecorder()
			clearC, _ := gin.CreateTestContext(clearW)
			clearC.Set("id", 1)
			clearC.Set("role", common.RoleRootUser)
			clearC.Request = httptest.NewRequest(http.MethodPut, "/api/user/", strings.NewReader(`{"id":201,"username":"pinned_user","display_name":"Pinned User Updated","group":"default","group_channel_bindings":{}}`))
			clearC.Request.Header.Set("Content-Type", "application/json")
			UpdateUser(clearC)
			cleared, err := model.GetUserGroupChannelsFromDB(201)
			require.NoError(t, err)
			assert.Empty(t, cleared)

			// 7) Deleting a bound channel cleans up its user_group_channels rows
			require.NoError(t, model.ReplaceUserGroupChannelsWithTx(db, 201, map[string]model.UserGroupChannelBindings{"default": {{ChannelId: 101, Weight: 1}}}, 1))
			require.NoError(t, ch101.Delete())
			afterDelete, err := model.GetUserGroupChannelsFromDB(201)
			require.NoError(t, err)
			assert.Empty(t, afterDelete)
		})
	}
}
