package controller

import (
	"cmp"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type ChannelGroupShared struct {
	Type               int     `json:"type"`
	BaseURL            *string `json:"base_url"`
	OpenAIOrganization *string `json:"openai_organization"`
	AutoBan            *int    `json:"auto_ban"`
	StatusCodeMapping  *string `json:"status_code_mapping"`
	ParamOverride      *string `json:"param_override"`
	HeaderOverride     *string `json:"header_override"`
	Setting            *string `json:"setting"`
	Other              string  `json:"other"`
	OtherSettings      string  `json:"settings"`
}

type ChannelGroupItemRequest struct {
	Id           int                   `json:"id"`
	Name         string                `json:"name"`
	Group        string                `json:"group"`
	Key          string                `json:"key"`
	MultiKeyMode constant.MultiKeyMode `json:"multi_key_mode,omitempty"`
	Models       string                `json:"models"`
	ModelMapping *string               `json:"model_mapping"`
	Priority     *int64                `json:"priority"`
	Weight       *uint                 `json:"weight"`
	TestModel    *string               `json:"test_model"`
	Status       *int                  `json:"status"`
	Remark       *string               `json:"remark"`
}

type SaveChannelGroupRequest struct {
	OriginalTag string                    `json:"original_tag,omitempty"`
	Tag         string                    `json:"tag"`
	Shared      ChannelGroupShared        `json:"shared"`
	Items       []ChannelGroupItemRequest `json:"items"`
	DeleteIDs   []int                     `json:"delete_ids,omitempty"`
}

func extractChannelGroupShared(channel *model.Channel) ChannelGroupShared {
	if channel == nil {
		return ChannelGroupShared{}
	}
	return ChannelGroupShared{
		Type:               channel.Type,
		BaseURL:            channel.BaseURL,
		OpenAIOrganization: channel.OpenAIOrganization,
		AutoBan:            channel.AutoBan,
		StatusCodeMapping:  channel.StatusCodeMapping,
		ParamOverride:      channel.ParamOverride,
		HeaderOverride:     channel.HeaderOverride,
		Setting:            channel.Setting,
		Other:              channel.Other,
		OtherSettings:      channel.OtherSettings,
	}
}

func normalizeCommaSeparatedList(raw string) string {
	seen := make(map[string]struct{})
	items := make([]string, 0)
	for part := range strings.SplitSeq(raw, ",") {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; ok {
			continue
		}
		seen[trimmed] = struct{}{}
		items = append(items, trimmed)
	}
	return strings.Join(items, ",")
}

func normalizeOptionalJSONString(raw *string, fieldLabel string) (*string, error) {
	if raw == nil {
		empty := ""
		return &empty, nil
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed != "" {
		var parsed any
		if err := common.Unmarshal([]byte(trimmed), &parsed); err != nil {
			return nil, common.NewMessage("{{field}} must be valid JSON format", map[string]any{"field": fieldLabel})
		}
	}
	return &trimmed, nil
}

func normalizeChannelGroupItemKey(channelType int, otherSettings string, rawKey string, multiKeyMode constant.MultiKeyMode) (string, model.ChannelInfo, error) {
	info := model.ChannelInfo{}
	trimmed := strings.TrimSpace(rawKey)
	if trimmed == "" {
		return "", info, nil
	}

	probe := model.Channel{Type: channelType, OtherSettings: otherSettings}
	if channelType == constant.ChannelTypeVertexAi && probe.GetOtherSettings().VertexKeyType != dto.VertexKeyTypeAPIKey {
		if strings.HasPrefix(trimmed, "[") {
			array, _, err := getVertexArrayKeys(trimmed)
			if err != nil {
				return "", info, err
			}
			if len(array) > 1 {
				mode := multiKeyMode
				if mode == "" {
					mode = constant.MultiKeyModeRandom
				}
				info.IsMultiKey = true
				info.MultiKeySize = len(array)
				info.MultiKeyMode = mode
			}
			return strings.Join(array, "\n"), info, nil
		}
		return trimmed, info, nil
	}

	if channelType == constant.ChannelTypeCodex {
		return trimmed, info, nil
	}

	cleanKeys := make([]string, 0)
	for part := range strings.SplitSeq(rawKey, "\n") {
		key := strings.TrimSpace(part)
		if key != "" {
			cleanKeys = append(cleanKeys, key)
		}
	}
	if len(cleanKeys) > 1 {
		mode := multiKeyMode
		if mode == "" {
			mode = constant.MultiKeyModeRandom
		}
		info.IsMultiKey = true
		info.MultiKeySize = len(cleanKeys)
		info.MultiKeyMode = mode
		return strings.Join(cleanKeys, "\n"), info, nil
	}
	if len(cleanKeys) == 1 {
		return cleanKeys[0], info, nil
	}
	return "", info, nil
}

func channelGroupSharedHasSensitiveChanges(shared ChannelGroupShared, origin *model.Channel) bool {
	if origin == nil {
		return true
	}
	if shared.Type != origin.Type {
		return true
	}
	if !equalStringPtr(shared.BaseURL, origin.BaseURL) {
		return true
	}
	if !equalStringPtr(shared.OpenAIOrganization, origin.OpenAIOrganization) {
		return true
	}
	if !equalStringPtr(shared.HeaderOverride, origin.HeaderOverride) {
		return true
	}
	if !equalStringPtr(shared.ParamOverride, origin.ParamOverride) {
		return true
	}
	if !equalStringPtr(shared.Setting, origin.Setting) {
		return true
	}
	if shared.Other != origin.Other {
		return true
	}
	if shared.OtherSettings != origin.OtherSettings {
		return true
	}
	return false
}

func GetChannelGroup(c *gin.Context) {
	tag := strings.TrimSpace(c.Query("tag"))
	if tag == "" {
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"message": "",
			"data": gin.H{
				"tag":               "",
				"shared_consistent": true,
				"items":             []*model.Channel{},
			},
		})
		return
	}

	channels, err := model.GetChannelsByTag(tag, false, false, model.NewChannelSortOptions("priority", "desc", false))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if len(channels) == 0 {
		common.ApiErrorT(c, "Channel group not found")
		return
	}

	for _, ch := range channels {
		clearChannelInfo(ch)
	}
	attachChannelTodayUsedQuota(c, channels)

	shared := extractChannelGroupShared(channels[0])
	sharedConsistent := true
	firstBaseURL := strings.TrimSpace(channels[0].GetBaseURL())
	for _, ch := range channels[1:] {
		if ch.Type != channels[0].Type || strings.TrimSpace(ch.GetBaseURL()) != firstBaseURL {
			sharedConsistent = false
			break
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"tag":               tag,
			"shared":            shared,
			"shared_consistent": sharedConsistent,
			"items":             channels,
		},
	})
}

