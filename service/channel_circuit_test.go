package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestDynamicCircuitStateMachine(t *testing.T) {
	for _, backend := range []string{"memory", "redis"} {
		t.Run(backend, func(t *testing.T) {
			var client *redis.Client
			if backend == "redis" {
				address := os.Getenv("TEST_REDIS_ADDR")
				if address == "" {
					t.Skip("TEST_REDIS_ADDR not configured")
				}
				client = redis.NewClient(&redis.Options{Addr: address})
				require.NoError(t, client.Ping(context.Background()).Err())
				t.Cleanup(func() { require.NoError(t, client.Close()) })
			}
			for _, scenario := range []string{"low error rate", "error ratio", "consecutive failures", "rate limit", "credential scope", "recovery ramp", "stale probe", "warmup failure", "deduplication", "concurrent probes", "expired failures", "cancelled probe"} {
				t.Run(scenario, func(t *testing.T) {
					var memory circuitMemory
					prefix := "test:dynamic:{" + uuid.NewString() + "}:"
					keys := []string{prefix + "channel", prefix + "key", prefix + "model", prefix + "key_model"}
					if client != nil {
						cleanupKeys := slices.Clone(keys)
						t.Cleanup(func() { require.NoError(t, client.Del(context.Background(), cleanupKeys...).Err()) })
					}
					run := func(cmd circuitCommand) circuitResult {
						if client == nil {
							return memory.execute(keys, cmd)
						}
						encoded, err := common.Marshal(cmd)
						require.NoError(t, err)
						raw, err := client.Eval(context.Background(), channelCircuitScript, keys, string(encoded)).Text()
						require.NoError(t, err)
						var result circuitResult
						require.NoError(t, common.Unmarshal([]byte(raw), &result))
						return result
					}
					cmd := circuitCommand{Op: "complete", Token: "request", Now: 1000000, Outcomes: []int{0, 0, 2, 0}, Count: []bool{true, true, true, true}, Samples: []int{0, 0, 0, 0}, Jitter: 20, Limits: circuitLimits{Window: 60000, Threshold: 5, MinSamples: 20, Rate: 50, Base: 30000, Max: 600000}}
					switch scenario {
					case "expired failures":
						for range 4 {
							run(cmd)
						}
						cmd.Now += 60000
						assert.Empty(t, run(cmd).Events)
						cmd.Op = "view"
						assert.Equal(t, 1, run(cmd).States[2].Streak)
					case "low error rate":
						for range 20 {
							cmd.Outcomes[2] = 1
							run(cmd)
						}
						for range 5 {
							cmd.Outcomes[2] = 2
							run(cmd)
							cmd.Outcomes[2] = 1
							run(cmd)
						}
						cmd.Op = "view"
						state := run(cmd).States[2]
						assert.Equal(t, "closed", state.Phase)
						assert.Zero(t, state.Streak)
					case "error ratio":
						for range 9 {
							cmd.Outcomes[2] = 1
							run(cmd)
							cmd.Outcomes[2] = 2
							run(cmd)
						}
						cmd.Outcomes[2] = 1
						run(cmd)
						cmd.Outcomes[2] = 2
						result := run(cmd)
						require.Len(t, result.Events, 1)
						assert.Equal(t, 2, result.Events[0].Index)
					case "consecutive failures":
						for range 4 {
							assert.Empty(t, run(cmd).Events)
						}
						result := run(cmd)
						require.Len(t, result.Events, 1)
						assert.Equal(t, int64(1030000), result.Events[0].Until)
						cmd.Op = "view"
						states := run(cmd).States
						assert.Equal(t, "closed", states[0].Phase)
						assert.Equal(t, "open", states[2].Phase)
					case "rate limit":
						cmd.Outcomes = []int{0, 0, 0, 3}
						cmd.RetryAfter = 120000
						result := run(cmd)
						require.Len(t, result.Events, 1)
						assert.Equal(t, int64(1120000), result.Events[0].Until)
						cmd.Op = "acquire"
						cmd.Now = 1119999
						assert.False(t, run(cmd).Allowed)
					case "credential scope":
						cmd.Outcomes = []int{0, 4, 0, 0}
						run(cmd)
						cmd.Op = "acquire"
						assert.False(t, run(cmd).Allowed)
						keys[2] = prefix + "other_model"
						keys[3] = prefix + "other_key_model"
						assert.False(t, run(cmd).Allowed, "same credential is blocked across models")
						keys[1] = prefix + "other_key"
						assert.True(t, run(cmd).Allowed, "another key remains usable")
						if client != nil {
							t.Cleanup(func() { _ = client.Del(context.Background(), keys...).Err() })
						}
					case "deduplication":
						run(cmd)
						cmd.Count[2] = false
						for range 5 {
							run(cmd)
						}
						cmd.Op = "view"
						assert.Equal(t, 1, run(cmd).States[2].Streak)
					default:
						for range 5 {
							run(cmd)
						}
						cmd.Now = 1030000
						cmd.Op = "acquire"
						cmd.Token = "probe-a"
						if scenario == "concurrent probes" {
							var wg sync.WaitGroup
							results := make(chan bool, 2)
							for _, token := range []string{"node-a", "node-b"} {
								wg.Go(func() { next := cmd; next.Token = token; results <- run(next).Allowed })
							}
							wg.Wait()
							close(results)
							accepted := 0
							for allowed := range results {
								if allowed {
									accepted++
								}
							}
							assert.Equal(t, 1, accepted)
							return
						}
						require.True(t, run(cmd).Allowed)
						if scenario == "cancelled probe" {
							cmd.Op = "abandon"
							run(cmd)
							cmd.Op = "view"
							state := run(cmd).States[2]
							assert.Empty(t, state.Probe)
							assert.Zero(t, state.Successes)
							cmd.Op = "acquire"
							cmd.Now += 1000
							cmd.Token = "replacement"
							assert.True(t, run(cmd).Allowed)
							return
						}
						if scenario == "stale probe" {
							cmd.Now += 60001
							cmd.Token = "probe-b"
							require.True(t, run(cmd).Allowed)
							cmd.Op = "complete"
							cmd.Token = "probe-a"
							cmd.Outcomes[2] = 1
							run(cmd)
							cmd.Op = "view"
							state := run(cmd).States[2]
							assert.Equal(t, "probe-b", state.Probe)
							assert.Zero(t, state.Successes)
							return
						}
						other := cmd
						other.Token = "other"
						assert.False(t, run(other).Allowed)
						cmd.Op = "renew"
						cmd.Now += 45000
						run(cmd)
						other.Now = cmd.Now + 20000
						assert.False(t, run(other).Allowed, "heartbeat preserves the single probe lease")
						cmd.Op = "complete"
						cmd.Outcomes[2] = 1
						run(cmd)
						cmd.Op = "acquire"
						assert.False(t, run(cmd).Allowed, "second probe has a gap")
						cmd.Now += 5000
						cmd.Token = "probe-b"
						require.True(t, run(cmd).Allowed)
						cmd.Op = "complete"
						result := run(cmd)
						require.Len(t, result.Events, 1)
						assert.Equal(t, "recovering", result.Events[0].Phase)
						cmd.Op = "acquire"
						cmd.Token = "warm-a"
						cmd.Samples[2] = 15
						assert.False(t, run(cmd).Allowed)
						cmd.Samples[2] = 5
						require.True(t, run(cmd).Allowed)
						other = cmd
						other.Token = "warm-b"
						assert.False(t, run(other).Allowed, "initial warmup concurrency is one")
						cmd.Op = "complete"
						if scenario == "warmup failure" {
							cmd.Outcomes[2] = 2
							result := run(cmd)
							require.Len(t, result.Events, 1)
							assert.Equal(t, cmd.Now+60000, result.Events[0].Until)
							return
						}
						run(cmd)
						cmd.Op = "acquire"
						cmd.Now += 30000
						cmd.Token = "warm-b"
						cmd.Samples[2] = 49
						require.True(t, run(cmd).Allowed)
						other = cmd
						other.Token = "warm-c"
						require.True(t, run(other).Allowed)
						other.Token = "warm-d"
						assert.False(t, run(other).Allowed, "second warmup stage concurrency is two")
						cmd.Now += 30000
						cmd.Samples[2] = 99
						assert.True(t, run(cmd).Allowed)
						cmd.Op = "view"
						assert.Equal(t, "closed", run(cmd).States[2].Phase)
					}
				})
			}
		})
	}
}

