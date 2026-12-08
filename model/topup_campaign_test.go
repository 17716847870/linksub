package model

import (
	"fmt"
	"os"
	"strings"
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

func TestTopUpCampaignRuleValidationAndMatching(t *testing.T) {
	tests := []struct {
		name    string
		rules   []TopUpCampaignRule
		wantErr string
	}{
		{
			name:    "empty rules rejected",
			rules:   nil,
			wantErr: "At least one bonus rule is required",
		},
		{
			name: "duplicate exact match rejected",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100},
				{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 200},
			},
			wantErr: "Duplicate exact match amount in campaign rules",
		},
		{
			name: "overlapping inclusive ranges rejected",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchRange, MinQuota: 1000, MaxQuota: 2000, BonusType: TopUpCampaignBonusPercent, BonusPercent: 10},
				{MatchType: TopUpCampaignMatchRange, MinQuota: 2000, MaxQuota: 5000, BonusType: TopUpCampaignBonusPercent, BonusPercent: 15},
			},
			wantErr: "Amount range rules cannot overlap",
		},
		{
			name: "range missing both bounds rejected",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchRange, BonusType: TopUpCampaignBonusPercent, BonusPercent: 5},
			},
			wantErr: "Amount range must specify at least a minimum or maximum amount",
		},
		{
			name: "range min >= max rejected",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchRange, MinQuota: 2000, MaxQuota: 1000, BonusType: TopUpCampaignBonusPercent, BonusPercent: 5},
			},
			wantErr: "Range minimum must be less than maximum",
		},
		{
			name: "percent with more than 2 decimal places rejected",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchRange, MaxQuota: 5000, MaxExclusive: true, BonusType: TopUpCampaignBonusPercent, BonusPercent: 5.125},
			},
			wantErr: "Bonus percentage supports at most 2 decimal places",
		},
		{
			name: "amount exceeding MaxWalletQuota rejected with localizable message",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchExact, MatchQuota: common.MaxWalletQuota + 1, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100},
			},
			wantErr: "Campaign rule amount exceeds the maximum limit",
		},
		{
			name: "adjacent non-overlapping ranges and exact override accepted",
			rules: []TopUpCampaignRule{
				{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100},
				{MatchType: TopUpCampaignMatchRange, MaxQuota: 5000, MaxExclusive: true, BonusType: TopUpCampaignBonusPercent, BonusPercent: 5},
				{MatchType: TopUpCampaignMatchRange, MinQuota: 5000, MaxQuota: 10000, MaxExclusive: true, BonusType: TopUpCampaignBonusPercent, BonusPercent: 7.5},
				{MatchType: TopUpCampaignMatchRange, MinQuota: 10000, MaxQuota: 20000, BonusType: TopUpCampaignBonusPercent, BonusPercent: 10},
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			normalized, err := ValidateAndNormalizeTopUpCampaignRules(tc.rules)
			if tc.wantErr != "" {
				require.Error(t, err)
				assert.Contains(t, err.Error(), tc.wantErr)
				return
			}
			require.NoError(t, err)
			require.Len(t, normalized, len(tc.rules))
		})
	}

	rules := []TopUpCampaignRule{
		{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100},
		{MatchType: TopUpCampaignMatchExact, MatchQuota: 5000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 700},
		{MatchType: TopUpCampaignMatchRange, MaxQuota: 5000, MaxExclusive: true, BonusType: TopUpCampaignBonusPercent, BonusPercent: 5},
		{MatchType: TopUpCampaignMatchRange, MinQuota: 10000, MaxQuota: 20000, BonusType: TopUpCampaignBonusPercent, BonusPercent: 10},
	}

	// Exact takes priority over range (< 5000).
	matched, bonus, err := MatchTopUpCampaignRule(rules, 1000)
	require.NoError(t, err)
	require.NotNil(t, matched)
	assert.Equal(t, TopUpCampaignMatchExact, matched.MatchType)
	assert.Equal(t, 100, bonus)

	// Other amount under 5000 hits range rule (5%).
	matched, bonus, err = MatchTopUpCampaignRule(rules, 3000)
	require.NoError(t, err)
	require.NotNil(t, matched)
	assert.Equal(t, TopUpCampaignMatchRange, matched.MatchType)
	assert.Equal(t, 150, bonus)

	// Exact 5000 hits exact rule (+700), not < 5000.
	matched, bonus, err = MatchTopUpCampaignRule(rules, 5000)
	require.NoError(t, err)
	require.NotNil(t, matched)
	assert.Equal(t, 700, bonus)

	// Gap between 5000 and 10000 matches nothing.
	matched, bonus, err = MatchTopUpCampaignRule(rules, 8000)
	require.NoError(t, err)
	assert.Nil(t, matched)
	assert.Zero(t, bonus)

	// Inclusive endpoints 10000 and 20000 both hit 10%.
	for _, amount := range []int{10000, 15000, 20000} {
		matched, bonus, err = MatchTopUpCampaignRule(rules, amount)
		require.NoError(t, err)
		require.NotNil(t, matched)
		assert.Equal(t, amount/10, bonus)
	}

	// Tiny quota where percentage truncates to 0 must not match.
	matched, bonus, err = MatchTopUpCampaignRule(rules, 10)
	require.NoError(t, err)
	assert.Nil(t, matched)
	assert.Zero(t, bonus)
}

