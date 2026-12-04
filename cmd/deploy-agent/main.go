package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/release"
)

const agentVersion = "v1.0.0"

type SlotStatus struct {
	Slot    string `json:"slot"`
	Service string `json:"service"`
	Running bool   `json:"running"`
	Health  string `json:"health"`
	Image   string `json:"image"`
}

type BackupInfo struct {
	Filename  string `json:"filename"`
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt int64  `json:"created_at"`
}

type ReleaseJob struct {
	ID         string   `json:"id"`
	Kind       string   `json:"kind"` // deploy | rollback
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

type AgentStatus struct {
	Version         string             `json:"version"`
	Workspace       string             `json:"workspace"`
	DockerConnected bool               `json:"docker_connected"`
	DockerVersion   string             `json:"docker_version,omitempty"`
	ActiveSlot      string             `json:"active_slot"`
	MaintenanceMode bool               `json:"maintenance_mode"`
	Slots           []SlotStatus       `json:"slots"`
	Git             release.GitSummary `json:"git"`
	Backups         []BackupInfo       `json:"backups"`
	ActiveJob       *ReleaseJob        `json:"active_job,omitempty"`
	RecentJobs      []*ReleaseJob      `json:"recent_jobs"`
}

type DeployRequest struct {
	release.GitAuthConfig
	DryRun           bool   `json:"dry_run"`
	SkipGitPull      bool   `json:"skip_git_pull"`
	ForceMaintenance bool   `json:"force_maintenance"`
	Image            string `json:"image,omitempty"`
}

type agentServer struct {
	token        string
	workspace    string
	composeFile  string
	envFile      string
	upstreamConf string
	backupDir    string
	drainTimeout int

	mu      sync.Mutex
	running bool
	jobs    []*ReleaseJob
	jobMap  map[string]*ReleaseJob
}

func main() {
	token := strings.TrimSpace(os.Getenv("DEPLOY_AGENT_TOKEN"))
	if token == "" {
		log.Fatal("DEPLOY_AGENT_TOKEN is required")
	}
	workspace := strings.TrimSpace(os.Getenv("WORKSPACE_DIR"))
	if workspace == "" {
		var err error
		workspace, err = os.Getwd()
		if err != nil {
			log.Fatalf("resolve workspace: %v", err)
		}
	}
	composeFile := strings.TrimSpace(os.Getenv("COMPOSE_FILE"))
	if composeFile == "" {
		composeFile = filepath.Join(workspace, "docker-compose.blue-green.yml")
	}
	envFile := strings.TrimSpace(os.Getenv("ENV_FILE"))
	if envFile == "" {
		envFile = filepath.Join(workspace, "deploy", "blue-green", ".env")
	}
	listenAddr := strings.TrimSpace(os.Getenv("DEPLOY_AGENT_LISTEN"))
	if listenAddr == "" {
		listenAddr = ":9100"
	}
	drainTimeout := 135
	if raw := strings.TrimSpace(os.Getenv("DRAIN_STOP_TIMEOUT")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			drainTimeout = parsed
		}
	}

	upstreamConf := strings.TrimSpace(os.Getenv("UPSTREAM_CONF"))
	if upstreamConf == "" {
		upstreamConf = filepath.Join(workspace, "deploy", "blue-green", "nginx", "conf.d", "active-upstream.conf")
	}
	backupDir := strings.TrimSpace(os.Getenv("BACKUP_DIR"))
	if backupDir == "" {
		backupDir = filepath.Join(workspace, "backups")
	}
	srv := &agentServer{
		token:        token,
		workspace:    workspace,
		composeFile:  composeFile,
		envFile:      envFile,
		upstreamConf: upstreamConf,
		backupDir:    backupDir,
		drainTimeout: drainTimeout,
		jobMap:       make(map[string]*ReleaseJob),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "version": agentVersion})
	})
	mux.Handle("GET /v1/status", srv.auth(http.HandlerFunc(srv.handleStatus)))
	mux.Handle("POST /v1/preflight", srv.auth(http.HandlerFunc(srv.handlePreflight)))
	mux.Handle("POST /v1/backup", srv.auth(http.HandlerFunc(srv.handleBackup)))
	mux.Handle("POST /v1/maintenance", srv.auth(http.HandlerFunc(srv.handleMaintenance)))
	mux.Handle("POST /v1/deploy", srv.auth(http.HandlerFunc(srv.handleDeploy)))
	mux.Handle("POST /v1/rollback", srv.auth(http.HandlerFunc(srv.handleRollback)))
	mux.Handle("GET /v1/jobs", srv.auth(http.HandlerFunc(srv.handleListJobs)))
	mux.Handle("GET /v1/jobs/{id}", srv.auth(http.HandlerFunc(srv.handleGetJob)))

	httpServer := &http.Server{
		Addr:              listenAddr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("deploy-agent %s listening on %s (workspace=%s)", agentVersion, listenAddr, workspace)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("listen failed: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
}

func (s *agentServer) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	data, err := common.Marshal(payload)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

func (s *agentServer) readUpstreamState() (slot string, maintenance bool) {
	slot = "blue"
	raw, err := os.ReadFile(s.upstreamConf)
	if err != nil {
		return slot, false
	}
	text := string(raw)
	if strings.Contains(text, "new-api-green:3000") {
		slot = "green"
	}
	if strings.Contains(text, "set $new_api_maintenance 1;") {
		maintenance = true
	}
	return slot, maintenance
}

func (s *agentServer) writeUpstreamState(slot string, maintenance bool) error {
	if slot != "blue" && slot != "green" {
		return fmt.Errorf("invalid slot: %s", slot)
	}
	maintVal := 0
	if maintenance {
		maintVal = 1
	}
	content := fmt.Sprintf("set $new_api_upstream \"new-api-%s:3000\";\nset $new_api_maintenance %d;\n", slot, maintVal)
	tmp := s.upstreamConf + ".tmp"
	if err := os.MkdirAll(filepath.Dir(s.upstreamConf), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.upstreamConf)
}

func (s *agentServer) composeArgs(args ...string) []string {
	base := []string{"compose", "--project-directory", s.workspace}
	if _, err := os.Stat(s.envFile); err == nil {
		base = append(base, "--env-file", s.envFile)
	}
	base = append(base, "-f", s.composeFile)
	return append(base, args...)
}

func (s *agentServer) runCmd(ctx context.Context, extraEnv []string, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = s.workspace
	cmd.Env = append(os.Environ(), extraEnv...)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()
	return strings.TrimSpace(out.String()), err
}

func (s *agentServer) inspectSlot(ctx context.Context, slot string) SlotStatus {
	service := "new-api-" + slot
	status := SlotStatus{Slot: slot, Service: service, Health: "stopped"}
	out, err := s.runCmd(ctx, nil, "docker", "inspect", "--format", "{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.Config.Image}}", service)
	if err != nil {
		return status
	}
	parts := strings.Split(out, "|")
	if len(parts) >= 3 {
		status.Running = parts[0] == "true"
		status.Health = parts[1]
		status.Image = parts[2]
	}
	return status
}

func (s *agentServer) listBackups() []BackupInfo {
	entries, err := os.ReadDir(s.backupDir)
	if err != nil {
		return []BackupInfo{}
	}
	backups := make([]BackupInfo, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !(strings.HasSuffix(name, ".sql") || strings.HasSuffix(name, ".sql.gz") || strings.HasSuffix(name, ".dump")) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		backups = append(backups, BackupInfo{
			Filename:  entry.Name(),
			SizeBytes: info.Size(),
			CreatedAt: info.ModTime().Unix(),
		})
	}
	slices.SortFunc(backups, func(a, b BackupInfo) int {
		if b.CreatedAt != a.CreatedAt {
			if b.CreatedAt > a.CreatedAt {
				return 1
			}
			return -1
		}
		return strings.Compare(b.Filename, a.Filename)
	})
	if len(backups) > 10 {
		backups = backups[:10]
	}
	return backups
}

func (s *agentServer) snapshotJobs() (*ReleaseJob, []*ReleaseJob) {
	s.mu.Lock()
	defer s.mu.Unlock()
	recent := make([]*ReleaseJob, 0, len(s.jobs))
	var active *ReleaseJob
	for i := len(s.jobs) - 1; i >= 0; i-- {
		copyJob := *s.jobs[i]
		copyJob.Logs = slices.Clone(s.jobs[i].Logs)
		if copyJob.Status == "running" && active == nil {
			j := copyJob
			active = &j
		}
		recent = append(recent, &copyJob)
	}
	return active, recent
}

func (s *agentServer) handleStatus(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	dockerVer, dockerErr := s.runCmd(ctx, nil, "docker", "info", "--format", "{{.ServerVersion}}")
	slot, maintenance := s.readUpstreamState()
	activeJob, recentJobs := s.snapshotJobs()

	resp := AgentStatus{
		Version:         agentVersion,
		Workspace:       s.workspace,
		DockerConnected: dockerErr == nil && dockerVer != "",
		DockerVersion:   dockerVer,
		ActiveSlot:      slot,
		MaintenanceMode: maintenance,
		Slots: []SlotStatus{
			s.inspectSlot(ctx, "blue"),
			s.inspectSlot(ctx, "green"),
		},
		Git:        release.ReadGitSummary(ctx, s.workspace),
		Backups:    s.listBackups(),
		ActiveJob:  activeJob,
		RecentJobs: recentJobs,
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *agentServer) handlePreflight(w http.ResponseWriter, r *http.Request) {
	var req release.PreflightRequest
	if err := common.DecodeJson(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid request body"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()

	result, err := release.RunPreflight(ctx, s.workspace, req)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *agentServer) runDatabaseBackup(ctx context.Context) (*BackupInfo, error) {
	if err := os.MkdirAll(s.backupDir, 0o750); err != nil {
		return nil, fmt.Errorf("create backup dir: %w", err)
	}
	dbName := s.readEnvValue("POSTGRES_DB", "new-api")
	dbUser := s.readEnvValue("POSTGRES_USER", "root")
	pgContainer := s.readEnvValue("POSTGRES_CONTAINER", "")
	backupFormat := strings.ToLower(s.readEnvValue("BACKUP_FORMAT", "sql"))

	dumpArgs := []string{"pg_dump", "-U", dbUser}
	ext := ".sql"
	if backupFormat == "custom" {
		dumpArgs = append(dumpArgs, "-Fc")
		ext = ".dump"
	}
	dumpArgs = append(dumpArgs, dbName)

	filename := fmt.Sprintf("backup-%s%s", time.Now().Format("20060102-150405"), ext)
	fullPath := filepath.Join(s.backupDir, filename)

	var dockerArgs []string
	if pgContainer != "" {
		dockerArgs = append([]string{"exec", pgContainer}, dumpArgs...)
	} else {
		dockerArgs = s.composeArgs(append([]string{"exec", "-T", "postgres"}, dumpArgs...)...)
	}
	cmd := exec.CommandContext(ctx, "docker", dockerArgs...)
	cmd.Dir = s.workspace
	file, err := os.OpenFile(fullPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	var stderr bytes.Buffer
	cmd.Stdout = file
	cmd.Stderr = &stderr
	runErr := cmd.Run()
	closeErr := file.Close()
	if runErr != nil {
		_ = os.Remove(fullPath)
		return nil, fmt.Errorf("pg_dump failed: %s", strings.TrimSpace(stderr.String()))
	}
	if closeErr != nil {
		return nil, closeErr
	}
	info, err := os.Stat(fullPath)
	if err != nil {
		return nil, err
	}
	return &BackupInfo{
		Filename:  filename,
		SizeBytes: info.Size(),
		CreatedAt: info.ModTime().Unix(),
	}, nil
}

func (s *agentServer) readEnvValue(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	f, err := os.Open(s.envFile)
	if err != nil {
		return fallback
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	prefix := key + "="
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if after, ok := strings.CutPrefix(line, prefix); ok {
			val := strings.Trim(strings.TrimSpace(after), `"'`)
			if val != "" {
				return val
			}
		}
	}
	return fallback
}

func (s *agentServer) handleBackup(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Minute)
	defer cancel()
	info, err := s.runDatabaseBackup(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *agentServer) applyNginxState(ctx context.Context, slot string, maintenance bool) error {
	prevSlot, prevMaint := s.readUpstreamState()
	if err := s.writeUpstreamState(slot, maintenance); err != nil {
		return err
	}
	if out, err := s.runCmd(ctx, nil, "docker", s.composeArgs("exec", "-T", "nginx", "nginx", "-t")...); err != nil {
		_ = s.writeUpstreamState(prevSlot, prevMaint)
		return fmt.Errorf("nginx config test failed: %s", out)
	}
	if out, err := s.runCmd(ctx, nil, "docker", s.composeArgs("exec", "-T", "nginx", "nginx", "-s", "reload")...); err != nil {
		_ = s.writeUpstreamState(prevSlot, prevMaint)
		return fmt.Errorf("nginx reload failed: %s", out)
	}
	return nil
}

func (s *agentServer) handleMaintenance(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := common.DecodeJson(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid request body"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	slot, _ := s.readUpstreamState()
	if err := s.applyNginxState(ctx, slot, req.Enabled); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"active_slot": slot, "maintenance_mode": req.Enabled})
}

func (s *agentServer) startJob(kind, mode, fromSlot, targetSlot string, dryRun bool) (*ReleaseJob, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.running {
		return nil, errors.New("another release or rollback job is already running")
	}
	s.running = true
	job := &ReleaseJob{
		ID:         fmt.Sprintf("job-%d", time.Now().UnixNano()),
		Kind:       kind,
		Status:     "running",
		Mode:       mode,
		DryRun:     dryRun,
		FromSlot:   fromSlot,
		TargetSlot: targetSlot,
		StartedAt:  time.Now().Unix(),
		Logs:       []string{},
	}
	s.jobs = append(s.jobs, job)
	if len(s.jobs) > 20 {
		old := s.jobs[0]
		s.jobs = s.jobs[1:]
		delete(s.jobMap, old.ID)
	}
	s.jobMap[job.ID] = job
	return job, nil
}

func (s *agentServer) appendJobLog(job *ReleaseJob, secret string, format string, args ...any) {
	line := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), release.RedactSecrets(fmt.Sprintf(format, args...), secret))
	s.mu.Lock()
	job.Logs = append(job.Logs, line)
	if len(job.Logs) > 500 {
		job.Logs = job.Logs[len(job.Logs)-500:]
	}
	s.mu.Unlock()
}

func (s *agentServer) finishJob(job *ReleaseJob, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job.FinishedAt = time.Now().Unix()
	if err != nil {
		job.Status = "failed"
		job.Error = err.Error()
	} else {
		job.Status = "succeeded"
	}
	s.running = false
}

func (s *agentServer) waitSlotReady(ctx context.Context, service string) error {
	deadline := time.Now().Add(120 * time.Second)
	for time.Now().Before(deadline) {
		out, err := s.runCmd(ctx, nil, "docker", s.composeArgs("exec", "-T", service, "wget", "-q", "-O", "-", "http://127.0.0.1:3000/readyz")...)
		if err == nil && strings.Contains(out, `"status":"ready"`) {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
	return fmt.Errorf("%s did not become ready within 120s", service)
}

func (s *agentServer) handleDeploy(w http.ResponseWriter, r *http.Request) {
	var req DeployRequest
	if err := common.DecodeJson(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid request body"})
		return
	}
	currentSlot, _ := s.readUpstreamState()
	targetSlot := "green"
	if currentSlot == "green" {
		targetSlot = "blue"
	}
	initialMode := release.ModeBlueGreen
	if req.ForceMaintenance {
		initialMode = release.ModeMaintenanceWindow
	}
	job, err := s.startJob("deploy", initialMode, currentSlot, targetSlot, req.DryRun)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}

	go s.executeDeploy(job, req)
	writeJSON(w, http.StatusAccepted, map[string]any{"job_id": job.ID, "status": job.Status})
}

func (s *agentServer) executeDeploy(job *ReleaseJob, req DeployRequest) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	secret := req.Token

	logf := func(format string, args ...any) {
		s.appendJobLog(job, secret, format, args...)
	}

	preflightMode := "fetch"
	if req.SkipGitPull {
		preflightMode = "local"
	}
	logf("Starting preflight (%s) from slot %s -> %s", preflightMode, job.FromSlot, job.TargetSlot)
	preflight, err := release.RunPreflight(ctx, s.workspace, release.PreflightRequest{
		Mode:          preflightMode,
		GitAuthConfig: req.GitAuthConfig,
	})
	if err != nil {
		logf("Preflight failed: %v", err)
		s.finishJob(job, err)
		return
	}

	mode := preflight.RecommendedMode
	if req.ForceMaintenance {
		mode = release.ModeMaintenanceWindow
	}
	s.mu.Lock()
	job.Mode = mode
	s.mu.Unlock()
	logf("Preflight complete: %d changed files, risk=%s, selected mode=%s", len(preflight.ChangedFiles), preflight.RiskLevel, mode)

	if req.DryRun {
		logf("[Dry-Run] Would deploy to slot %s using mode %s (skip_git_pull=%v)", job.TargetSlot, mode, req.SkipGitPull)
		if mode == release.ModeMaintenanceWindow {
			logf("[Dry-Run] Would snapshot database backup, enter maintenance page, switch to %s, and resume service", job.TargetSlot)
		} else {
			logf("[Dry-Run] Would build/start new-api-%s, verify /readyz, reload nginx to %s, and gracefully drain new-api-%s", job.TargetSlot, job.TargetSlot, job.FromSlot)
		}
		s.finishJob(job, nil)
		return
	}

	if !req.SkipGitPull {
		logf("Pulling latest commits from %s (%s)...", req.RepoURL, req.Branch)
		sha, pullErr := release.PullBranch(ctx, s.workspace, req.GitAuthConfig)
		if pullErr != nil {
			logf("Git pull failed: %v", pullErr)
			s.finishJob(job, pullErr)
			return
		}
		logf("Workspace updated to commit %s", sha)
	}

	targetService := "new-api-" + job.TargetSlot
	oldService := "new-api-" + job.FromSlot

	imageTag := strings.TrimSpace(req.Image)
	buildLocal := imageTag == ""
	if buildLocal {
		imageTag = fmt.Sprintf("new-api:release-%s", time.Now().Format("20060102-150405"))
	}
	slotEnvKey := "NEW_API_BLUE_IMAGE"
	if job.TargetSlot == "green" {
		slotEnvKey = "NEW_API_GREEN_IMAGE"
	}
	extraEnv := []string{slotEnvKey + "=" + imageTag}

	if mode == release.ModeMaintenanceWindow {
		logf("Destructive DDL or maintenance window requested; creating database backup first...")
		backup, backupErr := s.runDatabaseBackup(ctx)
		if backupErr != nil {
			logf("Database backup failed; aborting release: %v", backupErr)
			s.finishJob(job, backupErr)
			return
		}
		s.mu.Lock()
		job.BackupFile = backup.Filename
		s.mu.Unlock()
		logf("Backup saved: %s (%d bytes)", backup.Filename, backup.SizeBytes)
	}

	if buildLocal {
		logf("Building %s (%s)...", targetService, imageTag)
		if out, buildErr := s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "build", targetService)...); buildErr != nil {
			logf("Build failed: %s", out)
			s.finishJob(job, buildErr)
			return
		}
	} else {
		logf("Pulling image %s for %s...", imageTag, targetService)
		if out, pullErr := s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "pull", targetService)...); pullErr != nil {
			logf("Image pull failed: %s", out)
			s.finishJob(job, pullErr)
			return
		}
	}

	if mode == release.ModeMaintenanceWindow {
		logf("Entering short maintenance window...")
		if err := s.applyNginxState(ctx, job.FromSlot, true); err != nil {
			logf("Failed to enable maintenance mode: %v", err)
			s.finishJob(job, err)
			return
		}
		logf("Stopping old slot %s before running destructive migrations...", oldService)
		_, _ = s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "stop", "-t", strconv.Itoa(s.drainTimeout), oldService)...)
	}

	logf("Starting target slot %s...", targetService)
	if out, upErr := s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "up", "-d", "--no-deps", "--force-recreate", targetService)...); upErr != nil {
		logf("Start failed: %s", out)
		s.finishJob(job, upErr)
		return
	}

	logf("Waiting for %s /readyz probe...", targetService)
	if err := s.waitSlotReady(ctx, targetService); err != nil {
		logf("Readiness probe failed: %v", err)
		_, _ = s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "stop", "-t", "15", targetService)...)
		s.finishJob(job, err)
		return
	}

	logf("Switching nginx upstream to %s (maintenance=off)...", job.TargetSlot)
	if err := s.applyNginxState(ctx, job.TargetSlot, false); err != nil {
		logf("Nginx switch failed: %v", err)
		_, _ = s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "stop", "-t", "15", targetService)...)
		s.finishJob(job, err)
		return
	}

	if mode == release.ModeBlueGreen {
		logf("Gracefully draining and stopping old slot %s...", oldService)
		_, _ = s.runCmd(ctx, extraEnv, "docker", s.composeArgs("--profile", "green", "stop", "-t", strconv.Itoa(s.drainTimeout), oldService)...)
	}

	logf("Release complete. Active slot is now %s.", job.TargetSlot)
	s.finishJob(job, nil)
}

