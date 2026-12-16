package model

import (
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// UserGroupChannel pins a specific user's requests in a specific group to one channel.
// Stored in its own admin-managed table instead of User.Setting so regular users cannot see or edit it.
type UserGroupChannel struct {
	UserId    int    `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	GroupName string `json:"group_name" gorm:"column:group_name;type:varchar(64);primaryKey"`
	ChannelId int    `json:"channel_id" gorm:"index;not null"`
	UpdatedBy int    `json:"updated_by" gorm:"default:0"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;not null"`
	UpdatedAt int64  `json:"updated_at" gorm:"bigint;not null"`
}

func (UserGroupChannel) TableName() string {
	return "user_group_channels"
}

var (
	userGroupChannelMu    sync.RWMutex
	userGroupChannelCache = make(map[int]map[string]int)
)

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
	next := make(map[int]map[string]int)
	for _, row := range rows {
		if row.UserId <= 0 || row.GroupName == "" || row.ChannelId <= 0 {
			continue
		}
		if next[row.UserId] == nil {
			next[row.UserId] = make(map[string]int)
		}
		next[row.UserId][row.GroupName] = row.ChannelId
	}
	userGroupChannelMu.Lock()
	userGroupChannelCache = next
	userGroupChannelMu.Unlock()
}

// RefreshUserGroupChannelCacheForUser updates the in-memory cache for a single user immediately after commit.
func RefreshUserGroupChannelCacheForUser(userID int, bindings map[string]int) {
	if userID <= 0 {
		return
	}
	userGroupChannelMu.Lock()
	defer userGroupChannelMu.Unlock()
	if len(bindings) == 0 {
		delete(userGroupChannelCache, userID)
		return
	}
	copied := make(map[string]int, len(bindings))
	maps.Copy(copied, bindings)
	userGroupChannelCache[userID] = copied
}

// GetUserGroupChannels returns a copy of group -> channelID bindings for a single user.
// Uses the in-memory cache when MemoryCacheEnabled is true; queries the database directly otherwise.
func GetUserGroupChannels(userID int) map[string]int {
	if userID <= 0 {
		return nil
	}
	if common.MemoryCacheEnabled {
		userGroupChannelMu.RLock()
		src := userGroupChannelCache[userID]
		if len(src) == 0 {
			userGroupChannelMu.RUnlock()
			return nil
		}
		dst := make(map[string]int, len(src))
		maps.Copy(dst, src)
		userGroupChannelMu.RUnlock()
		return dst
	}
	if DB == nil {
		return nil
	}
	var rows []UserGroupChannel
	if err := DB.Where("user_id = ?", userID).Find(&rows).Error; err != nil {
		common.SysError("failed to query user group channels: " + err.Error())
		return nil
	}
	if len(rows) == 0 {
		return nil
	}
	res := make(map[string]int, len(rows))
	for _, row := range rows {
		if row.GroupName != "" && row.ChannelId > 0 {
			res[row.GroupName] = row.ChannelId
		}
	}
	return res
}

// GetUserGroupChannelsFromDB reads a user's bindings directly from the primary database (used by admin endpoints).
func GetUserGroupChannelsFromDB(userID int) (map[string]int, error) {
	if userID <= 0 || DB == nil {
		return nil, nil
	}
	var rows []UserGroupChannel
	if err := DB.Where("user_id = ?", userID).Order("group_name ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	res := make(map[string]int, len(rows))
	for _, row := range rows {
		if row.GroupName != "" && row.ChannelId > 0 {
			res[row.GroupName] = row.ChannelId
		}
	}
	return res, nil
}

// GetUserGroupChannelsMapByUserIDs batch-loads bindings for multiple users from the database.
func GetUserGroupChannelsMapByUserIDs(userIDs []int) (map[int]map[string]int, error) {
	if len(userIDs) == 0 || DB == nil {
		return nil, nil
	}
	var rows []UserGroupChannel
	if err := DB.Where("user_id IN ?", userIDs).Order("group_name ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	res := make(map[int]map[string]int)
	for _, row := range rows {
		if row.UserId <= 0 || row.GroupName == "" || row.ChannelId <= 0 {
			continue
		}
		if res[row.UserId] == nil {
			res[row.UserId] = make(map[string]int)
		}
		res[row.UserId][row.GroupName] = row.ChannelId
	}
	return res, nil
}

// ReplaceUserGroupChannelsWithTx replaces all group -> channel bindings for a user atomically.
func ReplaceUserGroupChannelsWithTx(tx *gorm.DB, userID int, bindings map[string]int, updatedBy int) error {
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
		channelID := bindings[group]
		if group == "" || channelID <= 0 {
			continue
		}
		rows = append(rows, UserGroupChannel{
			UserId:    userID,
			GroupName: group,
			ChannelId: channelID,
			UpdatedBy: updatedBy,
			CreatedAt: now,
			UpdatedAt: now,
		})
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
		for group, boundID := range groupMap {
			if boundID == channelID {
				delete(groupMap, group)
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
