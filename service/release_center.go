package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/release"
)

const (
	OptionReleaseCenterGitRepoURL  = "ReleaseCenterGitRepoURL"
	OptionReleaseCenterGitBranch   = "ReleaseCenterGitBranch"
	OptionReleaseCenterGitAuthMode = "ReleaseCenterGitAuthMode"
	OptionReleaseCenterGitUsername = "ReleaseCenterGitUsername"
	OptionReleaseCenterGitToken    = "ReleaseCenterGitToken"
)

type ReleaseCenterConfig struct {
	RepoURL  string `json:"repo_url"`
	Branch   string `json:"branch"`
	AuthMode string `json:"auth_mode"`
	Username string `json:"username"`
	HasToken bool   `json:"has_token"`
}

type ReleaseCenterConfigUpdate struct {
	RepoURL    string `json:"repo_url"`
	Branch     string `json:"branch"`
	AuthMode   string `json:"auth_mode"`
	Username   string `json:"username"`
	Token      string `json:"token,omitempty"`
	ClearToken bool   `json:"clear_token,omitempty"`
}

type ReleaseAgentSlotStatus struct {
	Slot    string `json:"slot"`
	Service string `json:"service"`
	Running bool   `json:"running"`
	Health  string `json:"health"`
	Image   string `json:"image"`
}

type ReleaseBackupInfo struct {
	Filename  string `json:"filename"`
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt int64  `json:"created_at"`
}

type ReleaseJobInfo struct {
	ID         string   `json:"id"`
	Kind       string   `json:"kind"`
	Status     string   `json:"status"`
	Mode       string   `json:"mode"`
	DryRun     bool     `json:"dry_run"`
	FromSlot   string   `json:"from_slot"`
	TargetSlot string   `json:"target_slot"`
	StartedAt  int64    `json:"started_at"`
	FinishedAt int64    `json:"finished_at,omitempty"`
	Error      string   `json:"error,omitempty"`
	BackupFile string   `json:"backup_file,omitempty"`
	Logs       []string `json:"logs"`
}

type ReleaseAgentSummary struct {
	Configured      bool                     `json:"configured"`
	Online          bool                     `json:"online"`
	Error           string                   `json:"error,omitempty"`
	Version         string                   `json:"version,omitempty"`
	Workspace       string                   `json:"workspace,omitempty"`
	DockerConnected bool                     `json:"docker_connected"`
	DockerVersion   string                   `json:"docker_version,omitempty"`
	ActiveSlot      string                   `json:"active_slot"`
	MaintenanceMode bool                     `json:"maintenance_mode"`
	Slots           []ReleaseAgentSlotStatus `json:"slots"`
	Git             release.GitSummary       `json:"git"`
	Backups         []ReleaseBackupInfo      `json:"backups"`
	ActiveJob       *ReleaseJobInfo          `json:"active_job,omitempty"`
	RecentJobs      []*ReleaseJobInfo        `json:"recent_jobs"`
}

type ReleaseCenterStatus struct {
	AppVersion string              `json:"app_version"`
	NodeName   string              `json:"node_name"`
	Config     ReleaseCenterConfig `json:"config"`
	Agent      ReleaseAgentSummary `json:"agent"`
}

type ReleaseDeployRequest struct {
	DryRun           bool   `json:"dry_run"`
	SkipGitPull      bool   `json:"skip_git_pull"`
	ForceMaintenance bool   `json:"force_maintenance"`
	Image            string `json:"image,omitempty"`
}

var releaseAgentHTTPClient = &http.Client{Timeout: 65 * time.Second}

func releaseAgentEndpoint() (baseURL string, token string) {
	baseURL = strings.TrimRight(strings.TrimSpace(os.Getenv("DEPLOY_AGENT_URL")), "/")
	token = strings.TrimSpace(os.Getenv("DEPLOY_AGENT_TOKEN"))
	return baseURL, token
}

func readOptionRaw(key string) string {
	common.OptionMapRWMutex.RLock()
	val := common.OptionMap[key]
	common.OptionMapRWMutex.RUnlock()
	return val
}

func GetReleaseCenterConfig() ReleaseCenterConfig {
	branch := strings.TrimSpace(readOptionRaw(OptionReleaseCenterGitBranch))
	if branch == "" {
		branch = "main"
	}
	authMode := strings.TrimSpace(readOptionRaw(OptionReleaseCenterGitAuthMode))
	if authMode != release.AuthModeHTTPSPAT {
		authMode = release.AuthModePublicOrSSH
	}
	username := strings.TrimSpace(readOptionRaw(OptionReleaseCenterGitUsername))
	if username == "" {
		username = "x-access-token"
	}
	return ReleaseCenterConfig{
		RepoURL:  strings.TrimSpace(readOptionRaw(OptionReleaseCenterGitRepoURL)),
		Branch:   branch,
		AuthMode: authMode,
		Username: username,
		HasToken: strings.TrimSpace(readOptionRaw(OptionReleaseCenterGitToken)) != "",
	}
}

