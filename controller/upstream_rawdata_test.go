package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpstreamRawDataEndpointsAndSecretMasking(t *testing.T) {
	gin.SetMode(gin.TestMode)
	_, restore := service.ConfigureUpstreamRawDataForTest(service.UpstreamRawDataConfig{
		Enabled:     true,
		StorageMode: service.UpstreamRawDataStorageModeJSONL,
		Dir:         t.TempDir(),
		S3: service.UpstreamRawDataS3Config{
			Enabled:         false,
			DryRun:          true,
			Bucket:          "incoming-test-bucket",
			Region:          "ap-southeast-1",
			Endpoint:        "https://s3.ap-southeast-1.amazonaws.com",
			AccessKeyID:     "AKIATEST000000000001",
			SecretAccessKey: "top-secret-key-must-never-leak",
		},
	})
	t.Cleanup(restore)

	// Guarded route must reject unauthenticated callers.
	protectedRouter := gin.New()
	protectedRouter.GET("/api/upstream_rawdata/status", middleware.AdminAuth(), GetUpstreamRawDataStatus)
	unauthRec := httptest.NewRecorder()
	protectedRouter.ServeHTTP(unauthRec, httptest.NewRequest(http.MethodGet, "/api/upstream_rawdata/status", nil))
	assert.Equal(t, http.StatusUnauthorized, unauthRec.Code)

	// Handler endpoints return sanitized config (secret masked) and preserve secret on blank update.
	handlerRouter := gin.New()
	handlerRouter.GET("/api/upstream_rawdata/status", GetUpstreamRawDataStatus)
	handlerRouter.PUT("/api/upstream_rawdata/config", UpdateUpstreamRawDataConfig)
	handlerRouter.POST("/api/upstream_rawdata/flush", FlushUpstreamRawData)

	statusRec := httptest.NewRecorder()
	handlerRouter.ServeHTTP(statusRec, httptest.NewRequest(http.MethodGet, "/api/upstream_rawdata/status", nil))
	require.Equal(t, http.StatusOK, statusRec.Code)
	assert.True(t, ojson.GetBytes(statusRec.Body.Bytes(), "success").Bool())
	assert.True(t, ojson.GetBytes(statusRec.Body.Bytes(), "data.config.has_secret_access_key").Bool())
	assert.NotContains(t, statusRec.Body.String(), "top-secret-key-must-never-leak")

	// Updating config with blank s3_secret_access_key preserves the existing secret without exposing it.
	updateBody := `{"enabled":true,"storage_mode":"jsonl","max_file_size_gb":10,"timezone":"Asia/Shanghai","delete_local_after_upload":true,"s3_enabled":true,"s3_dry_run":true,"s3_bucket":"incoming-test-bucket","s3_region":"ap-southeast-1","s3_endpoint":"https://s3.ap-southeast-1.amazonaws.com","s3_access_key_id":"AKIATEST000000000001","s3_secret_access_key":""}`
	updateRec := httptest.NewRecorder()
	updateReq := httptest.NewRequest(http.MethodPut, "/api/upstream_rawdata/config", bytes.NewBufferString(updateBody))
	updateReq.Header.Set("Content-Type", "application/json")
	handlerRouter.ServeHTTP(updateRec, updateReq)
	require.Equal(t, http.StatusOK, updateRec.Code)
	assert.True(t, ojson.GetBytes(updateRec.Body.Bytes(), "success").Bool())
	assert.True(t, ojson.GetBytes(updateRec.Body.Bytes(), "data.config.has_secret_access_key").Bool())
	assert.NotContains(t, updateRec.Body.String(), "top-secret-key-must-never-leak")

	// Dry-run flush works without uploading any data.
	flushRec := httptest.NewRecorder()
	flushReq := httptest.NewRequest(http.MethodPost, "/api/upstream_rawdata/flush", bytes.NewBufferString(`{"dry_run":true}`))
	flushReq.Header.Set("Content-Type", "application/json")
	handlerRouter.ServeHTTP(flushRec, flushReq)
	require.Equal(t, http.StatusOK, flushRec.Code)
	assert.True(t, ojson.GetBytes(flushRec.Body.Bytes(), "success").Bool())
	assert.True(t, ojson.GetBytes(flushRec.Body.Bytes(), "data.dry_run").Bool())
}
