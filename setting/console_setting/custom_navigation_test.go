package console_setting

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidateCustomNavigation(t *testing.T) {
	for _, tc := range []struct{ name, raw, message string }{
		{"empty list", `[]`, ""},
		{"general group", `[{"id":"docs","name":"Docs","url":"https://example.com","group":"general"}]`, ""},
		{"personal group", `[{"id":"docs","name":"Docs","url":"https://example.com","group":"personal"}]`, ""},
		{"explicit external target", `[{"id":"docs","name":"Docs","target":"external","url":"https://example.com","group":"general"}]`, ""},
		{"internal target", `[{"id":"pricing","name":"模型广场","target":"internal","url":"/pricing","group":"general"},{"id":"wallet","name":"充值","target":"internal","url":"/wallet?tab=redeem#top","group":"personal"}]`, ""},
		{"invalid target", `[{"id":"docs","name":"Docs","target":"popup","url":"https://example.com"}]`, "Choose an external link or an internal page"},
		{"invalid group", `[{"id":"docs","name":"Docs","url":"https://example.com","group":"admin"}]`, "Navigation group must be General or Personal"},
		{"multiple pages", `[{"id":"help-1","name":"帮助中心","url":"https://example.com/help?q=1#intro"},{"id":"status_2","name":"Status","url":"http://localhost:8080"}]`, ""},
		{"invalid JSON", `{`, "Invalid custom navigation configuration"},
		{"null list", `null`, "Invalid custom navigation configuration"},
		{"wrong type", `{}`, "Invalid custom navigation configuration"},
		{"missing ID", `[{"name":"Docs","url":"https://example.com"}]`, "Custom navigation IDs must be unique letters, numbers, underscores or hyphens"},
		{"invalid ID", `[{"id":"../docs","name":"Docs","url":"https://example.com"}]`, "Custom navigation IDs must be unique letters, numbers, underscores or hyphens"},
		{"duplicate ID", `[{"id":"docs","name":"Docs","url":"https://example.com"},{"id":"docs","name":"Help","url":"https://example.org"}]`, "Custom navigation IDs must be unique letters, numbers, underscores or hyphens"},
		{"blank name", `[{"id":"docs","name":"  ","url":"https://example.com"}]`, "Navigation name must contain 1 to 80 characters"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateCustomNavigation(tc.raw)
			if tc.message == "" {
				require.NoError(t, err)
				return
			}
			require.Error(t, err)
			assert.EqualError(t, err, tc.message)
		})
	}
}

func TestCustomNavigationURLValidation(t *testing.T) {
	for _, address := range []string{"javascript:alert(1)", "data:text/html,test", "//example.com", "/dashboard", "https:///missing-host", "https://user:secret@example.com", "https://example.com/\n", "https://example.com/\\evil", "https://example.com/" + strings.Repeat("a", 2048)} {
		t.Run("external/"+address, func(t *testing.T) {
			raw, err := common.Marshal([]map[string]string{{"id": "docs", "name": "Docs", "url": address}})
			require.NoError(t, err)
			assert.EqualError(t, ValidateCustomNavigation(string(raw)), "Enter an HTTP or HTTPS URL without embedded credentials (up to 2048 characters)")
		})
	}
	for _, address := range []string{"", "javascript:alert(1)", "data:text/html,test", "https://example.com", "//example.com", "/\\example.com", "/path\n", "/path\x00", "/custom/docs", "/custom/docs/?q=1", "/" + strings.Repeat("a", 2048)} {
		t.Run("internal/"+address, func(t *testing.T) {
			raw, err := common.Marshal([]map[string]string{{"id": "docs", "name": "Docs", "target": "internal", "url": address}})
			require.NoError(t, err)
			assert.EqualError(t, ValidateCustomNavigation(string(raw)), "Choose a valid internal page")
		})
	}
}

func TestCustomNavigationLimits(t *testing.T) {
	raw, err := common.Marshal([]map[string]string{{"id": "docs", "name": strings.Repeat("界", 81), "url": "https://example.com"}})
	require.NoError(t, err)
	assert.EqualError(t, ValidateCustomNavigation(string(raw)), "Navigation name must contain 1 to 80 characters")
	assert.EqualError(t, ValidateCustomNavigation("["+strings.Repeat("{},", 50)+"{}]"), "Custom navigation supports up to 50 entries")
}
