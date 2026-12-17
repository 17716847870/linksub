package console_setting

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidateAnnouncementsTitleAndPopup(t *testing.T) {
	validWithMeta := `[{"id":1,"title":"Ultrafast 涨价通知","content":"0.19 -> 0.22","publishDate":"2026-12-09T10:14:40Z","type":"ongoing","popup":true,"extra":"晚点看看"}]`
	require.NoError(t, ValidateConsoleSettings(validWithMeta, "Announcements"))

	// Legacy announcements without title/popup remain valid.
	validLegacy := `[{"id":2,"content":"Legacy announcement","publishDate":"2026-12-09T10:14:40Z","type":"default"}]`
	require.NoError(t, ValidateConsoleSettings(validLegacy, "Announcements"))

	// Content up to 2000 characters is accepted.
	longContent := `[{"id":3,"content":"` + strings.Repeat("a", 1200) + `","publishDate":"2026-12-09T10:14:40Z","type":"default"}]`
	require.NoError(t, ValidateConsoleSettings(longContent, "Announcements"))

	// Title exceeding 100 UTF-16 code units is rejected.
	longTitle := `[{"id":4,"title":"` + strings.Repeat("t", 101) + `","content":"ok","publishDate":"2026-12-09T10:14:40Z","type":"default"}]`
	err := ValidateConsoleSettings(longTitle, "Announcements")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "title cannot exceed 100 characters")

	// Non-boolean popup flag is rejected.
	invalidPopup := `[{"id":5,"content":"ok","publishDate":"2026-12-09T10:14:40Z","type":"default","popup":"yes"}]`
	err = ValidateConsoleSettings(invalidPopup, "Announcements")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "invalid popup flag")
}
