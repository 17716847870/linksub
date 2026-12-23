package model

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	MinUserGroupChannelWeight = 1
	MaxUserGroupChannelWeight = 10000
)

// UserGroupChannelBinding configures one pinned channel and its relative weight
// inside a user's group-level channel pool.
type UserGroupChannelBinding struct {
	ChannelId int `json:"channel_id"`
	Weight    int `json:"weight"`
}

// UserGroupChannelBindings accepts either the legacy single channel ID (e.g. 101)
// or the weighted list format (e.g. [{"channel_id": 101, "weight": 70}]).
type UserGroupChannelBindings []UserGroupChannelBinding

func (b *UserGroupChannelBindings) UnmarshalJSON(data []byte) error {
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" || trimmed == "null" {
		*b = nil
		return nil
	}
	if strings.HasPrefix(trimmed, "[") {
		var items []UserGroupChannelBinding
		if err := common.Unmarshal(data, &items); err != nil {
			return err
		}
		*b = UserGroupChannelBindings(items)
		return nil
	}
	var channelID int
	if err := common.Unmarshal(data, &channelID); err != nil {
		return err
	}
	*b = UserGroupChannelBindings{{ChannelId: channelID, Weight: MinUserGroupChannelWeight}}
	return nil
}

// UserGroupChannel pins a specific user's requests in a specific group to one or more weighted channels.
// Stored in its own admin-managed table instead of User.Setting so regular users cannot see or edit it.
type UserGroupChannel struct {
	UserId    int    `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	GroupName string `json:"group_name" gorm:"column:group_name;type:varchar(64);primaryKey"`
	ChannelId int    `json:"channel_id" gorm:"primaryKey;autoIncrement:false;index;not null"`
	Weight    int    `json:"weight" gorm:"not null;default:1"`
	UpdatedBy int    `json:"updated_by" gorm:"default:0"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;not null"`
	UpdatedAt int64  `json:"updated_at" gorm:"bigint;not null"`
}

func (UserGroupChannel) TableName() string {
	return "user_group_channels"
}

var (
	userGroupChannelMu    sync.RWMutex
	userGroupChannelCache = make(map[int]map[string]UserGroupChannelBindings)
)

func normalizeUserGroupChannelWeight(weight int) int {
	if weight <= 0 {
		return MinUserGroupChannelWeight
	}
	return min(weight, MaxUserGroupChannelWeight)
}

func cloneUserGroupChannelMap(src map[string]UserGroupChannelBindings) map[string]UserGroupChannelBindings {
	if len(src) == 0 {
		return nil
	}
	dst := make(map[string]UserGroupChannelBindings, len(src))
	for group, items := range src {
		if len(items) == 0 {
			continue
		}
		dst[group] = slices.Clone(items)
	}
	if len(dst) == 0 {
		return nil
	}
	return dst
}

func groupUserGroupChannelRows(rows []UserGroupChannel) map[int]map[string]UserGroupChannelBindings {
	res := make(map[int]map[string]UserGroupChannelBindings)
	for _, row := range rows {
		if row.UserId <= 0 || row.GroupName == "" || row.ChannelId <= 0 {
			continue
		}
		if res[row.UserId] == nil {
			res[row.UserId] = make(map[string]UserGroupChannelBindings)
		}
		res[row.UserId][row.GroupName] = append(res[row.UserId][row.GroupName], UserGroupChannelBinding{
			ChannelId: row.ChannelId,
			Weight:    normalizeUserGroupChannelWeight(row.Weight),
		})
	}
	for _, groups := range res {
		for group, items := range groups {
			slices.SortFunc(items, func(a, b UserGroupChannelBinding) int {
				return cmp.Compare(a.ChannelId, b.ChannelId)
			})
			groups[group] = items
		}
	}
	return res
}

