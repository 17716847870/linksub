package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const (
	UpstreamRawDataOptionKey = "upstream_rawdata.config_secret"

	UpstreamRawDataStorageModeJSON  = "json"
	UpstreamRawDataStorageModeJSONL = "jsonl"

	defaultUpstreamRawDataMaxFileSizeGB    = 10
	defaultUpstreamRawDataMaxFileSizeBytes = int64(defaultUpstreamRawDataMaxFileSizeGB) * 1024 * 1024 * 1024
	defaultUpstreamRawDataTimezone         = "Asia/Shanghai"
	defaultUpstreamRawDataS3Provider       = "Amazon Web Services / Amazon S3"
	upstreamRawDataUploadQueueSize         = 128
	upstreamRawDataMaxHistoryItems         = 200
)

// UpstreamRawDataJSONLConfig holds server-side JSONL aggregation and rolling settings.
type UpstreamRawDataJSONLConfig struct {
	MaxFileSizeBytes       int64  `json:"max_file_size_bytes"`
	Timezone               string `json:"timezone"`
	DeleteLocalAfterUpload bool   `json:"delete_local_after_upload"`
}

// UpstreamRawDataPersistedConfig is the JSON structure saved in the DB options table.
type UpstreamRawDataPersistedConfig struct {
	Enabled          bool                       `json:"enabled"`
	StorageMode      string                     `json:"storage_mode"`
	Dir              string                     `json:"dir"`
	MaxFiles         int                        `json:"max_files"`
	MaxPerModel      int                        `json:"max_per_model"`
	MaxPerSession    int                        `json:"max_per_session"`
	MaxBodyMB        int                        `json:"max_body_mb"`
	IncludeErrors    bool                       `json:"include_errors"`
	IncludeProbes    bool                       `json:"include_probes"`
	IncludeNonStream bool                       `json:"include_non_stream"`
	Models           []string                   `json:"models"`
	JSONL            UpstreamRawDataJSONLConfig `json:"jsonl"`
	S3               UpstreamRawDataS3Config    `json:"s3"`
}

// UpstreamRawDataConfigView is the sanitized configuration returned to admins.
// SecretAccessKey and SessionToken are never returned in plaintext.
type UpstreamRawDataConfigView struct {
	Enabled                bool     `json:"enabled"`
	StorageMode            string   `json:"storage_mode"`
	Dir                    string   `json:"dir"`
	MaxFiles               int      `json:"max_files"`
	MaxPerModel            int      `json:"max_per_model"`
	MaxPerSession          int      `json:"max_per_session"`
	MaxBodyMB              int      `json:"max_body_mb"`
	IncludeErrors          bool     `json:"include_errors"`
	IncludeProbes          bool     `json:"include_probes"`
	IncludeNonStream       bool     `json:"include_non_stream"`
	Models                 []string `json:"models"`
	MaxFileSizeGB          float64  `json:"max_file_size_gb"`
	MaxFileSizeBytes       int64    `json:"max_file_size_bytes"`
	Timezone               string   `json:"timezone"`
	DeleteLocalAfterUpload bool     `json:"delete_local_after_upload"`
	S3Enabled              bool     `json:"s3_enabled"`
	S3DryRun               bool     `json:"s3_dry_run"`
	S3Provider             string   `json:"s3_provider"`
	S3Bucket               string   `json:"s3_bucket"`
	S3Region               string   `json:"s3_region"`
	S3Endpoint             string   `json:"s3_endpoint"`
	S3Prefix               string   `json:"s3_prefix"`
	S3AccessKeyID          string   `json:"s3_access_key_id"`
	HasSecretAccessKey     bool     `json:"has_secret_access_key"`
	HasSessionToken        bool     `json:"has_session_token"`
}

// UpstreamRawDataConfigUpdate is the payload accepted by PUT /api/upstream_rawdata/config.
type UpstreamRawDataConfigUpdate struct {
	Enabled                bool     `json:"enabled"`
	StorageMode            string   `json:"storage_mode"`
	Dir                    string   `json:"dir"`
	MaxFiles               int      `json:"max_files"`
	MaxPerModel            int      `json:"max_per_model"`
	MaxPerSession          int      `json:"max_per_session"`
	MaxBodyMB              int      `json:"max_body_mb"`
	IncludeErrors          bool     `json:"include_errors"`
	IncludeProbes          bool     `json:"include_probes"`
	IncludeNonStream       bool     `json:"include_non_stream"`
	Models                 []string `json:"models"`
	MaxFileSizeGB          float64  `json:"max_file_size_gb"`
	Timezone               string   `json:"timezone"`
	DeleteLocalAfterUpload bool     `json:"delete_local_after_upload"`
	S3Enabled              bool     `json:"s3_enabled"`
	S3DryRun               bool     `json:"s3_dry_run"`
	S3Provider             string   `json:"s3_provider"`
	S3Bucket               string   `json:"s3_bucket"`
	S3Region               string   `json:"s3_region"`
	S3Endpoint             string   `json:"s3_endpoint"`
	S3Prefix               string   `json:"s3_prefix"`
	S3AccessKeyID          string   `json:"s3_access_key_id"`
	S3SecretAccessKey      string   `json:"s3_secret_access_key"`
	ClearSecretAccessKey   bool     `json:"clear_secret_access_key"`
	S3SessionToken         string   `json:"s3_session_token"`
	ClearSessionToken      bool     `json:"clear_session_token"`
}

// UpstreamRawDataActiveBufferView describes a live, open JSONL staging file on disk.
type UpstreamRawDataActiveBufferView struct {
	Date             string `json:"date"`
	Model            string `json:"model"`
	Filename         string `json:"filename"`
	LocalPath        string `json:"local_path"`
	ObjectKey        string `json:"object_key"`
	S3URI            string `json:"s3_uri"`
	RecordCount      int64  `json:"record_count"`
	SizeBytes        int64  `json:"size_bytes"`
	MaxFileSizeBytes int64  `json:"max_file_size_bytes"`
	CreatedAt        string `json:"created_at"`
	LastWriteAt      string `json:"last_write_at"`
}

