package controller

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// setupSub2APIBalanceTest wires an in-memory SQLite DB into model.DB so
// Channel.UpdateBalance can persist, mirroring the pattern used by other
// controller tests.
func setupSub2APIBalanceTest(t *testing.T) {
	t.Helper()
	originalDB := model.DB
	originalBackoff := sub2apiUsageRetryBackoff
	sub2apiUsageRetryBackoff = 0
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{
		Logger: logger.Discard,
	})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Option{}))
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMapRWMutex.Unlock()
	model.DB = database
	t.Cleanup(func() {
		model.DB = originalDB
		sub2apiUsageRetryBackoff = originalBackoff
	})
}

func newSub2APITestChannel(t *testing.T, serverURL string) *model.Channel {
	t.Helper()
	channel := &model.Channel{
		Type:    constant.ChannelTypeSub2API,
		BaseURL: &serverURL,
		Key:     "sk-test",
		Name:    "sub2api-test",
	}
	require.NoError(t, model.DB.Create(channel).Error)
	return channel
}

func TestUpdateChannelSub2APIBalanceRemainingPreferred(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/usage", r.URL.Path)
		assert.Equal(t, "Bearer sk-test", r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"balance": 100.0, "remaining": 986.17194888, "isValid": true, "unit": "USD"}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	result, err := updateChannelSub2APIBalance(channel)
	require.NoError(t, err)
	assert.InDelta(t, 986.17194888, result.Balance, 1e-9)
	assert.InDelta(t, 986.17194888, channel.Balance, 1e-9)
	assert.Nil(t, result.UpstreamUsed)
	assert.Nil(t, result.UpstreamTodayUsed)
}

func TestUpdateChannelSub2APIBalanceWalletFallback(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"balance": 42.5, "isValid": true, "unit": "USD"}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	result, err := updateChannelSub2APIBalance(channel)
	require.NoError(t, err)
	assert.InDelta(t, 42.5, result.Balance, 1e-9)
}

func TestUpdateChannelSub2APIBalanceSubscriptionKeyMissingFields(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"balance": null, "remaining": null, "isValid": true, "mode": "unrestricted"}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	_, err := updateChannelSub2APIBalance(channel)
	require.Error(t, err)
}

func TestUpdateChannelSub2APIBalanceInvalidKey(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"isValid": false}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	_, err := updateChannelSub2APIBalance(channel)
	require.EqualError(t, err, "Sub2API key is invalid (isValid=false)")
}

func TestUpdateChannelSub2APIBalanceUnlimitedSubscription(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"remaining": -1, "isValid": true, "mode": "unrestricted", "subscription": {"daily_limit_usd": null, "weekly_limit_usd": null, "monthly_limit_usd": null}}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	require.NoError(t, model.DB.Model(channel).Update("balance", 12.5).Error)

	_, err := updateChannelSub2APIBalance(channel)
	require.EqualError(t, err, "Sub2API /v1/usage reports an unlimited subscription without a finite balance")

	stored := model.Channel{}
	require.NoError(t, model.DB.First(&stored, channel.Id).Error)
	assert.InDelta(t, 12.5, stored.Balance, 1e-9)
}

func TestUpdateChannelSub2APIBalanceNegativeWalletBalance(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"balance": -1, "remaining": -1, "isValid": true, "mode": "unrestricted", "unit": "USD"}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	result, err := updateChannelSub2APIBalance(channel)
	require.NoError(t, err)
	assert.InDelta(t, -1, result.Balance, 1e-9)
}

func TestUpdateChannelSub2APIBalanceMissingBaseURL(t *testing.T) {
	setupSub2APIBalanceTest(t)
	empty := ""
	channel := &model.Channel{BaseURL: &empty, Key: "sk-test"}
	_, err := updateChannelSub2APIBalance(channel)
	require.Error(t, err)
}

func TestUpdateStandardChannelBalanceRoutesSub2API(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"balance": 77.7, "isValid": true, "unit": "USD"}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	result, err := updateChannelBalance(channel)
	require.NoError(t, err)
	assert.InDelta(t, 77.7, result.Balance, 1e-9)
}

