package release

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAnalyzeGitDiff(t *testing.T) {
	t.Run("additive model and frontend changes recommend blue_green", func(t *testing.T) {
		diff := `+++ b/model/user.go
+	NewFlag bool
+++ b/web/src/features/release-center/index.tsx
+export function ReleaseCenter() {}
`
		got := AnalyzeGitDiff([]string{"model/user.go", "web/src/features/release-center/index.tsx"}, diff)
		assert.True(t, got.BackendChanged)
		assert.True(t, got.FrontendChanged)
		assert.Equal(t, []string{"model/user.go"}, got.MigrationFiles)
		assert.Equal(t, RiskLevelSafe, got.RiskLevel)
		assert.Equal(t, ModeBlueGreen, got.RecommendedMode)
		assert.Empty(t, got.Risks)
	})

	t.Run("destructive DDL switches recommendation to maintenance_window", func(t *testing.T) {
		diff := `+++ b/model/main.go
+	db.Migrator().DropColumn(&User{}, "legacy_col")
+++ b/migrations/001.sql
+ALTER TABLE users DROP COLUMN old_field;
+-- DROP TABLE comment_ignored;
`
		got := AnalyzeGitDiff([]string{"model/main.go", "migrations/001.sql"}, diff)
		assert.Equal(t, RiskLevelDestructive, got.RiskLevel)
		assert.Equal(t, ModeMaintenanceWindow, got.RecommendedMode)
		require.Len(t, got.Risks, 2)
		assert.Equal(t, "GORM DropColumn / DropTable", got.Risks[0].Rule)
		assert.Equal(t, "DROP COLUMN", got.Risks[1].Rule)
	})

	t.Run("validation rejects flag injection and embedded credentials", func(t *testing.T) {
		assert.NoError(t, ValidateRepoURL("https://github.com/org/repo.git"))
		assert.NoError(t, ValidateRepoURL("git@github.com:org/repo.git"))
		assert.Error(t, ValidateRepoURL("--upload-pack=sh"))
		assert.Error(t, ValidateRepoURL("https://user:secret@github.com/org/repo.git"))
		assert.NoError(t, ValidateBranch("main"))
		assert.NoError(t, ValidateBranch("release/v1.2"))
		assert.Error(t, ValidateBranch("-bad"))
		assert.Error(t, ValidateBranch("main..other"))
		assert.Equal(t, "token=***", RedactSecrets("token=ghp_12345", "ghp_12345"))
	})
}
