package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type flowQuotaResponse struct {
	Success bool                  `json:"success"`
	Message string                `json:"message"`
	Data    []model.FlowQuotaData `json:"data"`
}

func setupFlowControllerTestDB(t *testing.T) {
	t.Helper()
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Token{}, &model.QuotaData{}))
	require.NoError(t, model.DB.Create(&model.Channel{Id: 1, Name: "east"}).Error)
	require.NoError(t, model.DB.Create(&model.Token{Id: 11, UserId: 1, Key: "sk-primary", Name: "primary"}).Error)
	require.NoError(t, model.DB.Create(&model.Token{Id: 22, UserId: 2, Key: "sk-backup", Name: "backup"}).Error)
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "default",
		ChannelID: 1,
		ModelName: "gpt-a",
		CreatedAt: 1100,
		Count:     2,
		Quota:     100,
		TokenUsed: 40,
	}).Error)
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID:    2,
		Username:  "bob",
		NodeName:  "node-b",
		TokenID:   22,
		UseGroup:  "vip",
		ChannelID: 1,
		ModelName: "gpt-b",
		CreatedAt: 1200,
		Count:     1,
		Quota:     70,
		TokenUsed: 30,
	}).Error)
}

func decodeFlowQuotaResponse(t *testing.T, recorder *httptest.ResponseRecorder) flowQuotaResponse {
	t.Helper()
	require.Equal(t, http.StatusOK, recorder.Code)
	var payload flowQuotaResponse
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success, payload.Message)
	return payload
}

func TestGetAllFlowQuotaDatesUsesAdminDimensions(t *testing.T) {
	setupFlowControllerTestDB(t)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("role", common.RoleAdminUser)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/flow?start_timestamp=1000&end_timestamp=2000&username=bob", nil)

	GetAllFlowQuotaDates(ctx)

	payload := decodeFlowQuotaResponse(t, recorder)
	require.Len(t, payload.Data, 1)
	require.Equal(t, "bob", payload.Data[0].Username)
	require.Equal(t, "vip", payload.Data[0].UseGroup)
	require.Equal(t, "east", payload.Data[0].ChannelName)
	require.Empty(t, payload.Data[0].TokenName)
	require.Empty(t, payload.Data[0].NodeName)
}

func TestGetAllFlowQuotaDatesUsesRootDimensions(t *testing.T) {
	setupFlowControllerTestDB(t)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("role", common.RoleRootUser)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/flow?start_timestamp=1000&end_timestamp=2000&username=alice", nil)

	GetAllFlowQuotaDates(ctx)

	payload := decodeFlowQuotaResponse(t, recorder)
	require.Len(t, payload.Data, 1)
	require.Equal(t, "alice", payload.Data[0].Username)
	require.Equal(t, "node-a", payload.Data[0].NodeName)
	require.Equal(t, "primary", payload.Data[0].TokenName)
	require.Equal(t, "default", payload.Data[0].UseGroup)
	require.Equal(t, "east", payload.Data[0].ChannelName)
}

func TestGetUserFlowQuotaDatesRestrictsToAuthenticatedUser(t *testing.T) {
	setupFlowControllerTestDB(t)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", 1)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/flow/self?start_timestamp=1000&end_timestamp=2000", nil)

	GetUserFlowQuotaDates(ctx)

	payload := decodeFlowQuotaResponse(t, recorder)
	require.Len(t, payload.Data, 1)
	require.Empty(t, payload.Data[0].Username)
	require.Equal(t, "primary", payload.Data[0].TokenName)
	require.Equal(t, "default", payload.Data[0].UseGroup)
	require.Empty(t, payload.Data[0].ChannelName)
}

func TestGetUserFlowQuotaDatesRejectsInvalidTimeRange(t *testing.T) {
	setupFlowControllerTestDB(t)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", 1)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/flow/self?start_timestamp=bad&end_timestamp=2000", nil)

	GetUserFlowQuotaDates(ctx)

	require.Equal(t, http.StatusOK, recorder.Code)
	var payload flowQuotaResponse
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.False(t, payload.Success)
	require.Equal(t, "invalid start_timestamp", payload.Message)
}

