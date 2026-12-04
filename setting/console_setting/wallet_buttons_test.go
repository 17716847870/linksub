package console_setting

import (
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidateWalletButtons(t *testing.T) {
	for _, tc := range []struct {
		name, raw string
		valid     bool
	}{
		{"empty", `[]`, true},
		{"external and built-in and custom pages", `[{"id":"support","name":"Support","target":"external","url":"https://example.com/help"},{"id":"invite","name":"邀请返利","target":"internal","url":"/referrals"},{"id":"docs","name":"Docs","target":"internal","url":"/custom/docs"}]`, true},
		{"invalid JSON", `{`, false},
		{"null", `null`, false},
		{"wrong shape", `{}`, false},
		{"unknown target", `[{"id":"a","name":"A","target":"popup","url":"https://example.com"}]`, false},
		{"missing ID", `[{"name":"A","target":"internal","url":"/wallet"}]`, false},
		{"blank label", `[{"id":"a","name":" ","target":"internal","url":"/wallet"}]`, false},
		{"duplicate IDs", `[{"id":"a","name":"A","target":"internal","url":"/wallet"},{"id":"a","name":"B","target":"internal","url":"/profile"}]`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateWalletButtons(tc.raw)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestWalletButtonDestinations(t *testing.T) {
	for _, target := range []string{"internal", "external"} {
		for _, address := range []string{"", "javascript:alert(1)", "data:text/html,test", "//example.com", "/\\example.com", "https://user:secret@example.com", "/path\n", "/path\x00", "/" + strings.Repeat("a", 2048)} {
			t.Run(target+"/"+address, func(t *testing.T) {
				raw, err := common.Marshal([]map[string]string{{"id": "a", "name": "A", "target": target, "url": address}})
				require.NoError(t, err)
				assert.Error(t, ValidateWalletButtons(string(raw)))
			})
		}
	}
	assert.Error(t, ValidateWalletButtons(`[{"id":"a","name":"A","target":"external","url":"/profile"}]`))
	assert.Error(t, ValidateWalletButtons(`[{"id":"a","name":"A","target":"internal","url":"https://example.com"}]`))
}

func TestWalletButtonLimits(t *testing.T) {
	entries := make([]map[string]string, 20)
	for i := range entries {
		entries[i] = map[string]string{"id": fmt.Sprint(i), "name": strings.Repeat("界", 80), "target": "internal", "url": "/wallet"}
	}
	raw, err := common.Marshal(entries)
	require.NoError(t, err)
	require.NoError(t, ValidateWalletButtons(string(raw)))
	entries = append(entries, map[string]string{"id": "extra", "name": "Extra", "target": "internal", "url": "/wallet"})
	raw, err = common.Marshal(entries)
	require.NoError(t, err)
	assert.EqualError(t, ValidateWalletButtons(string(raw)), "Wallet supports up to 20 custom buttons")
	entries = entries[:1]
	entries[0]["name"] = strings.Repeat("界", 81)
	raw, err = common.Marshal(entries)
	require.NoError(t, err)
	assert.EqualError(t, ValidateWalletButtons(string(raw)), "Button text must contain 1 to 80 characters")
}
