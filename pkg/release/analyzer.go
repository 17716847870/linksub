package release

import (
	"regexp"
	"slices"
	"strings"
)

const (
	RiskLevelSafe        = "safe"
	RiskLevelWarning     = "warning"
	RiskLevelDestructive = "destructive"

	ModeBlueGreen         = "blue_green"
	ModeMaintenanceWindow = "maintenance_window"
)

type MigrationRisk struct {
	File     string `json:"file"`
	Severity string `json:"severity"`
	Rule     string `json:"rule"`
	Snippet  string `json:"snippet"`
}

type DiffAnalysis struct {
	ChangedFiles    []string        `json:"changed_files"`
	BackendChanged  bool            `json:"backend_changed"`
	FrontendChanged bool            `json:"frontend_changed"`
	MigrationFiles  []string        `json:"migration_files"`
	RiskLevel       string          `json:"risk_level"`
	Risks           []MigrationRisk `json:"risks"`
	RecommendedMode string          `json:"recommended_mode"`
}

type ddlRule struct {
	name     string
	severity string
	pattern  *regexp.Regexp
}

var ddlRules = []ddlRule{
	{name: "DROP TABLE", severity: RiskLevelDestructive, pattern: regexp.MustCompile(`(?i)\bDROP\s+TABLE\b`)},
	{name: "DROP COLUMN", severity: RiskLevelDestructive, pattern: regexp.MustCompile(`(?i)\bDROP\s+COLUMN\b`)},
	{name: "RENAME COLUMN", severity: RiskLevelDestructive, pattern: regexp.MustCompile(`(?i)\bRENAME\s+(COLUMN|TO)\b`)},
	{name: "ALTER COLUMN TYPE", severity: RiskLevelDestructive, pattern: regexp.MustCompile(`(?i)\b(ALTER\s+COLUMN\b.*\bTYPE\b|MODIFY\s+COLUMN\b)`)},
	{name: "GORM DropColumn / DropTable", severity: RiskLevelDestructive, pattern: regexp.MustCompile(`\.(DropColumn|DropTable)\s*\(`)},
	{name: "GORM RenameColumn / RenameTable", severity: RiskLevelDestructive, pattern: regexp.MustCompile(`\.(RenameColumn|RenameTable)\s*\(`)},
	{name: "GORM AlterColumn", severity: RiskLevelWarning, pattern: regexp.MustCompile(`\.AlterColumn\s*\(`)},
	{name: "ADD COLUMN NOT NULL without DEFAULT", severity: RiskLevelWarning, pattern: regexp.MustCompile(`(?i)\bADD\s+COLUMN\b[^;\n]*\bNOT\s+NULL\b`)},
}

func isMigrationRelevantFile(path string) bool {
	lower := strings.ToLower(path)
	if strings.HasSuffix(lower, ".sql") {
		return true
	}
	if strings.HasPrefix(lower, "model/") && strings.HasSuffix(lower, ".go") && !strings.HasSuffix(lower, "_test.go") {
		return true
	}
	return strings.Contains(lower, "migration") && !strings.HasSuffix(lower, "_test.go")
}

// AnalyzeGitDiff inspects changed file paths and unified diff text to determine
// release scope (backend/frontend), SQL/GORM migration risks, and recommended
// deployment strategy (blue_green vs maintenance_window).
func AnalyzeGitDiff(changedFiles []string, unifiedDiff string) DiffAnalysis {
	analysis := DiffAnalysis{
		ChangedFiles:    make([]string, 0, len(changedFiles)),
		MigrationFiles:  []string{},
		RiskLevel:       RiskLevelSafe,
		Risks:           []MigrationRisk{},
		RecommendedMode: ModeBlueGreen,
	}

	for _, raw := range changedFiles {
		file := strings.TrimSpace(raw)
		if file == "" || slices.Contains(analysis.ChangedFiles, file) {
			continue
		}
		analysis.ChangedFiles = append(analysis.ChangedFiles, file)
		if strings.HasPrefix(file, "web/") {
			analysis.FrontendChanged = true
		} else if strings.HasSuffix(file, ".go") || file == "go.mod" || file == "go.sum" || file == "Dockerfile" {
			analysis.BackendChanged = true
		}
		if isMigrationRelevantFile(file) {
			analysis.MigrationFiles = append(analysis.MigrationFiles, file)
		}
	}

	currentFile := ""
	seen := make(map[string]struct{})
	for line := range strings.SplitSeq(unifiedDiff, "\n") {
		if after, ok := strings.CutPrefix(line, "+++ b/"); ok {
			currentFile = strings.TrimSpace(after)
			continue
		}
		if currentFile == "" || !isMigrationRelevantFile(currentFile) {
			continue
		}
		if !strings.HasPrefix(line, "+") || strings.HasPrefix(line, "+++") {
			continue
		}
		added := strings.TrimSpace(strings.TrimPrefix(line, "+"))
		if added == "" || strings.HasPrefix(added, "//") || strings.HasPrefix(added, "--") {
			continue
		}
		for _, rule := range ddlRules {
			if !rule.pattern.MatchString(added) {
				continue
			}
			// Ignore ADD COLUMN NOT NULL when a DEFAULT is also specified.
			if rule.name == "ADD COLUMN NOT NULL without DEFAULT" && strings.Contains(strings.ToUpper(added), "DEFAULT") {
				continue
			}
			dedupKey := currentFile + "\x00" + rule.name + "\x00" + added
			if _, exists := seen[dedupKey]; exists {
				continue
			}
			seen[dedupKey] = struct{}{}
			snippet := added
			if len(snippet) > 140 {
				snippet = snippet[:140] + "..."
			}
			analysis.Risks = append(analysis.Risks, MigrationRisk{
				File:     currentFile,
				Severity: rule.severity,
				Rule:     rule.name,
				Snippet:  snippet,
			})
			if rule.severity == RiskLevelDestructive {
				analysis.RiskLevel = RiskLevelDestructive
				analysis.RecommendedMode = ModeMaintenanceWindow
			} else if analysis.RiskLevel == RiskLevelSafe {
				analysis.RiskLevel = RiskLevelWarning
			}
		}
	}

	return analysis
}
