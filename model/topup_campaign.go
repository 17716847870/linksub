package model

import (
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	TopUpCampaignMatchExact = "exact"
	TopUpCampaignMatchRange = "range"

	TopUpCampaignBonusFixed   = "fixed"
	TopUpCampaignBonusPercent = "percent"

	TopUpCampaignStatusEnabled  = 1
	TopUpCampaignStatusDisabled = 2

	TopUpCampaignPhaseActive   = "active"
	TopUpCampaignPhaseUpcoming = "upcoming"

	topUpCampaignMaxNameRunes        = 100
	topUpCampaignMaxDescriptionRunes = 500
	topUpCampaignMaxRuleTextRunes    = 2000
	topUpCampaignMaxRules            = 50
	topUpCampaignMaxBonusPercent     = 1000
)

type TopUpCampaignRule struct {
	MatchType    string  `json:"match_type"`
	MatchQuota   int     `json:"match_quota,omitempty"`
	MinQuota     int     `json:"min_quota,omitempty"`
	MinExclusive bool    `json:"min_exclusive,omitempty"`
	MaxQuota     int     `json:"max_quota,omitempty"`
	MaxExclusive bool    `json:"max_exclusive,omitempty"`
	BonusType    string  `json:"bonus_type"`
	BonusQuota   int     `json:"bonus_quota,omitempty"`
	BonusPercent float64 `json:"bonus_percent,omitempty"`
}

type TopUpCampaign struct {
	Id                    int                 `json:"id"`
	Name                  string              `json:"name" gorm:"type:varchar(100);not null;index"`
	Description           string              `json:"description" gorm:"type:text"`
	RuleText              string              `json:"rule_text" gorm:"type:text"`
	Status                int                 `json:"status" gorm:"not null;default:1;index"`
	StartTime             int64               `json:"start_time" gorm:"type:bigint;not null;index"`
	EndTime               int64               `json:"end_time" gorm:"type:bigint;not null;index"`
	ShowBanner            bool                `json:"show_banner"`
	BannerStartTime       int64               `json:"banner_start_time" gorm:"type:bigint;not null;default:0;index"`
	ExcludeReferralRebate bool                `json:"exclude_referral_rebate"`
	RulesJSON             string              `json:"-" gorm:"column:rules;type:text;not null"`
	Rules                 []TopUpCampaignRule `json:"rules" gorm:"-"`
	TotalRedemptions      int64               `json:"total_redemptions" gorm:"type:bigint;not null;default:0"`
	TotalBaseQuota        int64               `json:"total_base_quota" gorm:"type:bigint;not null;default:0"`
	TotalBonusQuota       int64               `json:"total_bonus_quota" gorm:"type:bigint;not null;default:0"`
	CreatedBy             int                 `json:"created_by" gorm:"not null;default:0"`
	CreatedAt             int64               `json:"created_at" gorm:"autoCreateTime"`
	UpdatedAt             int64               `json:"updated_at" gorm:"autoUpdateTime"`
	DeletedAt             gorm.DeletedAt      `json:"-" gorm:"index"`
}

type TopUpCampaignRecord struct {
	Id           int     `json:"id"`
	CampaignId   int     `json:"campaign_id" gorm:"not null;index"`
	CampaignName string  `json:"campaign_name" gorm:"type:varchar(100);not null"`
	UserId       int     `json:"user_id" gorm:"not null;index"`
	RedemptionId int     `json:"redemption_id" gorm:"not null;uniqueIndex"`
	BaseQuota    int     `json:"base_quota" gorm:"type:bigint;not null"`
	BonusQuota   int     `json:"bonus_quota" gorm:"type:bigint;not null"`
	RuleMatch    string  `json:"rule_match" gorm:"type:varchar(16);not null"`
	BonusType    string  `json:"bonus_type" gorm:"type:varchar(16);not null"`
	BonusPercent float64 `json:"bonus_percent" gorm:"not null;default:0"`
	CreatedAt    int64   `json:"created_at" gorm:"autoCreateTime;index"`
}