// UpstreamRawDataUploadHistoryItem describes a sealed JSONL shard and its S3 upload state.
type UpstreamRawDataUploadHistoryItem struct {
	ID          string `json:"id"`
	Date        string `json:"date"`
	Model       string `json:"model"`
	Filename    string `json:"filename"`
	LocalPath   string `json:"local_path"`
	ObjectKey   string `json:"object_key"`
	S3URI       string `json:"s3_uri"`
	RecordCount int64  `json:"record_count"`
	SizeBytes   int64  `json:"size_bytes"`
	Status      string `json:"status"` // pending, uploading, uploaded, dry_run, staged, failed
	Trigger     string `json:"trigger"`
	ETag        string `json:"etag,omitempty"`
	Parts       int    `json:"parts,omitempty"`
	DurationMs  int64  `json:"duration_ms,omitempty"`
	DryRun      bool   `json:"dry_run"`
	Error       string `json:"error,omitempty"`
	SealedAt    string `json:"sealed_at"`
	UploadedAt  string `json:"uploaded_at,omitempty"`
	LocalExists bool   `json:"local_exists"`
}

// UpstreamRawDataPathPreview shows an example S3 key path for a target model.
type UpstreamRawDataPathPreview struct {
	Model     string `json:"model"`
	Date      string `json:"date"`
	Filename  string `json:"filename"`
	ObjectKey string `json:"object_key"`
	S3URI     string `json:"s3_uri"`
}

// UpstreamRawDataSummaryView aggregates live counters for the admin dashboard.
type UpstreamRawDataSummaryView struct {
	ActiveBuffers   int   `json:"active_buffers"`
	ActiveBytes     int64 `json:"active_bytes"`
	ActiveRecords   int64 `json:"active_records"`
	PendingUploads  int   `json:"pending_uploads"`
	UploadedFiles   int64 `json:"uploaded_files"`
	UploadedBytes   int64 `json:"uploaded_bytes"`
	UploadedRecords int64 `json:"uploaded_records"`
	DryRunFiles     int64 `json:"dry_run_files"`
	FailedUploads   int   `json:"failed_uploads"`
	LegacyJSONFiles int   `json:"legacy_json_files"`
}

// UpstreamRawDataStatusView is returned by GET /api/upstream_rawdata/status.
type UpstreamRawDataStatusView struct {
	Config        UpstreamRawDataConfigView          `json:"config"`
	Summary       UpstreamRawDataSummaryView         `json:"summary"`
	ActiveBuffers []UpstreamRawDataActiveBufferView  `json:"active_buffers"`
	UploadHistory []UpstreamRawDataUploadHistoryItem `json:"upload_history"`
	PathPreviews  []UpstreamRawDataPathPreview       `json:"path_previews"`
}

// UpstreamRawDataFlushResult summarizes a manual flush/rollover action.
type UpstreamRawDataFlushResult struct {
	SealedCount int                                `json:"sealed_count"`
	DryRun      bool                               `json:"dry_run"`
	Items       []UpstreamRawDataUploadHistoryItem `json:"items"`
}

type activeJSONLFile struct {
	date        string
	model       string
	filename    string
	localPath   string
	objectKey   string
	file        *os.File
	sizeBytes   int64
	recordCount int64
	createdAt   time.Time
	lastWriteAt time.Time
}

type rawDataUploadJob struct {
	itemID string
	dryRun bool
}

type upstreamRawDataJSONLManager struct {
	mu                     sync.Mutex
	dir                    string
	maxFileSizeBytes       int64
	loc                    *time.Location
	timezone               string
	deleteLocalAfterUpload bool
	s3Cfg                  UpstreamRawDataS3Config
	s3Client               *rawDataS3Client
	nowFunc                func() time.Time

	active  map[string]*activeJSONLFile
	history []UpstreamRawDataUploadHistoryItem
	itemSeq atomic.Uint64

	totalUploadedFiles   int64
	totalUploadedBytes   int64
	totalUploadedRecords int64
	totalDryRunFiles     int64

	closed      bool
	uploadJobs  chan rawDataUploadJob
	stopTicker  chan struct{}
	uploadWG    sync.WaitGroup
	tickerWG    sync.WaitGroup
	historyPath string
}

func newUpstreamRawDataJSONLManager(dir string, jsonlCfg UpstreamRawDataJSONLConfig, s3Cfg UpstreamRawDataS3Config, s3Client *rawDataS3Client) *upstreamRawDataJSONLManager {
	maxBytes := jsonlCfg.MaxFileSizeBytes
	if maxBytes <= 0 {
		maxBytes = defaultUpstreamRawDataMaxFileSizeBytes
	}
	tz := strings.TrimSpace(jsonlCfg.Timezone)
	if tz == "" {
		tz = defaultUpstreamRawDataTimezone
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
		tz = defaultUpstreamRawDataTimezone
	}
	if s3Client == nil {
		s3Client = newRawDataS3Client()
	}

	m := &upstreamRawDataJSONLManager{
		dir:                    dir,
		maxFileSizeBytes:       maxBytes,
		loc:                    loc,
		timezone:               tz,
		deleteLocalAfterUpload: jsonlCfg.DeleteLocalAfterUpload,
		s3Cfg:                  s3Cfg,
		s3Client:               s3Client,
		nowFunc:                time.Now,
		active:                 make(map[string]*activeJSONLFile),
		uploadJobs:             make(chan rawDataUploadJob, upstreamRawDataUploadQueueSize),
		stopTicker:             make(chan struct{}),
		historyPath:            filepath.Join(dir, ".jsonl_upload_history.json"),
	}
	m.loadHistoryFromDisk()
	m.recoverPendingShards()
	m.startWorkers()
	return m
}

