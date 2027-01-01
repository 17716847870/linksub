package controller

import (
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
	"gorm.io/gorm"
)

const adminOpsCacheTTL = 60 * time.Second

type adminOpsCacheKey struct {
	db              *gorm.DB
	logDB           *gorm.DB
	days            int
	tzOffsetMinutes int
}

type adminOpsCacheEntry struct {
	data      *model.AdminOperationsDashboard
	expiresAt time.Time
}

var (
	adminOpsCacheMu sync.Mutex
	adminOpsCache   = make(map[adminOpsCacheKey]adminOpsCacheEntry)
	adminOpsFlight  singleflight.Group
)

func GetAdminOperationsDashboard(c *gin.Context) {
	days := 14
	if rawDays := c.Query("days"); rawDays != "" {
		parsed, err := strconv.Atoi(rawDays)
		if err != nil || parsed < 1 || parsed > 90 {
			common.ApiErrorT(c, "Invalid days parameter")
			return
		}
		days = parsed
	}

	_, defaultOffsetSec := time.Now().Zone()
	tzOffsetMinutes := defaultOffsetSec / 60
	if rawOffset := c.Query("tz_offset"); rawOffset != "" {
		parsed, err := strconv.Atoi(rawOffset)
		if err != nil || parsed < -720 || parsed > 840 {
			common.ApiErrorT(c, "Invalid timezone offset parameter")
			return
		}
		tzOffsetMinutes = parsed
	}

	bypassCache := c.Query("refresh") == "1" || c.Query("refresh") == "true"
	cacheKey := adminOpsCacheKey{
		db:              model.DB,
		logDB:           model.LOG_DB,
		days:            days,
		tzOffsetMinutes: tzOffsetMinutes,
	}
	now := time.Now()
	if !bypassCache {
		adminOpsCacheMu.Lock()
		if entry, ok := adminOpsCache[cacheKey]; ok && now.Before(entry.expiresAt) {
			adminOpsCacheMu.Unlock()
			c.JSON(http.StatusOK, gin.H{
				"success": true,
				"message": "",
				"data":    entry.data,
			})
			return
		}
		adminOpsCacheMu.Unlock()
	}

	flightKey := fmt.Sprintf("%p|%p|%d|%d", cacheKey.db, cacheKey.logDB, days, tzOffsetMinutes)
	if bypassCache {
		flightKey += ":refresh"
	}
	value, err, _ := adminOpsFlight.Do(flightKey, func() (any, error) {
		fetchedAt := time.Now()
		if !bypassCache {
			adminOpsCacheMu.Lock()
			if entry, ok := adminOpsCache[cacheKey]; ok && fetchedAt.Before(entry.expiresAt) {
				adminOpsCacheMu.Unlock()
				return entry.data, nil
			}
			adminOpsCacheMu.Unlock()
		}

		data, err := model.GetAdminOperationsDashboard(fetchedAt, days, tzOffsetMinutes)
		if err != nil {
			return nil, err
		}

		adminOpsCacheMu.Lock()
		if len(adminOpsCache) >= 64 {
			for k, v := range adminOpsCache {
				if !fetchedAt.Before(v.expiresAt) {
					delete(adminOpsCache, k)
				}
			}
		}
		adminOpsCache[cacheKey] = adminOpsCacheEntry{
			data:      data,
			expiresAt: fetchedAt.Add(adminOpsCacheTTL),
		}
		adminOpsCacheMu.Unlock()
		return data, nil
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    value.(*model.AdminOperationsDashboard),
	})
}

const adminOpsChannelProfitChannelIDsOptionKey = "AdminOperationsChannelProfitChannelIDs"

func loadAdminOpsChannelProfitChannelIDs() []int {
	if model.DB == nil {
		return []int{}
	}
	var opt model.Option
	if err := model.DB.Where(&model.Option{Key: adminOpsChannelProfitChannelIDsOptionKey}).First(&opt).Error; err != nil || opt.Value == "" {
		return []int{}
	}
	var rawIDs []int
	if err := common.UnmarshalJsonStr(opt.Value, &rawIDs); err != nil {
		return []int{}
	}
	return normalizePositiveChannelIDs(rawIDs)
}