type PublicTopUpCampaign struct {
	Id                    int                 `json:"id"`
	Name                  string              `json:"name"`
	Description           string              `json:"description"`
	RuleText              string              `json:"rule_text"`
	StartTime             int64               `json:"start_time"`
	EndTime               int64               `json:"end_time"`
	BannerStartTime       int64               `json:"banner_start_time"`
	ExcludeReferralRebate bool                `json:"exclude_referral_rebate"`
	Phase                 string              `json:"phase"`
	Rules                 []TopUpCampaignRule `json:"rules"`
}

type AdminTopUpCampaignRecord struct {
	Id           int     `json:"id"`
	CampaignId   int     `json:"campaign_id"`
	CampaignName string  `json:"campaign_name"`
	UserId       int     `json:"user_id"`
	Username     string  `json:"username"`
	RedemptionId int     `json:"redemption_id"`
	BaseQuota    int     `json:"base_quota"`
	BonusQuota   int     `json:"bonus_quota"`
	RuleMatch    string  `json:"rule_match"`
	BonusType    string  `json:"bonus_type"`
	BonusPercent float64 `json:"bonus_percent"`
	CreatedAt    int64   `json:"created_at"`
}

var verifiedTopUpCampaignConfig atomic.Pointer[gorm.Config]

func hasTopUpCampaignTable(db *gorm.DB) bool {
	if db == nil || db.Config == nil {
		return false
	}
	if verifiedTopUpCampaignConfig.Load() == db.Config {
		return true
	}
	if !db.Migrator().HasTable(&TopUpCampaign{}) {
		return false
	}
	verifiedTopUpCampaignConfig.Store(db.Config)
	return true
}

func (c *TopUpCampaign) hydrateRules() error {
	if strings.TrimSpace(c.RulesJSON) == "" {
		c.Rules = []TopUpCampaignRule{}
		return nil
	}
	var rules []TopUpCampaignRule
	if err := common.UnmarshalJsonStr(c.RulesJSON, &rules); err != nil {
		return err
	}
	if rules == nil {
		rules = []TopUpCampaignRule{}
	}
	c.Rules = rules
	return nil
}

func rangeRuleIntegerBounds(rule TopUpCampaignRule) (int, int, error) {
	lo := 1
	if rule.MinQuota > 0 {
		lo = rule.MinQuota
		if rule.MinExclusive {
			if lo >= common.MaxWalletQuota {
				return 0, 0, common.NewMessage("Amount range is empty or invalid")
			}
			lo++
		}
	}
	hi := common.MaxWalletQuota
	if rule.MaxQuota > 0 {
		hi = rule.MaxQuota
		if rule.MaxExclusive {
			if hi <= 1 {
				return 0, 0, common.NewMessage("Amount range is empty or invalid")
			}
			hi--
		}
	}
	if lo > hi {
		return 0, 0, common.NewMessage("Amount range is empty or invalid")
	}
	return lo, hi, nil
}