func (m *upstreamRawDataJSONLManager) startWorkers() {
	m.uploadWG.Go(func() {
		for job := range m.uploadJobs {
			m.processUploadJob(job)
		}
	})
	m.tickerWG.Go(func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				m.rolloverExpiredDates()
			case <-m.stopTicker:
				return
			}
		}
	})
}

func (m *upstreamRawDataJSONLManager) close() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	close(m.stopTicker)
	for key, af := range m.active {
		if af.file != nil {
			_ = af.file.Sync()
			_ = af.file.Close()
			af.file = nil
		}
		delete(m.active, key)
	}
	close(m.uploadJobs)
	m.mu.Unlock()

	m.tickerWG.Wait()
	m.uploadWG.Wait()
}

func (m *upstreamRawDataJSONLManager) updateSettings(jsonlCfg UpstreamRawDataJSONLConfig, s3Cfg UpstreamRawDataS3Config) {
	maxBytes := jsonlCfg.MaxFileSizeBytes
	if maxBytes <= 0 {
		maxBytes = defaultUpstreamRawDataMaxFileSizeBytes
	}
	tz := strings.TrimSpace(jsonlCfg.Timezone)
	if tz == "" {
		tz = defaultUpstreamRawDataTimezone
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
		tz = defaultUpstreamRawDataTimezone
	}

	m.mu.Lock()
	m.maxFileSizeBytes = maxBytes
	m.timezone = tz
	m.loc = loc
	m.deleteLocalAfterUpload = jsonlCfg.DeleteLocalAfterUpload
	m.s3Cfg = s3Cfg
	for _, af := range m.active {
		af.objectKey = BuildUpstreamRawDataS3ObjectKey(s3Cfg.Prefix, af.date, af.model, af.filename)
	}
	m.mu.Unlock()
}

func (m *upstreamRawDataJSONLManager) appendRecord(canonicalModel string, record upstreamRawDataRecord) error {
	line, err := marshalJSONLLine(record)
	if err != nil {
		return err
	}

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil
	}

	now := m.nowFunc().In(m.loc)
	today := now.Format("2006-01-02")

	// Seal any active files from previous dates before writing today's record.
	var toEnqueue []rawDataUploadJob
	for key, af := range m.active {
		if af.date < today {
			if job, ok := m.sealActiveLocked(key, "date_rollover", false); ok {
				toEnqueue = append(toEnqueue, job)
			}
		}
	}

	modelDir := sanitizeRawDataFileSegment(canonicalModel)
	activeKey := today + "|" + modelDir
	af := m.active[activeKey]

	// If adding this line would exceed the rolling shard size (default 10 GB),
	// seal the existing shard and open a fresh timestamped JSONL file.
	if af != nil && af.sizeBytes > 0 && af.sizeBytes+int64(len(line)) > m.maxFileSizeBytes {
		if job, ok := m.sealActiveLocked(activeKey, "size_limit", false); ok {
			toEnqueue = append(toEnqueue, job)
		}
		af = nil
	}

	if af == nil {
		opened, openErr := m.openActiveLocked(today, modelDir, now)
		if openErr != nil {
			m.mu.Unlock()
			m.enqueueJobs(toEnqueue)
			return openErr
		}
		af = opened
		m.active[activeKey] = af
	}

	if _, writeErr := af.file.Write(line); writeErr != nil {
		m.mu.Unlock()
		m.enqueueJobs(toEnqueue)
		return writeErr
	}
	af.sizeBytes += int64(len(line))
	af.recordCount++
	af.lastWriteAt = now

	if af.sizeBytes >= m.maxFileSizeBytes {
		if job, ok := m.sealActiveLocked(activeKey, "size_limit", false); ok {
			toEnqueue = append(toEnqueue, job)
		}
	}
	m.mu.Unlock()

	m.enqueueJobs(toEnqueue)
	return nil
}

func (m *upstreamRawDataJSONLManager) openActiveLocked(dateStr, modelDir string, now time.Time) (*activeJSONLFile, error) {
	targetDir := filepath.Join(m.dir, "jsonl", dateStr, modelDir)
	if err := os.MkdirAll(targetDir, 0o700); err != nil {
		return nil, err
	}

	baseTime := now.Format("150405")
	filename := fmt.Sprintf("%s-%s-%s.jsonl", modelDir, dateStr, baseTime)
	localPath := filepath.Join(targetDir, filename)
	for suffix := 1; ; suffix++ {
		if _, statErr := os.Stat(localPath); errors.Is(statErr, os.ErrNotExist) {
			break
		}
		filename = fmt.Sprintf("%s-%s-%s-%02d.jsonl", modelDir, dateStr, baseTime, suffix)
		localPath = filepath.Join(targetDir, filename)
	}

	f, err := os.OpenFile(localPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return nil, err
	}
	return &activeJSONLFile{
		date:        dateStr,
		model:       modelDir,
		filename:    filename,
		localPath:   localPath,
		objectKey:   BuildUpstreamRawDataS3ObjectKey(m.s3Cfg.Prefix, dateStr, modelDir, filename),
		file:        f,
		createdAt:   now,
		lastWriteAt: now,
	}, nil
}

