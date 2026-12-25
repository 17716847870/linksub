package controller

import (
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetDeepSeekBalanceUSD(t *testing.T) {
	tests := []struct {
		name            string
		responseJSON    string
		usdExchangeRate float64
		want            float64
		wantErrContains string
	}{
		{
			name:            "prefers USD when USD precedes CNY",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"12.50"},{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			want:            12.5,
		},
		{
			name:            "prefers USD when CNY precedes USD",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"},{"currency":"USD","total_balance":"12.50"}]}`,
			usdExchangeRate: 7.3,
			want:            12.5,
		},
		{
			name:            "converts CNY when USD is absent",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			want:            10,
		},
		{
			name:            "converts CNY when USD balance is zero",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"0.00"},{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			want:            10,
		},
		{
			name:            "converts CNY when zero USD follows CNY",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"},{"currency":"USD","total_balance":"0.00"}]}`,
			usdExchangeRate: 7.3,
			want:            10,
		},
		{
			name:            "returns zero when USD balance is zero and CNY is absent",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"0.00"}]}`,
			usdExchangeRate: 7.3,
			want:            0,
		},
		{
			name:            "returns error when USD and CNY are absent",
			responseJSON:    `{"balance_infos":[{"currency":"EUR","total_balance":"10.00"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "currency USD or CNY not found",
		},
		{
			name:            "returns USD parse error instead of falling back to CNY",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"invalid"},{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "invalid syntax",
		},
		{
			name:            "rejects NaN USD balance",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"NaN"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "USD balance must be finite",
		},
		{
			name:            "rejects negative USD balance",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"-1.00"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "USD balance must be non-negative",
		},
		{
			name:            "rejects positive infinity CNY balance",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"+Inf"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "CNY balance must be finite",
		},
		{
			name:            "rejects negative CNY balance",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"-7.30"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "CNY balance must be non-negative",
		},
		{
			name:            "returns error for non-positive CNY exchange rate",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 0,
			wantErrContains: "USD exchange rate must be greater than zero",
		},
		{
			name:            "rejects NaN CNY exchange rate",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: math.NaN(),
			wantErrContains: "USD exchange rate must be finite",
		},
		{
			name:            "rejects positive infinity CNY exchange rate",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: math.Inf(1),
			wantErrContains: "USD exchange rate must be finite",
		},
		{
			name:            "rejects CNY conversion overflow",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"1.7976931348623157e+308"}]}`,
			usdExchangeRate: math.SmallestNonzeroFloat64,
			wantErrContains: "converted USD balance must be finite",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var response DeepSeekUsageResponse
			require.NoError(t, common.Unmarshal([]byte(test.responseJSON), &response))

			balance, err := getDeepSeekBalanceUSD(response, test.usdExchangeRate)
			if test.wantErrContains != "" {
				require.Error(t, err)
				assert.Contains(t, err.Error(), test.wantErrContains)
				return
			}

			require.NoError(t, err)
			assert.InDelta(t, test.want, balance, 1e-12)
		})
	}
}

func TestUpdateChannelNewAPIBalanceUsesTheSmallerRemainingQuota(t *testing.T) {
	for _, tc := range []struct {
		name             string
		usage            string
		want             float64
		wantUpstreamUsed *float64
		wantErr          string
	}{
		{name: "user quota below the key quota", usage: `{"code":true,"data":{"total_used":1250000,"total_available":2000000,"unlimited_quota":false,"user_quota":{"total_available":500000}}}`, want: 0.5, wantUpstreamUsed: new(1.25)},
		{name: "key quota below the user quota", usage: `{"code":true,"data":{"total_used":0,"total_available":500000,"unlimited_quota":false,"user_quota":{"total_available":2000000}}}`, want: 0.5, wantUpstreamUsed: new(0.0)},
		{name: "unlimited key uses the user quota", usage: `{"code":true,"data":{"total_used":4500000,"total_available":0,"unlimited_quota":true,"user_quota":{"total_available":3000000}}}`, want: 3, wantUpstreamUsed: new(4.5)},
		{name: "key quota alone without user quota", usage: `{"code":true,"data":{"total_available":1500000,"unlimited_quota":false}}`, want: 1.5},
		{name: "unlimited key without user quota", usage: `{"code":true,"data":{"total_available":0,"unlimited_quota":true}}`, wantErr: "Allow querying user quota"},
		{name: "upstream rejects the key", usage: `{"success":false,"message":"invalid token"}`, wantErr: "invalid token"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupSub2APIBalanceTest(t)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/usage/token/":
					assert.Equal(t, "Bearer sk-upstream", r.Header.Get("Authorization"))
					_, _ = w.Write([]byte(tc.usage))
				case "/api/status":
					assert.Empty(t, r.Header.Get("Authorization"), "the key is not sent to the public status endpoint")
					_, _ = w.Write([]byte(`{"success":true,"data":{"quota_per_unit":1000000}}`))
				default:
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			baseURL := server.URL + "/"
			channel := &model.Channel{Type: constant.ChannelTypeNewAPI, BaseURL: &baseURL, Key: "sk-upstream", Name: "new-api-upstream"}
			require.NoError(t, model.DB.Create(channel).Error)

			result, err := updateChannelBalance(channel)
			if tc.wantErr != "" {
				require.ErrorContains(t, err, tc.wantErr)
				return
			}
			require.NoError(t, err)
			assert.InDelta(t, tc.want, result.Balance, 1e-9)
			assert.InDelta(t, tc.want, channel.Balance, 1e-9)
			if tc.wantUpstreamUsed == nil {
				assert.Nil(t, result.UpstreamUsed)
				assert.Nil(t, channel.UpstreamUsed)
			} else {
				require.NotNil(t, result.UpstreamUsed)
				require.NotNil(t, channel.UpstreamUsed)
				assert.InDelta(t, *tc.wantUpstreamUsed, *result.UpstreamUsed, 1e-9)
				assert.InDelta(t, *tc.wantUpstreamUsed, *channel.UpstreamUsed, 1e-9)
			}
		})
	}
}

func TestUpdateStandardChannelBalanceCustomCapturesUpstreamUsed(t *testing.T) {
	setupSub2APIBalanceTest(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/dashboard/billing/subscription":
			_, _ = w.Write([]byte(`{"hard_limit_usd": 100.0, "has_payment_method": true}`))
		case "/v1/dashboard/billing/usage":
			_, _ = w.Write([]byte(`{"total_usage": 2345}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	baseURL := server.URL
	channel := &model.Channel{Type: constant.ChannelTypeCustom, BaseURL: &baseURL, Key: "sk-custom", Name: "custom-upstream"}
	require.NoError(t, model.DB.Create(channel).Error)

	result, err := updateChannelBalance(channel)
	require.NoError(t, err)
	assert.InDelta(t, 76.55, result.Balance, 1e-9)
	require.NotNil(t, result.UpstreamUsed)
	assert.InDelta(t, 23.45, *result.UpstreamUsed, 1e-9)
}