// ValidateAndNormalizeTopUpCampaignRules checks rule syntax, numeric bounds,
// and intra-campaign conflicts (duplicate exact quotas and overlapping ranges).
func ValidateAndNormalizeTopUpCampaignRules(rules []TopUpCampaignRule) ([]TopUpCampaignRule, error) {
	if len(rules) == 0 {
		return nil, common.NewMessage("At least one bonus rule is required")
	}
	if len(rules) > topUpCampaignMaxRules {
		return nil, common.NewMessage("Maximum 50 bonus rules are allowed per campaign")
	}

	type rangeInterval struct {
		lo int
		hi int
	}

	exactSeen := make(map[int]struct{}, len(rules))
	intervals := make([]rangeInterval, 0, len(rules))
	normalized := make([]TopUpCampaignRule, 0, len(rules))

	for _, raw := range rules {
		rule := TopUpCampaignRule{
			MatchType: strings.TrimSpace(raw.MatchType),
			BonusType: strings.TrimSpace(raw.BonusType),
		}

		switch rule.MatchType {
		case TopUpCampaignMatchExact:
			if raw.MatchQuota <= 0 {
				return nil, common.NewMessage("Exact match amount must be positive")
			}
			if err := common.ValidateWalletQuota(raw.MatchQuota); err != nil {
				return nil, common.NewMessage("Campaign rule amount exceeds the maximum limit")
			}
			if _, dup := exactSeen[raw.MatchQuota]; dup {
				return nil, common.NewMessage("Duplicate exact match amount in campaign rules")
			}
			exactSeen[raw.MatchQuota] = struct{}{}
			rule.MatchQuota = raw.MatchQuota
		case TopUpCampaignMatchRange:
			if raw.MinQuota < 0 || raw.MaxQuota < 0 {
				return nil, common.NewMessage("Amount range bounds cannot be negative")
			}
			if raw.MinQuota == 0 && raw.MaxQuota == 0 {
				return nil, common.NewMessage("Amount range must specify at least a minimum or maximum amount")
			}
			if raw.MinQuota > 0 {
				if err := common.ValidateWalletQuota(raw.MinQuota); err != nil {
					return nil, common.NewMessage("Campaign rule amount exceeds the maximum limit")
				}
				rule.MinQuota = raw.MinQuota
				rule.MinExclusive = raw.MinExclusive
			}
			if raw.MaxQuota > 0 {
				if err := common.ValidateWalletQuota(raw.MaxQuota); err != nil {
					return nil, common.NewMessage("Campaign rule amount exceeds the maximum limit")
				}
				rule.MaxQuota = raw.MaxQuota
				rule.MaxExclusive = raw.MaxExclusive
			}
			if rule.MinQuota > 0 && rule.MaxQuota > 0 && rule.MinQuota >= rule.MaxQuota {
				return nil, common.NewMessage("Range minimum must be less than maximum")
			}
			lo, hi, err := rangeRuleIntegerBounds(rule)
			if err != nil {
				return nil, err
			}
			intervals = append(intervals, rangeInterval{lo: lo, hi: hi})
		default:
			return nil, common.NewMessage("Invalid rule match type")
		}

		switch rule.BonusType {
		case TopUpCampaignBonusFixed:
			if raw.BonusQuota <= 0 {
				return nil, common.NewMessage("Fixed bonus amount must be positive")
			}
			if err := common.ValidateWalletQuota(raw.BonusQuota); err != nil {
				return nil, common.NewMessage("Campaign rule amount exceeds the maximum limit")
			}
			rule.BonusQuota = raw.BonusQuota
		case TopUpCampaignBonusPercent:
			if math.IsNaN(raw.BonusPercent) || math.IsInf(raw.BonusPercent, 0) {
				return nil, common.NewMessage("Bonus percentage must be greater than 0 and at most 1000")
			}
			pct := decimal.NewFromFloat(raw.BonusPercent)
			if pct.LessThanOrEqual(decimal.Zero) || pct.GreaterThan(decimal.NewFromInt(topUpCampaignMaxBonusPercent)) {
				return nil, common.NewMessage("Bonus percentage must be greater than 0 and at most 1000")
			}
			if !pct.Equal(pct.Round(2)) {
				return nil, common.NewMessage("Bonus percentage supports at most 2 decimal places")
			}
			rule.BonusPercent = pct.InexactFloat64()
		default:
			return nil, common.NewMessage("Invalid rule bonus type")
		}

		normalized = append(normalized, rule)
	}

	slices.SortFunc(intervals, func(a, b rangeInterval) int {
		if a.lo != b.lo {
			if a.lo < b.lo {
				return -1
			}
			return 1
		}
		if a.hi < b.hi {
			return -1
		}
		if a.hi > b.hi {
			return 1
		}
		return 0
	})
	for i := 1; i < len(intervals); i++ {
		if intervals[i-1].hi >= intervals[i].lo {
			return nil, common.NewMessage("Amount range rules cannot overlap")
		}
	}

	return normalized, nil
}

