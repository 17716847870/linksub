package model

import (
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func setupChannelStatusTest(t *testing.T) {
	t.Helper()
	truncateTables(t)
	require.NoError(t, DB.Exec("DELETE FROM abilities").Error)
	require.NoError(t, DB.Exec("DELETE FROM channels").Error)

	memoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = memoryCacheEnabled
	})
}

func TestUpdateChannelStatusPersistsMultiKeyState(t *testing.T) {
	setupChannelStatusTest(t)

	channel := Channel{
		Name:   "multi-key-status",
		Key:    "key-a\nkey-b",
		Status: common.ChannelStatusEnabled,
		ChannelInfo: ChannelInfo{
			IsMultiKey:           true,
			MultiKeySize:         2,
			MultiKeyMode:         constant.MultiKeyModePolling,
			MultiKeyPollingIndex: 1,
		},
	}
	require.NoError(t, DB.Create(&channel).Error)

	changed := UpdateChannelStatus(channel.Id, "key-a", common.ChannelStatusAutoDisabled, "provider rejected key")
	require.True(t, changed)

	var stored Channel
	require.NoError(t, DB.First(&stored, channel.Id).Error)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Equal(t, common.ChannelStatusAutoDisabled, stored.ChannelInfo.MultiKeyStatusList[0])
	assert.Equal(t, "provider rejected key", stored.ChannelInfo.MultiKeyDisabledReason[0])
	assert.NotZero(t, stored.ChannelInfo.MultiKeyDisabledTime[0])
	assert.Equal(t, 1, stored.ChannelInfo.MultiKeyPollingIndex)
}

func TestSaveStatusStateFromSingleKeySnapshotPreservesUnownedColumns(t *testing.T) {
	setupChannelStatusTest(t)

	channel := Channel{
		Name:        "single-key-status",
		Key:         "original-key",
		Status:      common.ChannelStatusEnabled,
		Models:      "original-model",
		Group:       "default",
		UsedQuota:   100,
		ChannelInfo: ChannelInfo{},
	}
	require.NoError(t, DB.Create(&channel).Error)

	stale, err := GetChannelById(channel.Id, true)
	require.NoError(t, err)

	concurrentChannelInfo := ChannelInfo{
		IsMultiKey:           true,
		MultiKeySize:         2,
		MultiKeyMode:         constant.MultiKeyModePolling,
		MultiKeyPollingIndex: 1,
	}
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", channel.Id).Updates(map[string]any{
		"key":          "rotated-key",
		"used_quota":   gorm.Expr("used_quota + ?", 250),
		"models":       "concurrent-model",
		"channel_info": concurrentChannelInfo,
	}).Error)

	stale.Status = common.ChannelStatusManuallyDisabled
	stale.SetOtherInfo(map[string]any{
		"status_reason": "manual operation",
		"status_time":   int64(1234),
	})
	require.NoError(t, stale.saveStatusState())

	var stored Channel
	require.NoError(t, DB.First(&stored, channel.Id).Error)
	assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
	assert.Equal(t, "rotated-key", stored.Key)
	assert.Equal(t, int64(350), stored.UsedQuota)
	assert.Equal(t, "concurrent-model", stored.Models)
	assert.Equal(t, concurrentChannelInfo, stored.ChannelInfo)

	otherInfo := stored.GetOtherInfo()
	assert.Equal(t, "manual operation", otherInfo["status_reason"])
	assert.Equal(t, float64(1234), otherInfo["status_time"])
}