func TestDynamicCircuitClassification(t *testing.T) {
	for _, tc := range []struct {
		name           string
		err            *types.NewAPIError
		outcome, scope int
	}{
		{"bad input", types.NewOpenAIError(errors.New("invalid input"), "invalid_request", 400), 0, 0},
		{"policy rejection", types.NewOpenAIError(errors.New("blocked"), "content_policy_violation", 403), 0, 0},
		{"chinese content audit", types.NewOpenAIError(errors.New("内容审计命中风险规则，请调整输入后重试"), "upstream", 403), 0, 0},
		{"moderation rejection", types.NewOpenAIError(errors.New("request failed moderation check"), "upstream", 403), 0, 0},
		{"cancelled", types.NewError(context.Canceled, types.ErrorCodeDoRequestFailed), 0, 0},
		{"network", types.NewError(errors.New("connection refused"), types.ErrorCodeDoRequestFailed), 2, 0},
		{"server error", types.NewOpenAIError(errors.New("unavailable"), "upstream", 503), 2, 2},
		{"auth", types.NewOpenAIError(errors.New("invalid credential"), "upstream", 401), 4, 1},
		{"model missing", types.NewOpenAIError(errors.New("model missing"), "model_not_found", 404), 4, 2},
		{"previous response missing", types.NewOpenAIError(errors.New("Previous response with id 'resp_123' not found"), "upstream", 404), 0, 0},
		{"file not found", types.NewOpenAIError(errors.New("No such file: file-abc"), "upstream", 404), 0, 0},
		{"permission", types.NewOpenAIError(errors.New("no model access"), "permission_denied", 403), 4, 3},
		{"ambiguous 403", types.NewOpenAIError(errors.New("forbidden by upstream waf"), "upstream", 403), 2, 3},
		{"ambiguous 404", types.NewOpenAIError(errors.New("upstream route unavailable"), "upstream", 404), 2, 2},
		{"explicit model missing phrase", types.NewOpenAIError(errors.New("The model gpt-x does not exist"), "upstream", 404), 4, 2},
		{"endpoint dispatch forbidden", types.NewOpenAIError(errors.New("This group does not allow /v1/messages dispatch"), "unknown_error", 403), 0, 0},
		{"rate limit", types.NewOpenAIError(errors.New("rate limit"), "rate_limit", 429), 3, 3},
		{"out of credit", types.NewOpenAIError(errors.New("quota exhausted"), "insufficient_quota", 429), 4, 1},
		{"local database", types.NewError(errors.New("database"), types.ErrorCodeQueryDataError), 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			outcome, scope := classifyChannelCircuitFailure(nil, tc.err, 0)
			assert.Equal(t, tc.outcome, outcome)
			assert.Equal(t, tc.scope, scope)
		})
	}
}

func TestDynamicCircuitDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "dynamic_health_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			oldDB, oldType, oldCache, oldRedis, oldLog := model.DB, common.MainDatabaseType(), common.MemoryCacheEnabled, common.RedisEnabled, constant.ErrorLogEnabled
			oldOptions, oldPolicy := common.OptionMap, model.CurrentRequestPolicy()
			model.DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			common.MemoryCacheEnabled = false
			common.RedisEnabled = false
			constant.ErrorLogEnabled = false
			common.OptionMap = map[string]string{}
			require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Channel{}, &model.Ability{}, &model.User{}))
			require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Channel{}, &model.Ability{}, &model.User{}))
			t.Cleanup(func() {
				channelCircuitBackground.Wait()
				require.NoError(t, model.UpdateRequestPolicyOptions(oldPolicy.Options))
				require.NoError(t, db.Migrator().DropTable(&model.Option{}, &model.Ability{}, &model.Channel{}, &model.User{}))
				model.DB = oldDB
				common.SetMainDatabaseType(oldType)
				common.MemoryCacheEnabled = oldCache
				common.RedisEnabled = oldRedis
				constant.ErrorLogEnabled = oldLog
				common.OptionMap = oldOptions
				channelCircuits = circuitMemory{}
				require.NoError(t, sqlDB.Close())
			})
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database: %s", version)
			for _, pair := range [][2]string{
				{"monitor_setting.dynamic_channel_protection_enabled", "invalid"},
				{"monitor_setting.channel_failure_rate_percent", "101"},
				{"monitor_setting.channel_failure_min_samples", "0"},
				{"monitor_setting.channel_circuit_base_cooldown_seconds", "0"},
			} {
				require.Error(t, model.UpdateRequestPolicyOptions(map[string]string{pair[0]: pair[1]}))
			}
			require.Error(t, model.UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_circuit_base_cooldown_seconds": "100", "monitor_setting.channel_circuit_max_cooldown_seconds": "50"}))
			for _, cache := range []bool{false, true} {
				t.Run(fmt.Sprint("cache=", cache), func(t *testing.T) {
					common.MemoryCacheEnabled = cache
					channelCircuits = circuitMemory{}
					require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{"monitor_setting.dynamic_channel_protection_enabled": "true"}))
					on, off := 1, 0
					highPriority, lowPriority := int64(100), int64(0)
					high := &model.Channel{Type: 1, Name: "primary", Key: "secret-one\nsecret-two", AutoBan: &on, Status: common.ChannelStatusEnabled, Priority: &highPriority, Models: "model-a,model-b", Group: "default", ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModePolling}}
					backup := &model.Channel{Type: 1, Name: "backup", Key: "backup-secret", AutoBan: &on, Status: common.ChannelStatusEnabled, Priority: &lowPriority, Models: "model-a,model-b", Group: "default"}
					require.NoError(t, high.Insert())
					require.NoError(t, backup.Insert())
					if cache {
						model.InitChannelCache()
					}
					ctx := func() *gin.Context {
						c, _ := gin.CreateTestContext(httptest.NewRecorder())
						c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
						c.Set("auto_ban", true)
						c.Set(common.RequestIdKey, uuid.NewString())
						return c
					}
					first := ctx()
					require.True(t, PrepareChannelCircuit(first, high, "model-a"))
					value, _ := first.Get(circuitAttemptContextKey)
					attempt := value.(*channelCircuitAttempt)
					cmd := attempt.command
					cmd.Op = "complete"
					cmd.Outcomes = []int{0, 0, 2, 0}
					cmd.Count = []bool{true, true, true, true}
					cmd.Jitter = 20
					for range 5 {
						channelCircuits.execute(attempt.keys, cmd)
					}
					AbandonChannelCircuit(first)
					selectChannel := func(c *gin.Context, name string) *model.Channel {
						selected, _, err := SelectChannelForRequest(c, name, &RetryParam{Ctx: c, TokenGroup: "default", ModelName: name, Retry: common.GetPointer(0)})
						require.Nil(t, err)
						AbandonChannelCircuit(c)
						return selected
					}
					assert.Equal(t, backup.Id, selectChannel(ctx(), "model-a").Id)
					assert.Equal(t, high.Id, selectChannel(ctx(), "model-b").Id)
					var stored model.Channel
					require.NoError(t, db.First(&stored, high.Id).Error)
					assert.Equal(t, common.ChannelStatusEnabled, stored.Status, "dynamic state never rewrites manual channel status")
					pinned := ctx()
					GetChannelConstraints(pinned).AddPin(dto.ChannelPin{ChannelId: high.Id, Source: dto.PinSourceToken, Rank: 0})
					_, _, selectionErr := SelectChannelForRequest(pinned, "model-a", &RetryParam{Ctx: pinned, TokenGroup: "default", ModelName: "model-a"})
					require.NotNil(t, selectionErr)
					assert.Equal(t, 503, selectionErr.StatusCode)
					require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{"monitor_setting.dynamic_channel_protection_enabled": "false"}))
					assert.Equal(t, high.Id, selectChannel(ctx(), "model-a").Id)
					var option model.Option
					require.NoError(t, db.Where(&model.Option{Key: "monitor_setting.dynamic_channel_protection_enabled"}).First(&option).Error)
					assert.Equal(t, "false", option.Value)
					require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{"monitor_setting.dynamic_channel_protection_enabled": "true"}))
					high.AutoBan = &off
					require.NoError(t, db.Model(high).Update("auto_ban", 0).Error)
					if cache {
						model.InitChannelCache()
					}
					assert.Equal(t, high.Id, selectChannel(ctx(), "model-a").Id)
					high.AutoBan = &on
					require.NoError(t, db.Model(high).Update("auto_ban", 1).Error)
					if cache {
						model.InitChannelCache()
					}
					channelCircuits = circuitMemory{}
					first = ctx()
					require.True(t, PrepareChannelCircuit(first, high, "model-a"))
					value, _ = first.Get(circuitAttemptContextKey)
					attempt = value.(*channelCircuitAttempt)
					brokenKey := attempt.key
					cmd = attempt.command
					cmd.Op = "complete"
					cmd.Outcomes = []int{0, 4, 0, 0}
					cmd.Count = []bool{true, true, true, true}
					channelCircuits.execute(attempt.keys, cmd)
					AbandonChannelCircuit(first)
					next := ctx()
					require.True(t, PrepareChannelCircuit(next, high, "model-b"))
					value, _ = next.Get(circuitAttemptContextKey)
					assert.NotEqual(t, brokenKey, value.(*channelCircuitAttempt).key)
					AbandonChannelCircuit(next)
					require.True(t, model.UpdateChannelStatus(high.Id, "", common.ChannelStatusManuallyDisabled, "manual"))
					assert.Equal(t, backup.Id, selectChannel(ctx(), "model-b").Id)
					require.NoError(t, db.Where("channel_id IN ?", []int{high.Id, backup.Id}).Delete(&model.Ability{}).Error)
					require.NoError(t, db.Delete(&model.Channel{}, []int{high.Id, backup.Id}).Error)
				})
			}
		})
	}
}