func validateTopUpCampaignFields(campaign *TopUpCampaign) error {
	campaign.Name = strings.TrimSpace(campaign.Name)
	campaign.Description = strings.TrimSpace(campaign.Description)
	campaign.RuleText = strings.TrimSpace(campaign.RuleText)

	nameLen := utf8.RuneCountInString(campaign.Name)
	if nameLen == 0 || nameLen > topUpCampaignMaxNameRunes {
		return common.NewMessage("Campaign name length must be between 1 and 100 characters")
	}
	if utf8.RuneCountInString(campaign.Description) > topUpCampaignMaxDescriptionRunes {
		return common.NewMessage("Campaign description cannot exceed 500 characters")
	}
	if utf8.RuneCountInString(campaign.RuleText) > topUpCampaignMaxRuleTextRunes {
		return common.NewMessage("Campaign rules cannot exceed 2000 characters")
	}
	if campaign.Status != TopUpCampaignStatusEnabled && campaign.Status != TopUpCampaignStatusDisabled {
		return common.NewMessage("Invalid campaign status")
	}
	if campaign.StartTime <= 0 || campaign.EndTime <= 0 {
		return common.NewMessage("Campaign start time and end time are required")
	}
	if campaign.EndTime <= campaign.StartTime {
		return common.NewMessage("Campaign end time must be after start time")
	}
	if !campaign.ShowBanner {
		campaign.BannerStartTime = 0
	}
	if campaign.BannerStartTime < 0 {
		return common.NewMessage("Banner warmup start time cannot be negative")
	}
	if campaign.BannerStartTime > 0 && campaign.BannerStartTime > campaign.StartTime {
		return common.NewMessage("Banner warmup start time cannot be after campaign start time")
	}
	rules, err := ValidateAndNormalizeTopUpCampaignRules(campaign.Rules)
	if err != nil {
		return err
	}
	encoded, err := common.Marshal(rules)
	if err != nil {
		return err
	}
	campaign.Rules = rules
	campaign.RulesJSON = string(encoded)
	return nil
}

// topUpCampaignOccupiedWindow returns the half-open [start, end) interval during
// which an enabled, non-ended campaign is either warming up or active.
func topUpCampaignOccupiedWindow(campaign *TopUpCampaign, now int64) (int64, int64) {
	start := campaign.StartTime
	if campaign.ShowBanner {
		if campaign.BannerStartTime == 0 {
			start = min(now, campaign.StartTime)
		} else {
			start = min(campaign.StartTime, campaign.BannerStartTime)
		}
	}
	return start, campaign.EndTime
}

func checkTopUpCampaignOverlap(tx *gorm.DB, excludeId int, candidate *TopUpCampaign, now int64) error {
	query := tx.Model(&TopUpCampaign{}).
		Where("status = ? AND start_time < ? AND end_time > ?", TopUpCampaignStatusEnabled, candidate.EndTime, candidate.StartTime)
	if excludeId > 0 {
		query = query.Where("id <> ?", excludeId)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return common.NewMessage("Another enabled campaign already overlaps with this time range")
	}

	if candidate.EndTime <= now {
		return nil
	}

	candStart, candEnd := topUpCampaignOccupiedWindow(candidate, now)
	othersQuery := tx.Model(&TopUpCampaign{}).
		Select("id", "start_time", "end_time", "show_banner", "banner_start_time").
		Where("status = ? AND end_time > ?", TopUpCampaignStatusEnabled, now)
	if excludeId > 0 {
		othersQuery = othersQuery.Where("id <> ?", excludeId)
	}
	var others []TopUpCampaign
	if err := othersQuery.Find(&others).Error; err != nil {
		return err
	}
	for i := range others {
		otherStart, otherEnd := topUpCampaignOccupiedWindow(&others[i], now)
		if candStart < otherEnd && candEnd > otherStart {
			return common.NewMessage("Another enabled campaign is already active or warming up during this period")
		}
	}
	return nil
}

func computeCampaignBonusQuota(baseQuota int, rule TopUpCampaignRule) (int, error) {
	if baseQuota <= 0 {
		return 0, ErrInvalidTopUpQuota
	}
	switch rule.BonusType {
	case TopUpCampaignBonusFixed:
		if rule.BonusQuota <= 0 || rule.BonusQuota > common.MaxWalletQuota {
			return 0, ErrInvalidTopUpQuota
		}
		return rule.BonusQuota, nil
	case TopUpCampaignBonusPercent:
		bonusDecimal := decimal.NewFromInt(int64(baseQuota)).
			Mul(decimal.NewFromFloat(rule.BonusPercent)).
			Div(decimal.NewFromInt(100)).
			Truncate(0)
		if bonusDecimal.LessThanOrEqual(decimal.Zero) {
			return 0, nil
		}
		return common.WalletQuotaFromDecimalStrict(bonusDecimal)
	default:
		return 0, nil
	}
}