func TestUpdateChannelSub2APIParsesUpstreamSpend(t *testing.T) {
	cases := []struct {
		name              string
		payload           string
		initialBalance    float64
		wantBalance       float64
		wantUpstreamUsed  *float64
		wantUpstreamToday *float64
	}{
		{
			name: "prefers actual_cost over list cost for today and total",
			payload: `{
				"isValid": true,
				"remaining": 150.25,
				"balance": 150.25,
				"usage": {
					"today": {"cost": 12.0, "actual_cost": 4.25},
					"total": {"cost": 120.0, "actual_cost": 42.5}
				}
			}`,
			wantBalance:       150.25,
			wantUpstreamUsed:  new(42.5),
			wantUpstreamToday: new(4.25),
		},
		{
			name: "falls back to quota.used and subscription daily_usage_usd when usage block omitted",
			payload: `{
				"isValid": true,
				"mode": "quota_limited",
				"quota": {"limit": 100.0, "used": 23.4, "remaining": 76.6},
				"subscription": {"daily_limit_usd": 20.0, "daily_usage_usd": 3.1}
			}`,
			wantBalance:       76.6,
			wantUpstreamUsed:  new(23.4),
			wantUpstreamToday: new(3.1),
		},
		{
			name: "persists explicit zero actual_cost as non-nil zero",
			payload: `{
				"isValid": true,
				"balance": 50.0,
				"usage": {
					"today": {"actual_cost": 0},
					"total": {"actual_cost": 0}
				}
			}`,
			wantBalance:       50.0,
			wantUpstreamUsed:  new(0.0),
			wantUpstreamToday: new(0.0),
		},
		{
			name: "unlimited subscription with usage preserves existing balance and saves usage",
			payload: `{
				"isValid": true,
				"remaining": -1,
				"mode": "unrestricted",
				"subscription": {"daily_limit_usd": null, "weekly_limit_usd": null, "monthly_limit_usd": null},
				"usage": {
					"today": {"actual_cost": 5.5},
					"total": {"actual_cost": 88.25}
				}
			}`,
			initialBalance:    12.5,
			wantBalance:       12.5,
			wantUpstreamUsed:  new(88.25),
			wantUpstreamToday: new(5.5),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			setupSub2APIBalanceTest(t)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(tc.payload))
			}))
			defer server.Close()

			channel := newSub2APITestChannel(t, server.URL)
			if tc.initialBalance != 0 {
				require.NoError(t, model.DB.Model(channel).Update("balance", tc.initialBalance).Error)
				channel.Balance = tc.initialBalance
			}

			result, err := updateChannelSub2APIBalance(channel)
			require.NoError(t, err)
			assert.InDelta(t, tc.wantBalance, result.Balance, 1e-9)

			var stored model.Channel
			require.NoError(t, model.DB.First(&stored, channel.Id).Error)
			assert.InDelta(t, tc.wantBalance, stored.Balance, 1e-9)
			require.NotNil(t, stored.UpstreamUsed)
			require.NotNil(t, stored.UpstreamTodayUsed)
			assert.InDelta(t, *tc.wantUpstreamUsed, *stored.UpstreamUsed, 1e-9)
			assert.InDelta(t, *tc.wantUpstreamToday, *stored.UpstreamTodayUsed, 1e-9)
			assert.Greater(t, stored.UpstreamUsedUpdatedTime, int64(0))
		})
	}
}

func TestUpdateChannelBalanceEndpointReturnsUsageAndSiteQuota(t *testing.T) {
	setupSub2APIBalanceTest(t)
	originalCache := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = originalCache
	})

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"isValid": true,
			"balance": 95.0,
			"usage": {
				"today": {"actual_cost": 3.25},
				"total": {"actual_cost": 18.75}
			}
		}`))
	}))
	defer server.Close()

	channel := newSub2APITestChannel(t, server.URL)
	require.NoError(t, model.DB.Model(channel).Update("used_quota", 15000000).Error)

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(channel.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/update_balance/"+strconv.Itoa(channel.Id)+"?tz_offset=480", nil)

	UpdateChannelBalance(ctx)

	require.Equal(t, http.StatusOK, recorder.Code)
	var resp struct {
		Success                 bool     `json:"success"`
		Balance                 float64  `json:"balance"`
		UsedQuota               int64    `json:"used_quota"`
		TodayUsedQuota          int64    `json:"today_used_quota"`
		UpstreamUsed            *float64 `json:"upstream_used"`
		UpstreamTodayUsed       *float64 `json:"upstream_today_used"`
		UpstreamUsageSynced     *bool    `json:"upstream_usage_synced"`
		UpstreamUsedUpdatedTime int64    `json:"upstream_used_updated_time"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &resp))
	assert.True(t, resp.Success)
	assert.InDelta(t, 95.0, resp.Balance, 1e-9)
	assert.Equal(t, int64(15000000), resp.UsedQuota)
	require.NotNil(t, resp.UpstreamUsed)
	require.NotNil(t, resp.UpstreamTodayUsed)
	require.NotNil(t, resp.UpstreamUsageSynced)
	assert.True(t, *resp.UpstreamUsageSynced)
	assert.InDelta(t, 18.75, *resp.UpstreamUsed, 1e-9)
	assert.InDelta(t, 3.25, *resp.UpstreamTodayUsed, 1e-9)
	assert.Greater(t, resp.UpstreamUsedUpdatedTime, int64(0))
}

