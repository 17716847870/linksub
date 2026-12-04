package model

import (
	"fmt"
	"os"
	"sync"
	"testing"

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

func TestReferralRebateDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		for _, mode := range []string{"fresh", "upgrade"} {
			t.Run(dialect+"/"+mode, func(t *testing.T) {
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
				db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "referral_test_"}})
				require.NoError(t, err)
				sqlDB, err := db.DB()
				require.NoError(t, err)
				if dialect == "sqlite" {
					sqlDB.SetMaxOpenConns(1)
				}
				oldDB, oldLog, oldType := DB, LOG_DB, common.MainDatabaseType()
				oldRedis, oldQuota, oldOptions := common.RedisEnabled, common.QuotaPerUnit, common.OptionMap
				oldPayment := *operation_setting.GetPaymentSetting()
				DB, LOG_DB = db, db
				common.SetMainDatabaseType(common.DatabaseType(dialect))
				common.RedisEnabled, common.QuotaPerUnit = false, 100
				common.OptionMap = map[string]string{"ReferralRebatePercent": "5"}
				operation_setting.GetPaymentSetting().ComplianceConfirmed = true
				operation_setting.GetPaymentSetting().ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
				initCol()
				t.Cleanup(func() {
					require.NoError(t, db.Migrator().DropTable(&ReferralRebate{}, &ReferralRebateTransfer{}, &ReferralRebateAccount{}, &TopUp{}, &User{}, &Option{}, &Log{}, &Redemption{}))
					DB, LOG_DB = oldDB, oldLog
					common.SetMainDatabaseType(oldType)
					common.RedisEnabled, common.QuotaPerUnit, common.OptionMap = oldRedis, oldQuota, oldOptions
					*operation_setting.GetPaymentSetting() = oldPayment
					initCol()
					require.NoError(t, sqlDB.Close())
				})
				var version string
				query := "SELECT version()"
				if dialect == "sqlite" {
					query = "SELECT sqlite_version()"
				}
				require.NoError(t, db.Raw(query).Scan(&version).Error)
				t.Logf("%s database version: %s", mode, version)
				// User and TopUp definitions are unchanged from released v1.0.0-rc.49.
				require.NoError(t, db.AutoMigrate(&User{}, &TopUp{}, &Option{}, &Log{}, &Redemption{}))
				if dialect != "sqlite" {
					// Production's existing quota migration widens user wallet columns.
					require.NoError(t, db.Migrator().AlterColumn(&referralWalletSchema{}, "Quota"))
				}
				if mode == "fresh" {
					require.NoError(t, migrateReferralRebateSources(db))
					require.NoError(t, db.AutoMigrate(&ReferralRebateAccount{}, &ReferralRebate{}, &ReferralRebateTransfer{}))
				}
				inviter := User{Username: "inviter", Password: "hash", AffCode: "INV", Quota: 1000, AffQuota: 11, AffHistoryQuota: 22, Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&inviter).Error)
				invitee := User{Username: "invitee", Password: "hash", AffCode: "NEW", InviterId: inviter.Id, Email: "private@example.com", Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&invitee).Error)
				stranger := User{Username: "stranger", Password: "hash", AffCode: "STR", Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&stranger).Error)
				historical := TopUp{UserId: invitee.Id, Amount: 100, Money: 100, TradeNo: "historical", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusSuccess}
				require.NoError(t, db.Create(&historical).Error)
				if mode == "upgrade" {
					require.NoError(t, db.AutoMigrate(&referralRebateV1{}))
					require.NoError(t, db.Create(&referralRebateV1{TopUpId: historical.Id, InviterId: inviter.Id, InviteeId: invitee.Id, CreditedQuota: 340, Rate: 5, Quota: 17}).Error)
				}
				for range 2 {
					require.NoError(t, migrateReferralRebateSources(db))
					require.NoError(t, db.AutoMigrate(&ReferralRebateAccount{}, &ReferralRebate{}, &ReferralRebateTransfer{}))
				}
				if mode == "upgrade" {
					var legacy ReferralRebate
					require.NoError(t, db.Where("top_up_id = ?", historical.Id).First(&legacy).Error)
					require.NotNil(t, legacy.TopUpId)
					assert.Equal(t, historical.Id, *legacy.TopUpId)
					assert.Equal(t, "topup", legacy.Source)
					assert.Equal(t, 17, legacy.Quota)
					assert.Nil(t, legacy.RedemptionId)
					duplicate := legacy
					duplicate.Id = 0
					require.Error(t, db.Create(&duplicate).Error)
					require.NoError(t, db.Delete(&legacy).Error)
				}
				require.True(t, db.Migrator().HasIndex(&ReferralRebate{}, "TopUpId"))
				require.True(t, db.Migrator().HasIndex(&TopUp{}, "TradeNo"))
				overview, err := GetReferralOverview(inviter.Id, 0, 10)
				require.NoError(t, err)
				assert.Equal(t, int64(1), overview.InvitedCount)
				assert.Zero(t, overview.TotalQuota)
				require.Len(t, overview.Items, 1)
				assert.Equal(t, "***@example.com", overview.Items[0].Email)
				assert.Equal(t, invitee.CreatedAt, overview.Items[0].CreatedAt)

				t.Run("registration and OAuth completion do not grant fixed invitation rewards", func(t *testing.T) {
					oldInviterReward, oldInviteeReward := common.QuotaForInviter, common.QuotaForInvitee
					common.QuotaForInviter, common.QuotaForInvitee = 999, 777
					t.Cleanup(func() { common.QuotaForInviter, common.QuotaForInvitee = oldInviterReward, oldInviteeReward })
					invitee.FinishInsert(inviter.Id)
					invitee.FinalizeOAuthUserCreation(inviter.Id)
					var savedInvitee, savedInviter User
					require.NoError(t, db.First(&savedInvitee, invitee.Id).Error)
					require.NoError(t, db.First(&savedInviter, inviter.Id).Error)
					assert.Zero(t, savedInvitee.Quota)
					assert.Equal(t, inviter.Id, savedInvitee.InviterId)
					assert.Equal(t, 11, savedInviter.AffQuota)
					assert.Equal(t, 22, savedInviter.AffHistoryQuota)
					assert.Equal(t, 1000, savedInviter.Quota)
				})

				for _, provider := range []string{PaymentProviderEpay, PaymentProviderStripe, PaymentProviderCreem, PaymentProviderWaffo, PaymentProviderWaffoPancake, "manual"} {
					t.Run(provider, func(t *testing.T) {
						order := TopUp{UserId: invitee.Id, Amount: 100, Money: 100, TradeNo: provider, PaymentProvider: provider, PaymentMethod: provider, Status: common.TopUpStatusPending}
						if provider == PaymentProviderCreem {
							order.Amount = 10000
						}
						if provider == "manual" {
							order.PaymentProvider = PaymentProviderEpay
						}
						require.NoError(t, order.Insert())
						complete := func() error {
							switch provider {
							case PaymentProviderEpay:
								_, err := RechargeEpay(order.TradeNo, "alipay", "")
								return err
							case PaymentProviderStripe:
								return Recharge(order.TradeNo, "customer", "")
							case PaymentProviderCreem:
								return RechargeCreem(order.TradeNo, "", "", "")
							case PaymentProviderWaffo:
								return RechargeWaffo(order.TradeNo, "")
							case PaymentProviderWaffoPancake:
								return RechargeWaffoPancake(order.TradeNo)
							default:
								return ManualCompleteTopUp(order.TradeNo, "")
							}
						}
						require.NoError(t, complete())
						_ = complete() // Providers differ in their duplicate response; none may credit again.
						var entries []ReferralRebate
						require.NoError(t, db.Where("top_up_id = ?", order.Id).Find(&entries).Error)
						require.Len(t, entries, 1)
						assert.Equal(t, 500, entries[0].Quota)
						assert.Equal(t, 10000, entries[0].CreditedQuota)
						assert.Equal(t, 5, entries[0].Rate)
					})
				}
				overview, err = GetReferralOverview(inviter.Id, 0, 10)
				require.NoError(t, err)
				assert.Equal(t, 3000, overview.AvailableQuota)
				var paidUser User
				require.NoError(t, db.First(&paidUser, invitee.Id).Error)
				assert.Equal(t, 60000, paidUser.Quota)
				operation_setting.GetPaymentSetting().ComplianceConfirmed = false
				require.Error(t, TransferReferralRebate(inviter.Id, 3000))
				operation_setting.GetPaymentSetting().ComplianceConfirmed = true
				assert.Equal(t, 3000, overview.Items[0].RebateQuota)
				other, err := GetReferralOverview(stranger.Id, 0, 10)
				require.NoError(t, err)
				assert.Empty(t, other.Items)
				assert.Zero(t, other.AvailableQuota)
				require.Error(t, TransferReferralRebate(stranger.Id, 3000))
				require.Error(t, TransferReferralRebate(inviter.Id, -1))
				require.Error(t, TransferReferralRebate(inviter.Id, 2999))
				require.NoError(t, TransferReferralRebate(inviter.Id, 3000))
				require.Error(t, TransferReferralRebate(inviter.Id, 3000))
				var after User
				require.NoError(t, db.First(&after, inviter.Id).Error)
				assert.Equal(t, 4000, after.Quota)
				assert.Equal(t, 11, after.AffQuota)
				assert.Equal(t, 22, after.AffHistoryQuota)
				overview, err = GetReferralOverview(inviter.Id, 0, 10)
				require.NoError(t, err)
				assert.Zero(t, overview.AvailableQuota)
				assert.Equal(t, 3000, overview.TotalQuota)
				var transfers int64
				require.NoError(t, db.Model(&ReferralRebateTransfer{}).Count(&transfers).Error)
				assert.Equal(t, int64(1), transfers)

				t.Run("concurrent callbacks credit once", func(t *testing.T) {
					order := TopUp{UserId: invitee.Id, Amount: 100, Money: 100, TradeNo: "concurrent", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
					require.NoError(t, order.Insert())
					start := make(chan struct{})
					results := make(chan error, 2)
					var wg sync.WaitGroup
					for range 2 {
						wg.Go(func() { <-start; _, err := RechargeEpay(order.TradeNo, "", ""); results <- err })
					}
					close(start)
					wg.Wait()
					close(results)
					for err := range results {
						require.NoError(t, err)
					}
					var count int64
					require.NoError(t, db.Model(&ReferralRebate{}).Where("top_up_id = ?", order.Id).Count(&count).Error)
					assert.Equal(t, int64(1), count)
				})
				t.Run("wallet overflow rolls transfer back", func(t *testing.T) {
					require.NoError(t, db.Model(&User{}).Where("id = ?", inviter.Id).Update("quota", common.MaxWalletQuota).Error)
					require.Error(t, TransferReferralRebate(inviter.Id, 500))
					var account ReferralRebateAccount
					require.NoError(t, db.First(&account, inviter.Id).Error)
					assert.Equal(t, 500, account.Quota)
					require.NoError(t, db.Model(&User{}).Where("id = ?", inviter.Id).Update("quota", 4000).Error)
				})
				t.Run("rebate ceiling rolls paid order back", func(t *testing.T) {
					require.NoError(t, db.Model(&ReferralRebateAccount{}).Where("user_id = ?", inviter.Id).Update("total_quota", common.MaxWalletQuota).Error)
					order := TopUp{UserId: invitee.Id, Amount: 1, Money: 1, TradeNo: "overflow", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
					require.NoError(t, order.Insert())
					var before User
					require.NoError(t, db.First(&before, invitee.Id).Error)
					_, err := RechargeEpay(order.TradeNo, "", "")
					require.Error(t, err)
					require.NoError(t, db.First(&order, order.Id).Error)
					assert.Equal(t, common.TopUpStatusPending, order.Status)
					var after User
					require.NoError(t, db.First(&after, invitee.Id).Error)
					assert.Equal(t, before.Quota, after.Quota)
					require.NoError(t, db.Model(&ReferralRebateAccount{}).Where("user_id = ?", inviter.Id).Update("total_quota", 3500).Error)
				})
				for _, scenario := range []string{"disabled", "no compliance", "no inviter", "self", "deleted inviter", "disabled inviter", "unpaid", "sub-unit"} {
					t.Run(scenario+" does not accrue", func(t *testing.T) {
						oldInviter := invitee.InviterId
						switch scenario {
						case "disabled":
							require.NoError(t, UpdateOption("ReferralRebatePercent", "0"))
						case "no compliance":
							operation_setting.GetPaymentSetting().ComplianceConfirmed = false
						case "no inviter":
							require.NoError(t, db.Model(&invitee).Update("inviter_id", 0).Error)
						case "self":
							require.NoError(t, db.Model(&invitee).Update("inviter_id", invitee.Id).Error)
						case "deleted inviter":
							require.NoError(t, db.Delete(&User{}, inviter.Id).Error)
						case "disabled inviter":
							require.NoError(t, db.Model(&User{}).Where("id = ?", inviter.Id).Update("status", common.UserStatusDisabled).Error)
						}
						order := TopUp{UserId: invitee.Id, Amount: 1, Money: 1, TradeNo: scenario, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
						if scenario == "unpaid" {
							order.Money = 0
						}
						if scenario == "sub-unit" {
							common.QuotaPerUnit = 1
						}
						require.NoError(t, order.Insert())
						_, err := RechargeEpay(order.TradeNo, "", "")
						require.NoError(t, err)
						var count int64
						require.NoError(t, db.Model(&ReferralRebate{}).Where("top_up_id = ?", order.Id).Count(&count).Error)
						assert.Zero(t, count)
						require.NoError(t, UpdateOption("ReferralRebatePercent", "5"))
						operation_setting.GetPaymentSetting().ComplianceConfirmed = true
						require.NoError(t, db.Model(&invitee).Update("inviter_id", oldInviter).Error)
						require.NoError(t, db.Unscoped().Model(&User{}).Where("id = ?", inviter.Id).Updates(map[string]any{"deleted_at": nil, "status": common.UserStatusEnabled}).Error)
						common.QuotaPerUnit = 100
					})
				}
				t.Run("rate validation and snapshot", func(t *testing.T) {
					for _, value := range []string{"-1", "101", "5.5", "NaN", "invalid"} {
						assert.Error(t, UpdateOption("ReferralRebatePercent", value), value)
					}
					assert.Equal(t, 5, ReferralRebateRate())
					require.NoError(t, UpdateOption("ReferralRebatePercent", "10"))
					order := TopUp{UserId: invitee.Id, Amount: 10, Money: 10, TradeNo: "rate-change", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
					require.NoError(t, order.Insert())
					_, err := RechargeEpay(order.TradeNo, "", "")
					require.NoError(t, err)
					var rebate ReferralRebate
					require.NoError(t, db.Where("top_up_id = ?", order.Id).First(&rebate).Error)
					assert.Equal(t, 10, rebate.Rate)
					assert.Equal(t, 100, rebate.Quota)
					require.NoError(t, UpdateOption("ReferralRebatePercent", "5"))
				})
				t.Run("unrelated wallet credits never accrue rebates", func(t *testing.T) {
					before, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return creditTopUpQuota(tx, invitee.Id, 1000, nil) }))
					after, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					assert.Equal(t, before.TotalQuota, after.TotalQuota)
				})
				t.Run("concurrent transfers consume a balance once", func(t *testing.T) {
					overview, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					require.Equal(t, 600, overview.AvailableQuota)
					start := make(chan struct{})
					results := make(chan error, 2)
					var wg sync.WaitGroup
					for range 2 {
						wg.Go(func() { <-start; results <- TransferReferralRebate(inviter.Id, 600) })
					}
					close(start)
					wg.Wait()
					close(results)
					successes := 0
					for err := range results {
						if err == nil {
							successes++
						}
					}
					assert.Equal(t, 1, successes)
					var user User
					require.NoError(t, db.First(&user, inviter.Id).Error)
					assert.Equal(t, 4600, user.Quota)
				})

				t.Run("redemption codes accrue once and concurrent attempts cannot double credit", func(t *testing.T) {
					before, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					first := Redemption{Key: "rebate-code-one", Quota: 1000, Status: common.RedemptionCodeStatusEnabled}
					second := Redemption{Key: "rebate-code-two", Quota: 2000, Status: common.RedemptionCodeStatusEnabled}
					require.NoError(t, first.Insert())
					require.NoError(t, second.Insert())
					value, err := Redeem(first.Key, invitee.Id)
					require.NoError(t, err)
					assert.Equal(t, 1000, value)
					_, err = Redeem(first.Key, invitee.Id)
					require.Error(t, err)
					results := make(chan error, 2)
					var wg sync.WaitGroup
					for range 2 {
						wg.Go(func() { _, err := Redeem(second.Key, invitee.Id); results <- err })
					}
					wg.Wait()
					close(results)
					successes := 0
					for err := range results {
						if err == nil {
							successes++
						}
					}
					assert.Equal(t, 1, successes)
					after, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					assert.Equal(t, before.TotalQuota+150, after.TotalQuota)
					assert.Equal(t, before.AvailableQuota+150, after.AvailableQuota)
					var entries []ReferralRebate
					require.NoError(t, db.Where("source = ?", "redemption").Order("id").Find(&entries).Error)
					require.Len(t, entries, 2)
					assert.Nil(t, entries[0].TopUpId)
					require.NotNil(t, entries[0].RedemptionId)
					assert.Equal(t, first.Id, *entries[0].RedemptionId)
					assert.Equal(t, 50, entries[0].Quota)
					assert.Equal(t, 100, entries[1].Quota)
					expired := Redemption{Key: "expired-rebate-code", Quota: 1000, Status: common.RedemptionCodeStatusEnabled, ExpiredTime: 1}
					require.NoError(t, expired.Insert())
					_, err = Redeem(expired.Key, invitee.Id)
					require.Error(t, err)
					_, err = Redeem("missing-code", invitee.Id)
					require.Error(t, err)
					afterFailure, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					assert.Equal(t, after.TotalQuota, afterFailure.TotalQuota)
				})
				t.Run("manual adjustment opt in uses only the positive committed difference", func(t *testing.T) {
					for _, tc := range []struct {
						mode          string
						value         int
						enabled       bool
						after, rebate int
					}{
						{"add", 1000, false, 2000, 0},
						{"add", 1000, true, 2000, 50},
						{"override", 1500, true, 1500, 25},
						{"override", 1500, false, 1500, 0},
						{"override", 500, true, 500, 0},
						{"override", 1000, true, 1000, 0},
						{"subtract", 500, true, 500, 0},
					} {
						require.NoError(t, db.Model(&User{}).Where("id = ?", invitee.Id).Update("quota", 1000).Error)
						before, err := GetReferralOverview(inviter.Id, 0, 10)
						require.NoError(t, err)
						result, err := AdjustUserQuota(invitee.Id, common.RoleRootUser, tc.mode, tc.value, UserQuotaRebateOptions{Enabled: tc.enabled, OperatorID: 9999})
						require.NoError(t, err)
						assert.Equal(t, tc.after, result.After)
						assert.Equal(t, tc.rebate, result.ReferralRebateQuota)
						after, err := GetReferralOverview(inviter.Id, 0, 10)
						require.NoError(t, err)
						assert.Equal(t, before.TotalQuota+tc.rebate, after.TotalQuota)
						if tc.rebate > 0 {
							var entry ReferralRebate
							require.NoError(t, db.Where("source = ?", "admin_adjustment").Order("id DESC").First(&entry).Error)
							assert.Equal(t, tc.after-1000, entry.CreditedQuota)
							assert.Equal(t, 9999, entry.OperatorId)
							assert.Nil(t, entry.TopUpId)
							assert.Nil(t, entry.RedemptionId)
						}
					}
					_, err := AdjustUserQuota(invitee.Id, common.RoleCommonUser, "add", 1000, UserQuotaRebateOptions{Enabled: true, OperatorID: 9999})
					assert.ErrorIs(t, err, ErrUserQuotaPermission)
				})
				t.Run("rebate failure rolls redemption and selected manual adjustment back", func(t *testing.T) {
					var before User
					require.NoError(t, db.First(&before, invitee.Id).Error)
					account, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					require.NoError(t, db.Model(&ReferralRebateAccount{}).Where("user_id = ?", inviter.Id).Update("total_quota", common.MaxWalletQuota).Error)
					code := Redemption{Key: "rebate-rollback-code", Quota: 1000, Status: common.RedemptionCodeStatusEnabled}
					require.NoError(t, code.Insert())
					_, err = Redeem(code.Key, invitee.Id)
					require.Error(t, err)
					require.NoError(t, db.First(&code, code.Id).Error)
					assert.Equal(t, common.RedemptionCodeStatusEnabled, code.Status)
					_, err = AdjustUserQuota(invitee.Id, common.RoleRootUser, "add", 1000, UserQuotaRebateOptions{Enabled: true, OperatorID: 9999})
					require.Error(t, err)
					var after User
					require.NoError(t, db.First(&after, invitee.Id).Error)
					assert.Equal(t, before.Quota, after.Quota)
					_, err = AdjustUserQuota(invitee.Id, common.RoleRootUser, "add", 1000, UserQuotaRebateOptions{})
					require.NoError(t, err)
					require.NoError(t, db.Model(&ReferralRebateAccount{}).Where("user_id = ?", inviter.Id).Update("total_quota", account.TotalQuota).Error)
					_, err = Redeem(code.Key, invitee.Id)
					require.NoError(t, err)
				})

				t.Run("admin summary, inviters, and records aggregate across sources", func(t *testing.T) {
					inviter2 := User{Username: "InviterTwo", Email: "two@example.com", Password: "hash", AffCode: "INV2", Status: common.UserStatusEnabled}
					require.NoError(t, db.Create(&inviter2).Error)
					invitee2 := User{Username: "InviteeTwo", Email: "invitee2@example.com", Password: "hash", AffCode: "NEW2", InviterId: inviter2.Id, Status: common.UserStatusEnabled}
					require.NoError(t, db.Create(&invitee2).Error)

					expectedInviter, err := GetReferralOverview(inviter.Id, 0, 10)
					require.NoError(t, err)
					var totalRebates int64
					require.NoError(t, db.Model(&ReferralRebate{}).Count(&totalRebates).Error)
					require.Greater(t, totalRebates, int64(0))

					summary, err := GetAdminReferralSummary()
					require.NoError(t, err)
					assert.Equal(t, 5, summary.Rate)
					assert.True(t, summary.ComplianceConfirmed)
					assert.Equal(t, int64(expectedInviter.TotalQuota), summary.TotalQuota)
					assert.Equal(t, int64(expectedInviter.AvailableQuota), summary.AvailableQuota)
					assert.Equal(t, int64(expectedInviter.TotalQuota-expectedInviter.AvailableQuota), summary.TransferredQuota)
					assert.Greater(t, summary.TransferredQuota, int64(0))
					assert.Equal(t, int64(2), summary.InviterCount)
					assert.Equal(t, int64(2), summary.InvitedCount)
					assert.Equal(t, totalRebates, summary.RebateCount)

					inviters, inviterTotal, err := GetAdminReferralInviters("", 0, 10)
					require.NoError(t, err)
					assert.Equal(t, int64(2), inviterTotal)
					require.Len(t, inviters, 2)
					assert.Equal(t, inviter.Id, inviters[0].UserId)
					assert.Equal(t, int64(1), inviters[0].InvitedCount)
					assert.Equal(t, totalRebates, inviters[0].RebateCount)
					assert.Equal(t, int64(expectedInviter.TotalQuota), inviters[0].TotalQuota)
					assert.Equal(t, int64(expectedInviter.AvailableQuota), inviters[0].AvailableQuota)
					assert.Equal(t, int64(expectedInviter.TotalQuota-expectedInviter.AvailableQuota), inviters[0].TransferredQuota)
					assert.Equal(t, inviter2.Id, inviters[1].UserId)
					assert.Equal(t, int64(1), inviters[1].InvitedCount)
					assert.Zero(t, inviters[1].TotalQuota)

					// Case-insensitive search by username and exact numeric ID search.
					matchedByName, matchedTotal, err := GetAdminReferralInviters("invitertwo", 0, 10)
					require.NoError(t, err)
					assert.Equal(t, int64(1), matchedTotal)
					require.Len(t, matchedByName, 1)
					assert.Equal(t, inviter2.Id, matchedByName[0].UserId)

					matchedByID, idTotal, err := GetAdminReferralInviters(fmt.Sprintf("%d", inviter.Id), 0, 10)
					require.NoError(t, err)
					assert.Equal(t, int64(1), idTotal)
					require.Len(t, matchedByID, 1)
					assert.Equal(t, inviter.Id, matchedByID[0].UserId)

					// Pagination
					page2, page2Total, err := GetAdminReferralInviters("", 1, 1)
					require.NoError(t, err)
					assert.Equal(t, int64(2), page2Total)
					require.Len(t, page2, 1)
					assert.Equal(t, inviter2.Id, page2[0].UserId)

					// Ledger records across all three sources + filtering
					allRecords, recordTotal, err := GetAdminReferralRecords("", "", 0, 100)
					require.NoError(t, err)
					assert.Equal(t, totalRebates, recordTotal)
					require.Len(t, allRecords, int(totalRebates))
					assert.Equal(t, inviter.Username, allRecords[0].InviterUsername)
					assert.Equal(t, invitee.Username, allRecords[0].InviteeUsername)

					for _, source := range []string{"topup", "redemption", "admin_adjustment"} {
						filtered, filteredTotal, filterErr := GetAdminReferralRecords("PRIVATE@example.com", source, 0, 50)
						require.NoError(t, filterErr)
						require.Greater(t, filteredTotal, int64(0), "expected records for source %s", source)
						for _, rec := range filtered {
							assert.Equal(t, source, rec.Source)
							assert.Equal(t, invitee.Id, rec.InviteeId)
						}
					}

					// No records for stranger
					emptyRecords, emptyTotal, err := GetAdminReferralRecords(stranger.Username, "", 0, 10)
					require.NoError(t, err)
					assert.Zero(t, emptyTotal)
					assert.Empty(t, emptyRecords)
				})

				// Rerunning the new-table migration preserves accounting and uniqueness.
				require.NoError(t, migrateReferralRebateSources(db))
				require.NoError(t, db.AutoMigrate(&ReferralRebateAccount{}, &ReferralRebate{}, &ReferralRebateTransfer{}))
				var entry ReferralRebate
				require.NoError(t, db.First(&entry).Error)
				entry.Id = 0
				assert.Error(t, db.Create(&entry).Error)
				var saved TopUp
				require.NoError(t, db.First(&saved, historical.Id).Error)
				assert.Equal(t, "historical", saved.TradeNo)
				t.Logf("%s/%s verified migration, five providers, manual completion, replay, transfer and bounds", dialect, mode)
			})
		}
	}
}