func (m *upstreamRawDataJSONLManager) sealActiveLocked(activeKey, trigger string, dryRun bool) (rawDataUploadJob, bool) {
	af, ok := m.active[activeKey]
	if !ok || af == nil {
		return rawDataUploadJob{}, false
	}
	delete(m.active, activeKey)
	if af.file != nil {
		_ = af.file.Sync()
		_ = af.file.Close()
		af.file = nil
	}
	if af.sizeBytes == 0 {
		_ = os.Remove(af.localPath)
		return rawDataUploadJob{}, false
	}

	id := fmt.Sprintf("shard-%d-%d", m.nowFunc().UnixMilli(), m.itemSeq.Add(1))
	objectKey := BuildUpstreamRawDataS3ObjectKey(m.s3Cfg.Prefix, af.date, af.model, af.filename)
	item := UpstreamRawDataUploadHistoryItem{
		ID:          id,
		Date:        af.date,
		Model:       af.model,
		Filename:    af.filename,
		LocalPath:   af.localPath,
		ObjectKey:   objectKey,
		S3URI:       BuildUpstreamRawDataS3URI(m.s3Cfg.Bucket, objectKey),
		RecordCount: af.recordCount,
		SizeBytes:   af.sizeBytes,
		Status:      "pending",
		Trigger:     trigger,
		DryRun:      dryRun || m.s3Cfg.DryRun,
		SealedAt:    m.nowFunc().In(m.loc).Format(time.RFC3339),
		LocalExists: true,
	}
	m.prependHistoryLocked(item)
	m.saveHistoryLocked()
	return rawDataUploadJob{itemID: id, dryRun: dryRun}, true
}

func (m *upstreamRawDataJSONLManager) rolloverExpiredDates() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	today := m.nowFunc().In(m.loc).Format("2006-01-02")
	var toEnqueue []rawDataUploadJob
	for key, af := range m.active {
		if af.date < today {
			if job, ok := m.sealActiveLocked(key, "date_rollover", false); ok {
				toEnqueue = append(toEnqueue, job)
			}
		}
	}
	m.mu.Unlock()
	m.enqueueJobs(toEnqueue)
}

func (m *upstreamRawDataJSONLManager) flushAll(dryRun bool) UpstreamRawDataFlushResult {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return UpstreamRawDataFlushResult{DryRun: dryRun}
	}
	effectiveDryRun := dryRun || m.s3Cfg.DryRun || !m.s3Cfg.Enabled
	var jobs []rawDataUploadJob
	keys := make([]string, 0, len(m.active))
	for k := range m.active {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	for _, key := range keys {
		if job, ok := m.sealActiveLocked(key, "manual_flush", dryRun); ok {
			jobs = append(jobs, job)
		}
	}
	items := make([]UpstreamRawDataUploadHistoryItem, 0, len(jobs))
	for _, job := range jobs {
		if idx := m.findHistoryIndexLocked(job.itemID); idx >= 0 {
			items = append(items, m.history[idx])
		}
	}
	m.mu.Unlock()

	m.enqueueJobs(jobs)
	return UpstreamRawDataFlushResult{
		SealedCount: len(items),
		DryRun:      effectiveDryRun,
		Items:       items,
	}
}

func (m *upstreamRawDataJSONLManager) retryUpload(itemID string, dryRun bool) (*UpstreamRawDataUploadHistoryItem, error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, errors.New("rawdata archiver is closed")
	}
	idx := m.findHistoryIndexLocked(itemID)
	if idx < 0 {
		m.mu.Unlock()
		return nil, errors.New("upload shard not found")
	}
	item := &m.history[idx]
	if item.Status == "uploading" {
		m.mu.Unlock()
		return nil, errors.New("upload shard is already uploading")
	}
	if _, err := os.Stat(item.LocalPath); err != nil {
		item.LocalExists = false
		m.mu.Unlock()
		return nil, errors.New("local JSONL file no longer exists on disk")
	}
	item.ObjectKey = BuildUpstreamRawDataS3ObjectKey(m.s3Cfg.Prefix, item.Date, item.Model, item.Filename)
	item.S3URI = BuildUpstreamRawDataS3URI(m.s3Cfg.Bucket, item.ObjectKey)
	item.Status = "pending"
	item.Error = ""
	item.DryRun = dryRun || m.s3Cfg.DryRun
	copyItem := *item
	m.saveHistoryLocked()
	m.mu.Unlock()

	m.enqueueJobs([]rawDataUploadJob{{itemID: itemID, dryRun: dryRun}})
	return &copyItem, nil
}

func (m *upstreamRawDataJSONLManager) enqueueJobs(jobs []rawDataUploadJob) {
	for _, job := range jobs {
		m.mu.Lock()
		closed := m.closed
		m.mu.Unlock()
		if closed {
			return
		}
		m.uploadJobs <- job
	}
}