func TestUpdateChannelSub2APIRetriesDegradedResponseMissingUsage(t *testing.T) {
	t.Run("recovers usage on retry after burst degradation", func(t *testing.T) {
		setupSub2APIBalanceTest(t)
		var calls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if calls.Add(1) == 1 {
				_, _ = w.Write([]byte(`{"balance": 6.18, "remaining": 6.18, "isValid": true, "unit": "USD"}`))
				return
			}
			_, _ = w.Write([]byte(`{
				"balance": 6.18,
				"remaining": 6.18,
				"isValid": true,
				"usage": {
					"today": {"actual_cost": 15.02},
					"total": {"actual_cost": 182.21}
				}
			}`))
		}))
		defer server.Close()

		channel := newSub2APITestChannel(t, server.URL)
		result, err := updateChannelSub2APIBalance(channel)
		require.NoError(t, err)
		assert.Equal(t, int32(2), calls.Load())
		require.NotNil(t, result.UpstreamUsageSynced)
		assert.True(t, *result.UpstreamUsageSynced)
		require.NotNil(t, result.UpstreamUsed)
		require.NotNil(t, result.UpstreamTodayUsed)
		assert.InDelta(t, 182.21, *result.UpstreamUsed, 1e-9)
		assert.InDelta(t, 15.02, *result.UpstreamTodayUsed, 1e-9)
	})

	t.Run("reports upstream_usage_synced=false when usage stays omitted and keeps prior balance on retry error", func(t *testing.T) {
		setupSub2APIBalanceTest(t)
		originalCache := common.MemoryCacheEnabled
		common.MemoryCacheEnabled = false
		t.Cleanup(func() { common.MemoryCacheEnabled = originalCache })

		var calls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if calls.Add(1) == 1 {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"balance": 6.19, "remaining": 6.19, "isValid": true, "unit": "USD"}`))
				return
			}
			w.WriteHeader(http.StatusTooManyRequests)
		}))
		defer server.Close()

		channel := newSub2APITestChannel(t, server.URL)
		oldUsed := 145.9
		oldToday := 6.61
		require.NoError(t, model.DB.Model(channel).Updates(map[string]any{
			"upstream_used":              oldUsed,
			"upstream_today_used":        oldToday,
			"upstream_used_updated_time": int64(1700000000),
		}).Error)

		gin.SetMode(gin.TestMode)
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(channel.Id)}}
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/update_balance/"+strconv.Itoa(channel.Id), nil)

		UpdateChannelBalance(ctx)

		require.Equal(t, http.StatusOK, recorder.Code)
		var resp struct {
			Success                 bool     `json:"success"`
			Balance                 float64  `json:"balance"`
			UpstreamUsed            *float64 `json:"upstream_used"`
			UpstreamTodayUsed       *float64 `json:"upstream_today_used"`
			UpstreamUsageSynced     *bool    `json:"upstream_usage_synced"`
			UpstreamUsedUpdatedTime int64    `json:"upstream_used_updated_time"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &resp))
		assert.True(t, resp.Success)
		assert.InDelta(t, 6.19, resp.Balance, 1e-9)
		assert.Nil(t, resp.UpstreamUsed)
		assert.Nil(t, resp.UpstreamTodayUsed)
		require.NotNil(t, resp.UpstreamUsageSynced)
		assert.False(t, *resp.UpstreamUsageSynced)
		assert.Equal(t, int64(1700000000), resp.UpstreamUsedUpdatedTime)
	})
}

