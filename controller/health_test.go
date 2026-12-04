package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHealthzAndReadyzProbesAndBatchFlush(t *testing.T) {
	db := setupManageUserTestDB(t)
	oldRedisEnabled, oldRDB := common.RedisEnabled, common.RDB
	oldBatchEnabled := common.BatchUpdateEnabled
	common.ResetServerLifecycleState()
	t.Setenv("DEPLOYMENT_SLOT", "green")
	t.Cleanup(func() {
		common.ResetServerLifecycleState()
		common.RedisEnabled, common.RDB = oldRedisEnabled, oldRDB
		common.BatchUpdateEnabled = oldBatchEnabled
	})

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/healthz", Healthz)
	r.GET("/readyz", Readyz)

	call := func(path string) (int, map[string]any) {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		var body map[string]any
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &body))
		return rec.Code, body
	}

	// Before SetServerReady(true): /healthz is 200, /readyz is 503 starting.
	code, body := call("/healthz")
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, "ok", body["status"])
	assert.Equal(t, "green", body["slot"])

	code, body = call("/readyz")
	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.Equal(t, "starting", body["status"])

	// Ready with DB only.
	common.RedisEnabled, common.RDB = false, nil
	common.SetServerReady(true)
	code, body = call("/readyz")
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, "ready", body["status"])
	assert.Equal(t, "green", body["slot"])

	// Ready with Redis enabled; closing Redis flips /readyz to 503 without leaking DSN.
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	common.RedisEnabled, common.RDB = true, rdb

	code, body = call("/readyz")
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, "ready", body["status"])

	mr.Close()
	code, body = call("/readyz")
	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.Equal(t, "not_ready", body["status"])

	// Draining immediately flips /readyz to 503 while /healthz stays 200.
	common.RedisEnabled, common.RDB = false, nil
	common.MarkServerDraining()
	code, body = call("/readyz")
	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.Equal(t, "draining", body["status"])
	assert.Equal(t, true, body["draining"])

	code, body = call("/healthz")
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, true, body["draining"])

	// FlushBatchUpdater persists buffered user quota & request count deltas synchronously.
	user := model.User{
		Username: "drain-flush-user",
		AffCode:  "drain-flush",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Quota:    1000,
	}
	require.NoError(t, db.Create(&user).Error)
	common.BatchUpdateEnabled = true
	require.NoError(t, model.DecreaseUserQuota(user.Id, 250, false))
	model.UpdateUserUsedQuotaAndRequestCount(user.Id, 250)

	// Before flush, DB still has original values.
	var before model.User
	require.NoError(t, db.First(&before, user.Id).Error)
	assert.Equal(t, 1000, before.Quota)

	model.FlushBatchUpdater()

	var after model.User
	require.NoError(t, db.First(&after, user.Id).Error)
	assert.Equal(t, 750, after.Quota)
	assert.Equal(t, 250, after.UsedQuota)
	assert.Equal(t, 1, after.RequestCount)
}

func TestReleaseCenterConfigEncryptionAndRedaction(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	oldOptions := common.OptionMap
	oldSecret := common.CryptoSecret
	common.OptionMap = map[string]string{}
	common.CryptoSecret = "release-center-test-secret"
	t.Setenv("DEPLOY_AGENT_URL", "")
	t.Cleanup(func() {
		common.OptionMap = oldOptions
		common.CryptoSecret = oldSecret
	})

	saved, err := service.SaveReleaseCenterConfig(service.ReleaseCenterConfigUpdate{
		RepoURL:  "https://github.com/example/new-api.git",
		Branch:   "main",
		AuthMode: "https_pat",
		Username: "x-access-token",
		Token:    "ghp_super_secret_token",
	})
	require.NoError(t, err)
	assert.Equal(t, "https://github.com/example/new-api.git", saved.RepoURL)
	assert.Equal(t, "main", saved.Branch)
	assert.Equal(t, "https_pat", saved.AuthMode)
	assert.True(t, saved.HasToken)

	// Stored DB value is encrypted and never plaintext.
	var stored model.Option
	require.NoError(t, db.Where("`key` = ?", service.OptionReleaseCenterGitToken).First(&stored).Error)
	assert.Contains(t, stored.Value, "enc:v1:")
	assert.NotContains(t, stored.Value, "ghp_super_secret_token")

	// Decrypt recovers original token.
	decrypted, err := service.GetReleaseCenterGitToken()
	require.NoError(t, err)
	assert.Equal(t, "ghp_super_secret_token", decrypted)

	// Leaving token blank preserves existing encrypted token.
	updated, err := service.SaveReleaseCenterConfig(service.ReleaseCenterConfigUpdate{
		RepoURL:  "https://github.com/example/new-api.git",
		Branch:   "release",
		AuthMode: "https_pat",
		Username: "x-access-token",
	})
	require.NoError(t, err)
	assert.Equal(t, "release", updated.Branch)
	assert.True(t, updated.HasToken)
	decryptedAfter, err := service.GetReleaseCenterGitToken()
	require.NoError(t, err)
	assert.Equal(t, "ghp_super_secret_token", decryptedAfter)

	// ClearToken clears stored PAT.
	cleared, err := service.SaveReleaseCenterConfig(service.ReleaseCenterConfigUpdate{
		RepoURL:    "https://github.com/example/new-api.git",
		Branch:     "release",
		AuthMode:   "https_pat",
		Username:   "x-access-token",
		ClearToken: true,
	})
	require.NoError(t, err)
	assert.False(t, cleared.HasToken)

	// Embedded credentials or flag injection in URL are rejected.
	_, err = service.SaveReleaseCenterConfig(service.ReleaseCenterConfigUpdate{
		RepoURL: "https://user:pass@github.com/example/new-api.git",
		Branch:  "main",
	})
	assert.Error(t, err)
}
