package model

import (
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestAdminOperationsDashboardDatabaseMatrix(t *testing.T) {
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
				NamingStrategy: schema.NamingStrategy{TablePrefix: "admin_ops_test_"},
			})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				sqlDB.SetMaxOpenConns(1)
			}

			oldDB, oldLog := DB, LOG_DB
			oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			oldQuotaPerUnit := common.QuotaPerUnit
			oldUSDRate := operation_setting.USDExchangeRate
			oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
			DB, LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			common.QuotaPerUnit = 500000
			operation_setting.USDExchangeRate = 1.0
			operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(
					&ReferralRebate{}, &UserSubscription{}, &SubscriptionOrder{},
					&Redemption{}, &TopUp{}, &Channel{}, &AuditLog{}, &Log{}, &User{},
				))
				DB, LOG_DB = oldDB, oldLog
				common.SetDatabaseTypes(oldMainType, oldLogType)
				common.QuotaPerUnit = oldQuotaPerUnit
				operation_setting.USDExchangeRate = oldUSDRate
				operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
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

			require.NoError(t, db.AutoMigrate(
				&User{}, &TopUp{}, &SubscriptionOrder{}, &UserSubscription{},
				&Redemption{}, &Channel{}, &ReferralRebate{}, &AuditLog{}, &Log{},
			))

			// Anchor at 2026-12-04 15:00:00 UTC+8 (tzOffset = +480).
			// Today in UTC+8: [2026-12-04 00:00:00 +08, 2026-12-05 00:00:00 +08)
			// = [2026-12-03 16:00:00 UTC, 2026-12-04 16:00:00 UTC).
			loc := time.FixedZone("UTC+8", 8*3600)
			now := time.Date(2026, 12, 4, 15, 0, 0, 0, loc)
			todayEarly := time.Date(2026, 12, 4, 0, 30, 0, 0, loc).Unix() // 2026-12-03 16:30 UTC (still today in UTC+8!)
			todayNoon := time.Date(2026, 12, 4, 12, 0, 0, 0, loc).Unix()
			todayLate := time.Date(2026, 12, 4, 14, 0, 0, 0, loc).Unix()
			yesterdayNoon := time.Date(2026, 12, 3, 12, 0, 0, 0, loc).Unix()
			fiveDaysAgo := time.Date(2026, 11, 29, 10, 0, 0, 0, loc).Unix()
			twentyDaysAgo := time.Date(2026, 11, 14, 10, 0, 0, 0, loc).Unix()

			// Users: 2 registered today (1 soft-deleted excluded), 1 yesterday, 3 20 days ago (1 disabled)
			alice := User{Username: "alice", Password: "pw", AffCode: "OPS1", Status: common.UserStatusEnabled, Quota: 500000, UsedQuota: 120000, CreatedAt: todayEarly, LastLoginAt: todayNoon}
			bob := User{Username: "bob", Password: "pw", AffCode: "OPS2", Status: common.UserStatusEnabled, Quota: 300000, UsedQuota: 80000, CreatedAt: yesterdayNoon, LastLoginAt: todayEarly}
			carol := User{Username: "carol", Password: "pw", AffCode: "OPS3", Status: common.UserStatusDisabled, Quota: -5000, UsedQuota: 40000, CreatedAt: twentyDaysAgo, LastLoginAt: yesterdayNoon}
			dave := User{Username: "dave", Password: "pw", AffCode: "OPS5", Status: common.UserStatusEnabled, Quota: 0, UsedQuota: 0, CreatedAt: twentyDaysAgo, LastLoginAt: yesterdayNoon}
			eve := User{Username: "eve", Password: "pw", AffCode: "OPS6", Status: common.UserStatusEnabled, Quota: 0, UsedQuota: 0, CreatedAt: twentyDaysAgo, LastLoginAt: yesterdayNoon}
			deletedUser := User{Username: "deleted-user", Password: "pw", AffCode: "OPS4", Status: common.UserStatusEnabled, Quota: 999999, UsedQuota: 999999, CreatedAt: todayNoon}
			require.NoError(t, db.Create(&alice).Error)
			require.NoError(t, db.Create(&bob).Error)
			require.NoError(t, db.Create(&carol).Error)
			require.NoError(t, db.Create(&dave).Error)
			require.NoError(t, db.Create(&eve).Error)
			require.NoError(t, db.Create(&deletedUser).Error)
			require.NoError(t, db.Delete(&deletedUser).Error)

			// Channels: 2 enabled, 1 disabled
			require.NoError(t, db.Create(&Channel{Name: "ch-1", Key: "k1", Status: common.ChannelStatusEnabled}).Error)
			require.NoError(t, db.Create(&Channel{Name: "ch-2", Key: "k2", Status: common.ChannelStatusEnabled}).Error)
			require.NoError(t, db.Create(&Channel{Name: "ch-3", Key: "k3", Status: common.ChannelStatusManuallyDisabled}).Error)

			// Active & expired subscriptions
			require.NoError(t, db.Create(&UserSubscription{UserId: alice.Id, PlanId: 1, Status: "active", StartTime: yesterdayNoon, EndTime: now.Unix() + 86400}).Error)
			require.NoError(t, db.Create(&UserSubscription{UserId: bob.Id, PlanId: 1, Status: "active", StartTime: twentyDaysAgo, EndTime: yesterdayNoon}).Error)

			// Top-ups:
			// - alice today (complete_time set): money=50, amount=10
			// - bob today (complete_time=0 legacy fallback to create_time): money=25.5, amount=5
			// - bob today pending (MUST be excluded)
			// - carol yesterday: money=100, amount=20
			require.NoError(t, db.Create(&TopUp{UserId: alice.Id, Amount: 10, Money: 50.0, TradeNo: "t-today-1", PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay, CreateTime: yesterdayNoon, CompleteTime: todayEarly, Status: common.TopUpStatusSuccess}).Error)
			require.NoError(t, db.Create(&TopUp{UserId: bob.Id, Amount: 5, Money: 25.5, TradeNo: "t-today-2", PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe, CreateTime: todayNoon, CompleteTime: 0, Status: common.TopUpStatusSuccess}).Error)
			require.NoError(t, db.Create(&TopUp{UserId: bob.Id, Amount: 99, Money: 999.0, TradeNo: "t-today-pending", PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay, CreateTime: todayNoon, CompleteTime: 0, Status: common.TopUpStatusPending}).Error)
			require.NoError(t, db.Create(&TopUp{UserId: carol.Id, Amount: 20, Money: 100.0, TradeNo: "t-yest-1", PaymentMethod: "wxpay", PaymentProvider: PaymentProviderEpay, CreateTime: yesterdayNoon, CompleteTime: yesterdayNoon, Status: common.TopUpStatusSuccess}).Error)

			// Subscription orders:
			// - alice today external stripe: money=19.9 (same user as top-up -> deduplicated in paying users)
			// - bob today balance payment: money=30.0 (MUST be excluded to avoid double-counting!)
			require.NoError(t, db.Create(&SubscriptionOrder{UserId: alice.Id, PlanId: 1, Money: 19.9, TradeNo: "sub-today-1", PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe, CreateTime: todayNoon, CompleteTime: todayNoon, Status: common.TopUpStatusSuccess}).Error)
			require.NoError(t, db.Create(&SubscriptionOrder{UserId: bob.Id, PlanId: 1, Money: 30.0, TradeNo: "sub-today-bal", PaymentMethod: PaymentMethodBalance, PaymentProvider: PaymentProviderBalance, CreateTime: todayNoon, CompleteTime: todayNoon, Status: common.TopUpStatusSuccess}).Error)

			// Redemptions:
			// - alice used today: 50,000 quota (0.10) — deduplicated with alice top-up
			// - dave used today: 10,000,000 quota (20.00) — makes dave a paying user
			// - carol soft-deleted used today: 5,000,000 quota (10.00) — MUST remain counted after cleanup!
			// - unused enabled today (excluded)
			// - soft-deleted unused today (excluded)
			require.NoError(t, db.Create(&Redemption{UserId: 1, Key: "00000000000000000000000000000101", Name: "gift-1", Quota: 50000, Status: common.RedemptionCodeStatusUsed, CreatedTime: yesterdayNoon, RedeemedTime: todayNoon, UsedUserId: alice.Id}).Error)
			require.NoError(t, db.Create(&Redemption{UserId: 1, Key: "00000000000000000000000000000103", Name: "card-20", Quota: 10000000, Status: common.RedemptionCodeStatusUsed, CreatedTime: yesterdayNoon, RedeemedTime: todayNoon + 10, UsedUserId: dave.Id}).Error)
			require.NoError(t, db.Create(&Redemption{UserId: 1, Key: "00000000000000000000000000000102", Name: "gift-2", Quota: 90000, Status: common.RedemptionCodeStatusEnabled, CreatedTime: todayNoon, RedeemedTime: 0}).Error)
			deletedUsedRed := Redemption{UserId: 1, Key: "00000000000000000000000000000104", Name: "deleted-used-card", Quota: 5000000, Status: common.RedemptionCodeStatusUsed, CreatedTime: yesterdayNoon, RedeemedTime: todayNoon + 5, UsedUserId: carol.Id}
			require.NoError(t, db.Create(&deletedUsedRed).Error)
			require.NoError(t, db.Delete(&deletedUsedRed).Error)
			deletedUnusedRed := Redemption{UserId: 1, Key: "00000000000000000000000000000105", Name: "deleted-unused-card", Quota: 9000000, Status: common.RedemptionCodeStatusEnabled, CreatedTime: yesterdayNoon, RedeemedTime: todayNoon, UsedUserId: eve.Id}
			require.NoError(t, db.Create(&deletedUnusedRed).Error)
			require.NoError(t, db.Delete(&deletedUnusedRed).Error)

			// Admin manual quota adjustments in audit_logs:
			// - today add for bob: +15,000,000 (+30.00)
			// - today subtract for eve: -2,500,000 (-5.00) -> net today admin adjust = +12,500,000 (+25.00); eve NOT a paying user
			// - today failed add for eve (success=false -> MUST be excluded)
			// - yesterday override for dave: 1,000,000 -> 6,000,000 (+5,000,000 / +10.00) -> adds dave to yesterday paying users
			// - yesterday no-op override (delta=0 -> skipped)
			require.NoError(t, db.Create(&AuditLog{
				EventId: "evt-add-bob", UserId: 1, Username: "root", ActorRole: common.RoleRootUser,
				CreatedAt: todayLate, Category: AuditCategoryOperation, Action: adminQuotaActionAdd, Success: true,
				Other: AuditOther{Op: &AuditOperation{Action: adminQuotaActionAdd, Params: AuditFields{
					"target_user_id": bob.Id, "target_username": "bob", "from": int64(300000), "to": int64(15300000), "quota": int64(15000000),
				}}},
			}).Error)
			require.NoError(t, db.Create(&AuditLog{
				EventId: "evt-sub-eve", UserId: 1, Username: "root", ActorRole: common.RoleRootUser,
				CreatedAt: todayLate - 10, Category: AuditCategoryOperation, Action: adminQuotaActionSubtract, Success: true,
				Other: AuditOther{Op: &AuditOperation{Action: adminQuotaActionSubtract, Params: AuditFields{
					"target_user_id": eve.Id, "target_username": "eve", "from": int64(5000000), "to": int64(2500000), "quota": int64(2500000),
				}}},
			}).Error)
			require.NoError(t, db.Create(&AuditLog{
				EventId: "evt-fail-eve", UserId: 1, Username: "root", ActorRole: common.RoleRootUser,
				CreatedAt: todayLate, Category: AuditCategoryOperation, Action: adminQuotaActionAdd, Success: false,
				Other: AuditOther{Op: &AuditOperation{Action: adminQuotaActionAdd, Params: AuditFields{
					"target_user_id": eve.Id, "target_username": "eve", "from": int64(0), "to": int64(999999999), "quota": int64(999999999),
				}}},
			}).Error)
			require.NoError(t, db.Create(&AuditLog{
				EventId: "evt-override-dave", UserId: 1, Username: "root", ActorRole: common.RoleRootUser,
				CreatedAt: yesterdayNoon + 10, Category: AuditCategoryOperation, Action: adminQuotaActionOverride, Success: true,
				Other: AuditOther{Op: &AuditOperation{Action: adminQuotaActionOverride, Params: AuditFields{
					"target_user_id": dave.Id, "target_username": "", "from": int64(1000000), "to": int64(6000000),
				}}},
			}).Error)
			require.NoError(t, db.Create(&AuditLog{
				EventId: "evt-override-noop", UserId: 1, Username: "root", ActorRole: common.RoleRootUser,
				CreatedAt: yesterdayNoon + 20, Category: AuditCategoryOperation, Action: adminQuotaActionOverride, Success: true,
				Other: AuditOther{Op: &AuditOperation{Action: adminQuotaActionOverride, Params: AuditFields{
					"target_user_id": eve.Id, "target_username": "eve", "from": int64(1000000), "to": int64(1000000),
				}}},
			}).Error)

			// Referral rebates: 1 today, 1 five days ago
			topUpID1 := 1
			topUpID2 := 2
			require.NoError(t, db.Create(&ReferralRebate{TopUpId: &topUpID1, Source: "topup", InviterId: bob.Id, InviteeId: alice.Id, CreditedQuota: 100000, Rate: 5, Quota: 5000, CreatedAt: todayNoon}).Error)
			require.NoError(t, db.Create(&ReferralRebate{TopUpId: &topUpID2, Source: "topup", InviterId: bob.Id, InviteeId: carol.Id, CreditedQuota: 200000, Rate: 5, Quota: 10000, CreatedAt: fiveDaysAgo}).Error)

			// Logs:
			// - Today: alice x2 consume (quota 3000 + 2000, tokens 100+50 + 200+100), bob x1 consume with empty username (enrichment test, quota 1500, tokens 60+40), system user_id=0 consume (not counted in active users), 1 error log
			// - Yesterday: carol x1 consume (quota 4000)
			// - 5 days ago: carol x1 consume (quota 1000) -> WAU includes alice, bob, carol = 3
			// - 20 days ago: carol x1 consume (quota 2000)
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "alice", Type: LogTypeConsume, ModelName: "claude-sonnet-4-5", Quota: 3000, PromptTokens: 100, CompletionTokens: 50, CreatedAt: todayEarly}).Error)
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "alice", Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 2000, PromptTokens: 200, CompletionTokens: 100, CreatedAt: todayNoon}).Error)
			require.NoError(t, db.Create(&Log{UserId: bob.Id, Username: "", Type: LogTypeConsume, ModelName: "claude-sonnet-4-5", Quota: 1500, PromptTokens: 60, CompletionTokens: 40, CreatedAt: todayNoon}).Error)
			require.NoError(t, db.Create(&Log{UserId: 0, Username: "", Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 100, PromptTokens: 10, CompletionTokens: 5, CreatedAt: todayNoon}).Error)
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "alice", Type: LogTypeError, ModelName: "claude-sonnet-4-5", Quota: 0, CreatedAt: todayNoon}).Error)
			require.NoError(t, db.Create(&Log{UserId: carol.Id, Username: "carol", Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 4000, PromptTokens: 300, CompletionTokens: 100, CreatedAt: yesterdayNoon}).Error)
			require.NoError(t, db.Create(&Log{UserId: carol.Id, Username: "carol", Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 1000, PromptTokens: 50, CompletionTokens: 50, CreatedAt: fiveDaysAgo}).Error)
			require.NoError(t, db.Create(&Log{UserId: carol.Id, Username: "carol", Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 2000, PromptTokens: 80, CompletionTokens: 20, CreatedAt: twentyDaysAgo}).Error)

			dash, err := GetAdminOperationsDashboard(now, 7, 480)
			require.NoError(t, err)
			require.NotNil(t, dash)

			assert.Equal(t, 7, dash.Days)
			assert.Equal(t, 480, dash.TzOffsetMinutes)
			assert.Equal(t, time.Date(2026, 12, 4, 0, 0, 0, 0, loc).Unix(), dash.TodayStart)

			// Today stats (75.5 top-up + 19.9 sub + 30.1 redemption [incl. soft-deleted used] + 25.0 net admin adjust = 150.5)
			assert.Equal(t, int64(2), dash.Today.ActiveUsers, "alice and bob; user_id=0 excluded")
			assert.Equal(t, int64(2), dash.Today.LoginUsers, "alice and bob logged in today")
			assert.Equal(t, int64(1), dash.Today.NewUsers, "only alice; deleted-user excluded")
			assert.InDelta(t, 75.5, dash.Today.TopUpMoney, 1e-6)
			assert.Equal(t, int64(15), dash.Today.TopUpCreditUSD)
			assert.Equal(t, int64(2), dash.Today.TopUpOrders)
			assert.InDelta(t, 19.9, dash.Today.SubscriptionMoney, 1e-6)
			assert.Equal(t, int64(1), dash.Today.SubscriptionOrders)
			assert.Equal(t, int64(15050000), dash.Today.RedemptionQuota)
			assert.Equal(t, int64(3), dash.Today.RedemptionCount)
			assert.InDelta(t, 30.1, dash.Today.RedemptionMoney, 1e-6)
			assert.Equal(t, int64(12500000), dash.Today.AdminAdjustQuota)
			assert.Equal(t, int64(2), dash.Today.AdminAdjustCount)
			assert.InDelta(t, 25.0, dash.Today.AdminAdjustMoney, 1e-6)
			assert.InDelta(t, 150.5, dash.Today.TotalRevenueMoney, 1e-6)
			assert.Equal(t, int64(4), dash.Today.PayingUsers, "alice, bob, carol (soft-deleted used redemption), dave; eve negative-only excluded")
			assert.Equal(t, int64(6600), dash.Today.ConsumeQuota)
			assert.Equal(t, int64(4), dash.Today.RequestCount)
			assert.Equal(t, int64(1), dash.Today.ErrorCount)
			assert.Equal(t, int64(565), dash.Today.TotalTokens)
			assert.Equal(t, int64(5000), dash.Today.ReferralRebateQuota)

			// Yesterday stats (100.0 top-up + 10.0 admin override = 110.0)
			assert.Equal(t, int64(1), dash.Yesterday.ActiveUsers)
			assert.Equal(t, int64(1), dash.Yesterday.NewUsers)
			assert.Equal(t, int64(5000000), dash.Yesterday.AdminAdjustQuota)
			assert.Equal(t, int64(1), dash.Yesterday.AdminAdjustCount)
			assert.InDelta(t, 10.0, dash.Yesterday.AdminAdjustMoney, 1e-6)
			assert.InDelta(t, 110.0, dash.Yesterday.TotalRevenueMoney, 1e-6)
			assert.Equal(t, int64(2), dash.Yesterday.PayingUsers, "carol top-up + dave override")
			assert.Equal(t, int64(4000), dash.Yesterday.ConsumeQuota)

			// 7-day and 30-day windows
			assert.Equal(t, int64(3), dash.Last7Days.ActiveUsers)
			assert.Equal(t, int64(2), dash.Last7Days.NewUsers)
			assert.InDelta(t, 260.5, dash.Last7Days.TotalRevenueMoney, 1e-6)
			assert.Equal(t, int64(15050000), dash.Last7Days.RedemptionQuota)
			assert.InDelta(t, 30.1, dash.Last7Days.RedemptionMoney, 1e-6)
			assert.Equal(t, int64(17500000), dash.Last7Days.AdminAdjustQuota)
			assert.InDelta(t, 35.0, dash.Last7Days.AdminAdjustMoney, 1e-6)
			assert.Equal(t, int64(4), dash.Last7Days.PayingUsers)
			assert.Equal(t, int64(11600), dash.Last7Days.ConsumeQuota)
			assert.Equal(t, int64(5), dash.Last30Days.NewUsers)
			assert.Equal(t, int64(13600), dash.Last30Days.ConsumeQuota)

			// Platform snapshot
			assert.Equal(t, int64(5), dash.Platform.TotalUsers)
			assert.Equal(t, int64(4), dash.Platform.EnabledUsers)
			assert.Equal(t, int64(4), dash.Platform.TotalPayingUsers)
			assert.Equal(t, int64(800000), dash.Platform.TotalRemainingQuota, "negative balance clamped to 0")
			assert.Equal(t, int64(240000), dash.Platform.TotalConsumedQuota)

			// Admin, root, and disabled accounts with positive balances must be excluded from TotalRemainingQuota;
			// inactive users outside 7d / 14d windows must be excluded from Active7dRemainingQuota / Active14dRemainingQuota.
			require.NoError(t, db.Create(&User{Username: "ops-admin", Password: "pw", AffCode: "OPA1", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Quota: 400000, CreatedAt: twentyDaysAgo}).Error)
			require.NoError(t, db.Create(&User{Username: "ops-root", Password: "pw", AffCode: "OPR1", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Quota: 700000, CreatedAt: twentyDaysAgo}).Error)
			require.NoError(t, db.Create(&User{Username: "ops-disabled-pos", Password: "pw", AffCode: "OPD1", Role: common.RoleCommonUser, Status: common.UserStatusDisabled, Quota: 200000, CreatedAt: twentyDaysAgo}).Error)
			frank := User{Username: "frank-10d", Password: "pw", AffCode: "OPF1", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Quota: 100000, CreatedAt: twentyDaysAgo}
			grace := User{Username: "grace-20d", Password: "pw", AffCode: "OPG1", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Quota: 50000, CreatedAt: twentyDaysAgo}
			require.NoError(t, db.Create(&frank).Error)
			require.NoError(t, db.Create(&grace).Error)
			tenDaysAgo := time.Date(2026, 11, 24, 10, 0, 0, 0, loc).Unix()
			require.NoError(t, db.Create(&Log{UserId: frank.Id, Username: frank.Username, Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 1000, CreatedAt: tenDaysAgo}).Error)
			require.NoError(t, db.Create(&Log{UserId: grace.Id, Username: grace.Username, Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 1000, CreatedAt: twentyDaysAgo}).Error)
			dashAfterExcluded, err := GetAdminOperationsDashboard(now, 7, 480)
			require.NoError(t, err)
			assert.Equal(t, int64(950000), dashAfterExcluded.Platform.TotalRemainingQuota, "admin, root, and disabled positive balances excluded")
			assert.Equal(t, int64(900000), dashAfterExcluded.Platform.Active14dRemainingQuota, "20d inactive excluded from 14d active balance")
			assert.Equal(t, int64(800000), dashAfterExcluded.Platform.Active7dRemainingQuota, "10d and 20d inactive excluded from 7d active balance")
			assert.Equal(t, int64(15050000), dash.Platform.AllTimeRedemptionQuota)
			assert.InDelta(t, 30.1, dash.Platform.AllTimeRedemptionMoney, 1e-6)
			assert.Equal(t, int64(17500000), dash.Platform.AllTimeAdminAdjustQuota)
			assert.InDelta(t, 35.0, dash.Platform.AllTimeAdminAdjustMoney, 1e-6)
			assert.InDelta(t, 260.5, dash.Platform.AllTimeRevenueMoney, 1e-6)
			assert.Equal(t, int64(10), dash.Platform.AllTimeTopUpOrders, "3 top-ups + 1 sub + 3 redemptions + 3 admin adjustments")
			assert.Equal(t, int64(1), dash.Platform.ActiveSubscriptions)
			assert.Equal(t, int64(2), dash.Platform.EnabledChannels)
			assert.Equal(t, int64(3), dash.Platform.TotalChannels)
			assert.Equal(t, int64(15000), dash.Platform.TotalReferralRebateQuota)

			// Daily trend: strictly 7 entries ending 2026-12-04
			require.Len(t, dash.DailyTrend, 7)
			assert.Equal(t, "2026-11-28", dash.DailyTrend[0].Date)
			assert.Equal(t, "2026-12-04", dash.DailyTrend[6].Date)
			assert.Equal(t, int64(2), dash.DailyTrend[6].ActiveUsers)
			assert.Equal(t, int64(1), dash.DailyTrend[6].NewUsers)
			assert.InDelta(t, 30.1, dash.DailyTrend[6].RedemptionMoney, 1e-6)
			assert.Equal(t, int64(3), dash.DailyTrend[6].RedemptionCount)
			assert.Equal(t, int64(12500000), dash.DailyTrend[6].AdminAdjustQuota)
			assert.InDelta(t, 25.0, dash.DailyTrend[6].AdminAdjustMoney, 1e-6)
			assert.Equal(t, int64(2), dash.DailyTrend[6].AdminAdjustCount)
			assert.InDelta(t, 150.5, dash.DailyTrend[6].TotalRevenueMoney, 1e-6)
			assert.Equal(t, int64(8), dash.DailyTrend[6].OrderCount)
			assert.Equal(t, int64(6600), dash.DailyTrend[6].ConsumeQuota)
			assert.Equal(t, int64(1), dash.DailyTrend[6].ErrorCount)
			assert.Equal(t, int64(15050000), dash.DailyTrend[6].RedemptionQuota)
			assert.Equal(t, "2026-12-03", dash.DailyTrend[5].Date)
			assert.InDelta(t, 10.0, dash.DailyTrend[5].AdminAdjustMoney, 1e-6)
			assert.InDelta(t, 110.0, dash.DailyTrend[5].TotalRevenueMoney, 1e-6)
			assert.Equal(t, int64(2), dash.DailyTrend[5].OrderCount)

			// Top users today (bob's missing username enriched from users table)
			require.Len(t, dash.TopUsersToday, 2)
			assert.Equal(t, alice.Id, dash.TopUsersToday[0].UserId)
			assert.Equal(t, "alice", dash.TopUsersToday[0].Username)
			assert.Equal(t, int64(5000), dash.TopUsersToday[0].ConsumeQuota)
			assert.Equal(t, bob.Id, dash.TopUsersToday[1].UserId)
			assert.Equal(t, "bob", dash.TopUsersToday[1].Username)
			assert.Equal(t, int64(1500), dash.TopUsersToday[1].ConsumeQuota)

			// Top models today
			require.Len(t, dash.TopModelsToday, 2)
			assert.Equal(t, "claude-sonnet-4-5", dash.TopModelsToday[0].ModelName)
			assert.Equal(t, int64(4500), dash.TopModelsToday[0].ConsumeQuota)
			assert.Equal(t, int64(2), dash.TopModelsToday[0].ActiveUsers)
			assert.Equal(t, "gpt-4.1", dash.TopModelsToday[1].ModelName)
			assert.Equal(t, int64(2100), dash.TopModelsToday[1].ConsumeQuota)

			// Payment breakdown (6 channels sorted descending by TotalMoney)
			require.Len(t, dash.PaymentBreakdown, 6)
			assert.Equal(t, "wxpay", dash.PaymentBreakdown[0].PaymentMethod)
			assert.InDelta(t, 100.0, dash.PaymentBreakdown[0].TotalMoney, 1e-6)
			assert.Equal(t, "alipay", dash.PaymentBreakdown[1].PaymentMethod)
			assert.InDelta(t, 50.0, dash.PaymentBreakdown[1].TotalMoney, 1e-6)
			assert.Equal(t, "admin_adjust", dash.PaymentBreakdown[2].Source)
			assert.Equal(t, int64(3), dash.PaymentBreakdown[2].OrderCount)
			assert.InDelta(t, 35.0, dash.PaymentBreakdown[2].TotalMoney, 1e-6)
			assert.Equal(t, "redemption", dash.PaymentBreakdown[3].Source)
			assert.Equal(t, int64(3), dash.PaymentBreakdown[3].OrderCount)
			assert.InDelta(t, 30.1, dash.PaymentBreakdown[3].TotalMoney, 1e-6)
			assert.Equal(t, "stripe", dash.PaymentBreakdown[4].PaymentMethod)
			assert.Equal(t, "subscription", dash.PaymentBreakdown[5].Source)

			// Recent top-ups include online orders, redemptions (incl. soft-deleted used), and admin adjustments (newest first)
			require.Len(t, dash.RecentTopUps, 10)
			assert.Equal(t, "admin_adjust", dash.RecentTopUps[0].Source)
			assert.Equal(t, adminQuotaActionAdd, dash.RecentTopUps[0].PaymentMethod)
			assert.Equal(t, "bob", dash.RecentTopUps[0].Username)
			assert.Equal(t, int64(15000000), dash.RecentTopUps[0].Quota)
			assert.InDelta(t, 30.0, dash.RecentTopUps[0].Money, 1e-6)

			assert.Equal(t, "admin_adjust", dash.RecentTopUps[1].Source)
			assert.Equal(t, adminQuotaActionSubtract, dash.RecentTopUps[1].PaymentMethod)
			assert.Equal(t, "eve", dash.RecentTopUps[1].Username)
			assert.Equal(t, int64(-2500000), dash.RecentTopUps[1].Quota)
			assert.InDelta(t, -5.0, dash.RecentTopUps[1].Money, 1e-6)

			assert.Equal(t, "redemption", dash.RecentTopUps[2].Source)
			assert.Equal(t, "dave", dash.RecentTopUps[2].Username)
			assert.Equal(t, int64(10000000), dash.RecentTopUps[2].Quota)
			assert.InDelta(t, 20.0, dash.RecentTopUps[2].Money, 1e-6)

			assert.Equal(t, "redemption", dash.RecentTopUps[3].Source)
			assert.Equal(t, "carol", dash.RecentTopUps[3].Username)
			assert.Equal(t, int64(5000000), dash.RecentTopUps[3].Quota)
			assert.InDelta(t, 10.0, dash.RecentTopUps[3].Money, 1e-6)

			// Yesterday override had empty target_username in audit log -> enriched from users table
			assert.Equal(t, "admin_adjust", dash.RecentTopUps[8].Source)
			assert.Equal(t, adminQuotaActionOverride, dash.RecentTopUps[8].PaymentMethod)
			assert.Equal(t, "dave", dash.RecentTopUps[8].Username)
			assert.Equal(t, int64(5000000), dash.RecentTopUps[8].Quota)
			assert.InDelta(t, 10.0, dash.RecentTopUps[8].Money, 1e-6)
		})
	}
}

