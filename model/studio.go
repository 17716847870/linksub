package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	StudioKindVideo = "video"
	StudioKindImage = "image"

	StudioStatusQueued     = "queued"
	StudioStatusInProgress = "in_progress"
	StudioStatusSucceeded  = "succeeded"
	StudioStatusFailed     = "failed"

	StudioRetentionDays    = 7
	StudioRetentionSeconds = int64(StudioRetentionDays * 24 * 3600)
)

type StudioGroup struct {
	ID          int64  `json:"id" gorm:"primaryKey"`
	UserId      int    `json:"user_id" gorm:"index:idx_studio_groups_user_created;not null"`
	Name        string `json:"name" gorm:"type:varchar(100);not null"`
	Description string `json:"description" gorm:"type:varchar(500)"`
	SortOrder   int    `json:"sort_order" gorm:"not null"`
	CreatedAt   int64  `json:"created_at" gorm:"index:idx_studio_groups_user_created;not null"`
	UpdatedAt   int64  `json:"updated_at" gorm:"not null"`
}

func (StudioGroup) TableName() string {
	return "studio_groups"
}

type StudioItem struct {
	ID         int64  `json:"id" gorm:"primaryKey"`
	UserId     int    `json:"user_id" gorm:"index:idx_studio_items_user_created;index:idx_studio_items_user_group;not null"`
	GroupId    int64  `json:"group_id" gorm:"index:idx_studio_items_user_group;not null"`
	Kind       string `json:"kind" gorm:"type:varchar(16);index;not null"`
	Mode       string `json:"mode" gorm:"type:varchar(32);not null"`
	Model      string `json:"model" gorm:"type:varchar(191);index;not null"`
	Vendor     string `json:"vendor" gorm:"type:varchar(100)"`
	TokenId    int    `json:"token_id" gorm:"not null"`
	TokenName  string `json:"token_name" gorm:"type:varchar(191)"`
	Prompt     string `json:"prompt" gorm:"type:text;not null"`
	ParamsJSON string `json:"-" gorm:"column:params_json;type:text"`
	TaskID     string `json:"task_id" gorm:"type:varchar(191);index"`
	Status     string `json:"status" gorm:"type:varchar(24);index;not null"`
	Progress   string `json:"progress" gorm:"type:varchar(20)"`
	FailReason string `json:"fail_reason" gorm:"type:text"`
	MediaJSON  string `json:"-" gorm:"column:media_json;type:text"`
	Favorite   bool   `json:"favorite" gorm:"index;not null"`
	CreatedAt  int64  `json:"created_at" gorm:"index:idx_studio_items_user_created;index:idx_studio_items_created_at;not null"`
	UpdatedAt  int64  `json:"updated_at" gorm:"not null"`
}

func (StudioItem) TableName() string {
	return "studio_items"
}

type StudioGroupWithCount struct {
	StudioGroup
	ItemCount int64 `json:"item_count"`
}

type StudioItemQuery struct {
	UserId       int
	GroupId      *int64
	Kind         string
	FavoriteOnly bool
	Keyword      string
	Page         int
	PageSize     int
}

type StudioItemListResult struct {
	Items         []*StudioItem
	Total         int64
	FavoriteTotal int64
}

func StudioRetentionCutoff(now int64) int64 {
	return now - StudioRetentionSeconds
}

func ListStudioGroupsWithCounts(userId int) ([]StudioGroupWithCount, int64, int64, error) {
	var groups []StudioGroup
	if err := DB.Where("user_id = ?", userId).
		Order("sort_order asc, created_at asc, id asc").
		Find(&groups).Error; err != nil {
		return nil, 0, 0, err
	}

	type countRow struct {
		GroupId int64
		Total   int64
	}
	cutoff := StudioRetentionCutoff(common.GetTimestamp())
	var countRows []countRow
	if err := DB.Model(&StudioItem{}).
		Select("group_id, COUNT(*) AS total").
		Where("user_id = ? AND created_at > ?", userId, cutoff).
		Group("group_id").
		Scan(&countRows).Error; err != nil {
		return nil, 0, 0, err
	}

	counts := make(map[int64]int64, len(countRows))
	var totalItems int64
	for _, row := range countRows {
		counts[row.GroupId] = row.Total
		totalItems += row.Total
	}

	result := make([]StudioGroupWithCount, 0, len(groups))
	for _, group := range groups {
		result = append(result, StudioGroupWithCount{
			StudioGroup: group,
			ItemCount:   counts[group.ID],
		})
	}
	return result, counts[0], totalItems, nil
}

func GetStudioGroupById(userId int, groupId int64) (*StudioGroup, error) {
	var group StudioGroup
	err := DB.Where("id = ? AND user_id = ?", groupId, userId).First(&group).Error
	if err != nil {
		return nil, err
	}
	return &group, nil
}

func CreateStudioGroup(userId int, name, description string) (*StudioGroup, error) {
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return nil, errors.New("group name is required")
	}
	now := common.GetTimestamp()
	group := &StudioGroup{
		UserId:      userId,
		Name:        trimmedName,
		Description: strings.TrimSpace(description),
		SortOrder:   0,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	if err := DB.Create(group).Error; err != nil {
		return nil, err
	}
	return group, nil
}