func TestDynamicCircuitRetryAfterAndDeduplication(t *testing.T) {
	oldRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() {
		channelCircuitBackground.Wait()
		common.RedisEnabled = oldRedis
		channelCircuits = circuitMemory{}
	})
	on := 1
	channel := &model.Channel{Id: 900001, Status: common.ChannelStatusEnabled, AutoBan: &on, Key: "secret", Name: "test"}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	require.True(t, PrepareChannelCircuit(c, channel, "model"))
	ObserveChannelUpstreamResponse(c, &http.Response{StatusCode: 429, Header: http.Header{"Retry-After": []string{"120"}}})
	value, _ := c.Get(circuitAttemptContextKey)
	attempt := value.(*channelCircuitAttempt)
	assert.Equal(t, int64(120000), attempt.retryAfter)
	AbandonChannelCircuit(c)
	for range 2 {
		require.True(t, PrepareChannelCircuit(c, channel, "model"))
		FinishChannelCircuit(c, types.NewOpenAIError(errors.New("bad gateway"), "upstream", 502), false)
	}
	value, _ = c.Get(circuitAttemptContextKey)
	attempt = value.(*channelCircuitAttempt)
	cmd := attempt.command
	cmd.Op = "view"
	assert.Equal(t, 1, channelCircuits.execute(attempt.keys, cmd).States[2].Streak)
	assert.NotContains(t, strings.Join(attempt.keys, " "), "secret")
}

func TestDynamicCircuitSafeRetry(t *testing.T) {
	for _, tc := range []struct {
		name        string
		err         *types.NewAPIError
		attempts    int
		written     bool
		old         bool
		wantHandled bool
	}{
		{"rate limit can switch", types.NewOpenAIError(errors.New("upstream"), "upstream", 429), 1, false, false, false},
		{"gateway error can switch before output", types.NewOpenAIError(errors.New("upstream"), "upstream", 503), 1, false, false, false},
		{"empty pre-output stream can switch", types.NewOpenAIError(errors.New("empty stream"), types.ErrorCodeEmptyResponse, 502), 1, false, false, false},
		{"second attempt stops", types.NewOpenAIError(errors.New("upstream"), "upstream", 429), 2, false, false, true},
		{"stream already started", types.NewOpenAIError(errors.New("upstream"), "upstream", 429), 1, true, false, true},
		{"non-dial transport error stops", types.NewOpenAIError(errors.New("connection reset"), types.ErrorCodeDoRequestFailed, 500), 1, false, false, true},
		{"deadline budget", types.NewOpenAIError(errors.New("upstream"), "upstream", 429), 1, false, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			c.Set("auto_ban", true)
			RequestPolicy(c).Attempts = tc.attempts
			if tc.written {
				c.Writer.WriteHeaderNow()
			}
			if tc.old {
				common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-(PreOutputStreamRetryBudget + time.Second)))
			}
			decision, handled := DynamicChannelRetryDecision(c, tc.err)
			assert.Equal(t, tc.wantHandled, handled)
			if handled {
				assert.Equal(t, "stop", decision.Action)
			}
		})
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	c.Set("auto_ban", true)
	RequestPolicy(c).Attempts = 1
	// HTTP 200 SSE stream failing pre-output with 502 must still allow switching channels.
	c.Set(circuitAttemptContextKey, &channelCircuitAttempt{upstreamStatus: http.StatusOK})
	_, handled := DynamicChannelRetryDecision(c, types.NewOpenAIError(errors.New("Upstream request failed"), "unknown_error", http.StatusBadGateway))
	assert.False(t, handled, "HTTP 200 upstream status must not mask pre-output 502 stream error")
	c.Set(circuitAttemptContextKey, &channelCircuitAttempt{upstreamStatus: http.StatusTooManyRequests})
	_, handled = DynamicChannelRetryDecision(c, types.NewOpenAIError(errors.New("mapped"), "upstream", http.StatusBadRequest))
	assert.False(t, handled, "non-2xx upstream status still overrides remapped error status")
	_, handled = DynamicChannelRetryDecision(c, types.NewError(&net.OpError{Op: "dial", Err: errors.New("refused")}, types.ErrorCodeDoRequestFailed))
	assert.False(t, handled)
	_, handled = DynamicChannelRetryDecision(c, types.NewError(&net.DNSError{Err: "no such host", Name: "upstream.invalid"}, types.ErrorCodeDoRequestFailed))
	assert.False(t, handled, "pre-connect DNS failures must remain retryable")
	_, handled = DynamicChannelRetryDecision(c, types.NewOpenAIError(errors.New("origin error"), "upstream", 530))
	assert.False(t, handled, "Cloudflare 530 must remain retryable")
	c.Set("auto_ban", false)
	_, handled = DynamicChannelRetryDecision(c, types.NewError(errors.New("unknown"), types.ErrorCodeDoRequestFailed))
	assert.False(t, handled, "channel opt-out bypasses new retry policy")
}

