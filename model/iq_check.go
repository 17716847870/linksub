package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	IQCheckStatusSucceeded = "succeeded"
	IQCheckStatusFailed    = "failed"

	IQCheckRetentionDays    = 2
	IQCheckRetentionSeconds = int64(IQCheckRetentionDays * 24 * 3600)

	IQCheckDefaultDisplayHours = 24
	IQCheckMaxDisplayHours     = IQCheckRetentionDays * 24

	IQCheckDefaultIntervalMinutes = 360
	IQCheckMinIntervalMinutes     = 10
	IQCheckMaxIntervalMinutes     = 10080

	IQCheckMaxTargets     = 50
	IQCheckMaxHTMLBytes   = 512 * 1024
	IQCheckMaxPromptRunes = 16000

	iqCheckConfigSingletonID int64 = 1
)

type IQCheckTarget struct {
	Group           string `json:"group"`
	Model           string `json:"model,omitempty"`
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
}

type IQCheckConfigRecord struct {
	ID              int64    `json:"id" gorm:"primaryKey"`
	Enabled         bool     `json:"enabled" gorm:"not null"`
	IntervalMinutes int      `json:"interval_minutes" gorm:"not null"`
	Prompt          LongText `json:"prompt" gorm:"not null"`
	TargetsJSON     LongText `json:"-" gorm:"column:targets_json;not null"`
	UpdatedAt       int64    `json:"updated_at" gorm:"bigint;not null"`
}

func (IQCheckConfigRecord) TableName() string {
	return "iq_check_configs"
}

type IQCheckConfig struct {
	Enabled         bool            `json:"enabled"`
	IntervalMinutes int             `json:"interval_minutes"`
	Prompt          string          `json:"prompt"`
	Targets         []IQCheckTarget `json:"targets"`
	UpdatedAt       int64           `json:"updated_at"`
}

type IQCheckResult struct {
	ID              int64    `json:"id" gorm:"primaryKey"`
	RunID           string   `json:"run_id" gorm:"type:varchar(64);index;not null"`
	GroupName       string   `json:"group_name" gorm:"column:group_name;type:varchar(64);index:idx_iq_check_results_group_created;default:''"`
	ChannelID       int      `json:"channel_id" gorm:"index:idx_iq_check_results_channel_created;not null"`
	ChannelName     string   `json:"channel_name" gorm:"type:varchar(191);not null"`
	Model           string   `json:"model" gorm:"type:varchar(191);index;not null"`
	ReasoningEffort string   `json:"reasoning_effort,omitempty" gorm:"type:varchar(32);default:''"`
	Prompt          LongText `json:"prompt" gorm:"not null"`
	Status          string   `json:"status" gorm:"type:varchar(24);index;not null"`
	HTMLContent     LongText `json:"html_content" gorm:"column:html_content;not null"`
	ErrorMessage    string   `json:"error_message,omitempty" gorm:"type:text"`
	DurationMs      int64    `json:"duration_ms" gorm:"bigint;not null"`
	CreatedAt       int64    `json:"created_at" gorm:"bigint;index:idx_iq_check_results_created;index:idx_iq_check_results_channel_created;index:idx_iq_check_results_group_created;not null"`
}

func (IQCheckResult) TableName() string {
	return "iq_check_results"
}

type IQCheckResultQuery struct {
	Hours         int
	Group         string
	Keyword       string
	IncludeFailed bool
	Page          int
	PageSize      int
}

type IQCheckResultList struct {
	Items           []*IQCheckResult
	Total           int64
	WindowHours     int
	AvailableGroups []string
	LatestCreatedAt int64
}

func IQCheckRetentionCutoff(now int64) int64 {
	return now - IQCheckRetentionSeconds
}

func DefaultIQCheckConfig() IQCheckConfig {
	return IQCheckConfig{
		Enabled:         false,
		IntervalMinutes: IQCheckDefaultIntervalMinutes,
		Prompt:          "",
		Targets:         []IQCheckTarget{},
	}
}

func IsValidIQCheckReasoningEffort(effort string) bool {
	switch strings.ToLower(strings.TrimSpace(effort)) {
	case "", "none", "minimal", "low", "medium", "high", "xhigh", "max":
		return true
	default:
		return false
	}
}