func TestAdminOperationsDashboardSupportsSeparateLogDatabase(t *testing.T) {
	mainDB, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	logDB, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)

	mainSQL, err := mainDB.DB()
	require.NoError(t, err)
	mainSQL.SetMaxOpenConns(1)
	logSQL, err := logDB.DB()
	require.NoError(t, err)
	logSQL.SetMaxOpenConns(1)

	oldDB, oldLog := DB, LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	oldQuotaPerUnit := common.QuotaPerUnit
	oldUSDRate := operation_setting.USDExchangeRate
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	DB, LOG_DB = mainDB, logDB
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.QuotaPerUnit = 500000
	operation_setting.USDExchangeRate = 7.0
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
	initCol()
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLog
		common.SetDatabaseTypes(oldMainType, oldLogType)
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.USDExchangeRate = oldUSDRate
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
		initCol()
		require.NoError(t, mainSQL.Close())
		require.NoError(t, logSQL.Close())
	})

	require.NoError(t, mainDB.AutoMigrate(
		&User{}, &TopUp{}, &SubscriptionOrder{}, &UserSubscription{},
		&Redemption{}, &Channel{}, &ReferralRebate{},
	))
	require.NoError(t, logDB.AutoMigrate(&Log{}, &AuditLog{}))

	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	u := User{Username: "split-user", Password: "pw", AffCode: "SPLIT1", Status: common.UserStatusEnabled, CreatedAt: now.Unix()}
	require.NoError(t, mainDB.Create(&u).Error)
	require.NoError(t, logDB.Create(&Log{
		UserId: u.Id, Username: "", Type: LogTypeConsume, ModelName: "split-model",
		Quota: 4200, PromptTokens: 30, CompletionTokens: 20, CreatedAt: now.Unix(),
	}).Error)
	require.NoError(t, logDB.Create(&AuditLog{
		EventId: "evt-split-add", UserId: 1, Username: "root", ActorRole: common.RoleRootUser,
		CreatedAt: now.Unix(), Category: AuditCategoryOperation, Action: adminQuotaActionAdd, Success: true,
		Other: AuditOther{Op: &AuditOperation{Action: adminQuotaActionAdd, Params: AuditFields{
			"target_user_id": u.Id, "from": int64(0), "to": int64(500000), "quota": int64(500000),
		}}},
	}).Error)

	dash, err := GetAdminOperationsDashboard(now, 7, 0)
	require.NoError(t, err)
	assert.Equal(t, int64(1), dash.Today.ActiveUsers)
	assert.Equal(t, int64(4200), dash.Today.ConsumeQuota)
	assert.Equal(t, int64(500000), dash.Today.AdminAdjustQuota)
	assert.InDelta(t, 7.0, dash.Today.AdminAdjustMoney, 1e-6, "500,000 quota at CNY rate 7 = 7.00")
	assert.InDelta(t, 7.0, dash.Today.TotalRevenueMoney, 1e-6)
	assert.Equal(t, int64(1), dash.Today.PayingUsers)
	require.Len(t, dash.TopUsersToday, 1)
	assert.Equal(t, "split-user", dash.TopUsersToday[0].Username)
	require.Len(t, dash.RecentTopUps, 1)
	assert.Equal(t, "split-user", dash.RecentTopUps[0].Username)
	assert.Equal(t, "admin_adjust", dash.RecentTopUps[0].Source)
	assert.InDelta(t, 7.0, dash.RecentTopUps[0].Money, 1e-6)
}