func (m *upstreamRawDataJSONLManager) processUploadJob(job rawDataUploadJob) {
	m.mu.Lock()
	idx := m.findHistoryIndexLocked(job.itemID)
	if idx < 0 {
		m.mu.Unlock()
		return
	}
	item := m.history[idx]
	s3Cfg := m.s3Cfg
	deleteLocal := m.deleteLocalAfterUpload
	loc := m.loc
	client := m.s3Client

	objectKey := BuildUpstreamRawDataS3ObjectKey(s3Cfg.Prefix, item.Date, item.Model, item.Filename)
	s3URI := BuildUpstreamRawDataS3URI(s3Cfg.Bucket, objectKey)
	m.history[idx].ObjectKey = objectKey
	m.history[idx].S3URI = s3URI

	// Dry-run or S3 disabled: NEVER transmit bytes over the network.
	if job.dryRun || s3Cfg.DryRun {
		m.history[idx].Status = "dry_run"
		m.history[idx].DryRun = true
		m.history[idx].Error = ""
		m.history[idx].UploadedAt = m.nowFunc().In(loc).Format(time.RFC3339)
		m.totalDryRunFiles++
		m.saveHistoryLocked()
		m.mu.Unlock()
		return
	}
	if !s3Cfg.Enabled {
		m.history[idx].Status = "staged"
		m.history[idx].DryRun = false
		m.history[idx].Error = ""
		m.saveHistoryLocked()
		m.mu.Unlock()
		return
	}

	m.history[idx].Status = "uploading"
	m.history[idx].Error = ""
	m.saveHistoryLocked()
	m.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	res, err := client.UploadFile(ctx, s3Cfg, item.LocalPath, objectKey)
	cancel()

	m.mu.Lock()
	defer m.mu.Unlock()
	idx = m.findHistoryIndexLocked(job.itemID)
	if idx < 0 {
		return
	}
	if err != nil {
		m.history[idx].Status = "failed"
		m.history[idx].Error = err.Error()
		_, statErr := os.Stat(item.LocalPath)
		m.history[idx].LocalExists = statErr == nil
		m.saveHistoryLocked()
		common.SysError(common.LogText("failed to upload upstream rawdata JSONL %s to S3: %s", item.Filename, err.Error()))
		return
	}

	m.history[idx].Status = "uploaded"
	m.history[idx].ETag = res.ETag
	m.history[idx].Parts = res.Parts
	m.history[idx].DurationMs = res.DurationMs
	m.history[idx].S3URI = res.S3URI
	m.history[idx].UploadedAt = m.nowFunc().In(loc).Format(time.RFC3339)
	m.history[idx].Error = ""
	m.totalUploadedFiles++
	m.totalUploadedBytes += item.SizeBytes
	m.totalUploadedRecords += item.RecordCount
	if deleteLocal {
		if rmErr := os.Remove(item.LocalPath); rmErr == nil {
			m.history[idx].LocalExists = false
			pruneEmptyStagingDirs(filepath.Dir(item.LocalPath), filepath.Join(m.dir, "jsonl"))
		}
	}
	m.saveHistoryLocked()
}

func (m *upstreamRawDataJSONLManager) recoverPendingShards() {
	jsonlRoot := filepath.Join(m.dir, "jsonl")
	knownPaths := make(map[string]struct{}, len(m.history))
	for i := range m.history {
		knownPaths[m.history[i].LocalPath] = struct{}{}
		_, statErr := os.Stat(m.history[i].LocalPath)
		m.history[i].LocalExists = statErr == nil
	}

	_ = filepath.WalkDir(jsonlRoot, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() || !strings.HasSuffix(d.Name(), ".jsonl") {
			return nil
		}
		if _, exists := knownPaths[path]; exists {
			return nil
		}
		info, statErr := d.Info()
		if statErr != nil || info.Size() == 0 {
			return nil
		}
		rel, relErr := filepath.Rel(jsonlRoot, path)
		if relErr != nil {
			return nil
		}
		parts := strings.Split(filepath.ToSlash(rel), "/")
		if len(parts) < 3 {
			return nil
		}
		dateStr, modelDir, filename := parts[0], parts[1], parts[len(parts)-1]
		records := countLinesInFile(path)
		id := fmt.Sprintf("recovered-%d-%d", m.nowFunc().UnixMilli(), m.itemSeq.Add(1))
		objectKey := BuildUpstreamRawDataS3ObjectKey(m.s3Cfg.Prefix, dateStr, modelDir, filename)
		item := UpstreamRawDataUploadHistoryItem{
			ID:          id,
			Date:        dateStr,
			Model:       modelDir,
			Filename:    filename,
			LocalPath:   path,
			ObjectKey:   objectKey,
			S3URI:       BuildUpstreamRawDataS3URI(m.s3Cfg.Bucket, objectKey),
			RecordCount: records,
			SizeBytes:   info.Size(),
			Status:      "staged",
			Trigger:     "startup_recovery",
			DryRun:      m.s3Cfg.DryRun,
			SealedAt:    info.ModTime().In(m.loc).Format(time.RFC3339),
			LocalExists: true,
		}
		m.prependHistoryLocked(item)
		return nil
	})
}

func (m *upstreamRawDataJSONLManager) snapshot() (UpstreamRawDataSummaryView, []UpstreamRawDataActiveBufferView, []UpstreamRawDataUploadHistoryItem) {
	m.mu.Lock()
	defer m.mu.Unlock()

	var summary UpstreamRawDataSummaryView
	summary.UploadedFiles = m.totalUploadedFiles
	summary.UploadedBytes = m.totalUploadedBytes
	summary.UploadedRecords = m.totalUploadedRecords
	summary.DryRunFiles = m.totalDryRunFiles

	buffers := make([]UpstreamRawDataActiveBufferView, 0, len(m.active))
	for _, af := range m.active {
		objKey := BuildUpstreamRawDataS3ObjectKey(m.s3Cfg.Prefix, af.date, af.model, af.filename)
		buffers = append(buffers, UpstreamRawDataActiveBufferView{
			Date:             af.date,
			Model:            af.model,
			Filename:         af.filename,
			LocalPath:        af.localPath,
			ObjectKey:        objKey,
			S3URI:            BuildUpstreamRawDataS3URI(m.s3Cfg.Bucket, objKey),
			RecordCount:      af.recordCount,
			SizeBytes:        af.sizeBytes,
			MaxFileSizeBytes: m.maxFileSizeBytes,
			CreatedAt:        af.createdAt.In(m.loc).Format(time.RFC3339),
			LastWriteAt:      af.lastWriteAt.In(m.loc).Format(time.RFC3339),
		})
		summary.ActiveBuffers++
		summary.ActiveBytes += af.sizeBytes
		summary.ActiveRecords += af.recordCount
	}
	slices.SortFunc(buffers, func(a, b UpstreamRawDataActiveBufferView) int {
		if a.Date != b.Date {
			return strings.Compare(b.Date, a.Date)
		}
		return strings.Compare(a.Model, b.Model)
	})

	history := make([]UpstreamRawDataUploadHistoryItem, len(m.history))
	for i, item := range m.history {
		history[i] = item
		switch item.Status {
		case "pending", "uploading":
			summary.PendingUploads++
		case "failed":
			summary.FailedUploads++
		}
	}
	return summary, buffers, history
}