func TestAutoDisableKeepsManualDisable(t *testing.T) {
	for _, cacheEnabled := range []bool{false, true} {
		for _, tc := range []struct {
			name          string
			multiKey      bool
			initialStatus int
			wantChanged   bool
			wantStatus    int
		}{
			{name: "single key manual disable is kept", initialStatus: common.ChannelStatusManuallyDisabled, wantStatus: common.ChannelStatusManuallyDisabled},
			{name: "multi key manual disable is kept", multiKey: true, initialStatus: common.ChannelStatusManuallyDisabled, wantStatus: common.ChannelStatusManuallyDisabled},
			{name: "single key enabled is auto disabled", initialStatus: common.ChannelStatusEnabled, wantChanged: true, wantStatus: common.ChannelStatusAutoDisabled},
			{name: "multi key enabled is auto disabled", multiKey: true, initialStatus: common.ChannelStatusEnabled, wantChanged: true, wantStatus: common.ChannelStatusAutoDisabled},
		} {
			t.Run(fmt.Sprintf("cache=%t/%s", cacheEnabled, tc.name), func(t *testing.T) {
				setupChannelStatusTest(t)
				common.MemoryCacheEnabled = cacheEnabled

				channel := Channel{Name: t.Name(), Key: "key-a", Status: tc.initialStatus, Models: "test-model", Group: "default"}
				usingKey := "key-a"
				if tc.multiKey {
					// key-b already failed, so a failure on key-a disables every key.
					channel.Key = "key-a\nkey-b"
					channel.ChannelInfo = ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{1: common.ChannelStatusAutoDisabled}}
				}
				channel.SetOtherInfo(map[string]any{"status_reason": "manual operation", "status_time": int64(1234)})
				require.NoError(t, channel.Insert())
				InitChannelCache()

				changed := UpdateChannelStatus(channel.Id, usingKey, common.ChannelStatusAutoDisabled, "provider rejected key")
				assert.Equal(t, tc.wantChanged, changed)

				stored, err := GetChannelById(channel.Id, true)
				require.NoError(t, err)
				assert.Equal(t, tc.wantStatus, stored.Status)
				if !tc.wantChanged {
					assert.Equal(t, "manual operation", stored.GetOtherInfo()["status_reason"])
					assert.Equal(t, float64(1234), stored.GetOtherInfo()["status_time"])
					assert.Equal(t, channel.ChannelInfo.MultiKeyStatusList, stored.ChannelInfo.MultiKeyStatusList)
				}
				var abilities []Ability
				require.NoError(t, DB.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
				require.NotEmpty(t, abilities)
				for _, ability := range abilities {
					assert.False(t, ability.Enabled)
				}
				if cacheEnabled {
					cached, err := CacheGetChannel(channel.Id)
					require.NoError(t, err)
					assert.Equal(t, tc.wantStatus, cached.Status)
					assert.Equal(t, stored.ChannelInfo.MultiKeyStatusList, cached.ChannelInfo.MultiKeyStatusList)
				}
			})
		}
	}
}

func TestGetChannelsUsedQuotaByRangeDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				if os.Getenv("TEST_MYSQL_DSN") == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(os.Getenv("TEST_MYSQL_DSN"))
			case "postgres":
				if os.Getenv("TEST_POSTGRES_DSN") == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(os.Getenv("TEST_POSTGRES_DSN"))
			}

			db, err := gorm.Open(driver, &gorm.Config{
				NamingStrategy: schema.NamingStrategy{TablePrefix: "ch_today_quota_test_"},
			})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				sqlDB.SetMaxOpenConns(1)
			}

			oldDB, oldLog := DB, LOG_DB
			oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB, LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&Log{}))
				DB, LOG_DB = oldDB, oldLog
				common.SetDatabaseTypes(oldMainType, oldLogType)
				initCol()
				require.NoError(t, sqlDB.Close())
			})

			var version string
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("%s database version: %s", dialect, version)

			require.NoError(t, db.AutoMigrate(&Log{}))

			loc := time.FixedZone("UTC+8", 8*3600)
			todayStart := time.Date(2026, 12, 5, 0, 0, 0, 0, loc).Unix()
			tomorrowStart := todayStart + 86400

			rows := []Log{
				// Channel 10: two consumes + one refund today -> 500000 + 250000 - 100000 = 650000
				{UserId: 1, ChannelId: 10, Type: LogTypeConsume, Quota: 500000, CreatedAt: todayStart},
				{UserId: 2, ChannelId: 10, Type: LogTypeConsume, Quota: 250000, CreatedAt: todayStart + 3600},
				{UserId: 1, ChannelId: 10, Type: LogTypeRefund, Quota: 100000, CreatedAt: todayStart + 7200},
				// Channel 10: error & topup logs today (excluded), yesterday & tomorrow consumes (excluded)
				{UserId: 1, ChannelId: 10, Type: LogTypeError, Quota: 999999, CreatedAt: todayStart + 100},
				{UserId: 1, ChannelId: 10, Type: LogTypeTopup, Quota: 888888, CreatedAt: todayStart + 200},
				{UserId: 1, ChannelId: 10, Type: LogTypeConsume, Quota: 777777, CreatedAt: todayStart - 1},
				{UserId: 1, ChannelId: 10, Type: LogTypeConsume, Quota: 666666, CreatedAt: tomorrowStart},
				// Channel 20: refund exceeds consume today (e.g. yesterday's async task refunded) -> clamped to 0 (omitted)
				{UserId: 1, ChannelId: 20, Type: LogTypeConsume, Quota: 100000, CreatedAt: todayStart + 60},
				{UserId: 1, ChannelId: 20, Type: LogTypeRefund, Quota: 300000, CreatedAt: todayStart + 120},
				// Channel 0: excluded
				{UserId: 1, ChannelId: 0, Type: LogTypeConsume, Quota: 400000, CreatedAt: todayStart + 60},
			}
			require.NoError(t, db.Create(&rows).Error)

			got, err := GetChannelsUsedQuotaByRange(todayStart, tomorrowStart)
			require.NoError(t, err)
			assert.Equal(t, map[int]int64{10: 650000}, got)
		})
	}
}