func normalizePositiveChannelIDs(rawIDs []int) []int {
	ids := make([]int, 0, len(rawIDs))
	for _, id := range rawIDs {
		if id > 0 {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return slices.Compact(ids)
}

type AdminOperationsChannelProfitItem struct {
	Id                      int      `json:"id"`
	Name                    string   `json:"name"`
	Type                    int      `json:"type"`
	Status                  int      `json:"status"`
	Group                   string   `json:"group"`
	Tag                     *string  `json:"tag"`
	BaseURL                 *string  `json:"base_url"`
	Balance                 float64  `json:"balance"`
	BalanceUpdatedTime      int64    `json:"balance_updated_time"`
	UsedQuota               int64    `json:"used_quota"`
	TodayUsedQuota          int64    `json:"today_used_quota"`
	UpstreamUsed            *float64 `json:"upstream_used"`
	UpstreamTodayUsed       *float64 `json:"upstream_today_used"`
	UpstreamUsedUpdatedTime int64    `json:"upstream_used_updated_time"`
	IsMultiKey              bool     `json:"is_multi_key"`
}

// GetAdminOperationsChannelProfit returns a lightweight projection of all
// channels for the Operations Dashboard's channel profit breakdown. Today's
// per-channel site sales are hydrated through the shared SWR memory cache in
// attachChannelTodayUsedQuota, and upstream spend comes strictly from stored
// channel columns so opening the dashboard never triggers upstream API calls.
func GetAdminOperationsChannelProfit(c *gin.Context) {
	if rawOffset := c.Query("tz_offset"); rawOffset != "" {
		parsed, err := strconv.Atoi(rawOffset)
		if err != nil || parsed < -720 || parsed > 840 {
			common.ApiErrorT(c, "Invalid timezone offset parameter")
			return
		}
	}

	var channels []*model.Channel
	err := model.DB.Model(&model.Channel{}).
		Omit(
			"key",
			"models",
			"model_mapping",
			"setting",
			"param_override",
			"header_override",
			"status_code_mapping",
			"other",
			"other_info",
			"openai_organization",
			"test_model",
		).
		Order("id desc").
		Find(&channels).Error
	if err != nil {
		common.ApiError(c, err)
		return
	}

	attachChannelTodayUsedQuota(c, channels)

	items := make([]AdminOperationsChannelProfitItem, 0, len(channels))
	for _, ch := range channels {
		if ch == nil {
			continue
		}
		items = append(items, AdminOperationsChannelProfitItem{
			Id:                      ch.Id,
			Name:                    ch.Name,
			Type:                    ch.Type,
			Status:                  ch.Status,
			Group:                   ch.Group,
			Tag:                     ch.Tag,
			BaseURL:                 ch.BaseURL,
			Balance:                 ch.Balance,
			BalanceUpdatedTime:      ch.BalanceUpdatedTime,
			UsedQuota:               ch.UsedQuota,
			TodayUsedQuota:          ch.TodayUsedQuota,
			UpstreamUsed:            ch.UpstreamUsed,
			UpstreamTodayUsed:       ch.UpstreamTodayUsed,
			UpstreamUsedUpdatedTime: ch.UpstreamUsedUpdatedTime,
			IsMultiKey:              ch.ChannelInfo.IsMultiKey,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"generated_at":         time.Now().Unix(),
			"selected_channel_ids": loadAdminOpsChannelProfitChannelIDs(),
			"channels":             items,
		},
	})
}

// UpdateAdminOperationsChannelProfitConfig persists the list of channel IDs
// included in Operations Dashboard channel profit aggregation. An empty list
// includes all channels.
func UpdateAdminOperationsChannelProfitConfig(c *gin.Context) {
	var req struct {
		ChannelIDs []int `json:"channel_ids"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid request body")
		return
	}
	normalized := normalizePositiveChannelIDs(req.ChannelIDs)
	encoded, err := common.Marshal(normalized)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption(adminOpsChannelProfitChannelIDsOptionKey, string(encoded)); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"selected_channel_ids": normalized,
		},
	})
}
