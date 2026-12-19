package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useRateLimitMiniRedis(t *testing.T) (*miniredis.Miniredis, *redis.Client) {
	t.Helper()

	previousRedisEnabled := common.RedisEnabled
	previousRedisClient := common.RDB
	redisServer := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	require.NoError(t, redisClient.Ping(context.Background()).Err())

	common.RedisEnabled = true
	common.RDB = redisClient
	t.Cleanup(func() {
		_ = redisClient.Close()
		common.RedisEnabled = previousRedisEnabled
		common.RDB = previousRedisClient
	})

	return redisServer, redisClient
}

func performRateLimitRequest(router http.Handler, path string, remoteAddr string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, path, nil)
	request.RemoteAddr = remoteAddr
	router.ServeHTTP(recorder, request)
	return recorder
}

func TestRedisIPRateLimiterThresholdTTLAndNamespace(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/limited", rateLimitFactory(2, 37, "TEST"), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	remoteAddr := "192.0.2.10:12345"
	legacyKey := "rateLimit:TEST192.0.2.10"
	_, err := redisServer.Push(legacyKey, "legacy-list-entry")
	require.NoError(t, err)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", remoteAddr).Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", remoteAddr).Code)
	limitedResponse := performRateLimitRequest(router, "/limited", remoteAddr)
	assert.Equal(t, http.StatusTooManyRequests, limitedResponse.Code)
	assert.Equal(t, "37", limitedResponse.Header().Get("Retry-After"))

	key := redisIPRateLimitKey("TEST", "192.0.2.10")
	count, err := redisServer.Get(key)
	require.NoError(t, err)
	assert.Equal(t, "3", count)
	assert.Equal(t, 37*time.Second, redisServer.TTL(key))
	assert.True(t, redisServer.Exists(legacyKey), "the v2 counter must not touch an old list key")
}

func TestRedisUserRateLimiterUsesSharedFixedWindow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	router.GET(
		"/limited",
		func(c *gin.Context) { c.Set("id", 42) },
		userRateLimitFactory(1, 23, "USER"),
		func(c *gin.Context) { c.Status(http.StatusNoContent) },
	)

	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", "192.0.2.20:12345").Code)
	assert.Equal(t, http.StatusTooManyRequests, performRateLimitRequest(router, "/limited", "198.51.100.20:12345").Code)

	key := redisUserRateLimitKey("USER", 42)
	assert.True(t, redisServer.Exists(key))
	assert.Equal(t, 23*time.Second, redisServer.TTL(key))
}

func TestRedisEmailVerificationRateLimiterPreservesResponseAndTTL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/verify", EmailVerificationRateLimit(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	remoteAddr := "192.0.2.30:12345"
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/verify", remoteAddr).Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/verify", remoteAddr).Code)
	response := performRateLimitRequest(router, "/verify", remoteAddr)
	assert.Equal(t, http.StatusTooManyRequests, response.Code)
	assert.JSONEq(t, `{"success":false,"message":"Please wait 30 seconds before requesting another verification code.","message_key":"Please wait {{seconds}} seconds before requesting another verification code.","message_params":{"seconds":30}}`, response.Body.String())

	key := redisIPRateLimitKey(EmailVerificationRateLimitMark, "192.0.2.30")
	assert.True(t, redisServer.Exists(key))
	assert.Equal(t, time.Duration(EmailVerificationDuration)*time.Second, redisServer.TTL(key))
}

func TestRedisFixedWindowIsAtomicUnderConcurrency(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const (
		requestCount = 20
		maximumCount = 7
		duration     = int64(41)
	)
	key := redisIPRateLimitKey("CONCURRENT", "192.0.2.40")

	var allowedCount atomic.Int64
	errorsFound := make(chan error, requestCount)
	var waitGroup sync.WaitGroup
	waitGroup.Add(requestCount)
	for range requestCount {
		go func() {
			defer waitGroup.Done()
			allowed, _, _, err := redisFixedWindowTake(context.Background(), key, maximumCount, duration)
			if err != nil {
				errorsFound <- err
				return
			}
			if allowed {
				allowedCount.Add(1)
			}
		}()
	}
	waitGroup.Wait()
	close(errorsFound)
	for err := range errorsFound {
		require.NoError(t, err)
	}

	assert.Equal(t, int64(maximumCount), allowedCount.Load())
	count, err := redisServer.Get(key)
	require.NoError(t, err)
	assert.Equal(t, "20", count)
	assert.Equal(t, time.Duration(duration)*time.Second, redisServer.TTL(key))
}