func GetReleaseCenterGitToken() (string, error) {
	encoded := strings.TrimSpace(readOptionRaw(OptionReleaseCenterGitToken))
	if encoded == "" {
		return "", nil
	}
	return common.DecryptSecret(encoded)
}

func SaveReleaseCenterConfig(req ReleaseCenterConfigUpdate) (ReleaseCenterConfig, error) {
	repoURL := strings.TrimSpace(req.RepoURL)
	if repoURL != "" {
		if err := release.ValidateRepoURL(repoURL); err != nil {
			return ReleaseCenterConfig{}, common.NewMessage(err.Error())
		}
	}
	branch := strings.TrimSpace(req.Branch)
	if branch == "" {
		branch = "main"
	}
	if err := release.ValidateBranch(branch); err != nil {
		return ReleaseCenterConfig{}, common.NewMessage(err.Error())
	}
	authMode := strings.TrimSpace(req.AuthMode)
	if authMode == "" {
		authMode = release.AuthModePublicOrSSH
	}
	if authMode != release.AuthModePublicOrSSH && authMode != release.AuthModeHTTPSPAT {
		return ReleaseCenterConfig{}, common.NewMessage("Invalid Git authentication mode")
	}
	username := strings.TrimSpace(req.Username)
	if username == "" {
		username = "x-access-token"
	}

	updates := map[string]string{
		OptionReleaseCenterGitRepoURL:  repoURL,
		OptionReleaseCenterGitBranch:   branch,
		OptionReleaseCenterGitAuthMode: authMode,
		OptionReleaseCenterGitUsername: username,
	}

	if req.ClearToken {
		updates[OptionReleaseCenterGitToken] = ""
	} else if trimmedToken := strings.TrimSpace(req.Token); trimmedToken != "" {
		encrypted, err := common.EncryptSecret(trimmedToken)
		if err != nil {
			return ReleaseCenterConfig{}, err
		}
		updates[OptionReleaseCenterGitToken] = encrypted
	}

	if err := model.UpdateOptionsBulk(updates); err != nil {
		return ReleaseCenterConfig{}, err
	}
	return GetReleaseCenterConfig(), nil
}