func (s *agentServer) handleRollback(w http.ResponseWriter, r *http.Request) {
	currentSlot, _ := s.readUpstreamState()
	targetSlot := "green"
	if currentSlot == "green" {
		targetSlot = "blue"
	}
	job, err := s.startJob("rollback", release.ModeBlueGreen, currentSlot, targetSlot, false)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
		defer cancel()
		targetService := "new-api-" + targetSlot
		oldService := "new-api-" + currentSlot

		s.appendJobLog(job, "", "Starting rollback from %s to %s...", currentSlot, targetSlot)
		if out, err := s.runCmd(ctx, nil, "docker", s.composeArgs("--profile", "green", "up", "-d", "--no-deps", targetService)...); err != nil {
			s.appendJobLog(job, "", "Failed to start %s: %s", targetService, out)
			s.finishJob(job, err)
			return
		}
		if err := s.waitSlotReady(ctx, targetService); err != nil {
			s.appendJobLog(job, "", "Rollback target readiness failed: %v", err)
			s.finishJob(job, err)
			return
		}
		if err := s.applyNginxState(ctx, targetSlot, false); err != nil {
			s.appendJobLog(job, "", "Failed to reload nginx: %v", err)
			s.finishJob(job, err)
			return
		}
		s.appendJobLog(job, "", "Traffic restored to %s; draining %s...", targetSlot, oldService)
		_, _ = s.runCmd(ctx, nil, "docker", s.composeArgs("--profile", "green", "stop", "-t", strconv.Itoa(s.drainTimeout), oldService)...)
		s.appendJobLog(job, "", "Rollback completed.")
		s.finishJob(job, nil)
	}()

	writeJSON(w, http.StatusAccepted, map[string]any{"job_id": job.ID, "status": job.Status})
}

func (s *agentServer) handleListJobs(w http.ResponseWriter, r *http.Request) {
	_, recent := s.snapshotJobs()
	writeJSON(w, http.StatusOK, map[string]any{"items": recent})
}

func (s *agentServer) handleGetJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.mu.Lock()
	job, ok := s.jobMap[id]
	if !ok {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "job not found"})
		return
	}
	copyJob := *job
	copyJob.Logs = slices.Clone(job.Logs)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, copyJob)
}