func TestGetAdminOperationsChannelProfitUsesSharedCacheAndOmitsSecrets(t *testing.T) {
	setupSub2APIBalanceTest(t)

	originalLoader := queryChannelsUsedQuota
	originalWait := channelTodayQuotaWait
	t.Cleanup(func() {
		queryChannelsUsedQuota = originalLoader
		channelTodayQuotaWait = originalWait
		channelTodayQuotaCacheMu.Lock()
		channelTodayQuotaCache = make(map[channelTodayQuotaCacheKey]channelTodayQuotaCacheEntry)
		channelTodayQuotaFlight = make(map[channelTodayQuotaCacheKey]chan struct{})
		channelTodayQuotaCacheMu.Unlock()
	})

	tag := "shunapi"
	baseURL := "https://api.shunapi.xyz"
	upstreamUsed := 42.5
	upstreamToday := 5.25
	ch := &model.Channel{
		Type:                    constant.ChannelTypeSub2API,
		Status:                  common.ChannelStatusEnabled,
		Name:                    "gpt-007",
		Key:                     "sk-must-never-leak-secret",
		Group:                   "default",
		Tag:                     &tag,
		BaseURL:                 &baseURL,
		Balance:                 12.34,
		BalanceUpdatedTime:      1798800000,
		UsedQuota:               50000000,
		UpstreamUsed:            &upstreamUsed,
		UpstreamTodayUsed:       &upstreamToday,
		UpstreamUsedUpdatedTime: 1798800000,
	}
	require.NoError(t, model.DB.Create(ch).Error)

	var loaderCalls atomic.Int32
	queryChannelsUsedQuota = func(startTime int64, endTime int64) (map[int]int64, error) {
		loaderCalls.Add(1)
		return map[int]int64{ch.Id: 7500000}, nil
	}

	gin.SetMode(gin.TestMode)
	for range 2 {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/admin/operations/channel-profit?tz_offset=480", nil)
		GetAdminOperationsChannelProfit(ctx)

		require.Equal(t, http.StatusOK, recorder.Code)
		body := recorder.Body.String()
		assert.NotContains(t, body, "sk-must-never-leak-secret")

		var resp struct {
			Success bool `json:"success"`
			Data    struct {
				GeneratedAt int64                              `json:"generated_at"`
				Channels    []AdminOperationsChannelProfitItem `json:"channels"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &resp))
		assert.True(t, resp.Success)
		assert.Greater(t, resp.Data.GeneratedAt, int64(0))
		require.Len(t, resp.Data.Channels, 1)
		item := resp.Data.Channels[0]
		assert.Equal(t, ch.Id, item.Id)
		assert.Equal(t, int64(50000000), item.UsedQuota)
		assert.Equal(t, int64(7500000), item.TodayUsedQuota)
		require.NotNil(t, item.UpstreamUsed)
		require.NotNil(t, item.UpstreamTodayUsed)
		assert.InDelta(t, 42.5, *item.UpstreamUsed, 1e-9)
		assert.InDelta(t, 5.25, *item.UpstreamTodayUsed, 1e-9)
	}
	assert.Equal(t, int32(1), loaderCalls.Load(), "second request must reuse SWR cache without re-querying logs")

	// Persisting channel profit selection filters invalid/duplicate IDs and returns them on subsequent reads.
	saveRec := httptest.NewRecorder()
	saveCtx, _ := gin.CreateTestContext(saveRec)
	saveCtx.Request = httptest.NewRequest(http.MethodPut, "/api/data/admin/operations/channel-profit/config", strings.NewReader(`{"channel_ids":[189,0,-2,159,189]}`))
	UpdateAdminOperationsChannelProfitConfig(saveCtx)
	require.Equal(t, http.StatusOK, saveRec.Code)

	var saveResp struct {
		Success bool `json:"success"`
		Data    struct {
			SelectedChannelIDs []int `json:"selected_channel_ids"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(saveRec.Body.Bytes(), &saveResp))
	assert.True(t, saveResp.Success)
	assert.Equal(t, []int{159, 189}, saveResp.Data.SelectedChannelIDs)

	readRec := httptest.NewRecorder()
	readCtx, _ := gin.CreateTestContext(readRec)
	readCtx.Request = httptest.NewRequest(http.MethodGet, "/api/data/admin/operations/channel-profit?tz_offset=480", nil)
	GetAdminOperationsChannelProfit(readCtx)
	require.Equal(t, http.StatusOK, readRec.Code)

	var readResp struct {
		Success bool `json:"success"`
		Data    struct {
			SelectedChannelIDs []int `json:"selected_channel_ids"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(readRec.Body.Bytes(), &readResp))
	assert.Equal(t, []int{159, 189}, readResp.Data.SelectedChannelIDs)
}