func TestDynamicCircuitNeutralAndMappedErrors(t *testing.T) {
	oldRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() {
		channelCircuitBackground.Wait()
		common.RedisEnabled = oldRedis
		channelCircuits = circuitMemory{}
	})
	on := 1
	mapping := `{"alias-a":"real-model","alias-b":"real-model"}`
	channel := &model.Channel{Id: 900002, Status: common.ChannelStatusEnabled, AutoBan: &on, Key: "secret", ModelMapping: &mapping, Name: "test"}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	require.True(t, PrepareChannelCircuit(c, channel, "alias-a"))
	ObserveChannelUpstreamResponse(c, &http.Response{StatusCode: 429, Header: http.Header{"Retry-After": []string{time.Now().Add(2 * time.Minute).UTC().Format(http.TimeFormat)}}})
	value, _ := c.Get(circuitAttemptContextKey)
	attempt := value.(*channelCircuitAttempt)
	assert.Greater(t, attempt.retryAfter, int64(110000))
	FinishChannelCircuit(c, types.NewOpenAIError(errors.New("mapped rate limit"), "upstream", 400), false)
	cmd := attempt.command
	cmd.Op = "view"
	states := channelCircuits.execute(attempt.keys, cmd).States
	assert.Equal(t, "open", states[3].Phase, "raw upstream 429 is preserved across status remapping")
	second, _ := gin.CreateTestContext(httptest.NewRecorder())
	second.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	assert.False(t, PrepareChannelCircuit(second, channel, "alias-b"), "aliases share the same upstream model circuit")
	on = 0
	assert.True(t, PrepareChannelCircuit(second, channel, "alias-b"), "channel switch immediately bypasses a cooldown")
	AbandonChannelCircuit(second)
}