func callDeployAgent(ctx context.Context, method, path string, body any, out any) error {
	baseURL, token := releaseAgentEndpoint()
	if baseURL == "" {
		return common.NewMessage("Deploy agent is not configured. Start deploy-agent and set DEPLOY_AGENT_URL.")
	}
	if token == "" {
		return common.NewMessage("DEPLOY_AGENT_TOKEN is not configured")
	}

	var reader io.Reader
	if body != nil {
		encoded, err := common.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, baseURL+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := releaseAgentHTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("deploy agent unreachable: %w", err)
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode >= 400 {
		var errBody struct {
			Error string `json:"error"`
		}
		if common.Unmarshal(respBytes, &errBody) == nil && errBody.Error != "" {
			return errors.New(errBody.Error)
		}
		return fmt.Errorf("deploy agent returned status %d", resp.StatusCode)
	}
	if out != nil && len(respBytes) > 0 {
		return common.Unmarshal(respBytes, out)
	}
	return nil
}

func GetReleaseCenterStatus(ctx context.Context) ReleaseCenterStatus {
	cfg := GetReleaseCenterConfig()
	slot := common.GetDeploymentSlot()
	if slot == "" {
		slot = "blue"
	}
	cwd, _ := os.Getwd()

	status := ReleaseCenterStatus{
		AppVersion: common.Version,
		NodeName:   common.GetNodeIdentity().Name,
		Config:     cfg,
		Agent: ReleaseAgentSummary{
			ActiveSlot: slot,
			Workspace:  cwd,
			Slots:      []ReleaseAgentSlotStatus{},
			Backups:    []ReleaseBackupInfo{},
			RecentJobs: []*ReleaseJobInfo{},
		},
	}

	baseURL, _ := releaseAgentEndpoint()
	if baseURL == "" {
		status.Agent.Configured = false
		status.Agent.Online = false
		status.Agent.Git = release.ReadGitSummary(ctx, cwd)
		return status
	}

	status.Agent.Configured = true
	var agentResp struct {
		Version         string                   `json:"version"`
		Workspace       string                   `json:"workspace"`
		DockerConnected bool                     `json:"docker_connected"`
		DockerVersion   string                   `json:"docker_version"`
		ActiveSlot      string                   `json:"active_slot"`
		MaintenanceMode bool                     `json:"maintenance_mode"`
		Slots           []ReleaseAgentSlotStatus `json:"slots"`
		Git             release.GitSummary       `json:"git"`
		Backups         []ReleaseBackupInfo      `json:"backups"`
		ActiveJob       *ReleaseJobInfo          `json:"active_job"`
		RecentJobs      []*ReleaseJobInfo        `json:"recent_jobs"`
	}
	if err := callDeployAgent(ctx, http.MethodGet, "/v1/status", nil, &agentResp); err != nil {
		status.Agent.Online = false
		status.Agent.Error = err.Error()
		status.Agent.Git = release.ReadGitSummary(ctx, cwd)
		return status
	}
	status.Agent.Online = true
	status.Agent.Version = agentResp.Version
	status.Agent.Workspace = agentResp.Workspace
	status.Agent.DockerConnected = agentResp.DockerConnected
	status.Agent.DockerVersion = agentResp.DockerVersion
	if agentResp.ActiveSlot != "" {
		status.Agent.ActiveSlot = agentResp.ActiveSlot
	}
	status.Agent.MaintenanceMode = agentResp.MaintenanceMode
	if agentResp.Slots != nil {
		status.Agent.Slots = agentResp.Slots
	}
	status.Agent.Git = agentResp.Git
	if agentResp.Backups != nil {
		status.Agent.Backups = agentResp.Backups
	}
	status.Agent.ActiveJob = agentResp.ActiveJob
	if agentResp.RecentJobs != nil {
		status.Agent.RecentJobs = agentResp.RecentJobs
	}
	return status
}

func buildReleaseGitAuth() (release.GitAuthConfig, error) {
	cfg := GetReleaseCenterConfig()
	token := ""
	if cfg.AuthMode == release.AuthModeHTTPSPAT && cfg.HasToken {
		var err error
		token, err = GetReleaseCenterGitToken()
		if err != nil {
			return release.GitAuthConfig{}, common.NewMessage("Failed to decrypt saved Git token; please save it again.")
		}
	}
	return release.GitAuthConfig{
		RepoURL:  cfg.RepoURL,
		Branch:   cfg.Branch,
		AuthMode: cfg.AuthMode,
		Username: cfg.Username,
		Token:    token,
	}, nil
}

func RunReleasePreflight(ctx context.Context, mode string) (*release.PreflightResult, error) {
	if mode == "" {
		mode = "local"
	}
	if mode != "local" && mode != "fetch" {
		return nil, common.NewMessage("Invalid preflight mode")
	}
	authCfg, err := buildReleaseGitAuth()
	if err != nil {
		return nil, err
	}
	req := release.PreflightRequest{
		Mode:          mode,
		GitAuthConfig: authCfg,
	}

	baseURL, _ := releaseAgentEndpoint()
	if baseURL != "" {
		var result release.PreflightResult
		if err := callDeployAgent(ctx, http.MethodPost, "/v1/preflight", req, &result); err != nil {
			return nil, err
		}
		return &result, nil
	}

	// Local read-only fallback when deploy-agent is not configured.
	cwd, err := os.Getwd()
	if err != nil {
		return nil, err
	}
	return release.RunPreflight(ctx, cwd, req)
}

func TriggerReleaseBackup(ctx context.Context) (*ReleaseBackupInfo, error) {
	var info ReleaseBackupInfo
	if err := callDeployAgent(ctx, http.MethodPost, "/v1/backup", map[string]any{}, &info); err != nil {
		return nil, err
	}
	return &info, nil
}

func SetReleaseMaintenanceMode(ctx context.Context, enabled bool) (map[string]any, error) {
	var resp map[string]any
	if err := callDeployAgent(ctx, http.MethodPost, "/v1/maintenance", map[string]any{"enabled": enabled}, &resp); err != nil {
		return nil, err
	}
	return resp, nil
}

func StartReleaseDeploy(ctx context.Context, req ReleaseDeployRequest) (map[string]any, error) {
	authCfg, err := buildReleaseGitAuth()
	if err != nil {
		return nil, err
	}
	payload := struct {
		release.GitAuthConfig
		DryRun           bool   `json:"dry_run"`
		SkipGitPull      bool   `json:"skip_git_pull"`
		ForceMaintenance bool   `json:"force_maintenance"`
		Image            string `json:"image,omitempty"`
	}{
		GitAuthConfig:    authCfg,
		DryRun:           req.DryRun,
		SkipGitPull:      req.SkipGitPull,
		ForceMaintenance: req.ForceMaintenance,
		Image:            strings.TrimSpace(req.Image),
	}
	var resp map[string]any
	if err := callDeployAgent(ctx, http.MethodPost, "/v1/deploy", payload, &resp); err != nil {
		return nil, err
	}
	return resp, nil
}

func StartReleaseRollback(ctx context.Context) (map[string]any, error) {
	var resp map[string]any
	if err := callDeployAgent(ctx, http.MethodPost, "/v1/rollback", map[string]any{}, &resp); err != nil {
		return nil, err
	}
	return resp, nil
}

func GetReleaseJob(ctx context.Context, jobID string) (*ReleaseJobInfo, error) {
	trimmed := strings.TrimSpace(jobID)
	if trimmed == "" || strings.ContainsAny(trimmed, "/\\?&#") {
		return nil, common.NewMessage("Invalid job ID")
	}
	var job ReleaseJobInfo
	if err := callDeployAgent(ctx, http.MethodGet, "/v1/jobs/"+url.PathEscape(trimmed), nil, &job); err != nil {
		return nil, err
	}
	return &job, nil
}