// EnsureUserGroupChannelSchema upgrades legacy (user_id, group_name) tables to
// the multi-channel (user_id, group_name, channel_id) primary key with weight.
func EnsureUserGroupChannelSchema(db *gorm.DB) error {
	if db == nil || !db.Migrator().HasTable(&UserGroupChannel{}) {
		return nil
	}
	stmt := &gorm.Statement{DB: db}
	if err := stmt.Parse(&UserGroupChannel{}); err != nil {
		return err
	}
	tableName := stmt.Schema.Table
	hasWeight := db.Migrator().HasColumn(&UserGroupChannel{}, "weight")

	switch db.Dialector.Name() {
	case "sqlite":
		pkCols, err := sqlitePrimaryKeyColumns(db, tableName)
		if err != nil {
			return err
		}
		if hasWeight && slices.Contains(pkCols, "channel_id") {
			return nil
		}
		return migrateUserGroupChannelsSQLite(db, tableName, hasWeight)
	case "mysql":
		if !hasWeight {
			if err := db.Exec(fmt.Sprintf("ALTER TABLE `%s` ADD COLUMN `weight` INT NOT NULL DEFAULT 1", tableName)).Error; err != nil {
				return err
			}
		}
		var pkCols []string
		err := db.Raw(`
			SELECT COLUMN_NAME
			FROM information_schema.KEY_COLUMN_USAGE
			WHERE TABLE_SCHEMA = DATABASE()
			  AND TABLE_NAME = ?
			  AND CONSTRAINT_NAME = 'PRIMARY'
			ORDER BY ORDINAL_POSITION
		`, tableName).Scan(&pkCols).Error
		if err != nil {
			return err
		}
		if slices.Contains(pkCols, "channel_id") {
			return nil
		}
		return db.Exec(fmt.Sprintf("ALTER TABLE `%s` DROP PRIMARY KEY, ADD PRIMARY KEY (`user_id`, `group_name`, `channel_id`)", tableName)).Error
	case "postgres":
		if !hasWeight {
			if err := db.Exec(fmt.Sprintf(`ALTER TABLE "%s" ADD COLUMN "weight" INTEGER NOT NULL DEFAULT 1`, tableName)).Error; err != nil {
				return err
			}
		}
		type pgPKRow struct {
			ConstraintName string `gorm:"column:constraint_name"`
			ColumnName     string `gorm:"column:column_name"`
		}
		var rows []pgPKRow
		err := db.Raw(`
			SELECT tc.constraint_name, kcu.column_name
			FROM information_schema.table_constraints tc
			JOIN information_schema.key_column_usage kcu
			  ON tc.constraint_name = kcu.constraint_name
			 AND tc.table_schema = kcu.table_schema
			 AND tc.table_name = kcu.table_name
			WHERE tc.table_schema = CURRENT_SCHEMA()
			  AND tc.table_name = ?
			  AND tc.constraint_type = 'PRIMARY KEY'
			ORDER BY kcu.ordinal_position
		`, tableName).Scan(&rows).Error
		if err != nil {
			return err
		}
		var pkName string
		hasChannelInPK := false
		for _, row := range rows {
			if pkName == "" {
				pkName = row.ConstraintName
			}
			if row.ColumnName == "channel_id" {
				hasChannelInPK = true
			}
		}
		if hasChannelInPK {
			return nil
		}
		if pkName != "" {
			if err := db.Exec(fmt.Sprintf(`ALTER TABLE "%s" DROP CONSTRAINT "%s"`, tableName, pkName)).Error; err != nil {
				return err
			}
		}
		return db.Exec(fmt.Sprintf(`ALTER TABLE "%s" ADD PRIMARY KEY ("user_id", "group_name", "channel_id")`, tableName)).Error
	default:
		return nil
	}
}

func sqlitePrimaryKeyColumns(db *gorm.DB, tableName string) ([]string, error) {
	type tableInfoRow struct {
		Name string `gorm:"column:name"`
		PK   int    `gorm:"column:pk"`
	}
	var cols []tableInfoRow
	if err := db.Raw(fmt.Sprintf("PRAGMA table_info(`%s`)", tableName)).Scan(&cols).Error; err != nil {
		return nil, err
	}
	var pkCols []string
	for _, col := range cols {
		if col.PK > 0 {
			pkCols = append(pkCols, col.Name)
		}
	}
	return pkCols, nil
}

