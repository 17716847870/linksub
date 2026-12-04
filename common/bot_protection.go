package common

import "strings"

// BotProtectionSettings is a consistent snapshot of the active provider and its credentials.
// TurnstileCheckEnabled remains the master switch for existing installations.
type BotProtectionSettings struct {
	Enabled         bool
	Provider        string
	SiteKey         string
	SecretKey       string
	Region          string
	Prefix          string
	SceneID         string
	AccessKeyID     string
	AccessKeySecret string
}

func GetBotProtectionSettings() BotProtectionSettings {
	OptionMapRWMutex.RLock()
	defer OptionMapRWMutex.RUnlock()
	settings := BotProtectionSettings{
		Enabled:         TurnstileCheckEnabled,
		Provider:        OptionMap["BotProtectionProvider"],
		SiteKey:         TurnstileSiteKey,
		SecretKey:       TurnstileSecretKey,
		Region:          OptionMap["AliyunCaptchaRegion"],
		Prefix:          OptionMap["AliyunCaptchaPrefix"],
		SceneID:         OptionMap["AliyunCaptchaSceneId"],
		AccessKeyID:     OptionMap["AliyunCaptchaAccessKeyId"],
		AccessKeySecret: OptionMap["AliyunCaptchaAccessKeySecret"],
	}
	if settings.Provider == "" {
		settings.Provider = "turnstile"
	}
	if settings.Region == "" {
		settings.Region = "cn"
	}
	return settings
}

func (s BotProtectionSettings) Configured() bool {
	if s.Provider == "turnstile" {
		return s.SiteKey != "" && s.SecretKey != ""
	}
	return s.Provider == "aliyun" && (s.Region == "cn" || s.Region == "sgp") &&
		s.Prefix != "" && s.SceneID != "" && s.AccessKeyID != "" && s.AccessKeySecret != ""
}

// ValidateBotProtectionOption prevents activating an incomplete provider or silently
// disabling protection by clearing a required field while it is enabled.
func ValidateBotProtectionOption(key, value string) error {
	s := GetBotProtectionSettings()
	switch key {
	case "TurnstileCheckEnabled":
		if value != "true" && value != "false" {
			return NewMessage("Invalid parameters")
		}
		s.Enabled = value == "true"
	case "BotProtectionProvider":
		if value != "turnstile" && value != "aliyun" {
			return NewMessage("Invalid bot protection provider")
		}
		s.Provider = value
	case "AliyunCaptchaRegion":
		if value != "cn" && value != "sgp" {
			return NewMessage("Invalid captcha region")
		}
		s.Region = value
	case "TurnstileSiteKey":
		s.SiteKey = value
	case "TurnstileSecretKey":
		s.SecretKey = value
	case "AliyunCaptchaPrefix":
		s.Prefix = value
	case "AliyunCaptchaSceneId":
		s.SceneID = value
	case "AliyunCaptchaAccessKeyId":
		s.AccessKeyID = value
	case "AliyunCaptchaAccessKeySecret":
		s.AccessKeySecret = value
	default:
		return nil
	}
	if key != "TurnstileCheckEnabled" && (len(value) > 512 || strings.TrimSpace(value) != value || strings.ContainsAny(value, "\r\n\t")) {
		return NewMessage("Invalid bot protection configuration")
	}
	if s.Enabled && !s.Configured() {
		return NewMessage("Complete the selected bot protection provider settings before enabling it")
	}
	return nil
}