func NormalizeIQCheckReasoningEffort(effort string) string {
	normalized := strings.ToLower(strings.TrimSpace(effort))
	if !IsValidIQCheckReasoningEffort(normalized) {
		return ""
	}
	return normalized
}

func NormalizeIQCheckTargets(targets []IQCheckTarget) []IQCheckTarget {
	if len(targets) == 0 {
		return []IQCheckTarget{}
	}
	seen := make(map[string]struct{}, len(targets))
	normalized := make([]IQCheckTarget, 0, len(targets))
	for _, target := range targets {
		group := strings.TrimSpace(target.Group)
		if group == "" || group == "auto" {
			continue
		}
		if _, dup := seen[group]; dup {
			continue
		}
		seen[group] = struct{}{}
		normalized = append(normalized, IQCheckTarget{
			Group:           group,
			Model:           strings.TrimSpace(target.Model),
			ReasoningEffort: NormalizeIQCheckReasoningEffort(target.ReasoningEffort),
		})
	}
	return normalized
}

func GetIQCheckConfig() (*IQCheckConfig, error) {
	var record IQCheckConfigRecord
	err := DB.Where("id = ?", iqCheckConfigSingletonID).First(&record).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			cfg := DefaultIQCheckConfig()
			return &cfg, nil
		}
		return nil, err
	}

	var targets []IQCheckTarget
	if raw := strings.TrimSpace(string(record.TargetsJSON)); raw != "" {
		if unmarshalErr := common.UnmarshalJsonStr(raw, &targets); unmarshalErr != nil {
			targets = []IQCheckTarget{}
		}
	}
	interval := record.IntervalMinutes
	if interval < IQCheckMinIntervalMinutes || interval > IQCheckMaxIntervalMinutes {
		interval = IQCheckDefaultIntervalMinutes
	}

	return &IQCheckConfig{
		Enabled:         record.Enabled,
		IntervalMinutes: interval,
		Prompt:          string(record.Prompt),
		Targets:         NormalizeIQCheckTargets(targets),
		UpdatedAt:       record.UpdatedAt,
	}, nil
}

func SaveIQCheckConfig(cfg *IQCheckConfig) (*IQCheckConfig, error) {
	if cfg == nil {
		return nil, errors.New("iq check config is required")
	}

	normalizedTargets := NormalizeIQCheckTargets(cfg.Targets)
	targetsBytes, err := common.Marshal(normalizedTargets)
	if err != nil {
		return nil, err
	}

	interval := cfg.IntervalMinutes
	if interval < IQCheckMinIntervalMinutes || interval > IQCheckMaxIntervalMinutes {
		interval = IQCheckDefaultIntervalMinutes
	}

	now := common.GetTimestamp()
	prompt := strings.TrimSpace(cfg.Prompt)
	record := IQCheckConfigRecord{
		ID:              iqCheckConfigSingletonID,
		Enabled:         cfg.Enabled,
		IntervalMinutes: interval,
		Prompt:          LongText(prompt),
		TargetsJSON:     LongText(string(targetsBytes)),
		UpdatedAt:       now,
	}

	err = DB.Transaction(func(tx *gorm.DB) error {
		var existing IQCheckConfigRecord
		findErr := tx.Where("id = ?", iqCheckConfigSingletonID).First(&existing).Error
		if errors.Is(findErr, gorm.ErrRecordNotFound) {
			return tx.Create(&record).Error
		}
		if findErr != nil {
			return findErr
		}
		return tx.Model(&IQCheckConfigRecord{}).
			Where("id = ?", iqCheckConfigSingletonID).
			Updates(map[string]any{
				"enabled":          record.Enabled,
				"interval_minutes": record.IntervalMinutes,
				"prompt":           record.Prompt,
				"targets_json":     record.TargetsJSON,
				"updated_at":       record.UpdatedAt,
			}).Error
	})
	if err != nil {
		return nil, err
	}

	return &IQCheckConfig{
		Enabled:         record.Enabled,
		IntervalMinutes: record.IntervalMinutes,
		Prompt:          prompt,
		Targets:         normalizedTargets,
		UpdatedAt:       now,
	}, nil
}

func CreateIQCheckResult(result *IQCheckResult) error {
	if result == nil {
		return errors.New("iq check result is required")
	}
	if result.CreatedAt == 0 {
		result.CreatedAt = common.GetTimestamp()
	}
	return DB.Create(result).Error
}

