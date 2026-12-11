package operation_setting

import (
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

const (
	LogMaxRangeDaysOptionKey     = "log_setting.max_range_days"
	LogAutoCleanEnabledOptionKey = "log_setting.auto_clean_enabled"
	LogRetentionDaysOptionKey    = "log_setting.retention_days"
	DefaultLogRetentionDays      = 7
)

// LogSetting controls usage log query bounds, user export, and automatic log retention.
type LogSetting struct {
	// UserExportEnabled lets regular users export their own usage logs.
	// Administrators can always export.
	UserExportEnabled bool `json:"user_export_enabled"`
	// MaxRangeDays is the longest time range a user can search in their logs
	// and dashboard, and the longest range any export can cover.
	MaxRangeDays int `json:"max_range_days"`
	// AutoCleanEnabled schedules hourly throttled deletion of logs older than RetentionDays.
	AutoCleanEnabled bool `json:"auto_clean_enabled"`
	// RetentionDays is the number of days to retain usage logs when AutoCleanEnabled is true.
	RetentionDays int `json:"retention_days"`
}

var logSetting = LogSetting{
	UserExportEnabled: true,
	MaxRangeDays:      365,
	AutoCleanEnabled:  false,
	RetentionDays:     DefaultLogRetentionDays,
}

func init() {
	config.GlobalConfig.Register("log_setting", &logSetting)
}

func GetLogSetting() *LogSetting {
	return &logSetting
}

func (s *LogSetting) MaxRangeSeconds() int64 {
	return int64(max(s.MaxRangeDays, 1)) * 24 * 60 * 60
}

func (s *LogSetting) RetentionSeconds() int64 {
	return int64(max(s.RetentionDays, 1)) * 24 * 60 * 60
}

func ValidateLogMaxRangeDays(value string) error {
	days, err := strconv.Atoi(value)
	if err != nil || days < 1 {
		return common.NewMessage("The longest log time range must be at least 1 day")
	}
	return nil
}

func ValidateLogRetentionDays(value string) error {
	days, err := strconv.Atoi(value)
	if err != nil || days < 1 {
		return common.NewMessage("Log retention days must be at least 1 day")
	}
	return nil
}