func CreateChannelGroup(c *gin.Context) {
	saveChannelGroup(c, true)
}

func UpdateChannelGroup(c *gin.Context) {
	saveChannelGroup(c, false)
}

func saveChannelGroup(c *gin.Context, isCreate bool) {
	var req SaveChannelGroupRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	tag := strings.TrimSpace(req.Tag)
	if tag == "" {
		common.ApiErrorT(c, "Tag cannot be empty")
		return
	}
	if len(req.Items) == 0 {
		common.ApiErrorT(c, "At least one group entry is required")
		return
	}

	paramOverride, err := normalizeOptionalJSONString(req.Shared.ParamOverride, "Parameter override")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	headerOverride, err := normalizeOptionalJSONString(req.Shared.HeaderOverride, "Header override")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	statusCodeMapping, err := normalizeOptionalJSONString(req.Shared.StatusCodeMapping, "Status code mapping")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	req.Shared.ParamOverride = paramOverride
	req.Shared.HeaderOverride = headerOverride
	req.Shared.StatusCodeMapping = statusCodeMapping
	if req.Shared.BaseURL != nil {
		trimmedBaseURL := strings.TrimSpace(*req.Shared.BaseURL)
		req.Shared.BaseURL = &trimmedBaseURL
	}
	if req.Shared.OpenAIOrganization != nil {
		trimmedOrg := strings.TrimSpace(*req.Shared.OpenAIOrganization)
		req.Shared.OpenAIOrganization = &trimmedOrg
	}
	if req.Shared.AutoBan == nil {
		defaultAutoBan := 0
		req.Shared.AutoBan = &defaultAutoBan
	}

	userID := c.GetInt("id")
	userRole := c.GetInt("role")
	canSensitiveWrite := authz.Can(userID, userRole, authz.ChannelSensitiveWrite)
	canBindTaskPlugin := authz.Can(userID, userRole, authz.TaskPluginBind)

	sharedProbe := model.Channel{
		Type:          req.Shared.Type,
		Setting:       req.Shared.Setting,
		OtherSettings: req.Shared.OtherSettings,
	}
	sharedTaskPlugins := sharedProbe.GetSetting().TaskPluginBindings()

	existingByID := make(map[int]*model.Channel)
	var existingChannels []*model.Channel
	originalTag := strings.TrimSpace(req.OriginalTag)
	if isCreate {
		if req.Shared.Type == constant.ChannelTypeTaskPlugin || len(sharedTaskPlugins) > 0 {
			if !canBindTaskPlugin {
				common.ApiErrorMsg(c, "task plugin channels require the task_plugin.bind permission")
				return
			}
		}
		var existingCount int64
		if err := model.DB.Model(&model.Channel{}).Where("tag = ?", tag).Count(&existingCount).Error; err != nil {
			common.ApiError(c, err)
			return
		}
		if existingCount > 0 {
			common.ApiErrorT(c, "A channel group with this tag already exists")
			return
		}
		if len(req.DeleteIDs) > 0 {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	} else {
		if originalTag == "" {
			originalTag = tag
		}
		existingChannels, err = model.GetChannelsByTag(originalTag, false, true)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if len(existingChannels) == 0 {
			common.ApiErrorT(c, "Channel group not found")
			return
		}
		for _, ch := range existingChannels {
			existingByID[ch.Id] = ch
		}
		if tag != originalTag {
			var conflictCount int64
			if err := model.DB.Model(&model.Channel{}).Where("tag = ?", tag).Count(&conflictCount).Error; err != nil {
				common.ApiError(c, err)
				return
			}
			if conflictCount > 0 {
				common.ApiErrorT(c, "A channel group with this tag already exists")
				return
			}
		}
	}

	deleteSet := make(map[int]struct{}, len(req.DeleteIDs))
	deleteIDs := make([]int, 0, len(req.DeleteIDs))
	for _, id := range req.DeleteIDs {
		if id <= 0 {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if _, exists := existingByID[id]; !exists {
			common.ApiErrorT(c, "Channel does not belong to this group")
			return
		}
		if _, dup := deleteSet[id]; dup {
			continue
		}
		deleteSet[id] = struct{}{}
		deleteIDs = append(deleteIDs, id)
	}

	type preparedUpdate struct {
		existing     *model.Channel
		updated      *model.Channel
		selectFields []string
		oldProxy     string
		proxyChanged bool
		wasDisabled  bool
	}

	toCreate := make([]model.Channel, 0)
	toUpdate := make([]preparedUpdate, 0)
	seenItemIDs := make(map[int]struct{}, len(req.Items))
	requiresSensitiveWrite := len(deleteIDs) > 0
	requiresTaskPluginBind := false

	now := common.GetTimestamp()
	for idx, item := range req.Items {
		if isCreate && item.Id > 0 {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if item.Id < 0 {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if item.Id > 0 {
			if _, deleted := deleteSet[item.Id]; deleted {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			if _, dup := seenItemIDs[item.Id]; dup {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			seenItemIDs[item.Id] = struct{}{}
		}

		groupStr := normalizeCommaSeparatedList(item.Group)
		if groupStr == "" {
			common.ApiErrorT(c, "Group cannot be empty")
			return
		}
		modelsStr := normalizeCommaSeparatedList(item.Models)
		if modelsStr == "" {
			common.ApiErrorT(c, "Models cannot be empty")
			return
		}
		modelMapping, err := normalizeOptionalJSONString(item.ModelMapping, "Model mapping")
		if err != nil {
			common.ApiError(c, err)
			return
		}
		name := strings.TrimSpace(item.Name)
		if name == "" {
			firstGroup, _, _ := strings.Cut(groupStr, ",")
			name = fmt.Sprintf("%s - %s", tag, firstGroup)
		}
		priorityVal := int64(0)
		if item.Priority != nil {
			priorityVal = *item.Priority
		}
		weightVal := uint(0)
		if item.Weight != nil {
			weightVal = *item.Weight
		}
		var testModel *string
		if item.TestModel != nil {
			trimmed := strings.TrimSpace(*item.TestModel)
			testModel = &trimmed
		}
		var remark *string
		if item.Remark != nil {
			trimmed := strings.TrimSpace(*item.Remark)
			if len([]rune(trimmed)) > 255 {
				common.ApiErrorT(c, "Remark cannot exceed 255 characters")
				return
			}
			remark = &trimmed
		}

		normalizedKey, parsedInfo, err := normalizeChannelGroupItemKey(req.Shared.Type, req.Shared.OtherSettings, item.Key, item.MultiKeyMode)
		if err != nil {
			common.ApiError(c, err)
			return
		}

		if item.Id == 0 {
			requiresSensitiveWrite = true
			if req.Shared.Type == constant.ChannelTypeTaskPlugin || len(sharedTaskPlugins) > 0 {
				requiresTaskPluginBind = true
			}
			if normalizedKey == "" {
				common.ApiErrorT(c, "API key is required for sub-channel #{{index}}", map[string]any{"index": idx + 1})
				return
			}
			status := common.ChannelStatusEnabled
			if item.Status != nil {
				if !isManageableChannelStatus(*item.Status) {
					common.ApiErrorT(c, "Invalid parameters")
					return
				}
				status = *item.Status
			}
			tagCopy := tag
			ch := model.Channel{
				Type:               req.Shared.Type,
				Key:                normalizedKey,
				OpenAIOrganization: req.Shared.OpenAIOrganization,
				TestModel:          testModel,
				Status:             status,
				Name:               name,
				Weight:             &weightVal,
				CreatedTime:        now,
				BaseURL:            req.Shared.BaseURL,
				Other:              req.Shared.Other,
				Models:             modelsStr,
				Group:              groupStr,
				ModelMapping:       modelMapping,
				StatusCodeMapping:  req.Shared.StatusCodeMapping,
				Priority:           &priorityVal,
				AutoBan:            req.Shared.AutoBan,
				Tag:                &tagCopy,
				Setting:            req.Shared.Setting,
				ParamOverride:      req.Shared.ParamOverride,
				HeaderOverride:     req.Shared.HeaderOverride,
				Remark:             remark,
				ChannelInfo:        parsedInfo,
				OtherSettings:      req.Shared.OtherSettings,
			}
			if err := validateChannel(&ch, true); err != nil {
				common.ApiError(c, err)
				return
			}
			toCreate = append(toCreate, ch)
			continue
		}

		existing, ok := existingByID[item.Id]
		if !ok {
			common.ApiErrorT(c, "Channel does not belong to this group")
			return
		}
		if channelGroupSharedHasSensitiveChanges(req.Shared, existing) {
			requiresSensitiveWrite = true
		}
		if normalizedKey != "" {
			requiresSensitiveWrite = true
		}
		if (req.Shared.Type == constant.ChannelTypeTaskPlugin && existing.Type != constant.ChannelTypeTaskPlugin) ||
			!slices.Equal(sharedTaskPlugins, existing.GetSetting().TaskPluginBindings()) {
			requiresTaskPluginBind = true
		}

		nextStatus := existing.Status
		if item.Status != nil {
			if !isManageableChannelStatus(*item.Status) {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			nextStatus = *item.Status
		}

		nextKey := existing.Key
		nextInfo := existing.ChannelInfo
		if normalizedKey != "" {
			nextKey = normalizedKey
			nextInfo = parsedInfo
		} else if item.MultiKeyMode != "" && nextInfo.IsMultiKey {
			nextInfo.MultiKeyMode = item.MultiKeyMode
		}

		tagCopy := tag
		candidate := *existing
		candidate.Type = req.Shared.Type
		candidate.Key = nextKey
		candidate.OpenAIOrganization = req.Shared.OpenAIOrganization
		candidate.TestModel = testModel
		candidate.Status = nextStatus
		candidate.Name = name
		candidate.Weight = &weightVal
		candidate.BaseURL = req.Shared.BaseURL
		candidate.Other = req.Shared.Other
		candidate.Models = modelsStr
		candidate.Group = groupStr
		candidate.ModelMapping = modelMapping
		candidate.StatusCodeMapping = req.Shared.StatusCodeMapping
		candidate.Priority = &priorityVal
		candidate.AutoBan = req.Shared.AutoBan
		candidate.Tag = &tagCopy
		candidate.Setting = req.Shared.Setting
		candidate.ParamOverride = req.Shared.ParamOverride
		candidate.HeaderOverride = req.Shared.HeaderOverride
		candidate.Remark = remark
		candidate.ChannelInfo = nextInfo
		candidate.OtherSettings = req.Shared.OtherSettings

		if err := validateChannel(&candidate, false); err != nil {
			common.ApiError(c, err)
			return
		}

		oldProxy := existing.GetSetting().Proxy
		newProxy, _ := service.NormalizeProxyURL(candidate.GetSetting().Proxy)
		normalizedOldProxy, oldProxyErr := service.NormalizeProxyURL(oldProxy)
		proxyChanged := oldProxyErr != nil || normalizedOldProxy != newProxy

		selectFields := []string{
			"Type",
			"OpenAIOrganization",
			"TestModel",
			"Status",
			"Name",
			"Weight",
			"BaseURL",
			"Other",
			"Models",
			"Group",
			"ModelMapping",
			"StatusCodeMapping",
			"Priority",
			"AutoBan",
			"Tag",
			"Setting",
			"ParamOverride",
			"HeaderOverride",
			"Remark",
			"ChannelInfo",
			"OtherSettings",
		}
		if normalizedKey != "" {
			selectFields = append(selectFields, "Key")
		}

		toUpdate = append(toUpdate, preparedUpdate{
			existing:     existing,
			updated:      &candidate,
			selectFields: selectFields,
			oldProxy:     oldProxy,
			proxyChanged: proxyChanged,
			wasDisabled:  existing.Status == common.ChannelStatusEnabled && candidate.Status != common.ChannelStatusEnabled,
		})
	}

	if !isCreate && requiresSensitiveWrite && !canSensitiveWrite {
		common.ApiErrorT(c, "Unauthorized, insufficient privileges")
		return
	}
	if requiresTaskPluginBind && !canBindTaskPlugin {
		common.ApiErrorMsg(c, "task plugin channels require the task_plugin.bind permission")
		return
	}

	// Ensure renaming a tag on an existing group doesn't leave untouched sibling channels orphaned under the old tag.
	untouchedSiblingIDs := make([]int, 0)
	if !isCreate && tag != originalTag {
		for _, ch := range existingChannels {
			if _, inItems := seenItemIDs[ch.Id]; inItems {
				continue
			}
			if _, inDeletes := deleteSet[ch.Id]; inDeletes {
				continue
			}
			untouchedSiblingIDs = append(untouchedSiblingIDs, ch.Id)
		}
	}

	if err := model.DB.Transaction(func(tx *gorm.DB) error {
		if len(deleteIDs) > 0 {
			if err := tx.Where("id IN ?", deleteIDs).Delete(&model.Channel{}).Error; err != nil {
				return err
			}
			if err := tx.Where("channel_id IN ?", deleteIDs).Delete(&model.Ability{}).Error; err != nil {
				return err
			}
		}

		for i := range toCreate {
			if err := tx.Create(&toCreate[i]).Error; err != nil {
				return err
			}
			if err := toCreate[i].AddAbilities(tx); err != nil {
				return err
			}
		}

		for _, item := range toUpdate {
			if err := tx.Model(&model.Channel{}).Where("id = ?", item.existing.Id).Select(item.selectFields).Updates(item.updated).Error; err != nil {
				return err
			}
			if err := item.updated.UpdateAbilities(tx); err != nil {
				return err
			}
		}

		if len(untouchedSiblingIDs) > 0 {
			if err := tx.Model(&model.Channel{}).Where("id IN ?", untouchedSiblingIDs).Update("tag", tag).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.Ability{}).Where("channel_id IN ?", untouchedSiblingIDs).Update("tag", tag).Error; err != nil {
				return err
			}
		}

		return nil
	}); err != nil {
		common.ApiError(c, err)
		return
	}

	model.InitChannelCache()

	invalidatedProxies := make(map[string]struct{})
	disabledOrDeletedIDs := append([]int(nil), deleteIDs...)
	for _, item := range toUpdate {
		if item.proxyChanged && item.oldProxy != "" {
			if _, done := invalidatedProxies[item.oldProxy]; !done {
				invalidatedProxies[item.oldProxy] = struct{}{}
				service.InvalidateProxyClient(item.oldProxy)
			}
		}
		if item.wasDisabled {
			disabledOrDeletedIDs = append(disabledOrDeletedIDs, item.existing.Id)
		}
	}
	if len(disabledOrDeletedIDs) > 0 {
		closeActiveChannelWebSockets(disabledOrDeletedIDs)
	}

	resultIDs := make([]int, 0, len(toCreate)+len(toUpdate))
	for _, ch := range toCreate {
		resultIDs = append(resultIDs, ch.Id)
	}
	for _, item := range toUpdate {
		resultIDs = append(resultIDs, item.existing.Id)
	}

	auditAction := "channel.group_update"
	if isCreate {
		auditAction = "channel.group_create"
	}
	recordManageAudit(c, auditAction, map[string]any{
		"tag":     tag,
		"type":    req.Shared.Type,
		"created": len(toCreate),
		"updated": len(toUpdate),
		"deleted": len(deleteIDs),
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"tag":     tag,
			"ids":     resultIDs,
			"created": len(toCreate),
			"updated": len(toUpdate),
			"deleted": len(deleteIDs),
		},
	})
}

type channelTagSummaryRow struct {
	Id           int     `gorm:"column:id"`
	Tag          *string `gorm:"column:tag"`
	Name         string  `gorm:"column:name"`
	Priority     *int64  `gorm:"column:priority"`
	Balance      float64 `gorm:"column:balance"`
	ResponseTime int     `gorm:"column:response_time"`
	TestTime     int64   `gorm:"column:test_time"`
}

type logicalChannelPageEntry struct {
	tag          string
	ids          []int
	maxID        int
	name         string
	priority     int64
	balance      float64
	responseTime int
	testTime     int64
}

func paginateMergedTagChannels(rows []channelTagSummaryRow, sortOptions model.ChannelSortOptions, offset int, limit int) ([]int, int64) {
	if len(rows) == 0 {
		return nil, 0
	}
	entries := make([]*logicalChannelPageEntry, 0, len(rows))
	byTag := make(map[string]*logicalChannelPageEntry)

	for _, row := range rows {
		priority := int64(0)
		if row.Priority != nil {
			priority = *row.Priority
		}
		tag := ""
		if row.Tag != nil {
			tag = strings.TrimSpace(*row.Tag)
		}
		if tag == "" {
			entries = append(entries, &logicalChannelPageEntry{
				ids:          []int{row.Id},
				maxID:        row.Id,
				name:         row.Name,
				priority:     priority,
				balance:      row.Balance,
				responseTime: row.ResponseTime,
				testTime:     row.TestTime,
			})
			continue
		}
		entry, ok := byTag[tag]
		if !ok {
			entry = &logicalChannelPageEntry{
				tag:          tag,
				ids:          []int{row.Id},
				maxID:        row.Id,
				name:         tag,
				priority:     priority,
				balance:      max(row.Balance, 0),
				responseTime: row.ResponseTime,
				testTime:     row.TestTime,
			}
			byTag[tag] = entry
			entries = append(entries, entry)
			continue
		}
		entry.ids = append(entry.ids, row.Id)
		entry.maxID = max(entry.maxID, row.Id)
		entry.priority = max(entry.priority, priority)
		if row.Balance > 0 {
			entry.balance += row.Balance
		}
		if row.ResponseTime > 0 && (entry.responseTime == 0 || row.ResponseTime < entry.responseTime) {
			entry.responseTime = row.ResponseTime
		}
		entry.testTime = max(entry.testTime, row.TestTime)
	}

	desc := sortOptions.SortOrder != "asc"
	sortBy := sortOptions.SortBy
	if sortBy == "" {
		if sortOptions.IDSort {
			sortBy = "id"
		} else {
			sortBy = "priority"
		}
		desc = true
	}

	slices.SortFunc(entries, func(a, b *logicalChannelPageEntry) int {
		var res int
		switch sortBy {
		case "id":
			res = cmp.Compare(a.maxID, b.maxID)
		case "name":
			res = strings.Compare(strings.ToLower(a.name), strings.ToLower(b.name))
		case "balance":
			res = cmp.Compare(a.balance, b.balance)
		case "response_time":
			res = cmp.Compare(a.responseTime, b.responseTime)
		case "test_time":
			res = cmp.Compare(a.testTime, b.testTime)
		default:
			res = cmp.Compare(a.priority, b.priority)
		}
		if res != 0 {
			if desc {
				return -res
			}
			return res
		}
		return -cmp.Compare(a.maxID, b.maxID)
	})

	total := int64(len(entries))
	if offset >= len(entries) || limit <= 0 {
		return nil, total
	}
	end := min(offset+limit, len(entries))
	selectedIDs := make([]int, 0)
	for _, entry := range entries[offset:end] {
		selectedIDs = append(selectedIDs, entry.ids...)
	}
	return selectedIDs, total
}

func fetchChannelGroupPreviewKey(channelID int) (string, error) {
	saved, err := model.GetChannelById(channelID, true)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", common.NewMessage("Channel not found")
		}
		return "", err
	}
	return strings.TrimSpace(saved.Key), nil
}
