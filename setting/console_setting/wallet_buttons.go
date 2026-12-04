package console_setting

import (
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

func ValidateWalletButtons(raw string) error {
	var buttons []struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Target string `json:"target"`
		URL    string `json:"url"`
	}
	if err := common.UnmarshalJsonStr(raw, &buttons); err != nil || buttons == nil {
		return common.NewMessage("Invalid wallet button configuration")
	}
	if len(buttons) > 20 {
		return common.NewMessage("Wallet supports up to 20 custom buttons")
	}
	seen := make(map[string]bool, len(buttons))
	for _, button := range buttons {
		if !customNavigationID.MatchString(button.ID) || seen[button.ID] {
			return common.NewMessage("Button IDs must be unique letters, numbers, underscores or hyphens")
		}
		seen[button.ID] = true
		if strings.TrimSpace(button.Name) == "" || utf8.RuneCountInString(button.Name) > 80 {
			return common.NewMessage("Button text must contain 1 to 80 characters")
		}
		switch button.Target {
		case "external":
			if !validExternalNavigationURL(button.URL) {
				return common.NewMessage("Enter an HTTP or HTTPS URL without embedded credentials (up to 2048 characters)")
			}
		case "internal":
			parsed, err := url.Parse(button.URL)
			if err != nil || !strings.HasPrefix(button.URL, "/") || strings.HasPrefix(button.URL, "//") ||
				parsed.IsAbs() || parsed.Host != "" || strings.ContainsAny(button.URL, "\\ \t\r\n") || len(button.URL) > 2048 {
				return common.NewMessage("Choose a valid internal page")
			}
		default:
			return common.NewMessage("Choose an external link or an internal page")
		}
	}
	return nil
}