func TestAdminOperationsDashboardUsesQuotaDataForHistoricalRanges(t *testing.T) {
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
				NamingStrategy: schema.NamingStrategy{TablePrefix: "admin_ops_qd_test_"},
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
				require.NoError(t, db.Migrator().DropTable(
					&QuotaData{}, &ReferralRebate{}, &UserSubscription{}, &SubscriptionOrder{},
					&Redemption{}, &TopUp{}, &Channel{}, &Log{}, &User{},
				))
				DB, LOG_DB = oldDB, oldLog
				common.SetDatabaseTypes(oldMainType, oldLogType)
				initCol()
				require.NoError(t, sqlDB.Close())
			})

			require.NoError(t, db.AutoMigrate(
				&User{}, &TopUp{}, &SubscriptionOrder{}, &UserSubscription{},
				&Redemption{}, &Channel{}, &ReferralRebate{}, &Log{}, &QuotaData{},
			))

			loc := time.FixedZone("UTC+8", 8*3600)
			now := time.Date(2026, 12, 4, 15, 0, 0, 0, loc)
			todayNoon := time.Date(2026, 12, 4, 12, 0, 0, 0, loc).Unix()
			yesterdayHour := time.Date(2026, 12, 3, 14, 0, 0, 0, loc).Unix()
			fiveDaysAgoHour := time.Date(2026, 11, 29, 10, 0, 0, 0, loc).Unix()
			twentyDaysAgoHour := time.Date(2026, 11, 14, 10, 0, 0, 0, loc).Unix()

			alice := User{Username: "qd-alice", Password: "pw", AffCode: "QD1", Status: common.UserStatusEnabled, CreatedAt: todayNoon}
			bob := User{Username: "qd-bob", Password: "pw", AffCode: "QD2", Status: common.UserStatusEnabled, CreatedAt: yesterdayHour}
			carol := User{Username: "qd-carol", Password: "pw", AffCode: "QD3", Status: common.UserStatusEnabled, CreatedAt: twentyDaysAgoHour}
			require.NoError(t, db.Create(&alice).Error)
			require.NoError(t, db.Create(&bob).Error)
			require.NoError(t, db.Create(&carol).Error)

			// Seed ONLY live today logs; historical days are served solely from quota_data
			// (no historical Log rows exist, proving historical queries hit quota_data!).
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "qd-alice", Type: LogTypeConsume, ModelName: "gpt-4.1", Quota: 5000, PromptTokens: 100, CompletionTokens: 50, CreatedAt: todayNoon}).Error)
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "qd-alice", Type: LogTypeError, ModelName: "gpt-4.1", CreatedAt: todayNoon}).Error)

			require.NoError(t, db.Create(&QuotaData{UserID: bob.Id, Username: "qd-bob", ModelName: "gpt-4.1", CreatedAt: yesterdayHour, Quota: 3000, Count: 4, TokenUsed: 400}).Error)
			require.NoError(t, db.Create(&QuotaData{UserID: alice.Id, Username: "qd-alice", ModelName: "gpt-4.1", CreatedAt: fiveDaysAgoHour, Quota: 2000, Count: 2, TokenUsed: 200}).Error)
			require.NoError(t, db.Create(&QuotaData{UserID: carol.Id, Username: "qd-carol", ModelName: "gpt-4.1", CreatedAt: twentyDaysAgoHour, Quota: 7000, Count: 6, TokenUsed: 700}).Error)

			dash, err := GetAdminOperationsDashboard(now, 7, 480)
			require.NoError(t, err)

			// Today comes live from logs
			assert.Equal(t, int64(5000), dash.Today.ConsumeQuota)
			assert.Equal(t, int64(1), dash.Today.RequestCount)
			assert.Equal(t, int64(1), dash.Today.ActiveUsers)
			assert.Equal(t, int64(1), dash.Today.ErrorCount)

			// Yesterday comes from quota_data
			assert.Equal(t, int64(3000), dash.Yesterday.ConsumeQuota)
			assert.Equal(t, int64(4), dash.Yesterday.RequestCount)
			assert.Equal(t, int64(400), dash.Yesterday.TotalTokens)
			assert.Equal(t, int64(1), dash.Yesterday.ActiveUsers)

			// 7d = today (alice: 5000, 1) + yesterday (bob: 3000, 4) + 5d ago (alice: 2000, 2) -> WAU = 2 (alice deduplicated!)
			assert.Equal(t, int64(10000), dash.Last7Days.ConsumeQuota)
			assert.Equal(t, int64(7), dash.Last7Days.RequestCount)
			assert.Equal(t, int64(2), dash.Last7Days.ActiveUsers)

			// 30d = 7d + 20d ago (carol: 7000, 6) -> MAU = 3
			assert.Equal(t, int64(17000), dash.Last30Days.ConsumeQuota)
			assert.Equal(t, int64(13), dash.Last30Days.RequestCount)
			assert.Equal(t, int64(3), dash.Last30Days.ActiveUsers)

			// Daily trend merges quota_data historical buckets with live today stats
			require.Len(t, dash.DailyTrend, 7)
			assert.Equal(t, int64(2000), dash.DailyTrend[1].ConsumeQuota) // 2026-11-29
			assert.Equal(t, int64(3000), dash.DailyTrend[5].ConsumeQuota) // 2026-12-03
			assert.Equal(t, int64(5000), dash.DailyTrend[6].ConsumeQuota) // 2026-12-04
			assert.Equal(t, int64(1), dash.DailyTrend[6].ErrorCount)
		})
	}
}