func TestRedisFixedWindowResetsAtBoundary(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const duration = int64(10)
	key := redisIPRateLimitKey("BOUNDARY", "192.0.2.50")

	for range 2 {
		allowed, _, _, err := redisFixedWindowTake(context.Background(), key, 2, duration)
		require.NoError(t, err)
		assert.True(t, allowed)
	}
	allowed, _, _, err := redisFixedWindowTake(context.Background(), key, 2, duration)
	require.NoError(t, err)
	assert.False(t, allowed)

	// This reset is intentional fixed-window behavior. A client can consume one
	// full allowance immediately before and another immediately after a boundary.
	redisServer.FastForward(time.Duration(duration) * time.Second)
	for range 2 {
		allowed, _, _, err = redisFixedWindowTake(context.Background(), key, 2, duration)
		require.NoError(t, err)
		assert.True(t, allowed)
	}
}

func TestRedisFixedWindowRepairsCounterWithoutTTL(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const duration = int64(29)
	key := redisIPRateLimitKey("MISSING-TTL", "192.0.2.51")
	redisServer.Set(key, "5")

	allowed, count, ttl, err := redisFixedWindowTake(context.Background(), key, 3, duration)
	require.NoError(t, err)
	assert.False(t, allowed)
	assert.Equal(t, int64(6), count)
	assert.Equal(t, duration, ttl)
	assert.Equal(t, time.Duration(duration)*time.Second, redisServer.TTL(key))

	redisServer.FastForward(time.Duration(duration) * time.Second)
	assert.False(t, redisServer.Exists(key), "a recovered counter must not remain permanently rate-limited")
}