type campaignWalletSchema struct {
	Quota int `gorm:"type:bigint"`
}

func (campaignWalletSchema) TableName() string {
	return "campaign_test_users"
}

type topUpCampaignLegacyV1 struct {
	Id                    int            `gorm:"primaryKey"`
	Name                  string         `gorm:"type:varchar(100);not null;index"`
	Description           string         `gorm:"type:text"`
	Status                int            `gorm:"not null;default:1;index"`
	StartTime             int64          `gorm:"type:bigint;not null;index"`
	EndTime               int64          `gorm:"type:bigint;not null;index"`
	ExcludeReferralRebate bool           `gorm:"not null"`
	RulesJSON             string         `gorm:"column:rules;type:text;not null"`
	TotalRedemptions      int64          `gorm:"type:bigint;not null;default:0"`
	TotalBaseQuota        int64          `gorm:"type:bigint;not null;default:0"`
	TotalBonusQuota       int64          `gorm:"type:bigint;not null;default:0"`
	CreatedBy             int            `gorm:"not null;default:0"`
	CreatedAt             int64          `gorm:"autoCreateTime"`
	UpdatedAt             int64          `gorm:"autoUpdateTime"`
	DeletedAt             gorm.DeletedAt `gorm:"index"`
}

func (topUpCampaignLegacyV1) TableName() string {
	return "campaign_test_top_up_campaigns"
}