func TestAdminOperationsDashboardUsesQuotaDataForTodayWithPendingCache(t *testing.T) {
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
				NamingStrategy: schema.NamingStrategy{TablePrefix: "admin_ops_today_qd_"},
			})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				sqlDB.SetMaxOpenConns(1)
			}

			oldDB, oldLog := DB, LOG_DB
			oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			oldExportEnabled := common.DataExportEnabled
			CacheQuotaDataLock.Lock()
			oldCache := CacheQuotaData
			CacheQuotaData = make(map[string]*QuotaData)
			CacheQuotaDataLock.Unlock()

			DB, LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			common.DataExportEnabled = true
			initCol()
			t.Cleanup(func() {
				CacheQuotaDataLock.Lock()
				CacheQuotaData = oldCache
				CacheQuotaDataLock.Unlock()
				common.DataExportEnabled = oldExportEnabled
				require.NoError(t, db.Migrator().DropTable(
					&QuotaData{}, &ReferralRebate{}, &UserSubscription{}, &SubscriptionOrder{},
					&Redemption{}, &TopUp{}, &Channel{}, &Log{}, &User{},
				))
				DB, LOG_DB = oldDB, oldLog
				common.SetDatabaseTypes(oldMainType, oldLogType)
				initCol()
				require.NoError(t, sqlDB.Close())
			})

			require.NoError(t, db.AutoMigrate(
				&User{}, &TopUp{}, &SubscriptionOrder{}, &UserSubscription{},
				&Redemption{}, &Channel{}, &ReferralRebate{}, &Log{}, &QuotaData{},
			))

			loc := time.FixedZone("UTC+8", 8*3600)
			now := time.Date(2026, 12, 4, 15, 0, 0, 0, loc)
			todayHour := time.Date(2026, 12, 4, 12, 0, 0, 0, loc).Unix()
			yesterdayHour := time.Date(2026, 12, 3, 14, 0, 0, 0, loc).Unix()

			alice := User{Username: "tq-alice", Password: "pw", AffCode: "TQ1", Status: common.UserStatusEnabled, CreatedAt: todayHour}
			bob := User{Username: "tq-bob", Password: "pw", AffCode: "TQ2", Status: common.UserStatusEnabled, CreatedAt: yesterdayHour}
			require.NoError(t, db.Create(&alice).Error)
			require.NoError(t, db.Create(&bob).Error)

			// Seed today's quota_data rows (NO consume logs for today) plus one error log.
			require.NoError(t, db.Create(&QuotaData{UserID: alice.Id, Username: "", ModelName: "gpt-4.1", CreatedAt: todayHour, Quota: 4000, Count: 2, TokenUsed: 200}).Error)
			require.NoError(t, db.Create(&QuotaData{UserID: bob.Id, Username: "tq-bob", ModelName: "gpt-4.1", CreatedAt: todayHour, Quota: 1000, Count: 1, TokenUsed: 80}).Error)
			require.NoError(t, db.Create(&QuotaData{UserID: 0, Username: "", ModelName: "", CreatedAt: todayHour, Quota: 500, Count: 1, TokenUsed: 20}).Error)
			require.NoError(t, db.Create(&QuotaData{UserID: bob.Id, Username: "tq-bob", ModelName: "claude-sonnet-4-5", CreatedAt: yesterdayHour, Quota: 3000, Count: 3, TokenUsed: 300}).Error)
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "tq-alice", Type: LogTypeError, ModelName: "gpt-4.1", CreatedAt: todayHour}).Error)

			// Add unflushed in-memory CacheQuotaData for today (alice on claude-sonnet-4-5)
			// and one out-of-range entry from yesterday (must not be added to today).
			LogQuotaData(QuotaDataLogParams{UserID: alice.Id, Username: "tq-alice", ModelName: "claude-sonnet-4-5", Quota: 2500, CreatedAt: todayHour + 10, TokenUsed: 150})
			LogQuotaData(QuotaDataLogParams{UserID: bob.Id, Username: "tq-bob", ModelName: "old-model", Quota: 99999, CreatedAt: yesterdayHour, TokenUsed: 999})

			dash, err := GetAdminOperationsDashboard(now, 7, 480)
			require.NoError(t, err)

			// Totals include flushed quota_data + user_id=0 row + pending today cache (excludes yesterday cache).
			assert.Equal(t, int64(8000), dash.Today.ConsumeQuota)
			assert.Equal(t, int64(5), dash.Today.RequestCount)
			assert.Equal(t, int64(450), dash.Today.TotalTokens)
			assert.Equal(t, int64(2), dash.Today.ActiveUsers, "alice deduplicated across DB and pending cache; user_id=0 excluded")
			assert.Equal(t, int64(1), dash.Today.ErrorCount)

			// TopUsersToday merges DB and pending cache, sorted by ConsumeQuota desc.
			require.Len(t, dash.TopUsersToday, 2)
			assert.Equal(t, alice.Id, dash.TopUsersToday[0].UserId)
			assert.Equal(t, "tq-alice", dash.TopUsersToday[0].Username)
			assert.Equal(t, int64(6500), dash.TopUsersToday[0].ConsumeQuota)
			assert.Equal(t, int64(3), dash.TopUsersToday[0].RequestCount)
			assert.Equal(t, bob.Id, dash.TopUsersToday[1].UserId)
			assert.Equal(t, int64(1000), dash.TopUsersToday[1].ConsumeQuota)

			// TopModelsToday merges DB and pending cache, excludes empty model_name, counts distinct positive users.
			require.Len(t, dash.TopModelsToday, 2)
			assert.Equal(t, "gpt-4.1", dash.TopModelsToday[0].ModelName)
			assert.Equal(t, int64(5000), dash.TopModelsToday[0].ConsumeQuota)
			assert.Equal(t, int64(2), dash.TopModelsToday[0].ActiveUsers)
			assert.Equal(t, "claude-sonnet-4-5", dash.TopModelsToday[1].ModelName)
			assert.Equal(t, int64(2500), dash.TopModelsToday[1].ConsumeQuota)
			assert.Equal(t, int64(1), dash.TopModelsToday[1].ActiveUsers)

			// 7d deduplicates alice and bob across yesterday quota_data + today quota_data + pending cache.
			assert.Equal(t, int64(11000), dash.Last7Days.ConsumeQuota)
			assert.Equal(t, int64(8), dash.Last7Days.RequestCount)
			assert.Equal(t, int64(2), dash.Last7Days.ActiveUsers)

			// DailyTrend today matches merged today stats.
			require.Len(t, dash.DailyTrend, 7)
			assert.Equal(t, int64(8000), dash.DailyTrend[6].ConsumeQuota)
			assert.Equal(t, int64(5), dash.DailyTrend[6].RequestCount)

			// When DataExportEnabled is disabled, today falls back to logs instead of stale quota_data.
			common.DataExportEnabled = false
			require.NoError(t, db.Create(&Log{UserId: alice.Id, Username: "tq-alice", Type: LogTypeConsume, ModelName: "live-model", Quota: 777, PromptTokens: 10, CompletionTokens: 5, CreatedAt: todayHour}).Error)
			fallbackDash, err := GetAdminOperationsDashboard(now, 7, 480)
			require.NoError(t, err)
			assert.Equal(t, int64(777), fallbackDash.Today.ConsumeQuota)
			assert.Equal(t, int64(1), fallbackDash.Today.RequestCount)
		})
	}
}