// Mirrors the pre-existing production quota widening migration for matrix fixtures.
type referralWalletSchema struct {
	Quota int `gorm:"type:bigint"`
}

func (referralWalletSchema) TableName() string { return "referral_test_users" }

func TestReferralRebateRateDefaults(t *testing.T) {
	old := common.OptionMap
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = old })
	assert.Equal(t, 5, ReferralRebateRate())
	for _, invalid := range []string{"-1", "101", "nan"} {
		common.OptionMap["ReferralRebatePercent"] = invalid
		assert.Zero(t, ReferralRebateRate(), fmt.Sprintf("invalid rate %s disables accrual", invalid))
	}
}

// Previous referral schema: a required, unique top-up ID. Upgrade must preserve
// old entries while allowing independent redemption and manual credits.
type referralRebateV1 struct {
	Id            int
	TopUpId       int   `gorm:"uniqueIndex;not null"`
	InviterId     int   `gorm:"index:idx_rebate_inviter_invitee;not null"`
	InviteeId     int   `gorm:"index:idx_rebate_inviter_invitee;not null"`
	CreditedQuota int   `gorm:"type:bigint;not null"`
	Rate          int   `gorm:"not null"`
	Quota         int   `gorm:"type:bigint;not null"`
	CreatedAt     int64 `gorm:"autoCreateTime"`
}

func (referralRebateV1) TableName() string { return "referral_test_referral_rebates" }
