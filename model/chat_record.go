package model

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	ChatRecordSourceAPI        = "api"
	ChatRecordSourcePlayground = "playground"

	ChatRecordFormatOpenAIChat      = "openai_chat"
	ChatRecordFormatOpenAIResponses = "openai_responses"
	ChatRecordFormatClaude          = "claude"
	ChatRecordFormatGemini          = "gemini"

	defaultChatRecordExportLimit = 5000
	chatRecordDeleteBatchSize    = 2000

	chatRecordVaultSingletonID = 1
)

var (
	ErrChatRecordVaultNotConfigured     = errors.New("chat records vault key is not configured")
	ErrChatRecordVaultAlreadyConfigured = errors.New("chat records vault key is already configured")
)

// ChatRecordVault stores ONLY the public keys of the admin's local E2EE keypair.
// Private keys never leave the administrator's computer.
type ChatRecordVault struct {
	Id               int      `json:"id" gorm:"primaryKey;autoIncrement:false"`
	SignPublicKey    LongText `json:"sign_public_key" gorm:"not null"`
	EncryptPublicKey LongText `json:"encrypt_public_key" gorm:"not null"`
	Fingerprint      string   `json:"fingerprint" gorm:"type:varchar(64);not null"`
	CreatedBy        int      `json:"created_by" gorm:"default:0"`
	CreatedAt        int64    `json:"created_at" gorm:"bigint;not null"`
	UpdatedAt        int64    `json:"updated_at" gorm:"bigint;not null"`
}

func (ChatRecordVault) TableName() string {
	return "chat_record_vault"
}

// ChatRecordTarget marks a user whose AI chat conversations are archived by admins.
// Stored in its own table instead of User.Setting so regular users cannot see or modify it.
type ChatRecordTarget struct {
	UserId    int   `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	UpdatedBy int   `json:"updated_by" gorm:"default:0"`
	CreatedAt int64 `json:"created_at" gorm:"bigint;not null"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null"`
}

func (ChatRecordTarget) TableName() string {
	return "chat_record_targets"
}

// ChatRecord stores a single captured AI conversation turn independently from logs.
type ChatRecord struct {
	Id               int      `json:"id" gorm:"primaryKey"`
	UserId           int      `json:"user_id" gorm:"index:idx_chat_records_user_created,priority:1;not null"`
	Username         string   `json:"username" gorm:"type:varchar(64);default:''"`
	TokenId          int      `json:"token_id" gorm:"default:0"`
	TokenName        string   `json:"token_name" gorm:"type:varchar(128);default:''"`
	ChannelId        int      `json:"channel_id" gorm:"default:0"`
	ModelName        string   `json:"model_name" gorm:"type:varchar(128);default:''"`
	Source           string   `json:"source" gorm:"type:varchar(32);default:''"`
	Format           string   `json:"format" gorm:"type:varchar(32);default:''"`
	RequestPath      string   `json:"request_path" gorm:"type:varchar(128);default:''"`
	RequestId        string   `json:"request_id" gorm:"type:varchar(64);default:''"`
	IsStream         bool     `json:"is_stream"`
	StatusCode       int      `json:"status_code" gorm:"default:200"`
	PromptTokens     int      `json:"prompt_tokens" gorm:"default:0"`
	CompletionTokens int      `json:"completion_tokens" gorm:"default:0"`
	RequestMessages  LongText `json:"request_messages"`
	ResponseContent  LongText `json:"response_content"`
	ReasoningContent LongText `json:"reasoning_content"`
	EncryptedPayload LongText `json:"encrypted_payload"`
	KeyFingerprint   string   `json:"key_fingerprint" gorm:"type:varchar(64);default:''"`
	Truncated        bool     `json:"truncated"`
	CreatedAt        int64    `json:"created_at" gorm:"bigint;index:idx_chat_records_user_created,priority:2;index"`
}

func (ChatRecord) TableName() string {
	return "chat_records"
}

type ChatRecordFilter struct {
	UserId         int
	Username       string
	ModelName      string
	Source         string
	Format         string
	Keyword        string
	StartTimestamp int64
	EndTimestamp   int64
	MaxID          int
}