// MatchTopUpCampaignRule resolves the bonus for a base redemption quota.
// Exact face-value rules take precedence over amount range rules.
// A percentage bonus that truncates to 0 does not match, so normal rebate applies.
func MatchTopUpCampaignRule(rules []TopUpCampaignRule, baseQuota int) (*TopUpCampaignRule, int, error) {
	if baseQuota <= 0 || len(rules) == 0 {
		return nil, 0, nil
	}

	var matched *TopUpCampaignRule
	for i := range rules {
		if rules[i].MatchType == TopUpCampaignMatchExact && rules[i].MatchQuota == baseQuota {
			matched = &rules[i]
			break
		}
	}
	if matched == nil {
		for i := range rules {
			if rules[i].MatchType != TopUpCampaignMatchRange {
				continue
			}
			lo, hi, err := rangeRuleIntegerBounds(rules[i])
			if err != nil {
				continue
			}
			if baseQuota >= lo && baseQuota <= hi {
				matched = &rules[i]
				break
			}
		}
	}
	if matched == nil {
		return nil, 0, nil
	}
	bonus, err := computeCampaignBonusQuota(baseQuota, *matched)
	if err != nil {
		return nil, 0, err
	}
	if bonus <= 0 {
		return nil, 0, nil
	}
	return matched, bonus, nil
}

func findActiveTopUpCampaignForUpdate(tx *gorm.DB, now int64) (*TopUpCampaign, error) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		return nil, nil
	}
	if !hasTopUpCampaignTable(tx) {
		return nil, nil
	}
	var campaign TopUpCampaign
	err := lockForUpdate(tx).
		Where("status = ? AND start_time <= ? AND end_time > ?", TopUpCampaignStatusEnabled, now, now).
		Order("id ASC").
		First(&campaign).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := campaign.hydrateRules(); err != nil {
		return nil, err
	}
	return &campaign, nil
}

func toPublicTopUpCampaign(campaign *TopUpCampaign, phase string) *PublicTopUpCampaign {
	return &PublicTopUpCampaign{
		Id:                    campaign.Id,
		Name:                  campaign.Name,
		Description:           campaign.Description,
		RuleText:              campaign.RuleText,
		StartTime:             campaign.StartTime,
		EndTime:               campaign.EndTime,
		BannerStartTime:       campaign.BannerStartTime,
		ExcludeReferralRebate: campaign.ExcludeReferralRebate,
		Phase:                 phase,
		Rules:                 campaign.Rules,
	}
}

func GetActiveTopUpCampaign(now int64) (*PublicTopUpCampaign, error) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		return nil, nil
	}
	if !hasTopUpCampaignTable(DB) {
		return nil, nil
	}
	var campaign TopUpCampaign
	err := DB.Where("status = ? AND start_time <= ? AND end_time > ?", TopUpCampaignStatusEnabled, now, now).
		Order("id ASC").
		First(&campaign).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := campaign.hydrateRules(); err != nil {
		return nil, err
	}
	return toPublicTopUpCampaign(&campaign, TopUpCampaignPhaseActive), nil
}