func (m *upstreamRawDataJSONLManager) prependHistoryLocked(item UpstreamRawDataUploadHistoryItem) {
	m.history = append([]UpstreamRawDataUploadHistoryItem{item}, m.history...)
	if len(m.history) > upstreamRawDataMaxHistoryItems {
		m.history = m.history[:upstreamRawDataMaxHistoryItems]
	}
}

func (m *upstreamRawDataJSONLManager) findHistoryIndexLocked(id string) int {
	for i := range m.history {
		if m.history[i].ID == id {
			return i
		}
	}
	return -1
}

type persistedJSONLHistory struct {
	TotalUploadedFiles   int64                              `json:"total_uploaded_files"`
	TotalUploadedBytes   int64                              `json:"total_uploaded_bytes"`
	TotalUploadedRecords int64                              `json:"total_uploaded_records"`
	TotalDryRunFiles     int64                              `json:"total_dry_run_files"`
	History              []UpstreamRawDataUploadHistoryItem `json:"history"`
}

func (m *upstreamRawDataJSONLManager) loadHistoryFromDisk() {
	if m.dir == "" {
		return
	}
	raw, err := os.ReadFile(m.historyPath)
	if err != nil || len(raw) == 0 {
		return
	}
	var saved persistedJSONLHistory
	if err := common.Unmarshal(raw, &saved); err != nil {
		return
	}
	m.totalUploadedFiles = saved.TotalUploadedFiles
	m.totalUploadedBytes = saved.TotalUploadedBytes
	m.totalUploadedRecords = saved.TotalUploadedRecords
	m.totalDryRunFiles = saved.TotalDryRunFiles
	m.history = saved.History
}

func (m *upstreamRawDataJSONLManager) saveHistoryLocked() {
	if m.dir == "" {
		return
	}
	if err := os.MkdirAll(m.dir, 0o700); err != nil {
		return
	}
	payload, err := common.Marshal(persistedJSONLHistory{
		TotalUploadedFiles:   m.totalUploadedFiles,
		TotalUploadedBytes:   m.totalUploadedBytes,
		TotalUploadedRecords: m.totalUploadedRecords,
		TotalDryRunFiles:     m.totalDryRunFiles,
		History:              m.history,
	})
	if err != nil {
		return
	}
	_ = os.WriteFile(m.historyPath, payload, 0o600)
}

func marshalJSONLLine(record upstreamRawDataRecord) ([]byte, error) {
	data, err := common.Marshal(record)
	if err != nil {
		if raw, ok := record.Request.Body.(common.RawMessage); ok {
			record.Request.Body = string(raw)
		}
		if raw, ok := record.Response.Body.(common.RawMessage); ok {
			record.Response.Body = string(raw)
		}
		data, err = common.Marshal(record)
		if err != nil {
			return nil, err
		}
	}
	// Guarantee single-line JSONL format (no unescaped line breaks).
	data = bytes.ReplaceAll(data, []byte("\r"), nil)
	data = bytes.ReplaceAll(data, []byte("\n"), nil)
	return append(data, '\n'), nil
}

func countLinesInFile(path string) int64 {
	raw, err := os.ReadFile(path)
	if err != nil || len(raw) == 0 {
		return 0
	}
	n := int64(bytes.Count(raw, []byte{'\n'}))
	if raw[len(raw)-1] != '\n' {
		n++
	}
	return n
}

func pruneEmptyStagingDirs(dir, stopAt string) {
	cleanStop := filepath.Clean(stopAt)
	for cur := filepath.Clean(dir); cur != cleanStop && strings.HasPrefix(cur, cleanStop); cur = filepath.Dir(cur) {
		if err := os.Remove(cur); err != nil {
			return
		}
	}
}

// InitUpstreamRawDataFromDB loads any persisted admin configuration from the
// options table and applies it to the active recorder.
func InitUpstreamRawDataFromDB() {
	if model.DB == nil {
		return
	}
	var opt model.Option
	if err := model.DB.Where("`key` = ?", UpstreamRawDataOptionKey).First(&opt).Error; err != nil {
		// Fall back to portable GORM lookup for PostgreSQL where backticks aren't valid.
		opt = model.Option{}
		if err2 := model.DB.First(&opt, model.Option{Key: UpstreamRawDataOptionKey}).Error; err2 != nil {
			return
		}
	}
	if strings.TrimSpace(opt.Value) == "" {
		return
	}
	var persisted UpstreamRawDataPersistedConfig
	if err := common.UnmarshalJsonStr(opt.Value, &persisted); err != nil {
		common.SysError(common.LogText("failed to parse persisted upstream rawdata config: %s", err.Error()))
		return
	}
	cfg := persistedToUpstreamRawDataConfig(persisted, loadUpstreamRawDataConfigFromEnv())
	applyUpstreamRawDataRecorderConfig(cfg)
}

// ShutdownUpstreamRawData flushes pending writes and cleanly closes active
// JSONL staging file handles on server shutdown.
func ShutdownUpstreamRawData() {
	defaultRawDataRecorderMu.RLock()
	rec := defaultRawDataRecorder
	defaultRawDataRecorderMu.RUnlock()
	if rec != nil {
		rec.flushAndClose()
	}
}

// GetUpstreamRawDataStatus returns the sanitized config, live JSONL buffers,
// rollover/upload history, and S3 object key previews for the admin page.
func GetUpstreamRawDataStatus() UpstreamRawDataStatusView {
	rec := getUpstreamRawDataRecorder()
	return rec.statusView()
}