func TestRedisFailurePolicies(t *testing.T) {
	gin.SetMode(gin.TestMode)
	_, redisClient := useRateLimitMiniRedis(t)
	require.NoError(t, redisClient.Close())

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/ip", rateLimitFactory(1, 30, "FAIL-IP"), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})
	router.GET(
		"/user",
		func(c *gin.Context) { c.Set("id", 7) },
		userRateLimitFactory(1, 30, "FAIL-USER"),
		func(c *gin.Context) { c.Status(http.StatusNoContent) },
	)
	router.GET("/email", EmailVerificationRateLimit(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	ipResponse := performRateLimitRequest(router, "/ip", "192.0.2.60:12345")
	assert.Equal(t, http.StatusInternalServerError, ipResponse.Code)
	assert.Empty(t, ipResponse.Body.String())
	userResponse := performRateLimitRequest(router, "/user", "192.0.2.61:12345")
	assert.Equal(t, http.StatusInternalServerError, userResponse.Code)
	assert.Empty(t, userResponse.Body.String())
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/email", "192.0.2.62:12345").Code)
}

func TestGlobalWebRateLimitCountsFrontendFilesInStaticBucket(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousWebEnable, previousWebNum, previousWebDuration := common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration
	previousStaticEnable, previousStaticNum, previousStaticDuration := common.GlobalStaticRateLimitEnable, common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration
	t.Cleanup(func() {
		common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration = previousWebEnable, previousWebNum, previousWebDuration
		common.GlobalStaticRateLimitEnable, common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration = previousStaticEnable, previousStaticNum, previousStaticDuration
	})
	common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration = true, 2, 41
	common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration = 2, 43

	frontendDir := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(frontendDir, "static", "js"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "static", "js", "app.js"), []byte("app"), 0o644))
	frontendFS := static.LocalFile(frontendDir, false)

	const clientIP = "192.0.2.70"
	const remoteAddr = clientIP + ":12345"

	t.Run("static limiter disabled by default", func(t *testing.T) {
		redisServer, _ := useRateLimitMiniRedis(t)
		common.GlobalStaticRateLimitEnable = false
		router := gin.New()
		require.NoError(t, router.SetTrustedProxies(nil))
		router.NoRoute(GlobalWebRateLimit(frontendFS), func(c *gin.Context) { c.Status(http.StatusNoContent) })

		for range 5 {
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		}
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/channels", remoteAddr).Code)
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/missing.js", remoteAddr).Code)
		pageResponse := performRateLimitRequest(router, "/channels", remoteAddr)
		assert.Equal(t, http.StatusTooManyRequests, pageResponse.Code)
		assert.Equal(t, "41", pageResponse.Header().Get("Retry-After"))

		webCount, err := redisServer.Get(redisIPRateLimitKey("GW", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "3", webCount)
		assert.False(t, redisServer.Exists(redisIPRateLimitKey("GS", clientIP)))
	})

	t.Run("static limiter enabled uses its own bucket", func(t *testing.T) {
		redisServer, _ := useRateLimitMiniRedis(t)
		common.GlobalStaticRateLimitEnable = true
		router := gin.New()
		require.NoError(t, router.SetTrustedProxies(nil))
		router.NoRoute(GlobalWebRateLimit(frontendFS), func(c *gin.Context) { c.Status(http.StatusNoContent) })

		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		staticResponse := performRateLimitRequest(router, "/static/js/app.js", remoteAddr)
		assert.Equal(t, http.StatusTooManyRequests, staticResponse.Code)
		assert.Equal(t, "43", staticResponse.Header().Get("Retry-After"))
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/channels", remoteAddr).Code)

		staticCount, err := redisServer.Get(redisIPRateLimitKey("GS", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "3", staticCount)
		webCount, err := redisServer.Get(redisIPRateLimitKey("GW", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "1", webCount)
	})
}

func TestCriticalRateLimitScopeIsolatesBucketsAndReturnsAPIError(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	prevCritEnable, prevCritNum, prevCritDuration := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	prevAuthEnable, prevAuthNum, prevAuthDuration := common.AuthSessionRateLimitEnable, common.AuthSessionRateLimitNum, common.AuthSessionRateLimitDuration
	t.Cleanup(func() {
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = prevCritEnable, prevCritNum, prevCritDuration
		common.AuthSessionRateLimitEnable, common.AuthSessionRateLimitNum, common.AuthSessionRateLimitDuration = prevAuthEnable, prevAuthNum, prevAuthDuration
	})
	common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 2, 45
	common.AuthSessionRateLimitEnable, common.AuthSessionRateLimitNum, common.AuthSessionRateLimitDuration = true, 3, 60

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	api := router.Group("/api")
	api.Use(RouteTag("api"))
	api.POST("/user/login", CriticalRateLimitScope("auth-login"), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	api.HEAD("/user/login", CriticalRateLimitScope("auth-login"), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	api.POST("/oauth/state", CriticalRateLimitScope("auth-oauth"), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	api.POST("/user/auth/refresh", AuthSessionRateLimit(), func(c *gin.Context) { c.Status(http.StatusNoContent) })

	const remoteAddr = "192.0.2.80:12345"
	send := func(method, path string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, nil)
		req.RemoteAddr = remoteAddr
		router.ServeHTTP(recorder, req)
		return recorder
	}

	assert.Equal(t, http.StatusNoContent, send(http.MethodPost, "/api/user/login").Code)
	assert.Equal(t, http.StatusNoContent, send(http.MethodPost, "/api/user/login").Code)

	loginLimited := send(http.MethodPost, "/api/user/login")
	assert.Equal(t, http.StatusTooManyRequests, loginLimited.Code)
	assert.Equal(t, "45", loginLimited.Header().Get("Retry-After"))
	assert.JSONEq(t, `{"success":false,"code":"RATE_LIMITED","message":"Too many requests. Please try again in 45 seconds.","message_key":"Too many requests. Please try again in {{seconds}} seconds.","message_params":{"seconds":45}}`, loginLimited.Body.String())

	// HEAD requests keep status and Retry-After without a response body.
	headLimited := send(http.MethodHead, "/api/user/login")
	assert.Equal(t, http.StatusTooManyRequests, headLimited.Code)
	assert.Equal(t, "45", headLimited.Header().Get("Retry-After"))
	assert.Empty(t, headLimited.Body.String())

	// Exhausting auth-login must not block auth-oauth or auth-session refresh on the same IP.
	assert.Equal(t, http.StatusNoContent, send(http.MethodPost, "/api/oauth/state").Code)
	for range 3 {
		assert.Equal(t, http.StatusNoContent, send(http.MethodPost, "/api/user/auth/refresh").Code)
	}
	refreshLimited := send(http.MethodPost, "/api/user/auth/refresh")
	assert.Equal(t, http.StatusTooManyRequests, refreshLimited.Code)
	assert.Equal(t, "60", refreshLimited.Header().Get("Retry-After"))

	// auth-login recovers after its fixed window expires.
	redisServer.FastForward(45 * time.Second)
	assert.Equal(t, http.StatusNoContent, send(http.MethodPost, "/api/user/login").Code)
}

func TestTokenReadRateLimitIsolatesTokensAndFailsClosed(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	prevTokenEnable, prevTokenNum, prevTokenDuration := common.TokenReadRateLimitEnable, common.TokenReadRateLimitNum, common.TokenReadRateLimitDuration
	prevCritEnable, prevCritNum, prevCritDuration := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	t.Cleanup(func() {
		common.TokenReadRateLimitEnable, common.TokenReadRateLimitNum, common.TokenReadRateLimitDuration = prevTokenEnable, prevTokenNum, prevTokenDuration
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = prevCritEnable, prevCritNum, prevCritDuration
	})
	common.TokenReadRateLimitEnable, common.TokenReadRateLimitNum, common.TokenReadRateLimitDuration = true, 2, 60
	common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 1, 300

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	api := router.Group("/api")
	api.Use(RouteTag("api"))
	api.GET("/usage/token/", func(c *gin.Context) {
		if id := c.Query("token_id"); id != "" {
			if id == "101" {
				c.Set("token_id", 101)
			} else if id == "102" {
				c.Set("token_id", 102)
			}
		}
		c.Next()
	}, TokenReadRateLimit(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	api.POST("/user/login", CriticalRateLimitScope("auth-login"), func(c *gin.Context) { c.Status(http.StatusNoContent) })

	// Missing token_id fails closed.
	assert.Equal(t, http.StatusUnauthorized, performRateLimitRequest(router, "/api/usage/token/", "192.0.2.90:12345").Code)

	// Token 101 hits its limit even across rotating IPs.
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/api/usage/token/?token_id=101", "192.0.2.90:12345").Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/api/usage/token/?token_id=101", "198.51.100.90:12345").Code)
	limited := performRateLimitRequest(router, "/api/usage/token/?token_id=101", "203.0.113.90:12345")
	assert.Equal(t, http.StatusTooManyRequests, limited.Code)
	assert.Equal(t, "60", limited.Header().Get("Retry-After"))
	assert.True(t, redisServer.Exists(redisTokenRateLimitKey("TR", 101)))

	// Token 102 and auth-login on the same IP remain unaffected.
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/api/usage/token/?token_id=102", "192.0.2.90:12345").Code)
	loginRecorder := httptest.NewRecorder()
	loginReq := httptest.NewRequest(http.MethodPost, "/api/user/login", nil)
	loginReq.RemoteAddr = "192.0.2.90:12345"
	router.ServeHTTP(loginRecorder, loginReq)
	assert.Equal(t, http.StatusNoContent, loginRecorder.Code)
}

func TestUserCriticalRateLimitIsolatesSharedIPAndBlocksRotation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	_, _ = useRateLimitMiniRedis(t)

	prevEnable, prevNum, prevDuration := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	t.Cleanup(func() {
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = prevEnable, prevNum, prevDuration
	})
	common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 1, 300

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	api := router.Group("/api")
	api.Use(RouteTag("api"))
	setUser := func(c *gin.Context) {
		switch c.Query("uid") {
		case "1":
			c.Set("id", 1)
		case "2":
			c.Set("id", 2)
		}
		c.Next()
	}
	api.POST("/token/1/key", setUser, UserCriticalRateLimit("token-key"), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	api.POST("/user/pay", setUser, UserCriticalRateLimit("payment"), func(c *gin.Context) { c.Status(http.StatusNoContent) })

	post := func(path, remoteAddr string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, path, nil)
		req.RemoteAddr = remoteAddr
		router.ServeHTTP(recorder, req)
		return recorder
	}

	// Missing user ID fails closed.
	assert.Equal(t, http.StatusUnauthorized, post("/api/token/1/key", "192.0.2.95:12345").Code)

	// User 1 hits token-key limit even when rotating client IP.
	assert.Equal(t, http.StatusNoContent, post("/api/token/1/key?uid=1", "192.0.2.95:12345").Code)
	assert.Equal(t, http.StatusTooManyRequests, post("/api/token/1/key?uid=1", "198.51.100.95:12345").Code)

	// User 2 behind the same NAT IP and user 1 on a different scope remain unaffected.
	assert.Equal(t, http.StatusNoContent, post("/api/token/1/key?uid=2", "192.0.2.95:12345").Code)
	assert.Equal(t, http.StatusNoContent, post("/api/user/pay?uid=1", "192.0.2.95:12345").Code)
}