func migrateUserGroupChannelsSQLite(db *gorm.DB, tableName string, hasWeight bool) error {
	tempTable := tableName + "_new"
	weightExpr := "1"
	if hasWeight {
		weightExpr = "CASE WHEN `weight` IS NULL OR `weight` <= 0 THEN 1 ELSE `weight` END"
	}
	indexName := "idx_" + tableName + "_channel_id"
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec(fmt.Sprintf("DROP TABLE IF EXISTS `%s`", tempTable)).Error; err != nil {
			return err
		}
		createSQL := fmt.Sprintf(`
			CREATE TABLE %s (
				user_id integer NOT NULL,
				group_name varchar(64) NOT NULL,
				channel_id integer NOT NULL,
				weight integer NOT NULL DEFAULT 1,
				updated_by integer DEFAULT 0,
				created_at bigint NOT NULL,
				updated_at bigint NOT NULL,
				PRIMARY KEY (user_id, group_name, channel_id)
			)
		`, "`"+tempTable+"`")
		if err := tx.Exec(createSQL).Error; err != nil {
			return err
		}
		copySQL := fmt.Sprintf(
			"INSERT INTO `%s` (`user_id`, `group_name`, `channel_id`, `weight`, `updated_by`, `created_at`, `updated_at`) SELECT `user_id`, `group_name`, `channel_id`, %s, `updated_by`, `created_at`, `updated_at` FROM `%s`",
			tempTable, weightExpr, tableName,
		)
		if err := tx.Exec(copySQL).Error; err != nil {
			return err
		}
		if err := tx.Exec(fmt.Sprintf("DROP TABLE `%s`", tableName)).Error; err != nil {
			return err
		}
		if err := tx.Exec(fmt.Sprintf("ALTER TABLE `%s` RENAME TO `%s`", tempTable, tableName)).Error; err != nil {
			return err
		}
		return tx.Exec(fmt.Sprintf("CREATE INDEX IF NOT EXISTS `%s` ON `%s` (`channel_id`)", indexName, tableName)).Error
	})
}

// SyncUserGroupChannelCache refreshes the in-memory lookup map from the primary database.
func SyncUserGroupChannelCache() {
	if DB == nil {
		return
	}
	var rows []UserGroupChannel
	if err := DB.Find(&rows).Error; err != nil {
		common.SysError("failed to sync user group channels: " + err.Error())
		return
	}
	next := groupUserGroupChannelRows(rows)
	userGroupChannelMu.Lock()
	userGroupChannelCache = next
	userGroupChannelMu.Unlock()
}

// RefreshUserGroupChannelCacheForUser updates the in-memory cache for a single user immediately after commit.
func RefreshUserGroupChannelCacheForUser(userID int, bindings map[string]UserGroupChannelBindings) {
	if userID <= 0 {
		return
	}
	userGroupChannelMu.Lock()
	defer userGroupChannelMu.Unlock()
	copied := cloneUserGroupChannelMap(bindings)
	if len(copied) == 0 {
		delete(userGroupChannelCache, userID)
		return
	}
	userGroupChannelCache[userID] = copied
}

// GetUserGroupChannels returns a copy of group -> weighted channel bindings for a single user.
// Uses the in-memory cache when MemoryCacheEnabled is true; queries the database directly otherwise.
func GetUserGroupChannels(userID int) map[string]UserGroupChannelBindings {
	if userID <= 0 {
		return nil
	}
	if common.MemoryCacheEnabled {
		userGroupChannelMu.RLock()
		src := cloneUserGroupChannelMap(userGroupChannelCache[userID])
		userGroupChannelMu.RUnlock()
		return src
	}
	if DB == nil {
		return nil
	}
	var rows []UserGroupChannel
	if err := DB.Where("user_id = ?", userID).Find(&rows).Error; err != nil {
		common.SysError("failed to query user group channels: " + err.Error())
		return nil
	}
	return groupUserGroupChannelRows(rows)[userID]
}