// UpdateUpstreamRawDataConfig validates, persists, and hot-reloads the rawdata
// capture, JSONL rolling, and S3 upload configuration.
func UpdateUpstreamRawDataConfig(req UpstreamRawDataConfigUpdate) (*UpstreamRawDataStatusView, error) {
	rec := getUpstreamRawDataRecorder()
	cur := rec.configSnapshot()

	storageMode := strings.ToLower(strings.TrimSpace(req.StorageMode))
	if storageMode == "" {
		storageMode = UpstreamRawDataStorageModeJSONL
	}
	if storageMode != UpstreamRawDataStorageModeJSONL && storageMode != UpstreamRawDataStorageModeJSON {
		return nil, fmt.Errorf("unsupported storage mode %q", req.StorageMode)
	}

	maxFileSizeBytes := cur.JSONL.MaxFileSizeBytes
	if req.MaxFileSizeGB > 0 {
		maxFileSizeBytes = int64(req.MaxFileSizeGB * 1024 * 1024 * 1024)
	}
	if maxFileSizeBytes <= 0 {
		maxFileSizeBytes = defaultUpstreamRawDataMaxFileSizeBytes
	}

	tz := strings.TrimSpace(req.Timezone)
	if tz == "" {
		tz = defaultUpstreamRawDataTimezone
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return nil, fmt.Errorf("invalid timezone %q", tz)
	}

	secretKey := cur.S3.SecretAccessKey
	if req.ClearSecretAccessKey {
		secretKey = ""
	} else if trimmed := strings.TrimSpace(req.S3SecretAccessKey); trimmed != "" {
		secretKey = trimmed
	}

	sessionToken := cur.S3.SessionToken
	if req.ClearSessionToken {
		sessionToken = ""
	} else if trimmed := strings.TrimSpace(req.S3SessionToken); trimmed != "" {
		sessionToken = trimmed
	}

	s3Cfg := UpstreamRawDataS3Config{
		Enabled:         req.S3Enabled,
		DryRun:          req.S3DryRun,
		Provider:        strings.TrimSpace(req.S3Provider),
		Bucket:          strings.TrimSpace(req.S3Bucket),
		Region:          strings.TrimSpace(req.S3Region),
		Endpoint:        strings.TrimSpace(req.S3Endpoint),
		Prefix:          strings.Trim(strings.TrimSpace(req.S3Prefix), "/"),
		AccessKeyID:     strings.TrimSpace(req.S3AccessKeyID),
		SecretAccessKey: secretKey,
		SessionToken:    sessionToken,
	}
	if s3Cfg.Provider == "" {
		s3Cfg.Provider = defaultUpstreamRawDataS3Provider
	}
	if err := ValidateUpstreamRawDataS3Config(s3Cfg, s3Cfg.Enabled && !s3Cfg.DryRun); err != nil {
		return nil, err
	}

	dir := strings.TrimSpace(req.Dir)
	if dir == "" {
		dir = cur.Dir
	}
	maxBodyMB := req.MaxBodyMB
	if maxBodyMB <= 0 {
		maxBodyMB = defaultUpstreamRawDataMaxBodyMB
	}
	var models []string
	for _, m := range req.Models {
		if trimmed := strings.TrimSpace(m); trimmed != "" {
			models = append(models, trimmed)
		}
	}

	nextCfg := UpstreamRawDataConfig{
		Enabled:          req.Enabled,
		StorageMode:      storageMode,
		Dir:              dir,
		MaxFiles:         max(0, req.MaxFiles),
		MaxPerModel:      max(0, req.MaxPerModel),
		MaxPerSession:    max(0, req.MaxPerSession),
		MaxBodyBytes:     maxBodyMB * 1024 * 1024,
		IncludeErrors:    req.IncludeErrors,
		IncludeProbes:    req.IncludeProbes,
		IncludeNonStream: req.IncludeNonStream,
		Models:           models,
		JSONL: UpstreamRawDataJSONLConfig{
			MaxFileSizeBytes:       maxFileSizeBytes,
			Timezone:               tz,
			DeleteLocalAfterUpload: req.DeleteLocalAfterUpload,
		},
		S3: s3Cfg,
	}

	if model.DB != nil {
		persisted := upstreamRawDataConfigToPersisted(nextCfg)
		encoded, err := common.Marshal(persisted)
		if err != nil {
			return nil, err
		}
		opt := model.Option{Key: UpstreamRawDataOptionKey}
		model.DB.FirstOrCreate(&opt, model.Option{Key: UpstreamRawDataOptionKey})
		opt.Value = string(encoded)
		if err := model.DB.Save(&opt).Error; err != nil {
			return nil, err
		}
	}

	applyUpstreamRawDataRecorderConfig(nextCfg)
	status := GetUpstreamRawDataStatus()
	return &status, nil
}