func UpdateStudioGroup(userId int, groupId int64, name, description string) (*StudioGroup, error) {
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return nil, errors.New("group name is required")
	}
	group, err := GetStudioGroupById(userId, groupId)
	if err != nil {
		return nil, err
	}
	group.Name = trimmedName
	group.Description = strings.TrimSpace(description)
	group.UpdatedAt = common.GetTimestamp()
	if err := DB.Model(group).Updates(map[string]any{
		"name":        group.Name,
		"description": group.Description,
		"updated_at":  group.UpdatedAt,
	}).Error; err != nil {
		return nil, err
	}
	return group, nil
}

func DeleteStudioGroup(userId int, groupId int64) error {
	now := common.GetTimestamp()
	return DB.Transaction(func(tx *gorm.DB) error {
		var group StudioGroup
		if err := tx.Where("id = ? AND user_id = ?", groupId, userId).First(&group).Error; err != nil {
			return err
		}
		if err := tx.Model(&StudioItem{}).
			Where("user_id = ? AND group_id = ?", userId, groupId).
			Updates(map[string]any{
				"group_id":   int64(0),
				"updated_at": now,
			}).Error; err != nil {
			return err
		}
		return tx.Delete(&group).Error
	})
}

func CreateStudioItem(item *StudioItem) error {
	now := common.GetTimestamp()
	if item.CreatedAt == 0 {
		item.CreatedAt = now
	}
	item.UpdatedAt = now
	return DB.Create(item).Error
}

func GetStudioItemById(userId int, itemId int64) (*StudioItem, error) {
	cutoff := StudioRetentionCutoff(common.GetTimestamp())
	var item StudioItem
	err := DB.Where("id = ? AND user_id = ? AND created_at > ?", itemId, userId, cutoff).First(&item).Error
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func UpdateStudioItemFields(userId int, itemId int64, updates map[string]any) (*StudioItem, error) {
	item, err := GetStudioItemById(userId, itemId)
	if err != nil {
		return nil, err
	}
	updates["updated_at"] = common.GetTimestamp()
	if err := DB.Model(item).Updates(updates).Error; err != nil {
		return nil, err
	}
	return GetStudioItemById(userId, itemId)
}

func DeleteStudioItem(userId int, itemId int64) (*StudioItem, error) {
	item, err := GetStudioItemById(userId, itemId)
	if err != nil {
		return nil, err
	}
	if err := DB.Where("id = ? AND user_id = ?", itemId, userId).Delete(&StudioItem{}).Error; err != nil {
		return nil, err
	}
	return item, nil
}

func ListStudioItems(query StudioItemQuery) (*StudioItemListResult, error) {
	page := max(query.Page, 1)
	pageSize := query.PageSize
	if pageSize <= 0 {
		pageSize = 24
	}
	pageSize = min(pageSize, 100)

	cutoff := StudioRetentionCutoff(common.GetTimestamp())
	base := DB.Model(&StudioItem{}).Where("user_id = ? AND created_at > ?", query.UserId, cutoff)
	if query.GroupId != nil {
		base = base.Where("group_id = ?", *query.GroupId)
	}
	if query.Kind == StudioKindVideo || query.Kind == StudioKindImage {
		base = base.Where("kind = ?", query.Kind)
	}
	if keyword := strings.TrimSpace(strings.ToLower(query.Keyword)); keyword != "" {
		pattern := "%" + keyword + "%"
		base = base.Where("LOWER(prompt) LIKE ? OR LOWER(model) LIKE ? OR LOWER(vendor) LIKE ?", pattern, pattern, pattern)
	}

	var favoriteTotal int64
	if err := base.Session(&gorm.Session{}).Where("favorite = ?", true).Count(&favoriteTotal).Error; err != nil {
		return nil, err
	}

	filtered := base.Session(&gorm.Session{})
	if query.FavoriteOnly {
		filtered = filtered.Where("favorite = ?", true)
	}

	var total int64
	if err := filtered.Count(&total).Error; err != nil {
		return nil, err
	}

	var items []*StudioItem
	if err := filtered.
		Order("created_at desc, id desc").
		Limit(pageSize).
		Offset((page - 1) * pageSize).
		Find(&items).Error; err != nil {
		return nil, err
	}

	return &StudioItemListResult{
		Items:         items,
		Total:         total,
		FavoriteTotal: favoriteTotal,
	}, nil
}

func DeleteExpiredStudioItems(cutoff int64, batchSize int) ([]*StudioItem, error) {
	if batchSize <= 0 {
		batchSize = 200
	}
	var expired []*StudioItem
	if err := DB.Where("created_at <= ?", cutoff).
		Order("created_at asc, id asc").
		Limit(batchSize).
		Find(&expired).Error; err != nil {
		return nil, err
	}
	if len(expired) == 0 {
		return nil, nil
	}
	ids := make([]int64, 0, len(expired))
	for _, item := range expired {
		ids = append(ids, item.ID)
	}
	if err := DB.Where("id IN ?", ids).Delete(&StudioItem{}).Error; err != nil {
		return nil, err
	}
	return expired, nil
}