func TestDynamicCircuitAuditRegressions(t *testing.T) {
	oldRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() {
		channelCircuitBackground.Wait()
		common.RedisEnabled = oldRedis
		channelCircuits = circuitMemory{}
	})

	t.Run("retry-after is capped by max cooldown", func(t *testing.T) {
		var mem circuitMemory
		keys := []string{"k:ch", "k:key", "k:model", "k:km"}
		cmd := circuitCommand{
			Op:         "complete",
			Token:      "req",
			Now:        1_000_000,
			Outcomes:   []int{0, 0, 0, 3},
			Count:      []bool{true, true, true, true},
			Samples:    []int{0, 0, 0, 0},
			RetryAfter: 86_400_000,
			Jitter:     20,
			Limits:     circuitLimits{Window: 60000, Threshold: 5, MinSamples: 20, Rate: 50, Base: 30000, Max: 600000},
		}
		res := mem.execute(keys, cmd)
		require.Len(t, res.Events, 1)
		assert.Equal(t, int64(1_600_000), res.Events[0].Until)
	})

	t.Run("half-open probe failing on another scope backs off", func(t *testing.T) {
		var mem circuitMemory
		keys := []string{"h:ch", "h:key", "h:model", "h:km"}
		limits := circuitLimits{Window: 60000, Threshold: 2, MinSamples: 20, Rate: 50, Base: 30000, Max: 600000}
		failModel := circuitCommand{Op: "complete", Token: "init", Now: 1_000_000, Outcomes: []int{0, 0, 2, 0}, Count: []bool{true, true, true, true}, Samples: []int{0, 0, 0, 0}, Jitter: 20, Limits: limits}
		mem.execute(keys, failModel)
		mem.execute(keys, failModel)

		acquire := circuitCommand{Op: "acquire", Token: "probe-1", Now: 1_030_000, Samples: []int{0, 0, 0, 0}, Limits: limits}
		require.True(t, mem.execute(keys, acquire).Allowed)

		// Probe fails on channel scope (e.g. dial error) instead of model scope.
		failChannel := circuitCommand{Op: "complete", Token: "probe-1", Now: 1_030_500, Outcomes: []int{2, 0, 0, 0}, Count: []bool{true, false, false, false}, Jitter: 20, Limits: limits}
		mem.execute(keys, failChannel)

		view := mem.execute(keys, circuitCommand{Op: "view", Now: 1_030_500})
		assert.Equal(t, "open", view.States[2].Phase)
		assert.GreaterOrEqual(t, view.States[2].Until, int64(1_030_500+30000))
	})

	t.Run("warmup capacity does not overwrite channel-wide blocked scope", func(t *testing.T) {
		var mem circuitMemory
		keys := []string{"w:ch", "w:key", "w:model", "w:km"}
		mem.states = map[string]*circuitState{
			"w:ch":  {Phase: "open", Until: 2_000_000, Buckets: map[int64]circuitBucket{}},
			"w:key": {Phase: "warmup", Warm: 1_000_000, Active: map[string]int64{"active-1": 2_000_000}, Buckets: map[int64]circuitBucket{}},
		}
		res := mem.execute(keys, circuitCommand{Op: "acquire", Token: "req", Now: 1_005_000, Samples: []int{0, 0, 0, 0}})
		assert.False(t, res.Allowed)
		assert.Equal(t, 0, res.Blocked)
	})

	t.Run("resource GET 404 stays neutral", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses/resp_missing", nil)
		outcome, scope := classifyChannelCircuitFailure(c, types.NewOpenAIError(errors.New("not found"), "upstream", 404), 404)
		assert.Equal(t, 0, outcome)
		assert.Equal(t, 0, scope)
	})

	t.Run("FinishChannelCircuitStream records truncated streams and keeps client stream errors neutral", func(t *testing.T) {
		channelCircuits = circuitMemory{}
		on := 1
		ch := &model.Channel{Id: 900101, Status: common.ChannelStatusEnabled, AutoBan: &on, Key: "sk-stream", Name: "stream-test"}

		// 1. Mid-stream EOF truncation must count as failure, not success.
		c1, _ := gin.CreateTestContext(httptest.NewRecorder())
		c1.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(c1, ch, "gpt-test"))
		truncated := relaycommon.NewStreamStatus()
		truncated.RequireTerminal()
		truncated.MarkIncomplete("stream_eof")
		truncated.SetEndReason(relaycommon.StreamEndReasonEOF, nil)
		FinishChannelCircuitStream(c1, truncated)

		val, _ := c1.Get(circuitAttemptContextKey)
		attempt := val.(*channelCircuitAttempt)
		state := channelCircuits.execute(attempt.keys, circuitCommand{Op: "view"}).States[2]
		assert.Equal(t, 1, state.Streak, "stream_eof truncation must increment model failure streak")

		// 2. Protocol-level invalid_request_error in response.failed without HTTP status must stay neutral.
		c2, _ := gin.CreateTestContext(httptest.NewRecorder())
		c2.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		require.True(t, PrepareChannelCircuit(c2, ch, "gpt-test"))
		clientErr := relaycommon.NewStreamStatus()
		clientErr.RequireTerminal()
		clientErr.MarkFailed("context_length_exceeded", "invalid_request_error", 0)
		clientErr.SetEndReason(relaycommon.StreamEndReasonDone, nil)
		FinishChannelCircuitStream(c2, clientErr)

		state = channelCircuits.execute(attempt.keys, circuitCommand{Op: "view"}).States[2]
		assert.Equal(t, 1, state.Streak, "invalid_request_error inside stream must not increment circuit failure streak")
		assert.False(t, isAffinityCountableFailure(c2, nil, clientErr), "client error inside stream must not count toward affinity unbind")

		promptErr := relaycommon.NewStreamStatus()
		promptErr.RequireTerminal()
		promptErr.MarkFailed("invalid_prompt", "", 0)
		promptErr.SetEndReason(relaycommon.StreamEndReasonDone, nil)
		assert.False(t, isAffinityCountableFailure(c2, nil, promptErr), "invalid_prompt without error type must not count toward affinity unbind")

		serverErr := relaycommon.NewStreamStatus()
		serverErr.RequireTerminal()
		serverErr.MarkFailed("server_error", "", 0)
		serverErr.SetEndReason(relaycommon.StreamEndReasonDone, nil)
		assert.True(t, isAffinityCountableFailure(c2, nil, serverErr), "upstream server_error inside stream must count toward affinity unbind")
	})

	t.Run("ClearChannelCircuit and status_time clear open cooldown", func(t *testing.T) {
		channelCircuits = circuitMemory{}
		on := 1
		ch := &model.Channel{Id: 900102, Status: common.ChannelStatusEnabled, AutoBan: &on, Key: "sk-clear", Name: "clear-test"}
		c1, _ := gin.CreateTestContext(httptest.NewRecorder())
		c1.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(c1, ch, "gpt-test"))
		FinishChannelCircuit(c1, types.NewOpenAIError(errors.New("unauthorized"), "upstream", 401), false)

		c2, _ := gin.CreateTestContext(httptest.NewRecorder())
		c2.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.False(t, PrepareChannelCircuit(c2, ch, "gpt-test"))

		require.NoError(t, ClearChannelCircuit(ch.Id))
		assert.True(t, PrepareChannelCircuit(c2, ch, "gpt-test"))
		AbandonChannelCircuit(c2)
	})

	t.Run("multi-key status mutation is race-free during PrepareChannelCircuit", func(t *testing.T) {
		channelCircuits = circuitMemory{}
		on := 1
		ch := &model.Channel{
			Id:      900103,
			Status:  common.ChannelStatusEnabled,
			AutoBan: &on,
			Key:     "k1\nk2\nk3",
			Name:    "multikey-race",
			ChannelInfo: model.ChannelInfo{
				IsMultiKey:         true,
				MultiKeySize:       3,
				MultiKeyMode:       constant.MultiKeyModeRandom,
				MultiKeyStatusList: map[int]int{},
			},
		}
		var wg sync.WaitGroup
		wg.Go(func() {
			lock := model.GetChannelPollingLock(ch.Id)
			for i := range 50 {
				lock.Lock()
				if i%2 == 0 {
					ch.ChannelInfo.MultiKeyStatusList[1] = common.ChannelStatusAutoDisabled
				} else {
					delete(ch.ChannelInfo.MultiKeyStatusList, 1)
				}
				lock.Unlock()
			}
		})
		wg.Go(func() {
			for range 50 {
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
				if PrepareChannelCircuit(c, ch, "gpt-test") {
					AbandonChannelCircuit(c)
				}
			}
		})
		wg.Wait()
	})

	t.Run("auto group preserves cursor when skipping circuit-open channel", func(t *testing.T) {
		channelCircuits = circuitMemory{}
		db := setupChannelSelectAutoGroupsTest(t)
		t.Cleanup(channelCircuitBackground.Wait)
		const modelName = "auto-circuit-model"
		on := 1
		highPrio, lowPrio := int64(10), int64(0)
		weight := uint(100)
		vipOpen := &model.Channel{Id: 3101, Type: constant.ChannelTypeOpenAI, Key: "k-open", Status: common.ChannelStatusEnabled, Name: "vip-open", Weight: &weight, Models: modelName, Group: "vip", Priority: &highPrio, AutoBan: &on}
		vipHealthy := &model.Channel{Id: 3102, Type: constant.ChannelTypeOpenAI, Key: "k-ok", Status: common.ChannelStatusEnabled, Name: "vip-ok", Weight: &weight, Models: modelName, Group: "vip", Priority: &lowPrio, AutoBan: &on}
		defChannel := &model.Channel{Id: 3103, Type: constant.ChannelTypeOpenAI, Key: "k-def", Status: common.ChannelStatusEnabled, Name: "def-ok", Weight: &weight, Models: modelName, Group: "default", Priority: &highPrio, AutoBan: &on}
		for _, ch := range []*model.Channel{vipOpen, vipHealthy, defChannel} {
			require.NoError(t, db.Create(ch).Error)
			require.NoError(t, db.Create(&model.Ability{Group: ch.Group, Model: modelName, ChannelId: ch.Id, Enabled: true, Priority: ch.Priority, Weight: weight}).Error)
		}
		model.InitChannelCache()

		// Trip vipOpen's circuit.
		tripCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
		tripCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(tripCtx, vipOpen, modelName))
		FinishChannelCircuit(tripCtx, types.NewOpenAIError(errors.New("unauthorized"), "upstream", 401), false)

		// With RetryTimes=0 and crossGroupRetry=true, skipping vipOpen must stay in "vip" and pick vipHealthy instead of jumping to "default".
		reqCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
		reqCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		common.SetContextKey(reqCtx, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(reqCtx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
		common.SetContextKey(reqCtx, constant.ContextKeyTokenCrossGroupRetry, true)
		retry := 0
		selected, selectedGroup, err := CacheGetRandomSatisfiedChannel(&RetryParam{
			Ctx:         reqCtx,
			TokenGroup:  "auto",
			ModelName:   modelName,
			RequestPath: "/v1/chat/completions",
			Retry:       &retry,
		})
		require.NoError(t, err)
		require.NotNil(t, selected)
		assert.Equal(t, vipHealthy.Id, selected.Id)
		assert.Equal(t, "vip", selectedGroup)
		AbandonChannelCircuit(reqCtx)
	})

	t.Run("InspectChannelCircuits groups statuses, decodes models/keys, and ClearChannelCircuit resets memory and Redis", func(t *testing.T) {
		channelCircuits = circuitMemory{}
		prevDB := model.DB
		model.DB = nil
		prevRedisEnabled, prevRDB := common.RedisEnabled, common.RDB
		common.RedisEnabled = false
		circuitRedisUnavailableUntil.Store(0)
		t.Cleanup(func() {
			channelCircuitBackground.Wait()
			common.RedisEnabled, common.RDB = prevRedisEnabled, prevRDB
			model.DB = prevDB
			circuitRedisUnavailableUntil.Store(0)
			channelCircuits = circuitMemory{}
		})

		on, off := 1, 0
		highPrio, lowPrio := int64(10), int64(0)
		tagWithCR := "tasksetly\r"
		chOpen := &model.Channel{Id: 4101, Type: constant.ChannelTypeOpenAI, Name: "alpha-open", Key: "sk-secret-open", Status: common.ChannelStatusEnabled, Models: "gpt-6.3-astra,gpt-6.1-sol", Group: "vip,shared", Tag: &tagWithCR, Priority: &highPrio, AutoBan: &on}
		chPartial := &model.Channel{Id: 4102, Type: constant.ChannelTypeOpenAI, Name: "alpha-partial", Key: "sk-secret-p1\nsk-secret-p2", Status: common.ChannelStatusEnabled, Models: "gpt-6.3-astra,gpt-6.1-sol", Group: "vip", Priority: &lowPrio, AutoBan: &on, ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModeRandom}}
		chHealthy := &model.Channel{Id: 4103, Type: constant.ChannelTypeOpenAI, Name: "alpha-ok", Key: "sk-secret-ok", Status: common.ChannelStatusEnabled, Models: "gpt-6.3-astra", Group: "vip", Priority: &lowPrio, AutoBan: &on}
		chUnprotected := &model.Channel{Id: 4104, Type: constant.ChannelTypeOpenAI, Name: "beta-off", Key: "sk-secret-off", Status: common.ChannelStatusEnabled, Models: "gpt-6.3-astra", Group: "beta", Priority: &lowPrio, AutoBan: &off}
		chDisabled := &model.Channel{Id: 4105, Type: constant.ChannelTypeOpenAI, Name: "beta-disabled", Key: "sk-secret-dis", Status: common.ChannelStatusManuallyDisabled, Models: "gpt-6.3-astra", Group: "beta", Priority: &lowPrio, AutoBan: &on}

		// Trip chOpen on key scope (401 -> single-key channel => health_state "open").
		c1, _ := gin.CreateTestContext(httptest.NewRecorder())
		c1.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(c1, chOpen, "gpt-6.3-astra"))
		FinishChannelCircuit(c1, types.NewOpenAIError(errors.New("bad api key"), "upstream", http.StatusUnauthorized), false)

		// Trip chPartial only on model gpt-6.1-sol (429 -> model/key_model open => "partial_open").
		c2, _ := gin.CreateTestContext(httptest.NewRecorder())
		c2.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(c2, chPartial, "gpt-6.1-sol"))
		FinishChannelCircuit(c2, types.NewOpenAIError(errors.New("rate limited"), "upstream", http.StatusTooManyRequests), false)

		// Record one healthy call and one model-level 502 failure on chHealthy so window stats aggregate across scopes.
		c3, _ := gin.CreateTestContext(httptest.NewRecorder())
		c3.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(c3, chHealthy, "gpt-6.3-astra"))
		FinishChannelCircuit(c3, nil, true)
		c4, _ := gin.CreateTestContext(httptest.NewRecorder())
		c4.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.True(t, PrepareChannelCircuit(c4, chHealthy, "gpt-6.3-astra"))
		FinishChannelCircuit(c4, types.NewOpenAIError(errors.New("bad gateway"), "upstream", http.StatusBadGateway), false)

		overview := InspectChannelCircuits([]*model.Channel{chUnprotected, chDisabled, chHealthy, chPartial, chOpen})
		require.NotNil(t, overview)
		assert.True(t, overview.GlobalEnabled)
		assert.Equal(t, "memory", overview.StorageBackend)
		assert.Equal(t, 5, overview.TotalChannels)
		assert.Equal(t, 3, overview.ProtectedChannels)
		assert.Equal(t, 1, overview.HealthyChannels)
		assert.Equal(t, 2, overview.ImpactedChannels)
		assert.Equal(t, 1, overview.UnprotectedChannels)
		assert.Equal(t, 1, overview.DisabledChannels)
		assert.Equal(t, 3, overview.TotalGroups)

		// Impacted groups sort first ("vip" has 2 impacted, "shared" has 1 impacted, "beta" has 0).
		require.Len(t, overview.Groups, 3)
		assert.Equal(t, "vip", overview.Groups[0].Group)
		assert.Equal(t, "shared", overview.Groups[1].Group)
		assert.Equal(t, "beta", overview.Groups[2].Group)

		vip := overview.Groups[0]
		assert.Equal(t, 1, vip.OpenCount)
		assert.Equal(t, 1, vip.PartialCount)
		assert.Equal(t, 1, vip.HealthyCount)
		require.Len(t, vip.Channels, 3)
		assert.Equal(t, chOpen.Id, vip.Channels[0].ID)
		assert.Equal(t, "tasksetly", vip.Channels[0].Tag)
		assert.Equal(t, "open", vip.Channels[0].HealthState)
		assert.Greater(t, vip.Channels[0].NextRetryInMs, int64(0))
		assert.Equal(t, chPartial.Id, vip.Channels[1].ID)
		assert.Equal(t, "partial_open", vip.Channels[1].HealthState)
		require.NotEmpty(t, vip.Channels[1].ActiveScopes)
		var sawModel bool
		for _, sc := range vip.Channels[1].ActiveScopes {
			if slices.Contains(sc.Models, "gpt-6.1-sol") {
				sawModel = true
			}
			assert.NotContains(t, sc.KeyHash, "sk-secret")
		}
		assert.True(t, sawModel, "model hash must decode back to gpt-6.1-sol")
		assert.Equal(t, chHealthy.Id, vip.Channels[2].ID)
		assert.Equal(t, "healthy", vip.Channels[2].HealthState)
		assert.Equal(t, 2, vip.Channels[2].WindowTotal)
		assert.Equal(t, 1, vip.Channels[2].WindowFailed)
		assert.Equal(t, 1, vip.Channels[2].MaxStreak)

		// Turning off protection on a tripped channel must not advertise NextRetryInMs.
		chOpenDisabled := *chOpen
		chOpenDisabled.AutoBan = &off
		unprotectedView := InspectChannelCircuits([]*model.Channel{&chOpenDisabled})
		require.Len(t, unprotectedView.Groups, 2)
		assert.Equal(t, "unprotected", unprotectedView.Groups[0].Channels[0].HealthState)
		assert.Zero(t, unprotectedView.Groups[0].Channels[0].NextRetryAtMs)
		assert.Zero(t, unprotectedView.Groups[0].Channels[0].NextRetryInMs)

		// Verify memory clear.
		require.NoError(t, ClearChannelCircuit(chOpen.Id))
		afterMemReset := InspectChannelCircuits([]*model.Channel{chOpen})
		require.Len(t, afterMemReset.Groups, 2)
		for _, grp := range afterMemReset.Groups {
			require.Len(t, grp.Channels, 1)
			assert.Equal(t, "healthy", grp.Channels[0].HealthState)
			assert.Empty(t, grp.Channels[0].ActiveScopes)
		}

		// Verify Redis SCAN/MGET inspection and ClearChannelCircuit Redis deletion via miniredis.
		mini := miniredis.RunT(t)
		rdb := redis.NewClient(&redis.Options{Addr: mini.Addr()})
		t.Cleanup(func() { _ = rdb.Close() })
		common.RDB = rdb
		common.RedisEnabled = true
		circuitRedisUnavailableUntil.Store(0)

		limits := currentChannelCircuitLimits()
		prefix := channelCircuitPrefix(chOpen, limits)
		modelHash := channelCircuitModelHash(chOpen, "gpt-6.3-astra")
		nowMs := time.Now().UnixMilli()
		encoded, err := common.Marshal(&circuitState{
			Phase:   "open",
			Until:   nowMs + 120000,
			Level:   3,
			Updated: nowMs,
		})
		require.NoError(t, err)
		require.NoError(t, rdb.Set(context.Background(), prefix+"model:"+modelHash, string(encoded), time.Hour).Err())
		// Stale fingerprint key from an older channel config must be ignored.
		require.NoError(t, rdb.Set(context.Background(), "channel_circuit:v1:{4101}:000000000000000000000000:channel", string(encoded), time.Hour).Err())

		redisView := InspectChannelCircuits([]*model.Channel{chOpen})
		assert.Equal(t, "redis", redisView.StorageBackend)
		require.Len(t, redisView.Groups, 2)
		assert.Equal(t, "partial_open", redisView.Groups[0].Channels[0].HealthState)
		require.Len(t, redisView.Groups[0].Channels[0].ActiveScopes, 1)
		assert.Equal(t, []string{"gpt-6.3-astra"}, redisView.Groups[0].Channels[0].ActiveScopes[0].Models)
		assert.Equal(t, 3, redisView.Groups[0].Channels[0].ActiveScopes[0].Level)

		require.NoError(t, ClearChannelCircuit(chOpen.Id))
		afterRedisReset := InspectChannelCircuits([]*model.Channel{chOpen})
		assert.Equal(t, "redis", afterRedisReset.StorageBackend)
		assert.Equal(t, "healthy", afterRedisReset.Groups[0].Channels[0].HealthState)
		assert.Empty(t, afterRedisReset.Groups[0].Channels[0].ActiveScopes)

		// ClearChannelCircuit must still attempt Redis deletion during circuitRedisUnavailableUntil backoff.
		require.NoError(t, rdb.Set(context.Background(), prefix+"channel", string(encoded), time.Hour).Err())
		circuitRedisUnavailableUntil.Store(time.Now().Add(time.Minute).UnixMilli())
		require.NoError(t, ClearChannelCircuit(chOpen.Id))
		exists, err := rdb.Exists(context.Background(), prefix+"channel").Result()
		require.NoError(t, err)
		assert.Zero(t, exists)
		circuitRedisUnavailableUntil.Store(0)

		// Read-only Redis inspect failures must fall back to memory without tripping the live relay Redis circuit,
		// and ClearChannelCircuit must return the Redis error instead of claiming success.
		mini.Close()
		fallbackView := InspectChannelCircuits([]*model.Channel{chOpen})
		assert.Equal(t, "memory", fallbackView.StorageBackend)
		assert.Zero(t, circuitRedisUnavailableUntil.Load())
		assert.Error(t, ClearChannelCircuit(chOpen.Id))
	})

	t.Run("directional half-open backoff, exponential outcome-4 cooldown, warmup resets, prefix stability, shared sampling, and status trip stats", func(t *testing.T) {
		mini := miniredis.RunT(t)
		rdb := redis.NewClient(&redis.Options{Addr: mini.Addr()})
		t.Cleanup(func() { _ = rdb.Close() })
		prevRedisEnabled, prevRDB := common.RedisEnabled, common.RDB
		common.RedisEnabled = true
		common.RDB = rdb
		circuitRedisUnavailableUntil.Store(0)
		t.Cleanup(func() {
			common.RedisEnabled, common.RDB = prevRedisEnabled, prevRDB
			circuitRedisUnavailableUntil.Store(0)
			channelCircuits = circuitMemory{}
		})

		limits := circuitLimits{Window: 60000, Threshold: 5, MinSamples: 20, Rate: 50, Base: 30000, Max: 600000}
		for _, backend := range []string{"memory", "redis"} {
			t.Run(backend, func(t *testing.T) {
				var mem circuitMemory
				prefix := "test:dir:{" + uuid.NewString() + "}:"
				keys := []string{prefix + "channel", prefix + "key", prefix + "model", prefix + "km"}
				run := func(cmd circuitCommand) circuitResult {
					if backend == "memory" {
						return mem.execute(keys, cmd)
					}
					encoded, err := common.Marshal(cmd)
					require.NoError(t, err)
					raw, err := rdb.Eval(context.Background(), channelCircuitScript, keys, string(encoded)).Text()
					require.NoError(t, err)
					// miniredis/gopher-lua encodes empty Lua tables as [] instead of {} unlike Redis cjson.
					raw = strings.ReplaceAll(strings.ReplaceAll(raw, `"active":[]`, `"active":{}`), `"buckets":[]`, `"buckets":{}`)
					var result circuitResult
					require.NoError(t, common.Unmarshal([]byte(raw), &result))
					return result
				}

				// 1. Outcome 4 uses exponential backoff (base * jitter) instead of jumping straight to Max.
				res := run(circuitCommand{Op: "complete", Token: "t1", Now: 1_000_000, Outcomes: []int{0, 4, 0, 0}, Count: []bool{false, true, false, false}, Jitter: 20, Limits: limits})
				require.Len(t, res.Events, 1)
				assert.Equal(t, int64(1_030_000), res.Events[0].Until)
				view := run(circuitCommand{Op: "view", Now: 1_000_000})
				assert.Equal(t, 1, view.States[1].TripTotal)
				assert.Equal(t, 1, view.States[1].TripFailed)
				assert.Equal(t, 1, view.States[1].TripStreak)

				// 2. Channel half-open probe must NOT re-open when only a finer key_model/model scope fails.
				p2 := "test:dir2:{" + uuid.NewString() + "}:"
				k2 := []string{p2 + "channel", p2 + "key", p2 + "model", p2 + "km"}
				run2 := func(cmd circuitCommand) circuitResult {
					if backend == "memory" {
						return mem.execute(k2, cmd)
					}
					encoded, err := common.Marshal(cmd)
					require.NoError(t, err)
					raw, err := rdb.Eval(context.Background(), channelCircuitScript, k2, string(encoded)).Text()
					require.NoError(t, err)
					raw = strings.ReplaceAll(strings.ReplaceAll(raw, `"active":[]`, `"active":{}`), `"buckets":[]`, `"buckets":{}`)
					var result circuitResult
					require.NoError(t, common.Unmarshal([]byte(raw), &result))
					return result
				}
				run2(circuitCommand{Op: "complete", Token: "init", Now: 1_000_000, Outcomes: []int{2, 0, 0, 0}, Count: []bool{true, false, false, false}, Jitter: 20, Limits: circuitLimits{Window: 60000, Threshold: 1, MinSamples: 1, Rate: 1, Base: 30000, Max: 600000}})
				require.True(t, run2(circuitCommand{Op: "acquire", Token: "p-ch", Now: 1_030_000, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed)
				run2(circuitCommand{Op: "complete", Token: "p-ch", Now: 1_030_500, Outcomes: []int{0, 0, 0, 3}, Count: []bool{false, false, false, true}, Jitter: 20, Limits: limits})
				v2 := run2(circuitCommand{Op: "view", Now: 1_030_500})
				assert.Equal(t, "half_open", v2.States[0].Phase, "key_model 429 must not re-open channel probe")
				assert.Equal(t, int64(1_031_500), v2.States[0].Until)
				assert.Equal(t, 1, v2.States[0].Level)

				// 3. Entering warmup resets successes and trip counters.
				require.True(t, run2(circuitCommand{Op: "acquire", Token: "p-ok1", Now: 1_060_500, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed)
				run2(circuitCommand{Op: "complete", Token: "p-ok1", Now: 1_060_600, Outcomes: []int{1, 1, 1, 1}, Count: []bool{false, false, false, false}, Jitter: 20, Limits: limits})
				vkm := run2(circuitCommand{Op: "acquire", Token: "p-ok2", Now: 1_065_600, Samples: []int{0, 0, 0, 0}, Limits: limits})
				require.True(t, vkm.Allowed)
				run2(circuitCommand{Op: "complete", Token: "p-ok2", Now: 1_065_700, Outcomes: []int{1, 1, 1, 1}, Count: []bool{false, false, false, false}, Jitter: 20, Limits: limits})
				v3 := run2(circuitCommand{Op: "view", Now: 1_065_700})
				assert.Equal(t, "warmup", v3.States[0].Phase)
				assert.Zero(t, v3.States[0].Successes)
				assert.Zero(t, v3.States[0].TripTotal)

				// 4. High-QPS adaptive streak threshold: 5 failures after 1000 successes
				// must not false-trip, while reaching the scaled streak (total/50 = 20) does.
				prefixHQ := "test:hq:{" + uuid.NewString() + "}:"
				keysHQ := []string{prefixHQ + "channel", prefixHQ + "key", prefixHQ + "model", prefixHQ + "km"}
				runHQ := func(cmd circuitCommand) circuitResult {
					if backend == "memory" {
						return mem.execute(keysHQ, cmd)
					}
					encoded, err := common.Marshal(cmd)
					require.NoError(t, err)
					raw, err := rdb.Eval(context.Background(), channelCircuitScript, keysHQ, string(encoded)).Text()
					require.NoError(t, err)
					var res circuitResult
					require.NoError(t, common.Unmarshal([]byte(raw), &res))
					return res
				}
				for i := range 1000 {
					runHQ(circuitCommand{Op: "complete", Token: fmt.Sprintf("ok-%d", i), Now: 2_000_000 + int64(i), Outcomes: []int{1, 1, 1, 1}, Count: []bool{true, true, true, true}, Jitter: 20, Limits: limits})
				}
				for i := range 5 {
					runHQ(circuitCommand{Op: "complete", Token: fmt.Sprintf("f-%d", i), Now: 2_002_000 + int64(i), Outcomes: []int{2, 0, 0, 0}, Count: []bool{true, false, false, false}, Jitter: 20, Limits: limits})
				}
				assert.True(t, runHQ(circuitCommand{Op: "acquire", Token: "probe-hq", Now: 2_002_500, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed, "5 failures out of 1005 requests must not false-trip")
				for i := 5; i < 20; i++ {
					runHQ(circuitCommand{Op: "complete", Token: fmt.Sprintf("f-%d", i), Now: 2_003_000 + int64(i), Outcomes: []int{2, 0, 0, 0}, Count: []bool{true, false, false, false}, Jitter: 20, Limits: limits})
				}
				assert.False(t, runHQ(circuitCommand{Op: "acquire", Token: "probe-hq2", Now: 2_003_500, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed, "20 consecutive failures at 1020 window total must trip")

				// Warmup must graduate to closed inside complete once 60s has elapsed, so
				// a single transient failure after warmup expiry does not re-open the circuit.
				prefixWarm := "test:warm:{" + uuid.NewString() + "}:"
				keysWarm := []string{prefixWarm + "channel", prefixWarm + "key", prefixWarm + "model", prefixWarm + "km"}
				runWarm := func(cmd circuitCommand) circuitResult {
					if backend == "memory" {
						return mem.execute(keysWarm, cmd)
					}
					encoded, err := common.Marshal(cmd)
					require.NoError(t, err)
					raw, err := rdb.Eval(context.Background(), channelCircuitScript, keysWarm, string(encoded)).Text()
					require.NoError(t, err)
					raw = strings.ReplaceAll(strings.ReplaceAll(raw, `"active":[]`, `"active":{}`), `"buckets":[]`, `"buckets":{}`)
					var res circuitResult
					require.NoError(t, common.Unmarshal([]byte(raw), &res))
					return res
				}
				// Trip key scope -> 2 half-open probe successes -> enters warmup at t=3_050_000.
				runWarm(circuitCommand{Op: "complete", Token: "w-trip", Now: 3_000_000, Outcomes: []int{0, 4, 0, 0}, Count: []bool{false, true, false, false}, Jitter: 20, Limits: limits})
				require.True(t, runWarm(circuitCommand{Op: "acquire", Token: "w-p1", Now: 3_040_000, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed)
				runWarm(circuitCommand{Op: "complete", Token: "w-p1", Now: 3_040_100, Outcomes: []int{1, 1, 1, 1}, Count: []bool{true, true, true, true}, Jitter: 20, Limits: limits})
				require.True(t, runWarm(circuitCommand{Op: "acquire", Token: "w-p2", Now: 3_050_000, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed)
				runWarm(circuitCommand{Op: "complete", Token: "w-p2", Now: 3_050_000, Outcomes: []int{1, 1, 1, 1}, Count: []bool{true, true, true, true}, Jitter: 20, Limits: limits})
				// Acquire during warmup (t+50s), then fail at t+75s (after 60s warmup expired).
				require.True(t, runWarm(circuitCommand{Op: "acquire", Token: "w-late", Now: 3_100_000, Samples: []int{0, 0, 0, 0}, Limits: limits}).Allowed)
				runWarm(circuitCommand{Op: "complete", Token: "w-late", Now: 3_125_000, Outcomes: []int{0, 2, 0, 0}, Count: []bool{false, true, false, false}, Jitter: 20, Limits: limits})
				viewWarm := runWarm(circuitCommand{Op: "view", Now: 3_125_001, Limits: limits})
				require.Len(t, viewWarm.States, 4)
				assert.Equal(t, "closed", viewWarm.States[1].Phase, "expired warmup must graduate to closed instead of re-opening on a single failure")
				assert.Equal(t, 0, viewWarm.States[1].Level)
				assert.Equal(t, 1, viewWarm.States[1].Streak)
			})
		}

		// ErrorCodeBadResponse must honor 4xx HTTP status codes instead of blindly charging model scope.
		c4xx, _ := gin.CreateTestContext(httptest.NewRecorder())
		c4xx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		for _, tc := range []struct {
			name        string
			status      int
			wantOutcome int
			wantScope   int
		}{
			{name: "400 stays neutral", status: http.StatusBadRequest, wantOutcome: 0, wantScope: 0},
			{name: "401 trips key scope", status: http.StatusUnauthorized, wantOutcome: 4, wantScope: 1},
			{name: "429 trips key_model scope", status: http.StatusTooManyRequests, wantOutcome: 3, wantScope: 3},
			{name: "502 counts against model scope", status: http.StatusBadGateway, wantOutcome: 2, wantScope: 2},
		} {
			gotOutcome, gotScope := classifyChannelCircuitFailure(c4xx, types.NewOpenAIError(errors.New("stream error"), types.ErrorCodeBadResponse, tc.status), 200)
			assert.Equal(t, tc.wantOutcome, gotOutcome, tc.name)
			assert.Equal(t, tc.wantScope, gotScope, tc.name)
		}

		// Prefix stability across OtherInfo mutations and shared sample across scopes.
		on := 1
		ch1 := &model.Channel{Id: 4201, Type: constant.ChannelTypeOpenAI, Name: "prefix-a", Key: "sk-1", Status: common.ChannelStatusEnabled, AutoBan: &on, Group: "default", Models: "m1", OtherInfo: `{"status_reason":"a"}`}
		ch2 := *ch1
		ch2.OtherInfo = `{"status_reason":"b","status_time":1234}`
		assert.Equal(t, channelCircuitPrefix(ch1, limits), channelCircuitPrefix(&ch2, limits))

		common.RedisEnabled = false
		channelCircuits = circuitMemory{}
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		c.Set(common.RequestIdKey, "shared-sample-req")
		require.True(t, PrepareChannelCircuit(c, ch1, "m1"))
		val, _ := c.Get(circuitAttemptContextKey)
		samples := val.(*channelCircuitAttempt).command.Samples
		require.Len(t, samples, 4)
		assert.Equal(t, samples[0], samples[1])
		assert.Equal(t, samples[0], samples[2])
		assert.Equal(t, samples[0], samples[3])
		AbandonChannelCircuit(c)

		// InspectChannelCircuits prefers channel-scope cooldown over a shorter key_model cooldown and shows trip stats.
		nowMs := time.Now().UnixMilli()
		prefix := channelCircuitPrefix(ch1, currentChannelCircuitLimits())
		modelHash := channelCircuitModelHash(ch1, "m1")
		channelCircuits.states = map[string]*circuitState{
			prefix + "channel": {Phase: "open", Until: nowMs + 600_000, Level: 2, TripTotal: 5, TripFailed: 5, TripStreak: 5, Updated: nowMs},
			prefix + "key_model:abcdef0123456789abcdef01:" + modelHash: {Phase: "open", Until: nowMs + 30_000, Level: 1, TripTotal: 1, TripFailed: 1, TripStreak: 1, Updated: nowMs},
		}
		ov := InspectChannelCircuits([]*model.Channel{ch1})
		require.Len(t, ov.Groups, 1)
		status := ov.Groups[0].Channels[0]
		assert.Equal(t, "open", status.HealthState)
		assert.Greater(t, status.NextRetryInMs, int64(500_000), "channel-wide cooldown must govern NextRetryInMs")
		assert.Equal(t, 6, status.WindowFailed)
		assert.Equal(t, 6, status.WindowTotal)
		assert.Equal(t, 5, status.MaxStreak)

		// Expired probe_ready scopes older than the failure window must not keep displaying stale trip stats.
		staleAt := nowMs - currentChannelCircuitLimits().Window - 60_000
		channelCircuits.states = map[string]*circuitState{
			prefix + "model:" + modelHash: {Phase: "open", Until: staleAt + 30_000, Level: 1, TripTotal: 50, TripFailed: 10, TripStreak: 5, Updated: staleAt},
		}
		staleOv := InspectChannelCircuits([]*model.Channel{ch1})
		require.Len(t, staleOv.Groups, 1)
		staleStatus := staleOv.Groups[0].Channels[0]
		assert.Equal(t, "probe_ready", staleStatus.HealthState)
		assert.Zero(t, staleStatus.WindowTotal)
		assert.Zero(t, staleStatus.WindowFailed)
		assert.Zero(t, staleStatus.MaxStreak)
	})
}
