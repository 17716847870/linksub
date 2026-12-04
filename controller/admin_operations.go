package controller

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const adminOpsCacheTTL = 15 * time.Second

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

	data, err := model.GetAdminOperationsDashboard(now, days, tzOffsetMinutes)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	adminOpsCacheMu.Lock()
	if len(adminOpsCache) >= 64 {
		for k, v := range adminOpsCache {
			if !now.Before(v.expiresAt) {
				delete(adminOpsCache, k)
			}
		}
	}
	adminOpsCache[cacheKey] = adminOpsCacheEntry{
		data:      data,
		expiresAt: now.Add(adminOpsCacheTTL),
	}
	adminOpsCacheMu.Unlock()

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    data,
	})
}