type ChatRecordTargetSummary struct {
	UserId      int    `json:"user_id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Group       string `json:"group"`
	Status      int    `json:"status"`
	Role        int    `json:"role"`
	RecordCount int64  `json:"record_count"`
	UpdatedAt   int64  `json:"updated_at"`
}

type ChatRecordStats struct {
	StoredTotal      int64   `json:"stored_total"`
	EnabledUserCount int64   `json:"enabled_user_count"`
	MaxID            int     `json:"max_id"`
	StoredBytes      int64   `json:"stored_bytes"`
	DiskTotalBytes   uint64  `json:"disk_total_bytes"`
	DiskUsedBytes    uint64  `json:"disk_used_bytes"`
	DiskFreeBytes    uint64  `json:"disk_free_bytes"`
	DiskUsedPercent  float64 `json:"disk_used_percent"`
}

var (
	chatRecordTargetMu    sync.RWMutex
	chatRecordTargetSet   = make(map[int]struct{})
	chatRecordVaultMu     sync.RWMutex
	cachedChatRecordVault *ChatRecordVault
)

func SyncChatRecordTargetCache() {
	if DB == nil {
		return
	}
	var ids []int
	if err := DB.Model(&ChatRecordTarget{}).Pluck("user_id", &ids).Error; err != nil {
		common.SysError("failed to sync chat record targets: " + err.Error())
	} else {
		next := make(map[int]struct{}, len(ids))
		for _, id := range ids {
			next[id] = struct{}{}
		}
		chatRecordTargetMu.Lock()
		chatRecordTargetSet = next
		chatRecordTargetMu.Unlock()
	}

	var vault ChatRecordVault
	err := DB.First(&vault, chatRecordVaultSingletonID).Error
	chatRecordVaultMu.Lock()
	if err == nil {
		v := vault
		cachedChatRecordVault = &v
	} else if errors.Is(err, gorm.ErrRecordNotFound) {
		cachedChatRecordVault = nil
	}
	chatRecordVaultMu.Unlock()
}

func GetCachedChatRecordVault() *ChatRecordVault {
	chatRecordVaultMu.RLock()
	v := cachedChatRecordVault
	chatRecordVaultMu.RUnlock()
	if v == nil {
		return nil
	}
	copyVal := *v
	return &copyVal
}

func GetChatRecordVault() (*ChatRecordVault, error) {
	if DB == nil {
		return nil, ErrChatRecordVaultNotConfigured
	}
	var vault ChatRecordVault
	if err := DB.First(&vault, chatRecordVaultSingletonID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			chatRecordVaultMu.Lock()
			cachedChatRecordVault = nil
			chatRecordVaultMu.Unlock()
			return nil, ErrChatRecordVaultNotConfigured
		}
		return nil, err
	}
	copyVal := vault
	chatRecordVaultMu.Lock()
	cachedChatRecordVault = &copyVal
	chatRecordVaultMu.Unlock()
	return &vault, nil
}

// CreateChatRecordVault stores the singleton vault public key pair atomically.
// Fails with ErrChatRecordVaultAlreadyConfigured if a vault key already exists.
func CreateChatRecordVault(signPublicKey string, encryptPublicKey string, fingerprint string, createdBy int) (*ChatRecordVault, error) {
	now := common.GetTimestamp()
	vault := ChatRecordVault{
		Id:               chatRecordVaultSingletonID,
		SignPublicKey:    LongText(signPublicKey),
		EncryptPublicKey: LongText(encryptPublicKey),
		Fingerprint:      fingerprint,
		CreatedBy:        createdBy,
		CreatedAt:        now,
		UpdatedAt:        now,
	}
	result := DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "id"}},
		DoNothing: true,
	}).Create(&vault)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected != 1 {
		return nil, ErrChatRecordVaultAlreadyConfigured
	}
	copyVal := vault
	chatRecordVaultMu.Lock()
	cachedChatRecordVault = &copyVal
	chatRecordVaultMu.Unlock()
	return &vault, nil
}

func IsChatRecordEnabledForUser(userID int) bool {
	if userID <= 0 {
		return false
	}
	chatRecordTargetMu.RLock()
	_, ok := chatRecordTargetSet[userID]
	chatRecordTargetMu.RUnlock()
	return ok
}

func SetChatRecordTargetEnabled(userID int, enabled bool, operatorID int) error {
	if userID <= 0 {
		return common.NewMessage("Invalid user ID")
	}
	if enabled {
		var count int64
		if err := DB.Model(&User{}).Where("id = ?", userID).Count(&count).Error; err != nil {
			return err
		}
		if count == 0 {
			return common.NewMessage("User not found")
		}
		now := common.GetTimestamp()
		target := ChatRecordTarget{
			UserId:    userID,
			UpdatedBy: operatorID,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := DB.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"updated_by", "updated_at"}),
		}).Create(&target).Error; err != nil {
			return err
		}
		chatRecordTargetMu.Lock()
		chatRecordTargetSet[userID] = struct{}{}
		chatRecordTargetMu.Unlock()
		return nil
	}

	if err := DB.Where("user_id = ?", userID).Delete(&ChatRecordTarget{}).Error; err != nil {
		return err
	}
	chatRecordTargetMu.Lock()
	delete(chatRecordTargetSet, userID)
	chatRecordTargetMu.Unlock()
	return nil
}

func ListChatRecordTargets() ([]ChatRecordTargetSummary, error) {
	var targets []ChatRecordTarget
	if err := DB.Order("updated_at DESC, user_id ASC").Find(&targets).Error; err != nil {
		return nil, err
	}
	if len(targets) == 0 {
		return []ChatRecordTargetSummary{}, nil
	}

	userIDs := make([]int, 0, len(targets))
	for _, target := range targets {
		userIDs = append(userIDs, target.UserId)
	}

	var users []User
	if err := DB.Unscoped().
		Select("id", "username", "display_name", commonGroupCol, "status", "role").
		Where("id IN ?", userIDs).
		Find(&users).Error; err != nil {
		return nil, err
	}
	userByID := make(map[int]User, len(users))
	for _, u := range users {
		userByID[u.Id] = u
	}

	type countRow struct {
		UserId int
		Count  int64
	}
	var counts []countRow
	if err := DB.Model(&ChatRecord{}).
		Select("user_id, COUNT(*) AS count").
		Where("user_id IN ?", userIDs).
		Group("user_id").
		Scan(&counts).Error; err != nil {
		return nil, err
	}
	countByUserID := make(map[int]int64, len(counts))
	for _, row := range counts {
		countByUserID[row.UserId] = row.Count
	}

	summaries := make([]ChatRecordTargetSummary, 0, len(targets))
	for _, target := range targets {
		user := userByID[target.UserId]
		summaries = append(summaries, ChatRecordTargetSummary{
			UserId:      target.UserId,
			Username:    user.Username,
			DisplayName: user.DisplayName,
			Group:       user.Group,
			Status:      user.Status,
			Role:        user.Role,
			RecordCount: countByUserID[target.UserId],
			UpdatedAt:   target.UpdatedAt,
		})
	}
	return summaries, nil
}

func CreateChatRecord(record *ChatRecord) error {
	if record == nil {
		return nil
	}
	if record.CreatedAt == 0 {
		record.CreatedAt = common.GetTimestamp()
	}
	return DB.Create(record).Error
}

func escapeChatRecordLike(value string) string {
	escaped := strings.ReplaceAll(value, "!", "!!")
	escaped = strings.ReplaceAll(escaped, "%", "!%")
	escaped = strings.ReplaceAll(escaped, "_", "!_")
	return "%" + strings.ToLower(escaped) + "%"
}

func applyChatRecordFilter(tx *gorm.DB, filter ChatRecordFilter) *gorm.DB {
	if filter.UserId > 0 {
		tx = tx.Where("user_id = ?", filter.UserId)
	}
	if username := strings.TrimSpace(filter.Username); username != "" {
		tx = tx.Where("LOWER(username) LIKE ? ESCAPE '!'", escapeChatRecordLike(username))
	}
	if modelName := strings.TrimSpace(filter.ModelName); modelName != "" {
		tx = tx.Where("LOWER(model_name) LIKE ? ESCAPE '!'", escapeChatRecordLike(modelName))
	}
	if source := strings.TrimSpace(filter.Source); source != "" {
		tx = tx.Where("source = ?", source)
	}
	if format := strings.TrimSpace(filter.Format); format != "" {
		tx = tx.Where("format = ?", format)
	}
	if filter.StartTimestamp > 0 {
		tx = tx.Where("created_at >= ?", filter.StartTimestamp)
	}
	if filter.EndTimestamp > 0 {
		tx = tx.Where("created_at <= ?", filter.EndTimestamp)
	}
	if filter.MaxID > 0 {
		tx = tx.Where("id <= ?", filter.MaxID)
	}
	if keyword := strings.TrimSpace(filter.Keyword); keyword != "" {
		pattern := escapeChatRecordLike(keyword)
		tx = tx.Where(
			"LOWER(username) LIKE ? ESCAPE '!' OR LOWER(model_name) LIKE ? ESCAPE '!' OR LOWER(token_name) LIKE ? ESCAPE '!' OR LOWER(request_id) LIKE ? ESCAPE '!'",
			pattern, pattern, pattern, pattern,
		)
	}
	return tx
}

func ListChatRecords(filter ChatRecordFilter, page int, pageSize int) ([]*ChatRecord, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	tx := applyChatRecordFilter(DB.Model(&ChatRecord{}), filter)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var records []*ChatRecord
	if total == 0 {
		return []*ChatRecord{}, 0, nil
	}
	if err := tx.Order("created_at DESC, id DESC").
		Offset((page - 1) * pageSize).
		Limit(pageSize).
		Find(&records).Error; err != nil {
		return nil, 0, err
	}
	return records, total, nil
}

func GetChatRecordByID(id int) (*ChatRecord, error) {
	if id <= 0 {
		return nil, gorm.ErrRecordNotFound
	}
	var record ChatRecord
	if err := DB.First(&record, id).Error; err != nil {
		return nil, err
	}
	return &record, nil
}

func ListChatRecordsForExport(filter ChatRecordFilter, ids []int, limit int) ([]*ChatRecord, error) {
	if limit <= 0 || limit > defaultChatRecordExportLimit {
		limit = defaultChatRecordExportLimit
	}
	tx := DB.Model(&ChatRecord{})
	if len(ids) > 0 {
		tx = tx.Where("id IN ?", ids)
	} else {
		tx = applyChatRecordFilter(tx, filter)
	}
	var records []*ChatRecord
	if err := tx.Order("created_at ASC, id ASC").Limit(limit).Find(&records).Error; err != nil {
		return nil, err
	}
	return records, nil
}

func SnapshotChatRecordExportScope(filter ChatRecordFilter, ids []int) (int64, int, error) {
	tx := DB.Model(&ChatRecord{})
	if len(ids) > 0 {
		tx = tx.Where("id IN ?", ids)
	} else {
		tx = applyChatRecordFilter(tx, filter)
	}
	var maxID int
	if err := tx.Select("COALESCE(MAX(id), 0)").Scan(&maxID).Error; err != nil {
		return 0, 0, err
	}
	if maxID <= 0 {
		return 0, 0, nil
	}
	countTx := DB.Model(&ChatRecord{}).Where("id <= ?", maxID)
	if len(ids) > 0 {
		countTx = countTx.Where("id IN ?", ids)
	} else {
		countTx = applyChatRecordFilter(countTx, filter)
	}
	var total int64
	if err := countTx.Count(&total).Error; err != nil {
		return 0, 0, err
	}
	return total, maxID, nil
}

// FetchChatRecordsExportBatch walks matching chat records in primary-key order using O(log N)
// keyset pagination (never OFFSET) and caps both row count and cumulative payload bytes so
// exporting hundreds of thousands of rows keeps server RAM and DB I/O flat.
func FetchChatRecordsExportBatch(
	filter ChatRecordFilter,
	ids []int,
	afterID int,
	maxID int,
	maxRows int,
	maxBytes int,
) ([]*ChatRecord, int, bool, error) {
	if maxID <= 0 || afterID >= maxID {
		return []*ChatRecord{}, afterID, false, nil
	}
	if maxRows <= 0 {
		maxRows = 1000
	}
	if maxBytes <= 0 {
		maxBytes = 16 * 1024 * 1024
	}
	const subPageSize = 200

	collected := make([]*ChatRecord, 0, min(maxRows, subPageSize))
	cursor := afterID
	totalBytes := 0
	hasMore := false

	for len(collected) < maxRows && cursor < maxID {
		remainingRows := maxRows - len(collected) + 1
		need := min(subPageSize, remainingRows)
		// Adaptive fetch size: once we know observed average row bytes from the first sub-page,
		// request only enough rows to fill remaining maxBytes instead of over-fetching and
		// discarding hundreds of detoasted TOAST payloads from PostgreSQL.
		if len(collected) > 0 && totalBytes > 0 {
			remainingBytes := maxBytes - totalBytes
			if remainingBytes <= 0 {
				hasMore = cursor < maxID
				break
			}
			avgRowBytes := max(totalBytes/len(collected), 256)
			estRows := remainingBytes/avgRowBytes + 8
			need = min(need, max(estRows, 16))
		}
		tx := DB.Model(&ChatRecord{}).Where("id > ? AND id <= ?", cursor, maxID)
		if len(ids) > 0 {
			tx = tx.Where("id IN ?", ids)
		} else {
			tx = applyChatRecordFilter(tx, filter)
		}
		var page []*ChatRecord
		if err := tx.Order("id ASC").Limit(need).Find(&page).Error; err != nil {
			return nil, cursor, false, err
		}
		if len(page) == 0 {
			break
		}
		stoppedEarly := false
		for i, rec := range page {
			rowBytes := len(rec.EncryptedPayload) + len(rec.RequestMessages) + len(rec.ResponseContent) + len(rec.ReasoningContent) + 256
			if len(collected) >= maxRows || (len(collected) > 0 && totalBytes+rowBytes > maxBytes) {
				hasMore = true
				stoppedEarly = true
				break
			}
			collected = append(collected, rec)
			totalBytes += rowBytes
			cursor = rec.Id
			if i == len(page)-1 && len(page) == need {
				// More rows may exist beyond this sub-page.
				hasMore = cursor < maxID
			}
		}
		if stoppedEarly || len(page) < need {
			if !stoppedEarly {
				hasMore = false
			}
			break
		}
	}

	return collected, cursor, hasMore, nil
}

// EnsureChatRecordTableOptimizations drops legacy redundant B-Tree indexes on chat_records
// (which slowed every INSERT/DELETE without serving LIKE/unfiltered queries) and, on PostgreSQL,
// sets EXTERNAL TOAST storage for already-compressed ciphertext plus aggressive autovacuum
// parameters to prevent multi-GB TOAST bloat under high insert/delete churn.
func EnsureChatRecordTableOptimizations() error {
	if DB == nil || !DB.Migrator().HasTable(&ChatRecord{}) {
		return nil
	}

	legacyIndexes := []string{
		"idx_chat_records_username",
		"idx_chat_records_token_id",
		"idx_chat_records_channel_id",
		"idx_chat_records_model_name",
		"idx_chat_records_source",
		"idx_chat_records_request_id",
		"idx_chat_records_key_fingerprint",
	}
	for _, idxName := range legacyIndexes {
		if !DB.Migrator().HasIndex(&ChatRecord{}, idxName) {
			continue
		}
		if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
			if err := DB.Exec("DROP INDEX CONCURRENTLY IF EXISTS " + idxName).Error; err != nil {
				if fallbackErr := DB.Migrator().DropIndex(&ChatRecord{}, idxName); fallbackErr != nil {
					common.SysError("failed to drop redundant chat_records index " + idxName + ": " + fallbackErr.Error())
				}
			}
			continue
		}
		if err := DB.Migrator().DropIndex(&ChatRecord{}, idxName); err != nil {
			common.SysError("failed to drop redundant chat_records index " + idxName + ": " + err.Error())
		}
	}

	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		err := DB.Transaction(func(tx *gorm.DB) error {
			if err := tx.Exec("SET LOCAL lock_timeout = '3s'").Error; err != nil {
				return err
			}
			if err := tx.Exec("ALTER TABLE chat_records ALTER COLUMN encrypted_payload SET STORAGE EXTERNAL").Error; err != nil {
				return err
			}
			return tx.Exec(
				"ALTER TABLE chat_records SET (" +
					"autovacuum_vacuum_scale_factor = 0.02, " +
					"autovacuum_vacuum_threshold = 500, " +
					"autovacuum_vacuum_cost_delay = 0, " +
					"toast.autovacuum_vacuum_scale_factor = 0.02, " +
					"toast.autovacuum_vacuum_threshold = 500, " +
					"toast.autovacuum_vacuum_cost_delay = 0" +
					")",
			).Error
		})
		if err != nil {
			common.SysError("failed to apply PostgreSQL storage tuning on chat_records: " + err.Error())
		}
	}
	return nil
}

// DeleteChatRecordsByIDsPaced deletes exported record IDs in primary-key sub-batches
// with optional pauses between sub-batches so live production traffic is never blocked.
func DeleteChatRecordsByIDsPaced(ctx context.Context, ids []int, batchSize int, pause time.Duration) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if batchSize <= 0 {
		batchSize = 500
	}
	var totalDeleted int64
	for start := 0; start < len(ids); start += batchSize {
		if ctx.Err() != nil {
			return totalDeleted, ctx.Err()
		}
		end := min(start+batchSize, len(ids))
		res := DB.WithContext(ctx).Where("id IN ?", ids[start:end]).Delete(&ChatRecord{})
		if res.Error != nil {
			return totalDeleted, res.Error
		}
		totalDeleted += res.RowsAffected
		if end < len(ids) && pause > 0 {
			timer := time.NewTimer(pause)
			select {
			case <-ctx.Done():
				timer.Stop()
				return totalDeleted, ctx.Err()
			case <-timer.C:
			}
		}
	}
	return totalDeleted, nil
}

func DeleteChatRecordsByIDs(ids []int) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	var totalDeleted int64
	for start := 0; start < len(ids); start += chatRecordDeleteBatchSize {
		end := min(start+chatRecordDeleteBatchSize, len(ids))
		res := DB.Where("id IN ?", ids[start:end]).Delete(&ChatRecord{})
		if res.Error != nil {
			return totalDeleted, res.Error
		}
		totalDeleted += res.RowsAffected
	}
	return totalDeleted, nil
}

var errChatRecordsNewerThanMaxID = errors.New("chat_records contains rows newer than max_id")

// TryTruncateChatRecordsUpTo atomically truncates chat_records on PostgreSQL when no row with
// id > maxID exists (reclaiming TOAST/index disk space immediately without touching newer rows).
// Returns (deleted, true, nil) if truncated, or (0, false, nil) when caller should fall back
// to keyset-batched `WHERE id <= maxID` deletion.
func TryTruncateChatRecordsUpTo(ctx context.Context, maxID int) (int64, bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if !common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		return 0, false, nil
	}
	var deleted int64
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SET LOCAL lock_timeout = '3s'").Error; err != nil {
			return err
		}
		if err := tx.Exec("LOCK TABLE chat_records IN ACCESS EXCLUSIVE MODE").Error; err != nil {
			return err
		}
		var currentMaxID int
		if err := tx.Model(&ChatRecord{}).Select("COALESCE(MAX(id), 0)").Scan(&currentMaxID).Error; err != nil {
			return err
		}
		if maxID > 0 && currentMaxID > maxID {
			return errChatRecordsNewerThanMaxID
		}
		if err := tx.Model(&ChatRecord{}).Count(&deleted).Error; err != nil {
			return err
		}
		return tx.Exec("TRUNCATE TABLE chat_records").Error
	})
	if err == nil {
		return deleted, true, nil
	}
	if errors.Is(err, errChatRecordsNewerThanMaxID) {
		return 0, false, nil
	}
	if ctx.Err() != nil {
		return 0, false, ctx.Err()
	}
	return 0, false, nil
}

// ClearAllChatRecords removes every row from chat_records using the fastest storage-reclaiming
// path for each database engine: TRUNCATE TABLE on PostgreSQL/MySQL (reclaiming TOAST/InnoDB
// disk space immediately in milliseconds) with a safe fallback to batched delete if locked,
// and an unconditional DELETE on SQLite (which activates SQLite's truncate optimization).
func ClearAllChatRecords(ctx context.Context) (int64, bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	switch {
	case common.UsingMainDatabase(common.DatabaseTypePostgreSQL):
		var deleted int64
		err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := tx.Exec("SET LOCAL lock_timeout = '3s'").Error; err != nil {
				return err
			}
			if err := tx.Exec("LOCK TABLE chat_records IN ACCESS EXCLUSIVE MODE").Error; err != nil {
				return err
			}
			if err := tx.Model(&ChatRecord{}).Count(&deleted).Error; err != nil {
				return err
			}
			return tx.Exec("TRUNCATE TABLE chat_records").Error
		})
		if err == nil {
			return deleted, true, nil
		}
		if ctx.Err() != nil {
			return 0, false, ctx.Err()
		}
		deleted, _, err = DeleteChatRecordsByFilterBatch(ctx, ChatRecordFilter{}, 0)
		return deleted, false, err
	case common.UsingMainDatabase(common.DatabaseTypeMySQL):
		var deleted int64
		if err := DB.WithContext(ctx).Model(&ChatRecord{}).Count(&deleted).Error; err != nil {
			return 0, false, err
		}
		if err := DB.WithContext(ctx).Exec("TRUNCATE TABLE chat_records").Error; err == nil {
			return deleted, true, nil
		}
		if ctx.Err() != nil {
			return 0, false, ctx.Err()
		}
		deleted, _, err := DeleteChatRecordsByFilterBatch(ctx, ChatRecordFilter{}, 0)
		return deleted, false, err
	default:
		res := DB.WithContext(ctx).Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&ChatRecord{})
		if res.Error != nil {
			return 0, false, res.Error
		}
		return res.RowsAffected, true, nil
	}
}

// DeleteChatRecordsByFilterBatch deletes matching chat records using keyset pagination (id > lastID)
// so consecutive batches never rescan dead index entries. When maxRows > 0, at most maxRows rows
// are deleted per call and hasMore indicates whether additional matching rows remain.
func DeleteChatRecordsByFilterBatch(ctx context.Context, filter ChatRecordFilter, maxRows int) (int64, bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	var totalDeleted int64
	lastID := 0
	for {
		if ctx.Err() != nil {
			return totalDeleted, true, ctx.Err()
		}
		limit := chatRecordDeleteBatchSize
		if maxRows > 0 {
			remaining := maxRows - int(totalDeleted)
			if remaining <= 0 {
				var probe []int
				probeTx := applyChatRecordFilter(DB.WithContext(ctx).Model(&ChatRecord{}).Where("id > ?", lastID), filter)
				if err := probeTx.Order("id ASC").Limit(1).Pluck("id", &probe).Error; err != nil {
					return totalDeleted, false, err
				}
				return totalDeleted, len(probe) > 0, nil
			}
			limit = min(limit, remaining)
		}
		var batchIDs []int
		tx := applyChatRecordFilter(DB.WithContext(ctx).Model(&ChatRecord{}).Where("id > ?", lastID), filter)
		if err := tx.Order("id ASC").Limit(limit).Pluck("id", &batchIDs).Error; err != nil {
			return totalDeleted, false, err
		}
		if len(batchIDs) == 0 {
			return totalDeleted, false, nil
		}
		lastID = batchIDs[len(batchIDs)-1]
		res := DB.WithContext(ctx).Where("id IN ?", batchIDs).Delete(&ChatRecord{})
		if res.Error != nil {
			return totalDeleted, false, res.Error
		}
		totalDeleted += res.RowsAffected
		if len(batchIDs) < limit {
			return totalDeleted, false, nil
		}
	}
}

func DeleteChatRecordsByFilter(filter ChatRecordFilter) (int64, error) {
	deleted, _, err := DeleteChatRecordsByFilterBatch(context.Background(), filter, 0)
	return deleted, err
}

func GetChatRecordStats() (ChatRecordStats, error) {
	var stats ChatRecordStats
	if err := DB.Model(&ChatRecord{}).Count(&stats.StoredTotal).Error; err != nil {
		return stats, err
	}
	if stats.StoredTotal > 0 {
		if err := DB.Model(&ChatRecord{}).Select("COALESCE(MAX(id), 0)").Scan(&stats.MaxID).Error; err != nil {
			return stats, err
		}
	}
	if err := DB.Model(&ChatRecordTarget{}).Count(&stats.EnabledUserCount).Error; err != nil {
		return stats, err
	}
	stats.StoredBytes = queryChatRecordsStoredBytes()

	diskInfo := common.GetDiskSpaceInfoForPath(resolveChatRecordDiskPath())
	if diskInfo.Total == 0 {
		diskInfo = common.GetDiskSpaceInfo()
	}
	stats.DiskTotalBytes = diskInfo.Total
	stats.DiskUsedBytes = diskInfo.Used
	stats.DiskFreeBytes = diskInfo.Free
	stats.DiskUsedPercent = diskInfo.UsedPercent

	return stats, nil
}

// queryChatRecordsStoredBytes returns the total storage footprint of chat_records
// using O(1) database catalog metadata on PostgreSQL and MySQL (zero table scan).
func queryChatRecordsStoredBytes() int64 {
	var size int64
	switch {
	case common.UsingMainDatabase(common.DatabaseTypePostgreSQL):
		if err := DB.Raw("SELECT COALESCE(pg_total_relation_size(to_regclass('chat_records')), 0)").Scan(&size).Error; err == nil && size >= 0 {
			return size
		}
	case common.UsingMainDatabase(common.DatabaseTypeMySQL):
		if err := DB.Raw(
			"SELECT COALESCE(data_length + index_length, 0) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'chat_records'",
		).Scan(&size).Error; err == nil && size >= 0 {
			return size
		}
	default:
		if err := DB.Raw("SELECT COALESCE(SUM(pgsize), 0) FROM dbstat WHERE name = 'chat_records'").Scan(&size).Error; err == nil && size >= 0 {
			return size
		}
		if err := DB.Raw(
			"SELECT COALESCE(SUM(LENGTH(CAST(encrypted_payload AS BLOB)) + LENGTH(CAST(request_messages AS BLOB)) + LENGTH(CAST(response_content AS BLOB)) + LENGTH(CAST(reasoning_content AS BLOB))), 0) FROM chat_records",
		).Scan(&size).Error; err == nil && size >= 0 {
			return size
		}
	}
	return 0
}

func resolveChatRecordDiskPath() string {
	switch {
	case common.UsingMainDatabase(common.DatabaseTypePostgreSQL):
		var dataDir string
		if err := DB.Raw("SHOW data_directory").Scan(&dataDir).Error; err == nil {
			if dir := strings.TrimSpace(dataDir); dir != "" {
				if _, statErr := os.Stat(dir); statErr == nil {
					return dir
				}
			}
		}
	case common.UsingMainDatabase(common.DatabaseTypeMySQL):
		var dataDir string
		if err := DB.Raw("SELECT @@datadir").Scan(&dataDir).Error; err == nil {
			if dir := strings.TrimSpace(dataDir); dir != "" {
				if _, statErr := os.Stat(dir); statErr == nil {
					return dir
				}
			}
		}
	default:
		if sqlitePath := strings.TrimSpace(common.SQLitePath); sqlitePath != "" && sqlitePath != ":memory:" {
			dir := filepath.Dir(sqlitePath)
			if _, statErr := os.Stat(dir); statErr == nil {
				return dir
			}
		}
	}
	return "."
}

func IsRecordNotFoundError(err error) bool {
	return errors.Is(err, gorm.ErrRecordNotFound)
}