// GetUserGroupChannelsFromDB reads a user's bindings directly from the primary database (used by admin endpoints).
func GetUserGroupChannelsFromDB(userID int) (map[string]UserGroupChannelBindings, error) {
	if userID <= 0 || DB == nil {
		return nil, nil
	}
	var rows []UserGroupChannel
	if err := DB.Where("user_id = ?", userID).Order("group_name ASC, channel_id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return groupUserGroupChannelRows(rows)[userID], nil
}

// GetUserGroupChannelsMapByUserIDs batch-loads bindings for multiple users from the database.
func GetUserGroupChannelsMapByUserIDs(userIDs []int) (map[int]map[string]UserGroupChannelBindings, error) {
	if len(userIDs) == 0 || DB == nil {
		return nil, nil
	}
	var rows []UserGroupChannel
	if err := DB.Where("user_id IN ?", userIDs).Order("group_name ASC, channel_id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return groupUserGroupChannelRows(rows), nil
}

// ReplaceUserGroupChannelsWithTx replaces all group -> weighted channel bindings for a user atomically.
func ReplaceUserGroupChannelsWithTx(tx *gorm.DB, userID int, bindings map[string]UserGroupChannelBindings, updatedBy int) error {
	if err := tx.Where("user_id = ?", userID).Delete(&UserGroupChannel{}).Error; err != nil {
		return err
	}
	if len(bindings) == 0 {
		return nil
	}
	groups := make([]string, 0, len(bindings))
	for group := range bindings {
		groups = append(groups, group)
	}
	slices.Sort(groups)

	now := common.GetTimestamp()
	rows := make([]UserGroupChannel, 0, len(groups))
	for _, group := range groups {
		if group == "" {
			continue
		}
		seen := make(map[int]struct{}, len(bindings[group]))
		items := slices.Clone(bindings[group])
		slices.SortFunc(items, func(a, b UserGroupChannelBinding) int {
			return cmp.Compare(a.ChannelId, b.ChannelId)
		})
		for _, item := range items {
			if item.ChannelId <= 0 {
				continue
			}
			if _, dup := seen[item.ChannelId]; dup {
				continue
			}
			seen[item.ChannelId] = struct{}{}
			rows = append(rows, UserGroupChannel{
				UserId:    userID,
				GroupName: group,
				ChannelId: item.ChannelId,
				Weight:    normalizeUserGroupChannelWeight(item.Weight),
				UpdatedBy: updatedBy,
				CreatedAt: now,
				UpdatedAt: now,
			})
		}
	}
	if len(rows) == 0 {
		return nil
	}
	return tx.Create(&rows).Error
}

// DeleteUserGroupChannelsByChannelID removes bindings referencing a deleted channel.
func DeleteUserGroupChannelsByChannelID(channelID int) error {
	if channelID <= 0 || DB == nil {
		return nil
	}
	if err := DB.Where("channel_id = ?", channelID).Delete(&UserGroupChannel{}).Error; err != nil {
		return err
	}
	removeChannelFromUserGroupChannelCache(channelID)
	return nil
}

// DeleteUserGroupChannelsByChannelIDs removes bindings referencing any of the deleted channels.
func DeleteUserGroupChannelsByChannelIDs(channelIDs []int) error {
	if len(channelIDs) == 0 || DB == nil {
		return nil
	}
	if err := DB.Where("channel_id IN ?", channelIDs).Delete(&UserGroupChannel{}).Error; err != nil {
		return err
	}
	for _, id := range channelIDs {
		removeChannelFromUserGroupChannelCache(id)
	}
	return nil
}

func removeChannelFromUserGroupChannelCache(channelID int) {
	userGroupChannelMu.Lock()
	defer userGroupChannelMu.Unlock()
	for userID, groupMap := range userGroupChannelCache {
		for group, items := range groupMap {
			filtered := slices.DeleteFunc(slices.Clone(items), func(item UserGroupChannelBinding) bool {
				return item.ChannelId == channelID
			})
			if len(filtered) == 0 {
				delete(groupMap, group)
			} else {
				groupMap[group] = filtered
			}
		}
		if len(groupMap) == 0 {
			delete(userGroupChannelCache, userID)
		}
	}
}

// ChannelOptionSummary is a lightweight admin-safe representation of a channel for dropdown selectors.
type ChannelOptionSummary struct {
	Id     int      `json:"id"`
	Name   string   `json:"name"`
	Groups []string `json:"groups"`
	Status int      `json:"status"`
	Type   int      `json:"type"`
	Tag    string   `json:"tag,omitempty"`
}

// ListChannelOptionSummaries returns lightweight channel metadata (without credentials or URLs) for admin selectors.
func ListChannelOptionSummaries() ([]ChannelOptionSummary, error) {
	if DB == nil {
		return []ChannelOptionSummary{}, nil
	}
	var channels []Channel
	if err := DB.Select("id", "name", commonGroupCol, "status", "type", "tag").Order("id DESC").Find(&channels).Error; err != nil {
		return nil, err
	}
	result := make([]ChannelOptionSummary, 0, len(channels))
	for _, ch := range channels {
		tag := ""
		if ch.Tag != nil {
			tag = strings.TrimSpace(*ch.Tag)
		}
		result = append(result, ChannelOptionSummary{
			Id:     ch.Id,
			Name:   ch.Name,
			Groups: ch.GetGroups(),
			Status: ch.Status,
			Type:   ch.Type,
			Tag:    tag,
		})
	}
	return result, nil
}