func resetChannelTodayQuotaCacheForTest(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	channelTodayQuotaCacheMu.Lock()
	origLoader := queryChannelsUsedQuota
	origWait := channelTodayQuotaWait
	origTTL := channelTodayQuotaTTL
	channelTodayQuotaCache = make(map[channelTodayQuotaCacheKey]channelTodayQuotaCacheEntry)
	channelTodayQuotaFlight = make(map[channelTodayQuotaCacheKey]chan struct{})
	channelTodayQuotaCacheMu.Unlock()

	t.Cleanup(func() {
		channelTodayQuotaCacheMu.Lock()
		inFlight := make([]chan struct{}, 0, len(channelTodayQuotaFlight))
		for _, done := range channelTodayQuotaFlight {
			inFlight = append(inFlight, done)
		}
		channelTodayQuotaCacheMu.Unlock()
		for _, done := range inFlight {
			<-done
		}
		channelTodayQuotaCacheMu.Lock()
		queryChannelsUsedQuota = origLoader
		channelTodayQuotaWait = origWait
		channelTodayQuotaTTL = origTTL
		channelTodayQuotaCache = make(map[channelTodayQuotaCacheKey]channelTodayQuotaCacheEntry)
		channelTodayQuotaFlight = make(map[channelTodayQuotaCacheKey]chan struct{})
		channelTodayQuotaCacheMu.Unlock()
	})
}

func newTestChannelQuotaContext(rawQuery string) *gin.Context {
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	target := "/api/channel/"
	if rawQuery != "" {
		target += "?" + rawQuery
	}
	ctx.Request = httptest.NewRequest(http.MethodGet, target, nil)
	return ctx
}

func TestAttachChannelTodayUsedQuotaColdStartDeduplicatesAndBoundsWait(t *testing.T) {
	resetChannelTodayQuotaCacheForTest(t)

	started := make(chan struct{}, 4)
	release := make(chan struct{})
	var calls atomic.Int32

	channelTodayQuotaCacheMu.Lock()
	channelTodayQuotaWait = 20 * time.Millisecond
	channelTodayQuotaTTL = time.Minute
	queryChannelsUsedQuota = func(startTime int64, endTime int64) (map[int]int64, error) {
		calls.Add(1)
		started <- struct{}{}
		<-release
		return map[int]int64{199: 42000}, nil
	}
	channelTodayQuotaCacheMu.Unlock()

	var wg sync.WaitGroup
	results := make([]int64, 4)
	for i := range results {
		wg.Go(func() {
			ch := &model.Channel{Id: 199}
			attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{ch})
			results[i] = ch.TodayUsedQuota
		})
	}

	<-started
	wg.Wait()
	assert.Equal(t, int32(1), calls.Load(), "concurrent cold requests should trigger only one DB query")
	for _, got := range results {
		assert.Equal(t, int64(0), got, "slow cold query should return without blocking caller")
	}

	close(release)
	require.Eventually(t, func() bool {
		ch := &model.Channel{Id: 199}
		attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{ch})
		return ch.TodayUsedQuota == 42000
	}, time.Second, 5*time.Millisecond)
	assert.Equal(t, int32(1), calls.Load(), "warm cache hit should not trigger another DB query")
}