// GetBannerTopUpCampaign returns the campaign that should be shown in the global
// console banner at timestamp now. If an enabled campaign is currently active,
// only that campaign is eligible for the banner so an active campaign and a
// separate warmup campaign are never shown concurrently.
func GetBannerTopUpCampaign(now int64) (*PublicTopUpCampaign, error) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		return nil, nil
	}
	if !hasTopUpCampaignTable(DB) {
		return nil, nil
	}
	var active TopUpCampaign
	err := DB.Where(
		"status = ? AND start_time <= ? AND end_time > ?",
		TopUpCampaignStatusEnabled, now, now,
	).Order("id ASC").First(&active).Error
	if err == nil {
		if !active.ShowBanner || (active.BannerStartTime > 0 && active.BannerStartTime > now) {
			return nil, nil
		}
		if err := active.hydrateRules(); err != nil {
			return nil, err
		}
		return toPublicTopUpCampaign(&active, TopUpCampaignPhaseActive), nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	var upcoming TopUpCampaign
	err = DB.Where(
		"status = ? AND show_banner = ? AND start_time > ? AND (banner_start_time = 0 OR banner_start_time <= ?)",
		TopUpCampaignStatusEnabled, true, now, now,
	).Order("start_time ASC, id ASC").First(&upcoming).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := upcoming.hydrateRules(); err != nil {
		return nil, err
	}
	return toPublicTopUpCampaign(&upcoming, TopUpCampaignPhaseUpcoming), nil
}

func CreateTopUpCampaign(campaign *TopUpCampaign) error {
	if err := validateTopUpCampaignFields(campaign); err != nil {
		return err
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if campaign.Status == TopUpCampaignStatusEnabled {
			if err := checkTopUpCampaignOverlap(tx, 0, campaign, common.GetTimestamp()); err != nil {
				return err
			}
		}
		campaign.TotalRedemptions = 0
		campaign.TotalBaseQuota = 0
		campaign.TotalBonusQuota = 0
		return tx.Create(campaign).Error
	})
}

func UpdateTopUpCampaign(id int, updates *TopUpCampaign) (*TopUpCampaign, error) {
	if id <= 0 {
		return nil, common.NewMessage("ID is empty")
	}
	if err := validateTopUpCampaignFields(updates); err != nil {
		return nil, err
	}
	var existing TopUpCampaign
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).First(&existing, id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Campaign does not exist")
			}
			return err
		}
		if updates.Status == TopUpCampaignStatusEnabled {
			if err := checkTopUpCampaignOverlap(tx, existing.Id, updates, common.GetTimestamp()); err != nil {
				return err
			}
		}
		existing.Name = updates.Name
		existing.Description = updates.Description
		existing.RuleText = updates.RuleText
		existing.Status = updates.Status
		existing.StartTime = updates.StartTime
		existing.EndTime = updates.EndTime
		existing.ShowBanner = updates.ShowBanner
		existing.BannerStartTime = updates.BannerStartTime
		existing.ExcludeReferralRebate = updates.ExcludeReferralRebate
		existing.RulesJSON = updates.RulesJSON
		existing.Rules = updates.Rules
		return tx.Model(&existing).
			Select("name", "description", "rule_text", "status", "start_time", "end_time", "show_banner", "banner_start_time", "exclude_referral_rebate", "rules").
			Updates(&existing).Error
	})
	if err != nil {
		return nil, err
	}
	return &existing, nil
}

func UpdateTopUpCampaignStatus(id int, status int) (*TopUpCampaign, error) {
	if id <= 0 {
		return nil, common.NewMessage("ID is empty")
	}
	if status != TopUpCampaignStatusEnabled && status != TopUpCampaignStatusDisabled {
		return nil, common.NewMessage("Invalid campaign status")
	}
	var existing TopUpCampaign
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).First(&existing, id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Campaign does not exist")
			}
			return err
		}
		if status == TopUpCampaignStatusEnabled {
			if err := checkTopUpCampaignOverlap(tx, existing.Id, &existing, common.GetTimestamp()); err != nil {
				return err
			}
		}
		existing.Status = status
		return tx.Model(&existing).Select("status").Updates(&existing).Error
	})
	if err != nil {
		return nil, err
	}
	if err := existing.hydrateRules(); err != nil {
		return nil, err
	}
	return &existing, nil
}

func DeleteTopUpCampaign(id int) (*TopUpCampaign, error) {
	if id <= 0 {
		return nil, common.NewMessage("ID is empty")
	}
	var existing TopUpCampaign
	if err := DB.First(&existing, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, common.NewMessage("Campaign does not exist")
		}
		return nil, err
	}
	if err := DB.Delete(&existing).Error; err != nil {
		return nil, err
	}
	return &existing, nil
}

