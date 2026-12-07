package console_setting

import (
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

var customNavigationID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// ValidateCustomNavigation validates the ordered list published to console users.
func ValidateCustomNavigation(raw string) error {
	var entries []struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Target string `json:"target"`
		URL    string `json:"url"`
		Group  string `json:"group"`
	}
	if err := common.UnmarshalJsonStr(raw, &entries); err != nil || entries == nil {
		return common.NewMessage("Invalid custom navigation configuration")
	}
	if len(entries) > 50 {
		return common.NewMessage("Custom navigation supports up to 50 entries")
	}
	seen := make(map[string]bool, len(entries))
	for _, entry := range entries {
		if !customNavigationID.MatchString(entry.ID) || seen[entry.ID] {
			return common.NewMessage("Custom navigation IDs must be unique letters, numbers, underscores or hyphens")
		}
		seen[entry.ID] = true
		if entry.Group != "" && entry.Group != "general" && entry.Group != "personal" {
			return common.NewMessage("Navigation group must be General or Personal")
		}
		if strings.TrimSpace(entry.Name) == "" || utf8.RuneCountInString(entry.Name) > 80 {
			return common.NewMessage("Navigation name must contain 1 to 80 characters")
		}
		switch entry.Target {
		case "", "external":
			if !validExternalNavigationURL(entry.URL) {
				return common.NewMessage("Enter an HTTP or HTTPS URL without embedded credentials (up to 2048 characters)")
			}
		case "internal":
			if !validInternalNavigationURL(entry.URL) || isSelfCustomNavigationPath(entry.URL, entry.ID) {
				return common.NewMessage("Choose a valid internal page")
			}
		default:
			return common.NewMessage("Choose an external link or an internal page")
		}
	}
	return nil
}

// Shared by sidebar embeds and wallet links; credentials and ambiguous URLs
// must never be published as navigation destinations.
func validExternalNavigationURL(value string) bool {
	parsed, err := url.Parse(value)
	return err == nil && parsed.Hostname() != "" && parsed.User == nil &&
		(parsed.Scheme == "https" || parsed.Scheme == "http") &&
		strings.HasPrefix(value, parsed.Scheme+"://") &&
		!strings.ContainsAny(value, "\\ \t\r\n") && len(value) <= 2048
}

// Shared by sidebar internal links and wallet buttons; destinations must be
// site-relative paths that cannot resolve to another origin.
func validInternalNavigationURL(value string) bool {
	parsed, err := url.Parse(value)
	return err == nil && strings.HasPrefix(value, "/") && !strings.HasPrefix(value, "//") &&
		!parsed.IsAbs() && parsed.Host == "" &&
		!strings.ContainsAny(value, "\\ \t\r\n") && len(value) <= 2048
}

func isSelfCustomNavigationPath(value, id string) bool {
	parsed, err := url.Parse(value)
	if err != nil {
		return false
	}
	return strings.TrimRight(parsed.Path, "/") == "/custom/"+id
}