// TestUpstreamRawDataS3Connection performs a read-only HeadBucket check without
// uploading any data or modifying any objects in S3.
func TestUpstreamRawDataS3Connection(ctx context.Context, override *UpstreamRawDataConfigUpdate) (*UpstreamRawDataS3TestResult, error) {
	rec := getUpstreamRawDataRecorder()
	cur := rec.configSnapshot()
	s3Cfg := cur.S3
	tz := cur.JSONL.Timezone
	models := cur.Models

	if override != nil {
		if v := strings.TrimSpace(override.S3Bucket); v != "" {
			s3Cfg.Bucket = v
		}
		if v := strings.TrimSpace(override.S3Region); v != "" {
			s3Cfg.Region = v
		}
		if v := strings.TrimSpace(override.S3Endpoint); v != "" {
			s3Cfg.Endpoint = v
		}
		s3Cfg.Prefix = strings.Trim(strings.TrimSpace(override.S3Prefix), "/")
		if v := strings.TrimSpace(override.S3AccessKeyID); v != "" {
			s3Cfg.AccessKeyID = v
		}
		if override.ClearSecretAccessKey {
			s3Cfg.SecretAccessKey = ""
		} else if v := strings.TrimSpace(override.S3SecretAccessKey); v != "" {
			s3Cfg.SecretAccessKey = v
		}
		if override.ClearSessionToken {
			s3Cfg.SessionToken = ""
		} else if v := strings.TrimSpace(override.S3SessionToken); v != "" {
			s3Cfg.SessionToken = v
		}
		if v := strings.TrimSpace(override.Timezone); v != "" {
			tz = v
		}
		if len(override.Models) > 0 {
			models = override.Models
		}
	}

	client := rec.s3Client
	if client == nil {
		client = newRawDataS3Client()
	}
	res, err := client.HeadBucket(ctx, s3Cfg)
	sampleModel := "gpt-6-astra"
	if len(models) > 0 {
		sampleModel = sanitizeRawDataFileSegment(models[0])
	}
	loc, locErr := time.LoadLocation(tz)
	if locErr != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	now := time.Now().In(loc)
	dateStr := now.Format("2006-01-02")
	sampleKey := BuildUpstreamRawDataS3ObjectKey(s3Cfg.Prefix, dateStr, sampleModel, fmt.Sprintf("%s-%s-%s.jsonl", sampleModel, dateStr, now.Format("150405")))
	sampleURI := BuildUpstreamRawDataS3URI(s3Cfg.Bucket, sampleKey)
	if res != nil {
		res.SampleS3URI = sampleURI
	}
	return res, err
}

// FlushUpstreamRawDataJSONL seals all active JSONL staging files and enqueues
// them for upload (or dry-run simulation when dryRun is true).
func FlushUpstreamRawDataJSONL(dryRun bool) (*UpstreamRawDataFlushResult, error) {
	rec := getUpstreamRawDataRecorder()
	if rec.jsonl == nil {
		return &UpstreamRawDataFlushResult{DryRun: dryRun}, nil
	}
	res := rec.jsonl.flushAll(dryRun)
	return &res, nil
}

// RetryUpstreamRawDataUpload re-enqueues a failed or staged shard for upload.
func RetryUpstreamRawDataUpload(itemID string, dryRun bool) (*UpstreamRawDataUploadHistoryItem, error) {
	rec := getUpstreamRawDataRecorder()
	if rec.jsonl == nil {
		return nil, errors.New("JSONL rolling archiver is not active")
	}
	return rec.jsonl.retryUpload(itemID, dryRun)
}

func applyUpstreamRawDataRecorderConfig(cfg UpstreamRawDataConfig) {
	defaultRawDataRecorderMu.Lock()
	prev := defaultRawDataRecorder
	if prev != nil && prev.cfg.StorageMode == cfg.StorageMode && prev.cfg.Dir == cfg.Dir && cfg.StorageMode == UpstreamRawDataStorageModeJSONL && prev.jsonl != nil {
		// Hot-update in place so open JSONL staging buffers stay intact.
		prev.updateConfigInPlace(cfg)
		defaultRawDataRecorderMu.Unlock()
		return
	}
	next := newUpstreamRawDataRecorder(cfg)
	defaultRawDataRecorder = next
	defaultRawDataRecorderMu.Unlock()

	if prev != nil {
		prev.flushAndClose()
	}
}

func persistedToUpstreamRawDataConfig(p UpstreamRawDataPersistedConfig, fallback UpstreamRawDataConfig) UpstreamRawDataConfig {
	cfg := fallback
	cfg.Enabled = p.Enabled
	if p.StorageMode != "" {
		cfg.StorageMode = p.StorageMode
	}
	if strings.TrimSpace(p.Dir) != "" {
		cfg.Dir = strings.TrimSpace(p.Dir)
	}
	cfg.MaxFiles = p.MaxFiles
	cfg.MaxPerModel = p.MaxPerModel
	cfg.MaxPerSession = p.MaxPerSession
	if p.MaxBodyMB > 0 {
		cfg.MaxBodyBytes = p.MaxBodyMB * 1024 * 1024
	}
	cfg.IncludeErrors = p.IncludeErrors
	cfg.IncludeProbes = p.IncludeProbes
	cfg.IncludeNonStream = p.IncludeNonStream
	cfg.Models = p.Models
	if p.JSONL.MaxFileSizeBytes > 0 {
		cfg.JSONL.MaxFileSizeBytes = p.JSONL.MaxFileSizeBytes
	}
	if strings.TrimSpace(p.JSONL.Timezone) != "" {
		cfg.JSONL.Timezone = strings.TrimSpace(p.JSONL.Timezone)
	}
	cfg.JSONL.DeleteLocalAfterUpload = p.JSONL.DeleteLocalAfterUpload
	cfg.S3 = p.S3
	if cfg.S3.Provider == "" {
		cfg.S3.Provider = defaultUpstreamRawDataS3Provider
	}
	return cfg
}

func upstreamRawDataConfigToPersisted(cfg UpstreamRawDataConfig) UpstreamRawDataPersistedConfig {
	maxBodyMB := cfg.MaxBodyBytes / (1024 * 1024)
	if maxBodyMB <= 0 {
		maxBodyMB = defaultUpstreamRawDataMaxBodyMB
	}
	return UpstreamRawDataPersistedConfig{
		Enabled:          cfg.Enabled,
		StorageMode:      cfg.StorageMode,
		Dir:              cfg.Dir,
		MaxFiles:         cfg.MaxFiles,
		MaxPerModel:      cfg.MaxPerModel,
		MaxPerSession:    cfg.MaxPerSession,
		MaxBodyMB:        maxBodyMB,
		IncludeErrors:    cfg.IncludeErrors,
		IncludeProbes:    cfg.IncludeProbes,
		IncludeNonStream: cfg.IncludeNonStream,
		Models:           cfg.Models,
		JSONL:            cfg.JSONL,
		S3:               cfg.S3,
	}
}