func TestChannelUpstreamUsageColumnsDatabaseMatrix(t *testing.T) {
	type legacyChannel struct {
		Id                 int    `gorm:"primaryKey"`
		Type               int    `gorm:"default:0"`
		Key                string `gorm:"not null"`
		Status             int    `gorm:"default:1"`
		Name               string `gorm:"index"`
		Balance            float64
		BalanceUpdatedTime int64       `gorm:"bigint"`
		UsedQuota          int64       `gorm:"bigint;default:0"`
		Group              string      `gorm:"type:varchar(64);default:'default'"`
		ChannelInfo        ChannelInfo `gorm:"type:json"`
	}

	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				if os.Getenv("TEST_MYSQL_DSN") == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(os.Getenv("TEST_MYSQL_DSN"))
			case "postgres":
				if os.Getenv("TEST_POSTGRES_DSN") == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(os.Getenv("TEST_POSTGRES_DSN"))
			}

			db, err := gorm.Open(driver, &gorm.Config{
				NamingStrategy: schema.NamingStrategy{TablePrefix: "ch_upstream_usage_test_"},
			})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				sqlDB.SetMaxOpenConns(1)
			}

			oldDB := DB
			oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB = db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&Channel{}))
				DB = oldDB
				common.SetDatabaseTypes(oldMainType, oldLogType)
				initCol()
				require.NoError(t, sqlDB.Close())
			})

			// 1. Upgrade path: create legacy channels table without upstream usage columns, insert data,
			// then AutoMigrate twice to verify idempotency and data preservation.
			require.NoError(t, db.Table("ch_upstream_usage_test_channels").AutoMigrate(&legacyChannel{}))
			legacyRow := legacyChannel{
				Type:      59,
				Key:       "sk-legacy",
				Status:    common.ChannelStatusEnabled,
				Name:      "legacy-sub2api",
				Balance:   12.5,
				UsedQuota: 500000,
				Group:     "default",
			}
			require.NoError(t, db.Table("ch_upstream_usage_test_channels").Create(&legacyRow).Error)

			require.NoError(t, db.AutoMigrate(&Channel{}))
			require.NoError(t, db.AutoMigrate(&Channel{}))

			var upgraded Channel
			require.NoError(t, db.First(&upgraded, legacyRow.Id).Error)
			assert.InDelta(t, 12.5, upgraded.Balance, 1e-9)
			assert.Equal(t, int64(500000), upgraded.UsedQuota)
			assert.Nil(t, upgraded.UpstreamUsed)
			assert.Nil(t, upgraded.UpstreamTodayUsed)
			assert.Zero(t, upgraded.UpstreamUsedUpdatedTime)

			// 2. Explicit zero upstream spend persists as non-nil 0.0 (distinct from NULL).
			zero := 0.0
			upgraded.UpdateBalanceWithUsage(10.25, &zero, &zero)
			var afterZero Channel
			require.NoError(t, db.First(&afterZero, upgraded.Id).Error)
			assert.InDelta(t, 10.25, afterZero.Balance, 1e-9)
			require.NotNil(t, afterZero.UpstreamUsed)
			require.NotNil(t, afterZero.UpstreamTodayUsed)
			assert.InDelta(t, 0.0, *afterZero.UpstreamUsed, 1e-9)
			assert.InDelta(t, 0.0, *afterZero.UpstreamTodayUsed, 1e-9)
			assert.Greater(t, afterZero.UpstreamUsedUpdatedTime, int64(0))

			// 3. Non-zero upstream spend updates cleanly.
			used := 42.75
			todayUsed := 6.5
			afterZero.UpdateBalanceWithUsage(8.5, &used, &todayUsed)
			var afterUsage Channel
			require.NoError(t, db.First(&afterUsage, upgraded.Id).Error)
			assert.InDelta(t, 8.5, afterUsage.Balance, 1e-9)
			require.NotNil(t, afterUsage.UpstreamUsed)
			require.NotNil(t, afterUsage.UpstreamTodayUsed)
			assert.InDelta(t, 42.75, *afterUsage.UpstreamUsed, 1e-9)
			assert.InDelta(t, 6.5, *afterUsage.UpstreamTodayUsed, 1e-9)

			// 4. Usage-only update preserves Balance.
			used2 := 50.25
			todayUsed2 := 9.75
			afterUsage.UpdateUpstreamUsage(&used2, &todayUsed2)
			var afterUsageOnly Channel
			require.NoError(t, db.First(&afterUsageOnly, upgraded.Id).Error)
			assert.InDelta(t, 8.5, afterUsageOnly.Balance, 1e-9)
			require.NotNil(t, afterUsageOnly.UpstreamUsed)
			require.NotNil(t, afterUsageOnly.UpstreamTodayUsed)
			assert.InDelta(t, 50.25, *afterUsageOnly.UpstreamUsed, 1e-9)
			assert.InDelta(t, 9.75, *afterUsageOnly.UpstreamTodayUsed, 1e-9)

			// 5. Fresh database creation + idempotent double AutoMigrate (separate table prefix
			// so PostgreSQL prepared-statement plan cache does not see a dropped/recreated table).
			freshDB, err := gorm.Open(driver, &gorm.Config{
				NamingStrategy: schema.NamingStrategy{TablePrefix: "ch_upstream_usage_fresh_"},
			})
			require.NoError(t, err)
			freshSQLDB, err := freshDB.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				freshSQLDB.SetMaxOpenConns(1)
			}
			t.Cleanup(func() {
				require.NoError(t, freshDB.Migrator().DropTable(&Channel{}))
				require.NoError(t, freshSQLDB.Close())
			})
			require.NoError(t, freshDB.AutoMigrate(&Channel{}))
			require.NoError(t, freshDB.AutoMigrate(&Channel{}))
			freshUsed := 18.5
			freshToday := 3.25
			freshChannel := Channel{
				Type:                    59,
				Key:                     "sk-fresh",
				Status:                  common.ChannelStatusEnabled,
				Name:                    "fresh-sub2api",
				Balance:                 100,
				UpstreamUsed:            &freshUsed,
				UpstreamTodayUsed:       &freshToday,
				UpstreamUsedUpdatedTime: 1700000000,
				Group:                   "default",
			}
			require.NoError(t, freshDB.Create(&freshChannel).Error)
			var loadedFresh Channel
			require.NoError(t, freshDB.First(&loadedFresh, freshChannel.Id).Error)
			require.NotNil(t, loadedFresh.UpstreamUsed)
			require.NotNil(t, loadedFresh.UpstreamTodayUsed)
			assert.InDelta(t, 18.5, *loadedFresh.UpstreamUsed, 1e-9)
			assert.InDelta(t, 3.25, *loadedFresh.UpstreamTodayUsed, 1e-9)
			assert.Equal(t, int64(1700000000), loadedFresh.UpstreamUsedUpdatedTime)
		})
	}
}