func TestTopUpCampaignDatabaseMatrix(t *testing.T) {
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

				db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "campaign_test_"}})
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
				dropCampaignTestTables := func() error {
					return db.Migrator().DropTable(
						&TopUpCampaignRecord{},
						&TopUpCampaign{},
						&ReferralRebate{},
						&ReferralRebateTransfer{},
						&ReferralRebateAccount{},
						&TopUp{},
						&User{},
						&Option{},
						&Log{},
						&Redemption{},
					)
				}
				require.NoError(t, dropCampaignTestTables())
				t.Cleanup(func() {
					require.NoError(t, dropCampaignTestTables())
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

				// Base tables from released version before top-up campaigns existed.
				require.NoError(t, db.AutoMigrate(&User{}, &TopUp{}, &Option{}, &Log{}, &Redemption{}, &ReferralRebateAccount{}, &ReferralRebate{}, &ReferralRebateTransfer{}))
				if dialect != "sqlite" {
					require.NoError(t, db.Migrator().AlterColumn(&campaignWalletSchema{}, "Quota"))
				}

				inviter := User{Username: "inviter", Password: "hash", AffCode: "CINV", Quota: 0, Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&inviter).Error)
				invitee := User{Username: "invitee", Password: "hash", AffCode: "CNEE", InviterId: inviter.Id, Quota: 0, Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&invitee).Error)

				now := common.GetTimestamp()
				// Legacy redemption code created long before the campaign.
				oldCode := Redemption{Name: "legacy-10", Key: "20000000000000000000000000000001", Status: common.RedemptionCodeStatusEnabled, Quota: 1000, CreatedTime: now - 86400*30}
				require.NoError(t, db.Create(&oldCode).Error)

				// In upgrade mode, seed a pre-banner campaign table with an existing row
				// to verify AutoMigrate adds show_banner & banner_start_time cleanly on all DBs.
				if mode == "upgrade" {
					require.NoError(t, db.AutoMigrate(&topUpCampaignLegacyV1{}))
					legacyRow := topUpCampaignLegacyV1{
						Name:                  "Legacy Ended Campaign",
						Status:                TopUpCampaignStatusDisabled,
						StartTime:             now - 86400*2,
						EndTime:               now - 86400,
						ExcludeReferralRebate: true,
						RulesJSON:             `[{"match_type":"exact","match_quota":1000,"bonus_type":"fixed","bonus_quota":100}]`,
					}
					require.NoError(t, db.Create(&legacyRow).Error)
				}

				// Run campaign migration twice to prove idempotency (both fresh and upgrade).
				for range 2 {
					require.NoError(t, db.AutoMigrate(&TopUpCampaign{}, &TopUpCampaignRecord{}))
				}
				require.True(t, db.Migrator().HasIndex(&TopUpCampaignRecord{}, "RedemptionId"))

				// Create active campaign with both exact and range rules, excluding referral rebates.
				campaign := &TopUpCampaign{
					Name:                  "Double 12",
					Description:           "Holiday top-up bonus",
					RuleText:              "1. Redemption codes only.\n2. Bonus credited immediately.",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now - 3600,
					EndTime:               now + 3600,
					ShowBanner:            true,
					BannerStartTime:       0,
					ExcludeReferralRebate: true,
					Rules: []TopUpCampaignRule{
						{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100},
						{MatchType: TopUpCampaignMatchExact, MatchQuota: 5000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 700},
						{MatchType: TopUpCampaignMatchRange, MaxQuota: 5000, MaxExclusive: true, BonusType: TopUpCampaignBonusPercent, BonusPercent: 5},
						{MatchType: TopUpCampaignMatchRange, MinQuota: 10000, MaxQuota: 20000, BonusType: TopUpCampaignBonusPercent, BonusPercent: 10},
					},
				}
				require.NoError(t, CreateTopUpCampaign(campaign))

				// Overlapping enabled campaign must be rejected.
				overlap := &TopUpCampaign{
					Name:                  "Overlap",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now,
					EndTime:               now + 7200,
					ExcludeReferralRebate: true,
					Rules:                 []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 50}},
				}
				require.Error(t, CreateTopUpCampaign(overlap))

				// Disabled overlapping campaign can be saved, but cannot be enabled while overlapping.
				overlap.Status = TopUpCampaignStatusDisabled
				require.NoError(t, CreateTopUpCampaign(overlap))
				_, err = UpdateTopUpCampaignStatus(overlap.Id, TopUpCampaignStatusEnabled)
				require.Error(t, err)

				// Active public campaign query returns the active campaign.
				active, err := GetActiveTopUpCampaign(now)
				require.NoError(t, err)
				require.NotNil(t, active)
				assert.Equal(t, campaign.Id, active.Id)
				assert.Equal(t, "1. Redemption codes only.\n2. Bonus credited immediately.", active.RuleText)
				assert.Len(t, active.Rules, 4)

				// Overly long rule_text (> 2000 runes) is rejected.
				tooLongRules := &TopUpCampaign{
					Name:      "Too Long Rules",
					RuleText:  strings.Repeat("规", topUpCampaignMaxRuleTextRunes+1),
					Status:    TopUpCampaignStatusDisabled,
					StartTime: now + 86400*10,
					EndTime:   now + 86400*11,
					Rules:     []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 50}},
				}
				err = CreateTopUpCampaign(tooLongRules)
				require.Error(t, err)
				assert.Contains(t, err.Error(), "Campaign rules cannot exceed 2000 characters")

				// 1. Old code (1000) hits exact rule (+100 bonus), skips referral rebate, keeps Redemption.Quota untouched.
				res1, err := RedeemWithDetail(oldCode.Key, invitee.Id)
				require.NoError(t, err)
				assert.Equal(t, 1000, res1.BaseQuota)
				assert.Equal(t, 100, res1.BonusQuota)
				assert.Equal(t, 1100, res1.TotalQuota)
				assert.Equal(t, campaign.Id, res1.CampaignId)

				var storedOldCode Redemption
				require.NoError(t, db.First(&storedOldCode, oldCode.Id).Error)
				assert.Equal(t, 1000, storedOldCode.Quota)

				// 2. Range match under 5000 (3000 -> +5% = +150 bonus), skips referral rebate.
				codeUnder := Redemption{Name: "under-50", Key: "20000000000000000000000000000002", Status: common.RedemptionCodeStatusEnabled, Quota: 3000, CreatedTime: now}
				require.NoError(t, db.Create(&codeUnder).Error)
				res2, err := RedeemWithDetail(codeUnder.Key, invitee.Id)
				require.NoError(t, err)
				assert.Equal(t, 150, res2.BonusQuota)
				assert.Equal(t, 3150, res2.TotalQuota)

				// 3. Range match 10000-20000 (15000 -> +10% = +1500 bonus), skips referral rebate.
				codeRange := Redemption{Name: "range-150", Key: "20000000000000000000000000000003", Status: common.RedemptionCodeStatusEnabled, Quota: 15000, CreatedTime: now}
				require.NoError(t, db.Create(&codeRange).Error)
				res3, err := RedeemWithDetail(codeRange.Key, invitee.Id)
				require.NoError(t, err)
				assert.Equal(t, 1500, res3.BonusQuota)
				assert.Equal(t, 16500, res3.TotalQuota)

				// Verify zero referral rebates created for those 3 campaign redemptions.
				var rebateCount int64
				require.NoError(t, db.Model(&ReferralRebate{}).Count(&rebateCount).Error)
				assert.Zero(t, rebateCount)

				// 4. Unmatched amount (8000, between 5000 and 10000) gets NO campaign bonus and DOES earn referral rebate (5% = 400).
				codeNormal := Redemption{Name: "normal-80", Key: "20000000000000000000000000000004", Status: common.RedemptionCodeStatusEnabled, Quota: 8000, CreatedTime: now}
				require.NoError(t, db.Create(&codeNormal).Error)
				res4, err := RedeemWithDetail(codeNormal.Key, invitee.Id)
				require.NoError(t, err)
				assert.Zero(t, res4.BonusQuota)
				assert.Equal(t, 8000, res4.TotalQuota)
				assert.Zero(t, res4.CampaignId)

				require.NoError(t, db.Model(&ReferralRebate{}).Count(&rebateCount).Error)
				assert.Equal(t, int64(1), rebateCount)
				var inviterAcc ReferralRebateAccount
				require.NoError(t, db.First(&inviterAcc, "user_id = ?", inviter.Id).Error)
				assert.Equal(t, 400, inviterAcc.Quota)

				// Verify invitee wallet total: 1100 + 3150 + 16500 + 8000 = 28750.
				var refreshedInvitee User
				require.NoError(t, db.First(&refreshedInvitee, invitee.Id).Error)
				assert.Equal(t, 28750, refreshedInvitee.Quota)

				// Verify campaign aggregate counters & records list.
				refreshedCampaign, err := GetTopUpCampaignById(campaign.Id)
				require.NoError(t, err)
				assert.Equal(t, int64(3), refreshedCampaign.TotalRedemptions)
				assert.Equal(t, int64(19000), refreshedCampaign.TotalBaseQuota)
				assert.Equal(t, int64(1750), refreshedCampaign.TotalBonusQuota)

				records, recTotal, err := ListTopUpCampaignRecords(campaign.Id, "invitee", 0, 10)
				require.NoError(t, err)
				assert.Equal(t, int64(3), recTotal)
				require.Len(t, records, 3)
				assert.Equal(t, "invitee", records[0].Username)

				// 5. Concurrent redeem of the same code during active campaign succeeds exactly once.
				codeConcurrent := Redemption{Name: "concurrent-50", Key: "20000000000000000000000000000005", Status: common.RedemptionCodeStatusEnabled, Quota: 5000, CreatedTime: now}
				require.NoError(t, db.Create(&codeConcurrent).Error)
				var wg sync.WaitGroup
				results := make(chan error, 4)
				for range 4 {
					wg.Go(func() {
						_, redeemErr := RedeemWithDetail(codeConcurrent.Key, invitee.Id)
						results <- redeemErr
					})
				}
				wg.Wait()
				close(results)
				successes := 0
				for redeemErr := range results {
					if redeemErr == nil {
						successes++
					}
				}
				assert.Equal(t, 1, successes)

				// 6. Wallet ceiling rollback: base + bonus exceeding MaxWalletQuota rolls back cleanly.
				overflowUser := User{Username: "near-ceiling", Password: "hash", AffCode: "CEIL", Quota: common.MaxWalletQuota - 1050, Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&overflowUser).Error)
				codeOverflow := Redemption{Name: "overflow-10", Key: "20000000000000000000000000000006", Status: common.RedemptionCodeStatusEnabled, Quota: 1000, CreatedTime: now}
				require.NoError(t, db.Create(&codeOverflow).Error)
				_, err = RedeemWithDetail(codeOverflow.Key, overflowUser.Id)
				require.ErrorIs(t, err, ErrRedeemFailed)
				var checkCode Redemption
				require.NoError(t, db.First(&checkCode, codeOverflow.Id).Error)
				assert.Equal(t, common.RedemptionCodeStatusEnabled, checkCode.Status)

				// 7. Campaign with ExcludeReferralRebate=false grants BOTH bonus and rebate on base quota.
				updatedCampaign, err := UpdateTopUpCampaign(campaign.Id, &TopUpCampaign{
					Name:                  campaign.Name,
					Description:           campaign.Description,
					RuleText:              "1. Updated rule text.",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             campaign.StartTime,
					EndTime:               campaign.EndTime,
					ExcludeReferralRebate: false,
					Rules:                 campaign.Rules,
				})
				require.NoError(t, err)
				assert.Equal(t, "1. Updated rule text.", updatedCampaign.RuleText)
				codeBoth := Redemption{Name: "both-10", Key: "20000000000000000000000000000007", Status: common.RedemptionCodeStatusEnabled, Quota: 1000, CreatedTime: now}
				require.NoError(t, db.Create(&codeBoth).Error)
				resBoth, err := RedeemWithDetail(codeBoth.Key, invitee.Id)
				require.NoError(t, err)
				assert.Equal(t, 100, resBoth.BonusQuota)
				require.NoError(t, db.First(&inviterAcc, "user_id = ?", inviter.Id).Error)
				assert.Equal(t, 450, inviterAcc.Quota, fmt.Sprintf("expected rebate on base quota 1000 (5%% = 50)"))

				// 8. Soft-deleting campaign releases the time window while preserving records.
				_, err = DeleteTopUpCampaign(campaign.Id)
				require.NoError(t, err)
				_, err = UpdateTopUpCampaignStatus(overlap.Id, TopUpCampaignStatusEnabled)
				require.NoError(t, err)
				_, preservedCount, err := ListTopUpCampaignRecords(campaign.Id, "", 0, 10)
				require.NoError(t, err)
				assert.Equal(t, int64(5), preservedCount)

				// 9. List filters work cleanly.
				activeList, activeTotal, err := ListTopUpCampaigns("Overlap", "active", 0, 10)
				require.NoError(t, err)
				assert.Equal(t, int64(1), activeTotal)
				require.Len(t, activeList, 1)

				// 10. Global banner & single active-or-warmup mutual exclusion:
				// An active campaign (even with show_banner=false) must block a new immediate warmup.
				conflictingImmediateWarmup := &TopUpCampaign{
					Name:                  "Conflict Immediate Warmup",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now + 10800,
					EndTime:               now + 14400,
					ShowBanner:            true,
					BannerStartTime:       0,
					ExcludeReferralRebate: true,
					Rules:                 []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				err = CreateTopUpCampaign(conflictingImmediateWarmup)
				require.Error(t, err)
				assert.Contains(t, err.Error(), "already active or warming up")

				// An ended enabled campaign with immediate warmup must NOT block new campaigns.
				endedCampaign := &TopUpCampaign{
					Name:                  "Ended Immediate Warmup",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now - 86400*5,
					EndTime:               now - 86400*4,
					ShowBanner:            true,
					BannerStartTime:       0,
					ExcludeReferralRebate: true,
					Rules:                 []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				require.NoError(t, CreateTopUpCampaign(endedCampaign))

				// Disable overlap so we can test scheduled & immediate warmup windows cleanly.
				_, err = UpdateTopUpCampaignStatus(overlap.Id, TopUpCampaignStatusDisabled)
				require.NoError(t, err)

				// Invalid banner_start_time > start_time rejected (including between start_time and end_time).
				badBanner := &TopUpCampaign{
					Name:            "Bad Banner",
					Status:          TopUpCampaignStatusEnabled,
					StartTime:       now + 7200,
					EndTime:         now + 10800,
					ShowBanner:      true,
					BannerStartTime: now + 7201,
					Rules:           []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				err = CreateTopUpCampaign(badBanner)
				require.Error(t, err)
				assert.Contains(t, err.Error(), "Banner warmup start time cannot be after campaign start time")

				// BannerStartTime == StartTime ("At campaign start") is allowed: hidden before start, visible once active.
				atStartBanner := &TopUpCampaign{
					Name:            "At Start Banner",
					Status:          TopUpCampaignStatusDisabled,
					StartTime:       now + 7200,
					EndTime:         now + 10800,
					ShowBanner:      true,
					BannerStartTime: now + 7200,
					Rules:           []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				require.NoError(t, CreateTopUpCampaign(atStartBanner))

				// ShowBanner=false normalizes BannerStartTime to 0 even if a stale timestamp was passed.
				disabledBannerNormalized := &TopUpCampaign{
					Name:            "Disabled Banner Normalized",
					Status:          TopUpCampaignStatusDisabled,
					StartTime:       now + 7200,
					EndTime:         now + 10800,
					ShowBanner:      false,
					BannerStartTime: now + 999999,
					Rules:           []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				require.NoError(t, CreateTopUpCampaign(disabledBannerNormalized))
				assert.Zero(t, disabledBannerNormalized.BannerStartTime)

				// Upcoming campaign whose warmup hasn't started yet is hidden at now, visible at banner_start_time.
				futureWarmup := &TopUpCampaign{
					Name:                  "New Year Warmup",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now + 7200,
					EndTime:               now + 14400,
					ShowBanner:            true,
					BannerStartTime:       now + 3600,
					ExcludeReferralRebate: true,
					Rules:                 []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				require.NoError(t, CreateTopUpCampaign(futureWarmup))

				bannerBeforeWarmup, err := GetBannerTopUpCampaign(now)
				require.NoError(t, err)
				assert.Nil(t, bannerBeforeWarmup)

				bannerDuringWarmup, err := GetBannerTopUpCampaign(now + 4000)
				require.NoError(t, err)
				require.NotNil(t, bannerDuringWarmup)
				assert.Equal(t, futureWarmup.Id, bannerDuringWarmup.Id)
				assert.Equal(t, TopUpCampaignPhaseUpcoming, bannerDuringWarmup.Phase)

				bannerDuringActive, err := GetBannerTopUpCampaign(now + 7200)
				require.NoError(t, err)
				require.NotNil(t, bannerDuringActive)
				assert.Equal(t, futureWarmup.Id, bannerDuringActive.Id)
				assert.Equal(t, TopUpCampaignPhaseActive, bannerDuringActive.Phase)

				// Immediate warmup whose active period overlaps futureWarmup's warmup [now+3600, now+14400) is rejected.
				overlappingWarmup := &TopUpCampaign{
					Name:                  "Overlapping Warmup",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now + 1800,
					EndTime:               now + 5400,
					ShowBanner:            true,
					BannerStartTime:       0,
					ExcludeReferralRebate: true,
					Rules:                 []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				err = CreateTopUpCampaign(overlappingWarmup)
				require.Error(t, err)
				assert.Contains(t, err.Error(), "already active or warming up")

				// Sequential immediate warmup ending right when futureWarmup starts warming up (now+3600) is allowed.
				immediateWarmup := &TopUpCampaign{
					Name:                  "Immediate Warmup",
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             now + 1800,
					EndTime:               now + 3600,
					ShowBanner:            true,
					BannerStartTime:       0,
					ExcludeReferralRebate: true,
					Rules:                 []TopUpCampaignRule{{MatchType: TopUpCampaignMatchExact, MatchQuota: 1000, BonusType: TopUpCampaignBonusFixed, BonusQuota: 100}},
				}
				require.NoError(t, CreateTopUpCampaign(immediateWarmup))
				bannerImmediate, err := GetBannerTopUpCampaign(now)
				require.NoError(t, err)
				require.NotNil(t, bannerImmediate)
				assert.Equal(t, immediateWarmup.Id, bannerImmediate.Id)
				assert.Equal(t, TopUpCampaignPhaseUpcoming, bannerImmediate.Phase)

				// Turning show_banner off hides it from global banner.
				_, err = UpdateTopUpCampaign(immediateWarmup.Id, &TopUpCampaign{
					Name:                  immediateWarmup.Name,
					Status:                TopUpCampaignStatusEnabled,
					StartTime:             immediateWarmup.StartTime,
					EndTime:               immediateWarmup.EndTime,
					ShowBanner:            false,
					BannerStartTime:       0,
					ExcludeReferralRebate: true,
					Rules:                 immediateWarmup.Rules,
				})
				require.NoError(t, err)
				bannerHidden, err := GetBannerTopUpCampaign(now)
				require.NoError(t, err)
				assert.Nil(t, bannerHidden)
				bannerActiveHidden, err := GetBannerTopUpCampaign(now + 2000)
				require.NoError(t, err)
				assert.Nil(t, bannerActiveHidden)
			})
		}
	}
}