func TestGetAdminOperationsDashboardAuthorizationAndValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(
		&model.TopUp{}, &model.SubscriptionOrder{}, &model.UserSubscription{},
		&model.Redemption{}, &model.ReferralRebate{}, &model.Channel{}, &model.Log{},
	))

	commonUser := model.User{Id: 5001, Username: "ops-common", AffCode: "OPSC", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	adminUser := model.User{Id: 5002, Username: "ops-admin", AffCode: "OPSA", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	require.NoError(t, db.Create(&commonUser).Error)
	require.NoError(t, db.Create(&adminUser).Error)

	commonPAT, _ := createScopedAccessToken(t, commonUser.Id, 0, "log:read")
	adminPAT, _ := createScopedAccessToken(t, adminUser.Id, 0, "log:read")

	engine := gin.New()
	engine.GET("/api/data/admin/operations", middleware.AdminAuth(), GetAdminOperationsDashboard)

	t.Run("rejects unauthenticated requests", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/data/admin/operations?days=7&tz_offset=480", nil)
		engine.ServeHTTP(rec, req)
		assert.Equal(t, http.StatusUnauthorized, rec.Code)
	})

	t.Run("rejects non-admin users", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/data/admin/operations?days=7&tz_offset=480", nil)
		req.Header.Set("Authorization", "Bearer "+commonPAT)
		engine.ServeHTTP(rec, req)
		assert.Equal(t, http.StatusForbidden, rec.Code)
	})

	t.Run("rejects invalid days and tz_offset", func(t *testing.T) {
		for _, url := range []string{
			"/api/data/admin/operations?days=0",
			"/api/data/admin/operations?days=365",
			"/api/data/admin/operations?tz_offset=9999",
		} {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, url, nil)
			req.Header.Set("Authorization", "Bearer "+adminPAT)
			engine.ServeHTTP(rec, req)
			require.Equal(t, http.StatusOK, rec.Code)
			var resp struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
			assert.False(t, resp.Success, url)
		}
	})

	t.Run("returns structured dashboard payload for admin", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/data/admin/operations?days=7&tz_offset=480", nil)
		req.Header.Set("Authorization", "Bearer "+adminPAT)
		engine.ServeHTTP(rec, req)
		require.Equal(t, http.StatusOK, rec.Code)
		var resp struct {
			Success bool                            `json:"success"`
			Data    *model.AdminOperationsDashboard `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		require.NotNil(t, resp.Data)
		assert.Equal(t, 7, resp.Data.Days)
		assert.Equal(t, 480, resp.Data.TzOffsetMinutes)
		assert.Len(t, resp.Data.DailyTrend, 7)

		// Subsequent request within cache TTL reuses the cached snapshot; refresh=1 bypasses it.
		require.NoError(t, db.Create(&model.Channel{Name: "ops-new-ch", Key: "k", Status: common.ChannelStatusEnabled}).Error)
		cachedRec := httptest.NewRecorder()
		cachedReq := httptest.NewRequest(http.MethodGet, "/api/data/admin/operations?days=7&tz_offset=480", nil)
		cachedReq.Header.Set("Authorization", "Bearer "+adminPAT)
		engine.ServeHTTP(cachedRec, cachedReq)
		require.Equal(t, http.StatusOK, cachedRec.Code)
		var cachedResp struct {
			Success bool                            `json:"success"`
			Data    *model.AdminOperationsDashboard `json:"data"`
		}
		require.NoError(t, common.Unmarshal(cachedRec.Body.Bytes(), &cachedResp))
		assert.Equal(t, resp.Data.Platform.TotalChannels, cachedResp.Data.Platform.TotalChannels)

		refreshedRec := httptest.NewRecorder()
		refreshedReq := httptest.NewRequest(http.MethodGet, "/api/data/admin/operations?days=7&tz_offset=480&refresh=1", nil)
		refreshedReq.Header.Set("Authorization", "Bearer "+adminPAT)
		engine.ServeHTTP(refreshedRec, refreshedReq)
		require.Equal(t, http.StatusOK, refreshedRec.Code)
		var refreshedResp struct {
			Success bool                            `json:"success"`
			Data    *model.AdminOperationsDashboard `json:"data"`
		}
		require.NoError(t, common.Unmarshal(refreshedRec.Body.Bytes(), &refreshedResp))
		assert.Equal(t, resp.Data.Platform.TotalChannels+1, refreshedResp.Data.Platform.TotalChannels)
	})
}