func GetTopUpCampaignById(id int) (*TopUpCampaign, error) {
	if id <= 0 {
		return nil, common.NewMessage("ID is empty")
	}
	var campaign TopUpCampaign
	if err := DB.First(&campaign, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, common.NewMessage("Campaign does not exist")
		}
		return nil, err
	}
	if err := campaign.hydrateRules(); err != nil {
		return nil, err
	}
	return &campaign, nil
}

func IsValidTopUpCampaignFilterStatus(status string) bool {
	switch status {
	case "", "active", "upcoming", "ended", "disabled", "enabled":
		return true
	default:
		return false
	}
}

func ListTopUpCampaigns(keyword, status string, offset, limit int) ([]TopUpCampaign, int64, error) {
	query := DB.Model(&TopUpCampaign{})
	trimmed := strings.TrimSpace(keyword)
	if trimmed != "" {
		like := "%" + strings.ToLower(trimmed) + "%"
		if id, err := strconv.Atoi(trimmed); err == nil && id > 0 {
			query = query.Where("LOWER(name) LIKE ? OR id = ?", like, id)
		} else {
			query = query.Where("LOWER(name) LIKE ?", like)
		}
	}

	now := common.GetTimestamp()
	switch status {
	case "active":
		query = query.Where("status = ? AND start_time <= ? AND end_time > ?", TopUpCampaignStatusEnabled, now, now)
	case "upcoming":
		query = query.Where("status = ? AND start_time > ?", TopUpCampaignStatusEnabled, now)
	case "ended":
		query = query.Where("status = ? AND end_time <= ?", TopUpCampaignStatusEnabled, now)
	case "disabled":
		query = query.Where("status = ?", TopUpCampaignStatusDisabled)
	case "enabled":
		query = query.Where("status = ?", TopUpCampaignStatusEnabled)
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []TopUpCampaign{}, 0, nil
	}

	items := make([]TopUpCampaign, 0)
	if err := query.Session(&gorm.Session{}).
		Order("id DESC").
		Offset(max(0, offset)).
		Limit(min(100, max(1, limit))).
		Find(&items).Error; err != nil {
		return nil, 0, err
	}
	for i := range items {
		if err := items[i].hydrateRules(); err != nil {
			return nil, 0, err
		}
	}
	return items, total, nil
}

func ListTopUpCampaignRecords(campaignId int, keyword string, offset, limit int) ([]AdminTopUpCampaignRecord, int64, error) {
	if campaignId <= 0 {
		return nil, 0, common.NewMessage("ID is empty")
	}
	userTable, err := referralTableName(&User{})
	if err != nil {
		return nil, 0, err
	}
	recordTable, err := referralTableName(&TopUpCampaignRecord{})
	if err != nil {
		return nil, 0, err
	}

	query := DB.Table(recordTable+" AS r").
		Joins("LEFT JOIN "+userTable+" AS u ON u.id = r.user_id").
		Where("r.campaign_id = ?", campaignId)

	trimmed := strings.TrimSpace(keyword)
	if trimmed != "" {
		like := "%" + strings.ToLower(trimmed) + "%"
		if numID, convErr := strconv.Atoi(trimmed); convErr == nil && numID > 0 {
			query = query.Where("LOWER(u.username) LIKE ? OR r.user_id = ? OR r.redemption_id = ?", like, numID, numID)
		} else {
			query = query.Where("LOWER(u.username) LIKE ?", like)
		}
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []AdminTopUpCampaignRecord{}, 0, nil
	}

	items := make([]AdminTopUpCampaignRecord, 0)
	if err := query.Session(&gorm.Session{}).
		Select(
			"r.id, r.campaign_id, r.campaign_name, r.user_id, COALESCE(u.username, '') AS username, " +
				"r.redemption_id, r.base_quota, r.bonus_quota, r.rule_match, r.bonus_type, r.bonus_percent, r.created_at",
		).
		Order("r.id DESC").
		Offset(max(0, offset)).
		Limit(min(100, max(1, limit))).
		Scan(&items).Error; err != nil {
		return nil, 0, err
	}
	return items, total, nil
}
