package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelGroupTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)

	dialect := strings.ToLower(strings.TrimSpace(os.Getenv("TEST_CHANNEL_GROUP_DIALECT")))
	if dialect == "" {
		dialect = "sqlite"
	}
	databaseTypes := map[string]common.DatabaseType{
		"sqlite":   common.DatabaseTypeSQLite,
		"mysql":    common.DatabaseTypeMySQL,
		"postgres": common.DatabaseTypePostgreSQL,
	}
	dbType, ok := databaseTypes[dialect]
	require.True(t, ok, "unsupported dialect %q", dialect)

	dsn := os.Getenv("TEST_" + strings.ToUpper(dialect) + "_DSN")
	db, _ := newAuditTestDatabase(t, dialect, dsn)

	previousDB := model.DB
	previousLogDB := model.LOG_DB
	previousMainType := common.MainDatabaseType()
	previousLogType := common.LogDatabaseType()
	previousRedisEnabled := common.RedisEnabled
	previousMemoryCache := common.MemoryCacheEnabled
	previousBatchUpdate := common.BatchUpdateEnabled
	previousMaster := common.IsMasterNode

	model.DB = db
	model.LOG_DB = db
	common.SetDatabaseTypes(dbType, dbType)
	model.InitDialectColumns()
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	common.BatchUpdateEnabled = false
	common.IsMasterNode = false

	modelsToMigrate := []any{
		&model.Channel{},
		&model.Ability{},
		&model.Option{},
		&model.Log{},
		&model.AuditLog{},
		&model.User{},
		&model.CasbinRule{},
		&model.AuthzRole{},
	}
	require.NoError(t, db.AutoMigrate(modelsToMigrate...))
	require.NoError(t, db.AutoMigrate(modelsToMigrate...))
	require.NoError(t, authz.Init(db))

	versionQuery := "SELECT version()"
	if dialect == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("database: %s %s", dialect, version)

	t.Cleanup(func() {
		model.DB = previousDB
		model.LOG_DB = previousLogDB
		common.SetDatabaseTypes(previousMainType, previousLogType)
		model.InitDialectColumns()
		common.RedisEnabled = previousRedisEnabled
		common.MemoryCacheEnabled = previousMemoryCache
		common.BatchUpdateEnabled = previousBatchUpdate
		common.IsMasterNode = previousMaster
		sqlDB, err := db.DB()
		if err == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

func performChannelGroupRequest(method, path, body string, userID, role int, handler gin.HandlerFunc) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", userID)
	c.Set("username", "channel-admin")
	c.Set("role", role)
	handler(c)
	return rec
}

func TestChannelGroupLifecycleAndPermissions(t *testing.T) {
	db := setupChannelGroupTestDB(t)

	// 1. Create a multi-group upstream channel with 2 sub-channels (single-key + multi-key).
	createPayload := `{
		"tag": "upstream-alpha",
		"shared": {
			"type": 1,
			"base_url": "https://api.upstream-alpha.example",
			"auto_ban": 1,
			"header_override": "{\"X-Upstream\":\"alpha\"}",
			"param_override": "{\"temperature\":0.2}",
			"setting": "{\"proxy\":\"http://127.0.0.1:8080\"}"
		},
		"items": [
			{
				"name": "Alpha Default",
				"group": "default",
				"key": "sk-alpha-default-secret",
				"models": "gpt-4o,gpt-4o-mini",
				"model_mapping": "{\"gpt-4o\":\"gpt-4o-2024-11-20\"}",
				"priority": 10,
				"weight": 5
			},
			{
				"name": "",
				"group": "alpha-vip",
				"key": "sk-alpha-vip-1\nsk-alpha-vip-2",
				"multi_key_mode": "polling",
				"models": "claude-sonnet-4",
				"priority": 20,
				"weight": 8
			}
		]
	}`
	rec := performChannelGroupRequest(http.MethodPost, "/api/channel/group", createPayload, 1, common.RoleRootUser, CreateChannelGroup)
	require.Equal(t, http.StatusOK, rec.Code)

	var createResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
		Data    struct {
			Tag     string `json:"tag"`
			IDs     []int  `json:"ids"`
			Created int    `json:"created"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &createResp))
	require.True(t, createResp.Success, rec.Body.String())
	assert.Equal(t, "upstream-alpha", createResp.Data.Tag)
	assert.Equal(t, 2, createResp.Data.Created)
	require.Len(t, createResp.Data.IDs, 2)

	// Verify DB rows, multi-key state, shared fields, and independent abilities.
	var stored []*model.Channel
	require.NoError(t, db.Order("id asc").Find(&stored).Error)
	require.Len(t, stored, 2)
	assert.Equal(t, "Alpha Default", stored[0].Name)
	assert.Equal(t, "sk-alpha-default-secret", stored[0].Key)
	assert.False(t, stored[0].ChannelInfo.IsMultiKey)
	assert.Equal(t, "https://api.upstream-alpha.example", stored[0].GetBaseURL())

	assert.Equal(t, "upstream-alpha - alpha-vip", stored[1].Name)
	assert.Equal(t, "sk-alpha-vip-1\nsk-alpha-vip-2", stored[1].Key)
	assert.True(t, stored[1].ChannelInfo.IsMultiKey)
	assert.Equal(t, 2, stored[1].ChannelInfo.MultiKeySize)
	assert.Equal(t, constant.MultiKeyModePolling, stored[1].ChannelInfo.MultiKeyMode)
	assert.Equal(t, "https://api.upstream-alpha.example", stored[1].GetBaseURL())

	var abilities []model.Ability
	require.NoError(t, db.Order("channel_id asc, model asc").Find(&abilities).Error)
	require.Len(t, abilities, 3)
	assert.Equal(t, "default", abilities[0].Group)
	assert.Equal(t, "alpha-vip", abilities[2].Group)
	assert.Equal(t, "claude-sonnet-4", abilities[2].Model)

	// Audit log must never store API keys.
	var audit model.AuditLog
	require.NoError(t, db.Where("action = ?", "channel.group_create").Last(&audit).Error)
	auditJSON, err := common.Marshal(audit)
	require.NoError(t, err)
	assert.NotContains(t, string(auditJSON), "sk-alpha-default-secret")
	assert.NotContains(t, string(auditJSON), "sk-alpha-vip-1")

	// 2. GET /api/channel/group?tag=upstream-alpha omits plaintext keys and reports consistent shared config.
	getRec := performChannelGroupRequest(http.MethodGet, "/api/channel/group?tag=upstream-alpha", "", 1, common.RoleRootUser, GetChannelGroup)
	var getResp struct {
		Success bool `json:"success"`
		Data    struct {
			Tag              string             `json:"tag"`
			SharedConsistent bool               `json:"shared_consistent"`
			Shared           ChannelGroupShared `json:"shared"`
			Items            []model.Channel    `json:"items"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(getRec.Body.Bytes(), &getResp))
	require.True(t, getResp.Success)
	assert.True(t, getResp.Data.SharedConsistent)
	require.Len(t, getResp.Data.Items, 2)
	for _, item := range getResp.Data.Items {
		assert.Empty(t, item.Key, "GET must never expose raw keys")
	}

	// 3. Create an unrelated standalone channel (no tag) to verify IDOR protection and merged view pagination.
	standalone := model.Channel{
		Type:    1,
		Key:     "sk-standalone-secret",
		Name:    "Standalone OpenAI",
		Models:  "gpt-4o",
		Group:   "default",
		Status:  common.ChannelStatusEnabled,
		BaseURL: common.GetPointer("https://api.openai.com"),
	}
	require.NoError(t, db.Create(&standalone).Error)
	require.NoError(t, standalone.AddAbilities(nil))

	// Reject deleting a channel that does not belong to upstream-alpha.
	idorPayload := fmt.Sprintf(`{
		"original_tag": "upstream-alpha",
		"tag": "upstream-alpha",
		"shared": {"type": 1, "base_url": "https://api.upstream-alpha.example"},
		"items": [{"id": %d, "name": "Alpha Default", "group": "default", "models": "gpt-4o"}],
		"delete_ids": [%d]
	}`, stored[0].Id, standalone.Id)
	idorRec := performChannelGroupRequest(http.MethodPut, "/api/channel/group", idorPayload, 1, common.RoleRootUser, UpdateChannelGroup)
	assert.Contains(t, idorRec.Body.String(), `"success":false`)
	var standaloneStillExists int64
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", standalone.Id).Count(&standaloneStillExists).Error)
	assert.EqualValues(t, 1, standaloneStillExists)

	// 4. Non-root admin with only ChannelWrite cannot change sensitive shared fields (base_url),
	//    but CAN update non-sensitive item fields (models/priority).
	limitedAdmin := model.User{
		Username: "limited-channel-admin", Password: "password-hash", Role: common.RoleAdminUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "lca",
	}
	require.NoError(t, db.Create(&limitedAdmin).Error)
	require.NoError(t, authz.SetUserPermissions(limitedAdmin.Id, authz.PermissionsMap{
		"channel": {"read": true, "write": true, "sensitive_write": false},
	}))
	require.NoError(t, authz.ReloadPolicy())

	sensitiveDeniedPayload := fmt.Sprintf(`{
		"original_tag": "upstream-alpha",
		"tag": "upstream-alpha",
		"shared": {
			"type": 1,
			"base_url": "https://evil.example",
			"auto_ban": 1,
			"header_override": "{\"X-Upstream\":\"alpha\"}",
			"param_override": "{\"temperature\":0.2}",
			"setting": "{\"proxy\":\"http://127.0.0.1:8080\"}"
		},
		"items": [{"id": %d, "name": "Alpha Default", "group": "default", "models": "gpt-4o"}]
	}`, stored[0].Id)
	deniedRec := performChannelGroupRequest(http.MethodPut, "/api/channel/group", sensitiveDeniedPayload, limitedAdmin.Id, common.RoleAdminUser, UpdateChannelGroup)
	assert.Contains(t, deniedRec.Body.String(), `"success":false`)

	// 5. Root updates shared base_url, renames tag, keeps item #1 key blank (preserves key!), deletes item #2, adds item #3.
	updatePayload := fmt.Sprintf(`{
		"original_tag": "upstream-alpha",
		"tag": "upstream-beta",
		"shared": {
			"type": 1,
			"base_url": "https://api.upstream-beta.example",
			"auto_ban": 0,
			"header_override": "{\"X-Upstream\":\"beta\"}",
			"param_override": "",
			"setting": "{}"
		},
		"items": [
			{
				"id": %d,
				"name": "Beta Default",
				"group": "default",
				"key": "",
				"models": "gpt-4.1",
				"priority": 15,
				"weight": 10
			},
			{
				"name": "Beta Pro",
				"group": "beta-pro",
				"key": "sk-beta-pro-secret",
				"models": "o3-mini",
				"priority": 30,
				"weight": 12
			}
		],
		"delete_ids": [%d]
	}`, stored[0].Id, stored[1].Id)
	updateRec := performChannelGroupRequest(http.MethodPut, "/api/channel/group", updatePayload, 1, common.RoleRootUser, UpdateChannelGroup)
	require.Equal(t, http.StatusOK, updateRec.Code)
	assert.Contains(t, updateRec.Body.String(), `"success":true`, updateRec.Body.String())

	var updatedItem1 model.Channel
	require.NoError(t, db.First(&updatedItem1, stored[0].Id).Error)
	assert.Equal(t, "upstream-beta", updatedItem1.GetTag())
	assert.Equal(t, "https://api.upstream-beta.example", updatedItem1.GetBaseURL())
	assert.Equal(t, "sk-alpha-default-secret", updatedItem1.Key, "blank key must preserve existing secret")
	assert.Equal(t, "gpt-4.1", updatedItem1.Models)
	assert.False(t, updatedItem1.GetAutoBan())

	var deletedCount int64
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", stored[1].Id).Count(&deletedCount).Error)
	assert.Zero(t, deletedCount)
	var deletedAbilities int64
	require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ?", stored[1].Id).Count(&deletedAbilities).Error)
	assert.Zero(t, deletedAbilities)

	// 6. Merged tag_mode listing returns BOTH the tagged upstream group (2 channels -> 1 logical item)
	//    AND the standalone untagged channel (1 logical item) -> total = 2.
	listRec := performChannelGroupRequest(http.MethodGet, "/api/channel/?p=1&page_size=10&tag_mode=true", "", 1, common.RoleRootUser, GetAllChannels)
	var listResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []model.Channel `json:"items"`
			Total int             `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(listRec.Body.Bytes(), &listResp))
	require.True(t, listResp.Success)
	assert.Equal(t, 2, listResp.Data.Total, "1 tagged upstream group + 1 standalone untagged channel = 2 logical items")
	assert.Len(t, listResp.Data.Items, 3, "2 sub-channels in upstream-beta + 1 standalone channel")

	// Searching by tag name in tag_mode returns upstream-beta sub-channels cleanly.
	searchRec := performChannelGroupRequest(http.MethodGet, "/api/channel/search?keyword=upstream-beta&tag_mode=true&p=1&page_size=10", "", 1, common.RoleRootUser, SearchChannels)
	var searchResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []model.Channel `json:"items"`
			Total int             `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(searchRec.Body.Bytes(), &searchResp))
	require.True(t, searchResp.Success)
	assert.Equal(t, 1, searchResp.Data.Total)
	assert.Len(t, searchResp.Data.Items, 2)
}
