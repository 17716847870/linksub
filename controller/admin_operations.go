package controller

import (
	"fmt"
	"net/http"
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
