package model

import (
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func runIQCheckDBMatrixSuite(t *testing.T, db *gorm.DB, dbType common.DatabaseType) {
	t.Helper()
	oldDB := DB
	oldDBType := common.MainDatabaseType()
	DB = db
	common.SetMainDatabaseType(dbType)
	InitDialectColumns()
	t.Cleanup(func() {
		DB = oldDB
		common.SetMainDatabaseType(oldDBType)
		InitDialectColumns()
	})

	// Simulate upgrading an existing database that already has channels/users before iq_check tables existed.
	require.NoError(t, db.Migrator().DropTable(&IQCheckResult{}, &IQCheckConfigRecord{}))
	require.NoError(t, db.AutoMigrate(&Channel{}, &User{}))
	require.NoError(t, db.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Channel{}).Error)
	preExistingTestModel := "gpt-4o"
	require.NoError(t, db.Create(&Channel{
		Name:      "Pre-upgrade Channel",
		Type:      constant.ChannelTypeOpenAI,
		Key:       "sk-pre-upgrade",
		Status:    common.ChannelStatusEnabled,
		Models:    "gpt-4o",
		TestModel: &preExistingTestModel,
		Group:     "default",
	}).Error)

	// Run AutoMigrate twice to prove upgrade + idempotency while preserving pre-existing data.
	require.NoError(t, db.AutoMigrate(&Channel{}, &IQCheckConfigRecord{}, &IQCheckResult{}))
	require.NoError(t, db.AutoMigrate(&Channel{}, &IQCheckConfigRecord{}, &IQCheckResult{}))

	var preservedCount int64
	require.NoError(t, db.Model(&Channel{}).Where("name = ?", "Pre-upgrade Channel").Count(&preservedCount).Error)
	assert.Equal(t, int64(1), preservedCount)
	assert.True(t, db.Migrator().HasTable(&IQCheckConfigRecord{}))
	assert.True(t, db.Migrator().HasTable(&IQCheckResult{}))
	assert.True(t, db.Migrator().HasIndex(&IQCheckResult{}, "idx_iq_check_results_created"))
	assert.True(t, db.Migrator().HasIndex(&IQCheckResult{}, "idx_iq_check_results_group_created"))

	// Verify adding group_name and reasoning_effort columns onto an existing iq_check_results table preserves rows cleanly.
	for _, col := range []string{"group_name", "reasoning_effort"} {
		if db.Migrator().HasColumn(&IQCheckResult{}, col) {
			require.NoError(t, db.Migrator().DropColumn(&IQCheckResult{}, col))
		}
	}
	require.NoError(t, db.AutoMigrate(&IQCheckResult{}))
	require.NoError(t, db.AutoMigrate(&IQCheckResult{}))
	assert.True(t, db.Migrator().HasColumn(&IQCheckResult{}, "group_name"))
	assert.True(t, db.Migrator().HasColumn(&IQCheckResult{}, "reasoning_effort"))

	// Clean any residual rows from previous test runs on external DBs.
	require.NoError(t, db.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&IQCheckResult{}).Error)
	require.NoError(t, db.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&IQCheckConfigRecord{}).Error)
	require.NoError(t, db.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Channel{}).Error)

	// Default config when no singleton row exists yet.
	defaultCfg, err := GetIQCheckConfig()
	require.NoError(t, err)
	assert.False(t, defaultCfg.Enabled)
	assert.Equal(t, IQCheckDefaultIntervalMinutes, defaultCfg.IntervalMinutes)
	assert.Empty(t, defaultCfg.Targets)

	// Create config with enabled=true, then update back to enabled=false to prove zero-value bool persistence.
	saved, err := SaveIQCheckConfig(&IQCheckConfig{
		Enabled:         true,
		IntervalMinutes: 120,
		Prompt:          "Draw a pelican riding a bicycle in HTML",
		Targets: []IQCheckTarget{
			{Group: "default", Model: "gpt-4o", ReasoningEffort: "XHIGH"},
			{Group: "default", Model: "duplicate-ignored", ReasoningEffort: "low"},
			{Group: "vip", Model: ""},
			{Group: "auto", Model: "ignored-meta-group"},
		},
	})
	require.NoError(t, err)
	assert.True(t, saved.Enabled)
	assert.Equal(t, 120, saved.IntervalMinutes)
	require.Len(t, saved.Targets, 2)
	assert.Equal(t, "default", saved.Targets[0].Group)
	assert.Equal(t, "gpt-4o", saved.Targets[0].Model)
	assert.Equal(t, "xhigh", saved.Targets[0].ReasoningEffort)
	assert.Equal(t, "vip", saved.Targets[1].Group)

	updated, err := SaveIQCheckConfig(&IQCheckConfig{
		Enabled:         false,
		IntervalMinutes: 360,
		Prompt:          "Updated prompt",
		Targets:         []IQCheckTarget{{Group: "vip", Model: "claude-sonnet-4", ReasoningEffort: "high"}},
	})
	require.NoError(t, err)
	assert.False(t, updated.Enabled)

	reloadedCfg, err := GetIQCheckConfig()
	require.NoError(t, err)
	assert.False(t, reloadedCfg.Enabled)
	assert.Equal(t, 360, reloadedCfg.IntervalMinutes)
	assert.Equal(t, "Updated prompt", reloadedCfg.Prompt)
	require.Len(t, reloadedCfg.Targets, 1)
	assert.Equal(t, "vip", reloadedCfg.Targets[0].Group)
	assert.Equal(t, "claude-sonnet-4", reloadedCfg.Targets[0].Model)
	assert.Equal(t, "high", reloadedCfg.Targets[0].ReasoningEffort)

	// Verify channel option lookup with reserved column quoting ("group" vs `group`) and priority ordering.
	testModel := "gpt-4o"
	lowPrio := int64(5)
	highPrio := int64(20)
	require.NoError(t, db.Create(&Channel{
		Name:      "Low Priority Channel",
		Type:      constant.ChannelTypeOpenAI,
		Key:       "sk-secret-low",
		Status:    common.ChannelStatusEnabled,
		Priority:  &lowPrio,
		Models:    "gpt-4o",
		TestModel: &testModel,
		Group:     "default",
	}).Error)
	require.NoError(t, db.Create(&Channel{
		Name:      "High Priority Channel",
		Type:      constant.ChannelTypeOpenAI,
		Key:       "sk-secret-high",
		Status:    common.ChannelStatusEnabled,
		Priority:  &highPrio,
		Models:    "gpt-4o,gpt-4o-mini",
		TestModel: &testModel,
		Group:     "default,vip",
	}).Error)
	chOptions, err := ListChannelsForIQCheck()
	require.NoError(t, err)
	require.Len(t, chOptions, 2)
	assert.Equal(t, "High Priority Channel", chOptions[0].Name)
	assert.Equal(t, "default,vip", chOptions[0].Group)
	assert.Empty(t, chOptions[0].Key)

	// Insert results across time windows including >64 KiB HTML payload (validates LongText on MySQL).
	now := common.GetTimestamp()
	largeHTML := "<!DOCTYPE html><html><body>" + strings.Repeat("<div>pelican</div>", 5000) + "</body></html>"
	require.Greater(t, len(largeHTML), 70*1024)

	recentSuccessA := &IQCheckResult{
		RunID:       "iqrun_recent",
		GroupName:   "default",
		ChannelID:   10,
		ChannelName: "OpenAI Main",
		Model:       "gpt-4o",
		Prompt:      "Draw HTML",
		Status:      IQCheckStatusSucceeded,
		HTMLContent: LongText(largeHTML),
		DurationMs:  1500,
		CreatedAt:   now - 3600,
	}
	recentSuccessB := &IQCheckResult{
		RunID:           "iqrun_recent",
		GroupName:       "vip",
		ChannelID:       20,
		ChannelName:     "Claude Main",
		Model:           "claude-sonnet-4",
		ReasoningEffort: "high",
		Prompt:          "Draw HTML",
		Status:          IQCheckStatusSucceeded,
		HTMLContent:     "<!DOCTYPE html><html><body><h1>Claude</h1></body></html>",
		DurationMs:      2200,
		CreatedAt:       now - 1800,
	}
	recentFailure := &IQCheckResult{
		RunID:        "iqrun_recent",
		GroupName:    "svip",
		ChannelID:    30,
		ChannelName:  "Broken Upstream",
		Model:        "gpt-4o",
		Prompt:       "Draw HTML",
		Status:       IQCheckStatusFailed,
		HTMLContent:  "",
		ErrorMessage: "upstream 502",
		DurationMs:   400,
		CreatedAt:    now - 900,
	}
	dayTwoSuccess := &IQCheckResult{
		RunID:       "iqrun_day2",
		GroupName:   "default",
		ChannelID:   10,
		ChannelName: "OpenAI Main",
		Model:       "gpt-4o",
		Prompt:      "Draw HTML",
		Status:      IQCheckStatusSucceeded,
		HTMLContent: "<!DOCTYPE html><html><body>30h ago</body></html>",
		DurationMs:  1900,
		CreatedAt:   now - 30*3600,
	}
	expiredSuccess := &IQCheckResult{
		RunID:       "iqrun_expired",
		GroupName:   "default",
		ChannelID:   10,
		ChannelName: "OpenAI Main",
		Model:       "gpt-4o",
		Prompt:      "Draw HTML",
		Status:      IQCheckStatusSucceeded,
		HTMLContent: "<!DOCTYPE html><html><body>expired</body></html>",
		DurationMs:  1900,
		CreatedAt:   now - IQCheckRetentionSeconds - 120,
	}

	for _, item := range []*IQCheckResult{recentSuccessA, recentSuccessB, recentFailure, dayTwoSuccess, expiredSuccess} {
		require.NoError(t, CreateIQCheckResult(item))
		require.Positive(t, item.ID)
	}

	// Default 24h window, non-admin (IncludeFailed=false): returns B then A (reverse chronological).
	list24, err := ListIQCheckResults(IQCheckResultQuery{Page: 1, PageSize: 24})
	require.NoError(t, err)
	assert.Equal(t, IQCheckDefaultDisplayHours, list24.WindowHours)
	assert.Equal(t, int64(2), list24.Total)
	require.Len(t, list24.Items, 2)
	assert.Equal(t, recentSuccessB.ID, list24.Items[0].ID)
	assert.Equal(t, "vip", list24.Items[0].GroupName)
	assert.Equal(t, "high", list24.Items[0].ReasoningEffort)
	assert.Equal(t, recentSuccessA.ID, list24.Items[1].ID)
	assert.Equal(t, largeHTML, string(list24.Items[1].HTMLContent))
	assert.Equal(t, []string{"vip", "default"}, list24.AvailableGroups)

	// Requesting a larger window (e.g. 48h) clamps to 24h (1 day retention) and excludes >24h rows.
	listClamped, err := ListIQCheckResults(IQCheckResultQuery{Hours: 48, Page: 1, PageSize: 24})
	require.NoError(t, err)
	assert.Equal(t, IQCheckMaxDisplayHours, listClamped.WindowHours)
	assert.Equal(t, int64(2), listClamped.Total)

	// Admin IncludeFailed=true sees the failed item too.
	listAdmin, err := ListIQCheckResults(IQCheckResultQuery{Hours: 24, IncludeFailed: true, Page: 1, PageSize: 24})
	require.NoError(t, err)
	assert.Equal(t, int64(3), listAdmin.Total)
	assert.Equal(t, recentFailure.ID, listAdmin.Items[0].ID)

	// Group filter and case-insensitive keyword filter.
	filtered, err := ListIQCheckResults(IQCheckResultQuery{Hours: 24, Group: "vip", Keyword: "CLAUDE", Page: 1, PageSize: 24})
	require.NoError(t, err)
	assert.Equal(t, int64(1), filtered.Total)
	assert.Equal(t, recentSuccessB.ID, filtered.Items[0].ID)

	// Expired cleanup deletes all rows older than 1 day (both 30h-old and >24h expired rows).
	deletedExpired, err := DeleteExpiredIQCheckResults(IQCheckRetentionCutoff(now), 10)
	require.NoError(t, err)
	assert.Equal(t, int64(2), deletedExpired)

	var remaining int64
	require.NoError(t, db.Model(&IQCheckResult{}).Count(&remaining).Error)
	assert.Equal(t, int64(3), remaining)

	// Single row delete.
	deletedOne, err := DeleteIQCheckResult(recentSuccessB.ID)
	require.NoError(t, err)
	assert.True(t, deletedOne)

	deletedMissing, err := DeleteIQCheckResult(recentSuccessB.ID)
	require.NoError(t, err)
	assert.False(t, deletedMissing)
}

func TestIQCheckModelDatabaseCompatibility(t *testing.T) {
	t.Run("sqlite", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:iq_check_matrix_sqlite?mode=memory&cache=shared"), &gorm.Config{})
		require.NoError(t, err)
		runIQCheckDBMatrixSuite(t, db, common.DatabaseTypeSQLite)
	})

	if dsn := os.Getenv("IQ_CHECK_TEST_MYSQL_DSN"); dsn != "" {
		t.Run("mysql", func(t *testing.T) {
			db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
			require.NoError(t, err)
			runIQCheckDBMatrixSuite(t, db, common.DatabaseTypeMySQL)
		})
	}

	if dsn := os.Getenv("IQ_CHECK_TEST_PG_DSN"); dsn != "" {
		t.Run("postgres", func(t *testing.T) {
			db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
			require.NoError(t, err)
			runIQCheckDBMatrixSuite(t, db, common.DatabaseTypePostgreSQL)
		})
	}
}