func ListIQCheckResults(query IQCheckResultQuery) (*IQCheckResultList, error) {
	windowHours := query.Hours
	if windowHours <= 0 {
		windowHours = IQCheckDefaultDisplayHours
	}
	if windowHours > IQCheckMaxDisplayHours {
		windowHours = IQCheckMaxDisplayHours
	}

	page := max(query.Page, 1)
	pageSize := query.PageSize
	if pageSize <= 0 {
		pageSize = 24
	}
	pageSize = min(pageSize, 60)

	now := common.GetTimestamp()
	retentionCutoff := IQCheckRetentionCutoff(now)
	windowCutoff := max(now-int64(windowHours)*3600, retentionCutoff)

	base := DB.Model(&IQCheckResult{}).Where("created_at > ?", windowCutoff)
	if !query.IncludeFailed {
		base = base.Where("status = ?", IQCheckStatusSucceeded)
	}

	type groupRow struct {
		GroupName string
		LatestAt  int64
	}
	var groupRows []groupRow
	if err := base.Session(&gorm.Session{}).
		Select("group_name, MAX(created_at) AS latest_at").
		Where("group_name <> ''").
		Group("group_name").
		Order("latest_at DESC, group_name ASC").
		Scan(&groupRows).Error; err != nil {
		return nil, err
	}
	availableGroups := make([]string, 0, len(groupRows))
	for _, row := range groupRows {
		if trimmed := strings.TrimSpace(row.GroupName); trimmed != "" {
			availableGroups = append(availableGroups, trimmed)
		}
	}

	var latestRow struct {
		LatestAt int64
	}
	retentionScope := DB.Model(&IQCheckResult{}).Where("created_at > ?", retentionCutoff)
	if !query.IncludeFailed {
		retentionScope = retentionScope.Where("status = ?", IQCheckStatusSucceeded)
	}
	if err := retentionScope.Select("COALESCE(MAX(created_at), 0) AS latest_at").Scan(&latestRow).Error; err != nil {
		return nil, err
	}

	filtered := base.Session(&gorm.Session{})
	if group := strings.TrimSpace(query.Group); group != "" {
		filtered = filtered.Where("group_name = ?", group)
	}
	if keyword := strings.TrimSpace(query.Keyword); keyword != "" {
		likePattern := "%" + strings.ToLower(keyword) + "%"
		filtered = filtered.Where("LOWER(group_name) LIKE ? OR LOWER(model) LIKE ?", likePattern, likePattern)
	}

	var total int64
	if err := filtered.Count(&total).Error; err != nil {
		return nil, err
	}

	var items []*IQCheckResult
	offset := (page - 1) * pageSize
	if err := filtered.Order("created_at DESC, id DESC").
		Offset(offset).
		Limit(pageSize).
		Find(&items).Error; err != nil {
		return nil, err
	}

	return &IQCheckResultList{
		Items:           items,
		Total:           total,
		WindowHours:     windowHours,
		AvailableGroups: availableGroups,
		LatestCreatedAt: latestRow.LatestAt,
	}, nil
}

func DeleteIQCheckResult(id int64) (bool, error) {
	if id <= 0 {
		return false, nil
	}
	res := DB.Where("id = ?", id).Delete(&IQCheckResult{})
	return res.RowsAffected > 0, res.Error
}

func DeleteExpiredIQCheckResults(cutoff int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 200
	}
	var ids []int64
	if err := DB.Model(&IQCheckResult{}).
		Where("created_at <= ?", cutoff).
		Order("created_at ASC, id ASC").
		Limit(limit).
		Pluck("id", &ids).Error; err != nil {
		return 0, err
	}
	if len(ids) == 0 {
		return 0, nil
	}
	res := DB.Where("id IN ?", ids).Delete(&IQCheckResult{})
	return res.RowsAffected, res.Error
}

func ListChannelsForIQCheck() ([]*Channel, error) {
	var channels []*Channel
	err := DB.Model(&Channel{}).
		Select("id", "name", "type", "status", "priority", "weight", "test_model", "models", commonGroupCol).
		Order("COALESCE(priority, 0) DESC, id ASC").
		Find(&channels).Error
	return channels, err
}