func TestAttachChannelTodayUsedQuotaStaleWhileRevalidateAndErrorCooldown(t *testing.T) {
	resetChannelTodayQuotaCacheForTest(t)

	var calls atomic.Int32
	refreshStarted := make(chan struct{}, 2)
	refreshRelease := make(chan struct{})
	var failRefresh atomic.Bool

	channelTodayQuotaCacheMu.Lock()
	channelTodayQuotaWait = 200 * time.Millisecond
	channelTodayQuotaTTL = time.Minute
	queryChannelsUsedQuota = func(startTime int64, endTime int64) (map[int]int64, error) {
		n := calls.Add(1)
		if n == 1 {
			return map[int]int64{199: 1000}, nil
		}
		refreshStarted <- struct{}{}
		<-refreshRelease
		if failRefresh.Load() {
			return nil, errors.New("db overloaded")
		}
		return map[int]int64{199: 2500}, nil
	}
	channelTodayQuotaCacheMu.Unlock()

	// Cold start with fast DB finishes synchronously.
	initial := &model.Channel{Id: 199}
	attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{initial})
	assert.Equal(t, int64(1000), initial.TodayUsedQuota)
	assert.Equal(t, int32(1), calls.Load())

	// Expire the cached entry to exercise stale-while-revalidate.
	channelTodayQuotaCacheMu.Lock()
	for k, entry := range channelTodayQuotaCache {
		entry.expiresAt = time.Now().Add(-time.Second)
		channelTodayQuotaCache[k] = entry
	}
	channelTodayQuotaCacheMu.Unlock()

	// Multiple callers should immediately receive stale value (1000) while only 1 refresh starts.
	for range 3 {
		ch := &model.Channel{Id: 199}
		attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{ch})
		assert.Equal(t, int64(1000), ch.TodayUsedQuota)
	}
	<-refreshStarted
	assert.Equal(t, int32(2), calls.Load())

	// Make this refresh fail and verify stale data is preserved under error cooldown.
	failRefresh.Store(true)
	close(refreshRelease)
	require.Eventually(t, func() bool {
		channelTodayQuotaCacheMu.Lock()
		defer channelTodayQuotaCacheMu.Unlock()
		return len(channelTodayQuotaFlight) == 0
	}, time.Second, 5*time.Millisecond)

	chAfterErr := &model.Channel{Id: 199}
	attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{chAfterErr})
	assert.Equal(t, int64(1000), chAfterErr.TodayUsedQuota)
	assert.Equal(t, int32(2), calls.Load(), "error cooldown should prevent immediate retry storm")

	// Clear cooldown and let the next background refresh succeed.
	failRefresh.Store(false)
	refreshRelease = make(chan struct{})
	channelTodayQuotaCacheMu.Lock()
	for k, entry := range channelTodayQuotaCache {
		entry.retryAfter = time.Time{}
		channelTodayQuotaCache[k] = entry
	}
	channelTodayQuotaCacheMu.Unlock()

	chTrigger := &model.Channel{Id: 199}
	attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{chTrigger})
	assert.Equal(t, int64(1000), chTrigger.TodayUsedQuota)
	<-refreshStarted
	close(refreshRelease)

	require.Eventually(t, func() bool {
		ch := &model.Channel{Id: 199}
		attachChannelTodayUsedQuota(newTestChannelQuotaContext("tz_offset=480"), []*model.Channel{ch})
		return ch.TodayUsedQuota == 2500
	}, time.Second, 5*time.Millisecond)
	assert.Equal(t, int32(3), calls.Load())
}

func TestAttachChannelTodayUsedQuotaCachedOnlySkipsColdQuery(t *testing.T) {
	resetChannelTodayQuotaCacheForTest(t)

	var calls atomic.Int32
	channelTodayQuotaCacheMu.Lock()
	channelTodayQuotaWait = 200 * time.Millisecond
	channelTodayQuotaTTL = time.Minute
	queryChannelsUsedQuota = func(startTime int64, endTime int64) (map[int]int64, error) {
		calls.Add(1)
		return map[int]int64{200: 7777}, nil
	}
	channelTodayQuotaCacheMu.Unlock()

	// Cache miss with allowRefresh=false must not hit DB.
	cold := &model.Channel{Id: 200}
	attachChannelTodayUsedQuotaWithRefresh(newTestChannelQuotaContext(""), []*model.Channel{cold}, false)
	assert.Equal(t, int64(0), cold.TodayUsedQuota)
	assert.Equal(t, int32(0), calls.Load())

	// Warm the cache, then cached-only read returns the cached quota without another query.
	warm := &model.Channel{Id: 200}
	attachChannelTodayUsedQuota(newTestChannelQuotaContext(""), []*model.Channel{warm})
	assert.Equal(t, int64(7777), warm.TodayUsedQuota)
	assert.Equal(t, int32(1), calls.Load())

	cached := &model.Channel{Id: 200}
	attachChannelTodayUsedQuotaWithRefresh(newTestChannelQuotaContext(""), []*model.Channel{cached}, false)
	assert.Equal(t, int64(7777), cached.TodayUsedQuota)
	assert.Equal(t, int32(1), calls.Load())
}
