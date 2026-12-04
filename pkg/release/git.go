package release

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
)

const (
	AuthModePublicOrSSH = "public_or_ssh"
	AuthModeHTTPSPAT    = "https_pat"
)

var branchNamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`)

type GitAuthConfig struct {
	RepoURL  string `json:"repo_url"`
	Branch   string `json:"branch"`
	AuthMode string `json:"auth_mode"`
	Username string `json:"username"`
	Token    string `json:"token,omitempty"`
}

type GitSummary struct {
	Available     bool   `json:"available"`
	OriginURL     string `json:"origin_url"`
	Branch        string `json:"branch"`
	CommitSHA     string `json:"commit_sha"`
	CommitSubject string `json:"commit_subject"`
	Dirty         bool   `json:"dirty"`
}

type CommitInfo struct {
	SHA     string `json:"sha"`
	Subject string `json:"subject"`
	Author  string `json:"author"`
	Date    string `json:"date"`
}

type PreflightRequest struct {
	Mode string `json:"mode"` // "local" or "fetch"
	GitAuthConfig
}

type PreflightResult struct {
	Mode          string       `json:"mode"`
	CurrentCommit string       `json:"current_commit"`
	TargetCommit  string       `json:"target_commit"`
	TargetBranch  string       `json:"target_branch"`
	UpToDate      bool         `json:"up_to_date"`
	CommitsAhead  []CommitInfo `json:"commits_ahead"`
	DiffAnalysis
}

func ValidateRepoURL(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return errors.New("git repository URL is required")
	}
	if strings.HasPrefix(trimmed, "-") || strings.ContainsAny(trimmed, " \t\r\n") {
		return errors.New("invalid git repository URL")
	}
	if strings.HasPrefix(trimmed, "git@") {
		if !strings.Contains(trimmed, ":") {
			return errors.New("invalid SSH git repository URL")
		}
		return nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return errors.New("invalid git repository URL")
	}
	switch parsed.Scheme {
	case "https", "http", "ssh":
	default:
		return errors.New("unsupported git repository URL scheme")
	}
	if parsed.Host == "" {
		return errors.New("git repository URL must include a host")
	}
	if parsed.User != nil {
		return errors.New("do not embed credentials in repository URL; configure PAT separately")
	}
	return nil
}

func ValidateBranch(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return errors.New("git branch is required")
	}
	if strings.Contains(trimmed, "..") || strings.HasSuffix(trimmed, "/") || strings.HasSuffix(trimmed, ".lock") {
		return errors.New("invalid git branch name")
	}
	if !branchNamePattern.MatchString(trimmed) {
		return errors.New("invalid git branch name")
	}
	return nil
}

func RedactSecrets(text string, secrets ...string) string {
	redacted := text
	for _, secret := range secrets {
		if secret == "" {
			continue
		}
		redacted = strings.ReplaceAll(redacted, secret, "***")
	}
	return redacted
}

func runGit(ctx context.Context, workspace string, auth *GitAuthConfig, args ...string) (string, error) {
	fullArgs := append([]string{"-c", "safe.directory=*"}, args...)
	cmd := exec.CommandContext(ctx, "git", fullArgs...)
	cmd.Dir = workspace
	env := append(os.Environ(), "GIT_TERMINAL_PROMPT=0")

	var askpassPath string
	var secretToRedact string
	if auth != nil && auth.AuthMode == AuthModeHTTPSPAT && strings.TrimSpace(auth.Token) != "" {
		tmpFile, err := os.CreateTemp("", "newapi-askpass-*.sh")
		if err != nil {
			return "", fmt.Errorf("create askpass helper: %w", err)
		}
		askpassPath = tmpFile.Name()
		defer os.Remove(askpassPath)
		script := "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' \"$NEWAPI_GIT_USERNAME\" ;;\n  *) printf '%s\\n' \"$NEWAPI_GIT_TOKEN\" ;;\nesac\n"
		if _, err := tmpFile.WriteString(script); err != nil {
			_ = tmpFile.Close()
			return "", fmt.Errorf("write askpass helper: %w", err)
		}
		if err := tmpFile.Chmod(0o700); err != nil {
			_ = tmpFile.Close()
			return "", fmt.Errorf("chmod askpass helper: %w", err)
		}
		if err := tmpFile.Close(); err != nil {
			return "", fmt.Errorf("close askpass helper: %w", err)
		}
		username := strings.TrimSpace(auth.Username)
		if username == "" {
			username = "x-access-token"
		}
		secretToRedact = auth.Token
		env = append(env,
			"GIT_ASKPASS="+askpassPath,
			"NEWAPI_GIT_USERNAME="+username,
			"NEWAPI_GIT_TOKEN="+auth.Token,
		)
	}
	cmd.Env = env

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err != nil {
		detail := strings.TrimSpace(RedactSecrets(stderr.String(), secretToRedact))
		if detail == "" {
			detail = RedactSecrets(err.Error(), secretToRedact)
		}
		return "", fmt.Errorf("git %s failed: %s", strings.Join(args, " "), detail)
	}
	return RedactSecrets(stdout.String(), secretToRedact), nil
}

func ReadGitSummary(ctx context.Context, workspace string) GitSummary {
	if _, err := runGit(ctx, workspace, nil, "rev-parse", "--is-inside-work-tree"); err != nil {
		return GitSummary{Available: false}
	}
	summary := GitSummary{Available: true}
	if out, err := runGit(ctx, workspace, nil, "remote", "get-url", "origin"); err == nil {
		summary.OriginURL = strings.TrimSpace(out)
	}
	if out, err := runGit(ctx, workspace, nil, "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
		summary.Branch = strings.TrimSpace(out)
	}
	if out, err := runGit(ctx, workspace, nil, "rev-parse", "--short=10", "HEAD"); err == nil {
		summary.CommitSHA = strings.TrimSpace(out)
	}
	if out, err := runGit(ctx, workspace, nil, "log", "-1", "--format=%s"); err == nil {
		summary.CommitSubject = strings.TrimSpace(out)
	}
	if out, err := runGit(ctx, workspace, nil, "status", "--porcelain"); err == nil {
		summary.Dirty = strings.TrimSpace(out) != ""
	}
	return summary
}

func RunPreflight(ctx context.Context, workspace string, req PreflightRequest) (*PreflightResult, error) {
	summary := ReadGitSummary(ctx, workspace)
	if !summary.Available {
		return nil, errors.New("workspace is not a git repository")
	}

	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		mode = "local"
	}
	if mode != "local" && mode != "fetch" {
		return nil, errors.New("invalid preflight mode")
	}

	result := &PreflightResult{
		Mode:          mode,
		CurrentCommit: summary.CommitSHA,
		TargetBranch:  summary.Branch,
		CommitsAhead:  []CommitInfo{},
	}

	if mode == "local" {
		statusOut, err := runGit(ctx, workspace, nil, "status", "--porcelain")
		if err != nil {
			return nil, err
		}
		changedFiles := make([]string, 0)
		for line := range strings.SplitSeq(statusOut, "\n") {
			if len(line) < 4 {
				continue
			}
			path := strings.TrimSpace(line[3:])
			if _, after, ok := strings.Cut(path, " -> "); ok {
				path = strings.TrimSpace(after)
			}
			if path != "" {
				changedFiles = append(changedFiles, path)
			}
		}
		diffText, err := runGit(ctx, workspace, nil, "diff", "HEAD")
		if err != nil {
			return nil, err
		}
		result.TargetCommit = summary.CommitSHA
		result.UpToDate = len(changedFiles) == 0
		result.DiffAnalysis = AnalyzeGitDiff(changedFiles, diffText)
		return result, nil
	}

	repoURL := strings.TrimSpace(req.RepoURL)
	if repoURL == "" {
		repoURL = summary.OriginURL
	}
	if err := ValidateRepoURL(repoURL); err != nil {
		return nil, err
	}
	branch := strings.TrimSpace(req.Branch)
	if branch == "" {
		branch = summary.Branch
	}
	if branch == "" || branch == "HEAD" {
		branch = "main"
	}
	if err := ValidateBranch(branch); err != nil {
		return nil, err
	}
	result.TargetBranch = branch

	if _, err := runGit(ctx, workspace, &req.GitAuthConfig, "fetch", "--no-tags", repoURL, branch); err != nil {
		return nil, err
	}
	targetSHA, err := runGit(ctx, workspace, nil, "rev-parse", "--short=10", "FETCH_HEAD")
	if err != nil {
		return nil, err
	}
	result.TargetCommit = strings.TrimSpace(targetSHA)

	logOut, err := runGit(ctx, workspace, nil, "log", "HEAD..FETCH_HEAD", "--max-count=50", "--format=%h%x1f%s%x1f%an%x1f%cI")
	if err != nil {
		return nil, err
	}
	for line := range strings.SplitSeq(strings.TrimSpace(logOut), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, "\x1f")
		if len(parts) < 4 {
			continue
		}
		result.CommitsAhead = append(result.CommitsAhead, CommitInfo{
			SHA:     parts[0],
			Subject: parts[1],
			Author:  parts[2],
			Date:    parts[3],
		})
	}
	result.UpToDate = len(result.CommitsAhead) == 0

	filesOut, err := runGit(ctx, workspace, nil, "diff", "--name-only", "HEAD..FETCH_HEAD")
	if err != nil {
		return nil, err
	}
	changedFiles := make([]string, 0)
	for line := range strings.SplitSeq(strings.TrimSpace(filesOut), "\n") {
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			changedFiles = append(changedFiles, trimmed)
		}
	}
	diffText, err := runGit(ctx, workspace, nil, "diff", "HEAD..FETCH_HEAD")
	if err != nil {
		return nil, err
	}
	result.DiffAnalysis = AnalyzeGitDiff(changedFiles, diffText)
	return result, nil
}

// PullBranch fetches and fast-forwards the workspace to the requested repository branch.
func PullBranch(ctx context.Context, workspace string, auth GitAuthConfig) (string, error) {
	if err := ValidateRepoURL(auth.RepoURL); err != nil {
		return "", err
	}
	if err := ValidateBranch(auth.Branch); err != nil {
		return "", err
	}
	if _, err := runGit(ctx, workspace, &auth, "fetch", "--no-tags", strings.TrimSpace(auth.RepoURL), strings.TrimSpace(auth.Branch)); err != nil {
		return "", err
	}
	if _, err := runGit(ctx, workspace, nil, "merge", "--ff-only", "FETCH_HEAD"); err != nil {
		return "", err
	}
	sha, err := runGit(ctx, workspace, nil, "rev-parse", "--short=10", "HEAD")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(sha), nil
}
