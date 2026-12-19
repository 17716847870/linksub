package model

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type AdminOperationsPeriodStats struct {
	ActiveUsers         int64   `json:"active_users"`
	LoginUsers          int64   `json:"login_users"`
	NewUsers            int64   `json:"new_users"`
	TopUpMoney          float64 `json:"top_up_money"`
	TopUpCreditUSD      int64   `json:"top_up_credit_usd"`
	TopUpOrders         int64   `json:"top_up_orders"`
	SubscriptionMoney   float64 `json:"subscription_money"`
	SubscriptionOrders  int64   `json:"subscription_orders"`
	RedemptionMoney     float64 `json:"redemption_money"`
	AdminAdjustQuota    int64   `json:"admin_adjust_quota"`
	AdminAdjustMoney    float64 `json:"admin_adjust_money"`
	AdminAdjustCount    int64   `json:"admin_adjust_count"`
	TotalRevenueMoney   float64 `json:"total_revenue_money"`
	PayingUsers         int64   `json:"paying_users"`
	RedemptionQuota     int64   `json:"redemption_quota"`
	RedemptionCount     int64   `json:"redemption_count"`
	ConsumeQuota        int64   `json:"consume_quota"`
	RequestCount        int64   `json:"request_count"`
	ErrorCount          int64   `json:"error_count"`
	TotalTokens         int64   `json:"total_tokens"`
	ReferralRebateQuota int64   `json:"referral_rebate_quota"`
}

type AdminOperationsWindowStats struct {
	ActiveUsers       int64   `json:"active_users"`
	NewUsers          int64   `json:"new_users"`
	TotalRevenueMoney float64 `json:"total_revenue_money"`
	PayingUsers       int64   `json:"paying_users"`
	ConsumeQuota      int64   `json:"consume_quota"`
	RequestCount      int64   `json:"request_count"`
	RedemptionQuota   int64   `json:"redemption_quota"`
	RedemptionMoney   float64 `json:"redemption_money"`
	AdminAdjustQuota  int64   `json:"admin_adjust_quota"`
	AdminAdjustMoney  float64 `json:"admin_adjust_money"`
}

type AdminOperationsPlatformStats struct {
	TotalUsers               int64   `json:"total_users"`
	EnabledUsers             int64   `json:"enabled_users"`
	TotalPayingUsers         int64   `json:"total_paying_users"`
	TotalRemainingQuota      int64   `json:"total_remaining_quota"`
	Active7dRemainingQuota   int64   `json:"active_7d_remaining_quota"`
	Active14dRemainingQuota  int64   `json:"active_14d_remaining_quota"`
	TotalConsumedQuota       int64   `json:"total_consumed_quota"`
	AllTimeRevenueMoney      float64 `json:"all_time_revenue_money"`
	AllTimeTopUpOrders       int64   `json:"all_time_top_up_orders"`
	AllTimeRedemptionQuota   int64   `json:"all_time_redemption_quota"`
	AllTimeRedemptionMoney   float64 `json:"all_time_redemption_money"`
	AllTimeAdminAdjustQuota  int64   `json:"all_time_admin_adjust_quota"`
	AllTimeAdminAdjustMoney  float64 `json:"all_time_admin_adjust_money"`
	ActiveSubscriptions      int64   `json:"active_subscriptions"`
	EnabledChannels          int64   `json:"enabled_channels"`
	TotalChannels            int64   `json:"total_channels"`
	TotalReferralRebateQuota int64   `json:"total_referral_rebate_quota"`
}

type AdminOperationsDailyPoint struct {
	Date              string  `json:"date"`
	Timestamp         int64   `json:"timestamp"`
	ActiveUsers       int64   `json:"active_users"`
	NewUsers          int64   `json:"new_users"`
	TopUpMoney        float64 `json:"top_up_money"`
	SubscriptionMoney float64 `json:"subscription_money"`
	RedemptionMoney   float64 `json:"redemption_money"`
	RedemptionCount   int64   `json:"redemption_count"`
	AdminAdjustQuota  int64   `json:"admin_adjust_quota"`
	AdminAdjustMoney  float64 `json:"admin_adjust_money"`
	AdminAdjustCount  int64   `json:"admin_adjust_count"`
	TotalRevenueMoney float64 `json:"total_revenue_money"`
	OrderCount        int64   `json:"order_count"`
	RedemptionQuota   int64   `json:"redemption_quota"`
	ConsumeQuota      int64   `json:"consume_quota"`
	RequestCount      int64   `json:"request_count"`
	ErrorCount        int64   `json:"error_count"`
	TotalTokens       int64   `json:"total_tokens"`
}

type AdminOperationsTopUser struct {
	UserId       int    `json:"user_id"`
	Username     string `json:"username"`
	ConsumeQuota int64  `json:"consume_quota"`
	RequestCount int64  `json:"request_count"`
	TotalTokens  int64  `json:"total_tokens"`
}

type AdminOperationsTopModel struct {
	ModelName    string `json:"model_name"`
	ConsumeQuota int64  `json:"consume_quota"`
	RequestCount int64  `json:"request_count"`
	TotalTokens  int64  `json:"total_tokens"`
	ActiveUsers  int64  `json:"active_users"`
}

type AdminOperationsPaymentStat struct {
	PaymentMethod string  `json:"payment_method"`
	Source        string  `json:"source"`
	OrderCount    int64   `json:"order_count"`
	TotalMoney    float64 `json:"total_money"`
	CreditUSD     int64   `json:"credit_usd"`
}

type AdminOperationsRecentTopUp struct {
	Id            int     `json:"id"`
	UserId        int     `json:"user_id"`
	Username      string  `json:"username"`
	Source        string  `json:"source"`
	PaymentMethod string  `json:"payment_method"`
	Amount        int64   `json:"amount"`
	Quota         int64   `json:"quota,omitempty"`
	Money         float64 `json:"money"`
	CompletedAt   int64   `json:"completed_at"`
}

type AdminOperationsDashboard struct {
	GeneratedAt      int64                        `json:"generated_at"`
	Days             int                          `json:"days"`
	TzOffsetMinutes  int                          `json:"tz_offset_minutes"`
	TodayStart       int64                        `json:"today_start"`
	Today            AdminOperationsPeriodStats   `json:"today"`
	Yesterday        AdminOperationsPeriodStats   `json:"yesterday"`
	Last7Days        AdminOperationsWindowStats   `json:"last_7_days"`
	Last30Days       AdminOperationsWindowStats   `json:"last_30_days"`
	Platform         AdminOperationsPlatformStats `json:"platform"`
	DailyTrend       []AdminOperationsDailyPoint  `json:"daily_trend"`
	TopUsersToday    []AdminOperationsTopUser     `json:"top_users_today"`
	TopModelsToday   []AdminOperationsTopModel    `json:"top_models_today"`
	PaymentBreakdown []AdminOperationsPaymentStat `json:"payment_breakdown"`
	RecentTopUps     []AdminOperationsRecentTopUp `json:"recent_top_ups"`
}

const (
	adminOpsEffectiveOrderTimeExpr = "CASE WHEN complete_time > 0 THEN complete_time ELSE create_time END"
	secondsPerDay                  = 86400
	adminQuotaActionAdd            = "user.quota_add"
	adminQuotaActionSubtract       = "user.quota_subtract"
	adminQuotaActionOverride       = "user.quota_override"
)

var adminQuotaAdjustmentActions = []string{
	adminQuotaActionAdd,
	adminQuotaActionSubtract,
	adminQuotaActionOverride,
}

type adminQuotaAdjustmentRecord struct {
	ID             int
	TargetUserID   int
	TargetUsername string
	Action         string
	DeltaQuota     int64
	CreatedAt      int64
}

func roundAdminOpsMoney(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*10000) / 10000
}

func adminOpsQuotaToMoney(quota int64) float64 {
	if quota == 0 {
		return 0
	}
	quotaPerUnit := common.QuotaPerUnit
	if quotaPerUnit <= 0 {
		quotaPerUnit = 500000
	}
	rate := operation_setting.GetUsdToCurrencyRate(operation_setting.USDExchangeRate)
	if rate <= 0 {
		rate = 1
	}
	return roundAdminOpsMoney((float64(quota) / quotaPerUnit) * rate)
}

func auditFieldInt64(fields AuditFields, key string) (int64, bool) {
	raw, ok := fields[key]
	if !ok || raw == nil {
		return 0, false
	}
	switch v := raw.(type) {
	case json.RawMessage:
		var n int64
		if err := common.Unmarshal(v, &n); err == nil {
			return n, true
		}
		var f float64
		if err := common.Unmarshal(v, &f); err == nil {
			return int64(f), true
		}
		return 0, false
	case int64:
		return v, true
	case int:
		return int64(v), true
	case float64:
		return int64(v), true
	case json.Number:
		n, err := v.Int64()
		return n, err == nil
	default:
		return 0, false
	}
}

func auditFieldString(fields AuditFields, key string) string {
	raw, ok := fields[key]
	if !ok || raw == nil {
		return ""
	}
	switch v := raw.(type) {
	case json.RawMessage:
		var s string
		if err := common.Unmarshal(v, &s); err == nil {
			return s
		}
		return ""
	case string:
		return v
	default:
		return ""
	}
}

func loadAdminQuotaAdjustments(logDB *gorm.DB) ([]adminQuotaAdjustmentRecord, error) {
	if logDB == nil || !logDB.Migrator().HasTable(&AuditLog{}) {
		return nil, nil
	}
	query := logDB.Model(&AuditLog{})
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		query = query.WithContext(clickhouse.Context(query.Statement.Context, clickhouse.WithSettings(clickhouse.Settings{
			"output_format_native_write_json_as_string": 1,
			"output_format_json_quote_64bit_integers":   0,
		})))
	}
	var rows []AuditLog
	if err := query.
		Select("id, action, other, created_at").
		Where("success = ? AND action IN ?", true, adminQuotaAdjustmentActions).
		Order("created_at ASC, id ASC").
		Find(&rows).Error; err != nil {
		return nil, err
	}
	records := make([]adminQuotaAdjustmentRecord, 0, len(rows))
	for _, row := range rows {
		if row.Other.Op == nil || row.Other.Op.Params == nil {
			continue
		}
		params := row.Other.Op.Params
		var deltaQuota int64
		fromVal, hasFrom := auditFieldInt64(params, "from")
		toVal, hasTo := auditFieldInt64(params, "to")
		if hasFrom && hasTo {
			deltaQuota = toVal - fromVal
		} else if q, hasQuota := auditFieldInt64(params, "quota"); hasQuota {
			switch row.Action {
			case adminQuotaActionAdd:
				deltaQuota = q
			case adminQuotaActionSubtract:
				deltaQuota = -q
			}
		}
		if deltaQuota == 0 {
			continue
		}
		targetUserID, _ := auditFieldInt64(params, "target_user_id")
		records = append(records, adminQuotaAdjustmentRecord{
			ID:             row.Id,
			TargetUserID:   int(targetUserID),
			TargetUsername: auditFieldString(params, "target_username"),
			Action:         row.Action,
			DeltaQuota:     deltaQuota,
			CreatedAt:      row.CreatedAt,
		})
	}
	return records, nil
}

func summarizeAdminQuotaAdjustments(records []adminQuotaAdjustmentRecord, startTime int64, endTime int64) (quota int64, count int64) {
	for _, rec := range records {
		if startTime > 0 && endTime > 0 && (rec.CreatedAt < startTime || rec.CreatedAt >= endTime) {
			continue
		}
		quota += rec.DeltaQuota
		count++
	}
	return quota, count
}

func mainDBDayBucketExpr(colExpr string, rangeStart int64) string {
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		return fmt.Sprintf("FLOOR(((%s) - %d) / %d)", colExpr, rangeStart, secondsPerDay)
	}
	return fmt.Sprintf("(((%s) - %d) / %d)", colExpr, rangeStart, secondsPerDay)
}

func logDBDayBucketExpr(colExpr string, rangeStart int64) string {
	switch {
	case common.UsingLogDatabase(common.DatabaseTypeClickHouse):
		return fmt.Sprintf("intDiv(toInt64(%s) - %d, %d)", colExpr, rangeStart, secondsPerDay)
	case common.UsingLogDatabase(common.DatabaseTypeMySQL):
		return fmt.Sprintf("FLOOR(((%s) - %d) / %d)", colExpr, rangeStart, secondsPerDay)
	default:
		return fmt.Sprintf("(((%s) - %d) / %d)", colExpr, rangeStart, secondsPerDay)
	}
}

func adminOpsLogDB() *gorm.DB {
	if LOG_DB != nil {
		return LOG_DB
	}
	return DB
}

func GetAdminOperationsDashboard(now time.Time, days int, tzOffsetMinutes int) (*AdminOperationsDashboard, error) {
	if days < 1 {
		days = 14
	}
	if days > 90 {
		days = 90
	}
	if tzOffsetMinutes < -720 || tzOffsetMinutes > 840 {
		_, offsetSec := now.Zone()
		tzOffsetMinutes = offsetSec / 60
	}

	loc := time.FixedZone("client", tzOffsetMinutes*60)
	localNow := now.In(loc)
	todayLocal := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), 0, 0, 0, 0, loc)
	todayStart := todayLocal.Unix()
	tomorrowStart := todayStart + secondsPerDay
	yesterdayStart := todayStart - secondsPerDay
	last7dStart := todayStart - 6*secondsPerDay
	last30dStart := todayStart - 29*secondsPerDay
	rangeStart := todayStart - int64(days-1)*secondsPerDay

	result := &AdminOperationsDashboard{
		GeneratedAt:      now.Unix(),
		Days:             days,
		TzOffsetMinutes:  tzOffsetMinutes,
		TodayStart:       todayStart,
		DailyTrend:       make([]AdminOperationsDailyPoint, days),
		TopUsersToday:    make([]AdminOperationsTopUser, 0),
		TopModelsToday:   make([]AdminOperationsTopModel, 0),
		PaymentBreakdown: make([]AdminOperationsPaymentStat, 0),
		RecentTopUps:     make([]AdminOperationsRecentTopUp, 0),
	}

	for i := range days {
		ts := rangeStart + int64(i)*secondsPerDay
		result.DailyTrend[i] = AdminOperationsDailyPoint{
			Date:      time.Unix(ts, 0).In(loc).Format("2006-01-02"),
			Timestamp: ts,
		}
	}

	histStart := min(last30dStart, rangeStart)
	hasQuotaDataTable := DB != nil && DB.Migrator().HasTable(&QuotaData{})
	useQuotaData := hasQuotaDataTable && hasAdminOpsQuotaData(tzOffsetMinutes, histStart, todayStart)
	useQuotaDataForToday := hasQuotaDataTable && common.DataExportEnabled && hasAdminOpsQuotaData(tzOffsetMinutes, todayStart, tomorrowStart)

	var todayConsume adminOpsTodayConsume
	var err error
	if useQuotaDataForToday {
		todayConsume, err = queryAdminOperationsTodayConsumeFromQuotaData(todayStart, tomorrowStart, 10)
	} else {
		todayConsume, err = queryAdminOperationsTodayConsume(todayStart, tomorrowStart, 10)
	}
	if err != nil {
		return nil, err
	}
	result.TopUsersToday = todayConsume.topUsers

	adminAdjustments, err := loadAdminQuotaAdjustments(adminOpsLogDB())
	if err != nil {
		return nil, err
	}

	if result.Today, err = queryAdminOperationsPeriodStats(todayStart, tomorrowStart, &todayConsume, false, adminAdjustments); err != nil {
		return nil, err
	}
	if result.Yesterday, err = queryAdminOperationsPeriodStats(yesterdayStart, todayStart, nil, useQuotaData, adminAdjustments); err != nil {
		return nil, err
	}
	if result.Last7Days, err = queryAdminOperationsWindowStats(last7dStart, todayStart, tomorrowStart, &todayConsume, useQuotaData, adminAdjustments); err != nil {
		return nil, err
	}
	if result.Last30Days, err = queryAdminOperationsWindowStats(last30dStart, todayStart, tomorrowStart, &todayConsume, useQuotaData, adminAdjustments); err != nil {
		return nil, err
	}
	if result.Platform, err = queryAdminOperationsPlatformStats(now.Unix(), hasQuotaDataTable, &todayConsume, adminAdjustments); err != nil {
		return nil, err
	}
	if err = populateAdminOperationsDailyTrend(result.DailyTrend, rangeStart, todayStart, tomorrowStart, result.Today, useQuotaData, adminAdjustments); err != nil {
		return nil, err
	}
	if todayConsume.topModels != nil {
		result.TopModelsToday = todayConsume.topModels
	} else if result.TopModelsToday, err = queryAdminOperationsTopModels(todayStart, tomorrowStart, 10); err != nil {
		return nil, err
	}
	if result.PaymentBreakdown, err = queryAdminOperationsPaymentBreakdown(rangeStart, tomorrowStart, adminAdjustments); err != nil {
		return nil, err
	}
	if result.RecentTopUps, err = queryAdminOperationsRecentTopUps(10, adminAdjustments); err != nil {
		return nil, err
	}

	return result, nil
}

type adminOpsTodayConsume struct {
	consumeQuota  int64
	requestCount  int64
	totalTokens   int64
	activeUserIDs map[int]struct{}
	topUsers      []AdminOperationsTopUser
	topModels     []AdminOperationsTopModel
}

type adminOpsQuotaAggRow struct {
	UserId       int    `gorm:"column:user_id"`
	Username     string `gorm:"column:username"`
	ModelName    string `gorm:"column:model_name"`
	ConsumeQuota int64  `gorm:"column:consume_quota"`
	RequestCount int64  `gorm:"column:request_count"`
	TotalTokens  int64  `gorm:"column:total_tokens"`
}

func hasAdminOpsQuotaData(tzOffsetMinutes int, startTime int64, endTime int64) bool {
	if tzOffsetMinutes%60 != 0 || startTime >= endTime || DB == nil {
		return false
	}
	var count int64
	err := DB.Model(&QuotaData{}).
		Where("created_at >= ? AND created_at < ?", startTime, endTime).
		Limit(1).
		Count(&count).Error
	return err == nil && count > 0
}

func snapshotPendingQuotaData(startTime int64, endTime int64) []adminOpsQuotaAggRow {
	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	if len(CacheQuotaData) == 0 {
		return nil
	}
	rows := make([]adminOpsQuotaAggRow, 0, len(CacheQuotaData))
	for _, qd := range CacheQuotaData {
		if qd == nil || qd.CreatedAt < startTime || qd.CreatedAt >= endTime {
			continue
		}
		rows = append(rows, adminOpsQuotaAggRow{
			UserId:       qd.UserID,
			Username:     qd.Username,
			ModelName:    qd.ModelName,
			ConsumeQuota: int64(qd.Quota),
			RequestCount: int64(qd.Count),
			TotalTokens:  int64(qd.TokenUsed),
		})
	}
	return rows
}

func queryAdminOperationsTodayConsumeFromQuotaData(startTime int64, endTime int64, topLimit int) (adminOpsTodayConsume, error) {
	var rows []adminOpsQuotaAggRow
	if err := DB.Model(&QuotaData{}).
		Select("user_id, MAX(username) AS username, model_name, COALESCE(SUM(quota), 0) AS consume_quota, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(token_used), 0) AS total_tokens").
		Where("created_at >= ? AND created_at < ?", startTime, endTime).
		Group("user_id, model_name").
		Scan(&rows).Error; err != nil {
		return adminOpsTodayConsume{}, err
	}
	if pending := snapshotPendingQuotaData(startTime, endTime); len(pending) > 0 {
		rows = append(rows, pending...)
	}

	summary := adminOpsTodayConsume{
		activeUserIDs: make(map[int]struct{}),
		topUsers:      make([]AdminOperationsTopUser, 0),
		topModels:     make([]AdminOperationsTopModel, 0),
	}
	userTotals := make(map[int]*AdminOperationsTopUser)
	modelTotals := make(map[string]*AdminOperationsTopModel)
	modelUsers := make(map[string]map[int]struct{})

	for _, row := range rows {
		summary.consumeQuota += row.ConsumeQuota
		summary.requestCount += row.RequestCount
		summary.totalTokens += row.TotalTokens

		if row.UserId > 0 {
			summary.activeUserIDs[row.UserId] = struct{}{}
			entry := userTotals[row.UserId]
			if entry == nil {
				entry = &AdminOperationsTopUser{UserId: row.UserId}
				userTotals[row.UserId] = entry
			}
			if row.Username > entry.Username {
				entry.Username = row.Username
			}
			entry.ConsumeQuota += row.ConsumeQuota
			entry.RequestCount += row.RequestCount
			entry.TotalTokens += row.TotalTokens
		}

		if row.ModelName != "" {
			modelEntry := modelTotals[row.ModelName]
			if modelEntry == nil {
				modelEntry = &AdminOperationsTopModel{ModelName: row.ModelName}
				modelTotals[row.ModelName] = modelEntry
			}
			modelEntry.ConsumeQuota += row.ConsumeQuota
			modelEntry.RequestCount += row.RequestCount
			modelEntry.TotalTokens += row.TotalTokens
			if row.UserId > 0 {
				users := modelUsers[row.ModelName]
				if users == nil {
					users = make(map[int]struct{})
					modelUsers[row.ModelName] = users
				}
				users[row.UserId] = struct{}{}
			}
		}
	}

	userRows := make([]AdminOperationsTopUser, 0, len(userTotals))
	for _, entry := range userTotals {
		userRows = append(userRows, *entry)
	}
	slices.SortFunc(userRows, func(a, b AdminOperationsTopUser) int {
		if c := cmp.Compare(b.ConsumeQuota, a.ConsumeQuota); c != 0 {
			return c
		}
		if c := cmp.Compare(b.RequestCount, a.RequestCount); c != 0 {
			return c
		}
		return cmp.Compare(a.UserId, b.UserId)
	})
	if len(userRows) > topLimit {
		userRows = userRows[:topLimit]
	}
	enrichMissingUsernames(userRows)
	summary.topUsers = userRows

	modelRows := make([]AdminOperationsTopModel, 0, len(modelTotals))
	for name, entry := range modelTotals {
		entry.ActiveUsers = int64(len(modelUsers[name]))
		modelRows = append(modelRows, *entry)
	}
	slices.SortFunc(modelRows, func(a, b AdminOperationsTopModel) int {
		if c := cmp.Compare(b.ConsumeQuota, a.ConsumeQuota); c != 0 {
			return c
		}
		if c := cmp.Compare(b.RequestCount, a.RequestCount); c != 0 {
			return c
		}
		return cmp.Compare(a.ModelName, b.ModelName)
	})
	if len(modelRows) > topLimit {
		modelRows = modelRows[:topLimit]
	}
	summary.topModels = modelRows

	return summary, nil
}

func queryAdminOperationsTodayConsume(startTime int64, endTime int64, topLimit int) (adminOpsTodayConsume, error) {
	logDB := adminOpsLogDB()
	var rows []AdminOperationsTopUser
	if err := logDB.Model(&Log{}).
		Select("user_id, MAX(username) AS username, COALESCE(SUM(quota), 0) AS consume_quota, COUNT(*) AS request_count, COALESCE(SUM(prompt_tokens), 0) + COALESCE(SUM(completion_tokens), 0) AS total_tokens").
		Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeConsume, startTime, endTime).
		Group("user_id").
		Scan(&rows).Error; err != nil {
		return adminOpsTodayConsume{}, err
	}

	summary := adminOpsTodayConsume{
		activeUserIDs: make(map[int]struct{}, len(rows)),
		topUsers:      make([]AdminOperationsTopUser, 0, min(len(rows), topLimit)),
	}
	userRows := make([]AdminOperationsTopUser, 0, len(rows))
	for _, row := range rows {
		summary.consumeQuota += row.ConsumeQuota
		summary.requestCount += row.RequestCount
		summary.totalTokens += row.TotalTokens
		if row.UserId > 0 {
			summary.activeUserIDs[row.UserId] = struct{}{}
			userRows = append(userRows, row)
		}
	}
	slices.SortFunc(userRows, func(a, b AdminOperationsTopUser) int {
		if a.ConsumeQuota != b.ConsumeQuota {
			if a.ConsumeQuota > b.ConsumeQuota {
				return -1
			}
			return 1
		}
		if a.RequestCount != b.RequestCount {
			if a.RequestCount > b.RequestCount {
				return -1
			}
			return 1
		}
		return a.UserId - b.UserId
	})
	if len(userRows) > topLimit {
		userRows = userRows[:topLimit]
	}
	enrichMissingUsernames(userRows)
	summary.topUsers = userRows
	return summary, nil
}

func queryAdminOperationsPeriodStats(startTime int64, endTime int64, precomputed *adminOpsTodayConsume, useQuotaData bool, adminAdjustments []adminQuotaAdjustmentRecord) (AdminOperationsPeriodStats, error) {
	var stats AdminOperationsPeriodStats
	logDB := adminOpsLogDB()

	// New users and console login users in [startTime, endTime)
	if err := DB.Model(&User{}).
		Where("created_at >= ? AND created_at < ?", startTime, endTime).
		Count(&stats.NewUsers).Error; err != nil {
		return stats, err
	}
	if err := DB.Model(&User{}).
		Where("last_login_at >= ? AND last_login_at < ?", startTime, endTime).
		Count(&stats.LoginUsers).Error; err != nil {
		return stats, err
	}

	// Online top-ups completed in [startTime, endTime)
	var topUpAgg struct {
		Money     float64 `gorm:"column:money"`
		CreditUSD int64   `gorm:"column:credit_usd"`
		Orders    int64   `gorm:"column:orders"`
	}
	if err := DB.Model(&TopUp{}).
		Select("COALESCE(SUM(money), 0) AS money, COALESCE(SUM(amount), 0) AS credit_usd, COUNT(*) AS orders").
		Where("status = ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, startTime, endTime).
		Scan(&topUpAgg).Error; err != nil {
		return stats, err
	}
	stats.TopUpMoney = roundAdminOpsMoney(topUpAgg.Money)
	stats.TopUpCreditUSD = topUpAgg.CreditUSD
	stats.TopUpOrders = topUpAgg.Orders

	// External-payment subscription orders (exclude wallet balance payments to avoid double-counting)
	var subAgg struct {
		Money  float64 `gorm:"column:money"`
		Orders int64   `gorm:"column:orders"`
	}
	if err := DB.Model(&SubscriptionOrder{}).
		Select("COALESCE(SUM(money), 0) AS money, COUNT(*) AS orders").
		Where("status = ? AND payment_method <> ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, PaymentMethodBalance, startTime, endTime).
		Scan(&subAgg).Error; err != nil {
		return stats, err
	}
	stats.SubscriptionMoney = roundAdminOpsMoney(subAgg.Money)
	stats.SubscriptionOrders = subAgg.Orders

	// Redemption codes redeemed in [startTime, endTime).
	// Use Unscoped so soft-deleted used codes (e.g. cleaned up after redemption) still count toward historical revenue.
	var redAgg struct {
		Quota int64 `gorm:"column:quota"`
		Count int64 `gorm:"column:cnt"`
	}
	if err := DB.Unscoped().Model(&Redemption{}).
		Select("COALESCE(SUM(quota), 0) AS quota, COUNT(*) AS cnt").
		Where("status = ? AND redeemed_time >= ? AND redeemed_time < ?",
			common.RedemptionCodeStatusUsed, startTime, endTime).
		Scan(&redAgg).Error; err != nil {
		return stats, err
	}
	stats.RedemptionQuota = redAgg.Quota
	stats.RedemptionCount = redAgg.Count
	stats.RedemptionMoney = adminOpsQuotaToMoney(redAgg.Quota)

	// Admin manual quota adjustments in [startTime, endTime)
	stats.AdminAdjustQuota, stats.AdminAdjustCount = summarizeAdminQuotaAdjustments(adminAdjustments, startTime, endTime)
	stats.AdminAdjustMoney = adminOpsQuotaToMoney(stats.AdminAdjustQuota)

	stats.TotalRevenueMoney = roundAdminOpsMoney(
		stats.TopUpMoney + stats.SubscriptionMoney + stats.RedemptionMoney + stats.AdminAdjustMoney,
	)

	// Distinct paying users across top-ups, external subscriptions, redemptions, and positive admin adjustments
	payingUsers, err := countDistinctPayingUsers(startTime, endTime, adminAdjustments)
	if err != nil {
		return stats, err
	}
	stats.PayingUsers = payingUsers

	// Referral rebates generated in [startTime, endTime)
	var rebateAgg struct {
		Quota int64 `gorm:"column:quota"`
	}
	if err := DB.Model(&ReferralRebate{}).
		Select("COALESCE(SUM(quota), 0) AS quota").
		Where("created_at >= ? AND created_at < ?", startTime, endTime).
		Scan(&rebateAgg).Error; err != nil {
		return stats, err
	}
	stats.ReferralRebateQuota = rebateAgg.Quota

	// Real-time consumption & active users (single-pass precomputed for Today,
	// hourly quota_data aggregate for historical days when available, logs fallback otherwise).
	if precomputed != nil {
		stats.ConsumeQuota = precomputed.consumeQuota
		stats.RequestCount = precomputed.requestCount
		stats.TotalTokens = precomputed.totalTokens
		stats.ActiveUsers = int64(len(precomputed.activeUserIDs))
	} else {
		var consumeAgg struct {
			ConsumeQuota int64 `gorm:"column:consume_quota"`
			RequestCount int64 `gorm:"column:request_count"`
			TotalTokens  int64 `gorm:"column:total_tokens"`
			ActiveUsers  int64 `gorm:"column:active_users"`
		}
		if useQuotaData {
			if err := DB.Model(&QuotaData{}).
				Select("COALESCE(SUM(quota), 0) AS consume_quota, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(token_used), 0) AS total_tokens, COUNT(DISTINCT CASE WHEN user_id > 0 THEN user_id END) AS active_users").
				Where("created_at >= ? AND created_at < ?", startTime, endTime).
				Scan(&consumeAgg).Error; err != nil {
				return stats, err
			}
		} else {
			if err := logDB.Model(&Log{}).
				Select("COALESCE(SUM(quota), 0) AS consume_quota, COUNT(*) AS request_count, COALESCE(SUM(prompt_tokens), 0) + COALESCE(SUM(completion_tokens), 0) AS total_tokens, COUNT(DISTINCT CASE WHEN user_id > 0 THEN user_id END) AS active_users").
				Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeConsume, startTime, endTime).
				Scan(&consumeAgg).Error; err != nil {
				return stats, err
			}
		}
		stats.ConsumeQuota = consumeAgg.ConsumeQuota
		stats.RequestCount = consumeAgg.RequestCount
		stats.TotalTokens = consumeAgg.TotalTokens
		stats.ActiveUsers = consumeAgg.ActiveUsers
	}

	if err := logDB.Model(&Log{}).
		Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeError, startTime, endTime).
		Count(&stats.ErrorCount).Error; err != nil {
		return stats, err
	}

	return stats, nil
}

func queryAdminOperationsWindowStats(startTime int64, todayStart int64, endTime int64, todayPrecomputed *adminOpsTodayConsume, useQuotaData bool, adminAdjustments []adminQuotaAdjustmentRecord) (AdminOperationsWindowStats, error) {
	var stats AdminOperationsWindowStats
	logDB := adminOpsLogDB()

	if err := DB.Model(&User{}).
		Where("created_at >= ? AND created_at < ?", startTime, endTime).
		Count(&stats.NewUsers).Error; err != nil {
		return stats, err
	}

	var topUpMoney float64
	if err := DB.Model(&TopUp{}).
		Select("COALESCE(SUM(money), 0)").
		Where("status = ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, startTime, endTime).
		Scan(&topUpMoney).Error; err != nil {
		return stats, err
	}

	var subMoney float64
	if err := DB.Model(&SubscriptionOrder{}).
		Select("COALESCE(SUM(money), 0)").
		Where("status = ? AND payment_method <> ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, PaymentMethodBalance, startTime, endTime).
		Scan(&subMoney).Error; err != nil {
		return stats, err
	}
	if err := DB.Unscoped().Model(&Redemption{}).
		Select("COALESCE(SUM(quota), 0)").
		Where("status = ? AND redeemed_time >= ? AND redeemed_time < ?",
			common.RedemptionCodeStatusUsed, startTime, endTime).
		Scan(&stats.RedemptionQuota).Error; err != nil {
		return stats, err
	}
	stats.RedemptionMoney = adminOpsQuotaToMoney(stats.RedemptionQuota)

	stats.AdminAdjustQuota, _ = summarizeAdminQuotaAdjustments(adminAdjustments, startTime, endTime)
	stats.AdminAdjustMoney = adminOpsQuotaToMoney(stats.AdminAdjustQuota)

	stats.TotalRevenueMoney = roundAdminOpsMoney(
		topUpMoney + subMoney + stats.RedemptionMoney + stats.AdminAdjustMoney,
	)

	payingUsers, err := countDistinctPayingUsers(startTime, endTime, adminAdjustments)
	if err != nil {
		return stats, err
	}
	stats.PayingUsers = payingUsers

	if useQuotaData && todayPrecomputed != nil && startTime < todayStart {
		var histAgg struct {
			ConsumeQuota int64 `gorm:"column:consume_quota"`
			RequestCount int64 `gorm:"column:request_count"`
		}
		if err := DB.Model(&QuotaData{}).
			Select("COALESCE(SUM(quota), 0) AS consume_quota, COALESCE(SUM(count), 0) AS request_count").
			Where("created_at >= ? AND created_at < ?", startTime, todayStart).
			Scan(&histAgg).Error; err != nil {
			return stats, err
		}
		var histUserIDs []int
		if err := DB.Model(&QuotaData{}).
			Distinct("user_id").
			Where("created_at >= ? AND created_at < ? AND user_id > 0", startTime, todayStart).
			Pluck("user_id", &histUserIDs).Error; err != nil {
			return stats, err
		}
		activeSet := make(map[int]struct{}, len(histUserIDs)+len(todayPrecomputed.activeUserIDs))
		for _, id := range histUserIDs {
			activeSet[id] = struct{}{}
		}
		for id := range todayPrecomputed.activeUserIDs {
			activeSet[id] = struct{}{}
		}
		stats.ConsumeQuota = histAgg.ConsumeQuota + todayPrecomputed.consumeQuota
		stats.RequestCount = histAgg.RequestCount + todayPrecomputed.requestCount
		stats.ActiveUsers = int64(len(activeSet))
	} else {
		var consumeAgg struct {
			ConsumeQuota int64 `gorm:"column:consume_quota"`
			RequestCount int64 `gorm:"column:request_count"`
			ActiveUsers  int64 `gorm:"column:active_users"`
		}
		if err := logDB.Model(&Log{}).
			Select("COALESCE(SUM(quota), 0) AS consume_quota, COUNT(*) AS request_count, COUNT(DISTINCT CASE WHEN user_id > 0 THEN user_id END) AS active_users").
			Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeConsume, startTime, endTime).
			Scan(&consumeAgg).Error; err != nil {
			return stats, err
		}
		stats.ConsumeQuota = consumeAgg.ConsumeQuota
		stats.RequestCount = consumeAgg.RequestCount
		stats.ActiveUsers = consumeAgg.ActiveUsers
	}

	return stats, nil
}

func queryAdminOperationsPlatformStats(nowUnix int64, hasQuotaDataTable bool, todayPrecomputed *adminOpsTodayConsume, adminAdjustments []adminQuotaAdjustmentRecord) (AdminOperationsPlatformStats, error) {
	var stats AdminOperationsPlatformStats

	var userAgg struct {
		TotalUsers          int64 `gorm:"column:total_users"`
		EnabledUsers        int64 `gorm:"column:enabled_users"`
		TotalRemainingQuota int64 `gorm:"column:total_remaining_quota"`
		TotalConsumedQuota  int64 `gorm:"column:total_consumed_quota"`
	}
	if err := DB.Model(&User{}).
		Select(
			"COUNT(*) AS total_users, "+
				"COALESCE(SUM(CASE WHEN status = ? THEN 1 ELSE 0 END), 0) AS enabled_users, "+
				"COALESCE(SUM(CASE WHEN status = ? AND role < ? AND quota > 0 THEN quota ELSE 0 END), 0) AS total_remaining_quota, "+
				"COALESCE(SUM(used_quota), 0) AS total_consumed_quota",
			common.UserStatusEnabled,
			common.UserStatusEnabled,
			common.RoleAdminUser,
		).
		Scan(&userAgg).Error; err != nil {
		return stats, err
	}
	stats.TotalUsers = userAgg.TotalUsers
	stats.EnabledUsers = userAgg.EnabledUsers
	stats.TotalRemainingQuota = userAgg.TotalRemainingQuota
	stats.TotalConsumedQuota = userAgg.TotalConsumedQuota

	active7d, active14d, err := queryActiveRemainingQuotas(nowUnix, hasQuotaDataTable, todayPrecomputed)
	if err != nil {
		return stats, err
	}
	stats.Active7dRemainingQuota = active7d
	stats.Active14dRemainingQuota = active14d

	payingUsers, err := countDistinctPayingUsers(0, 0, adminAdjustments)
	if err != nil {
		return stats, err
	}
	stats.TotalPayingUsers = payingUsers

	var topUpAll struct {
		Money  float64 `gorm:"column:money"`
		Orders int64   `gorm:"column:orders"`
	}
	if err := DB.Model(&TopUp{}).
		Select("COALESCE(SUM(money), 0) AS money, COUNT(*) AS orders").
		Where("status = ?", common.TopUpStatusSuccess).
		Scan(&topUpAll).Error; err != nil {
		return stats, err
	}

	var subAll struct {
		Money  float64 `gorm:"column:money"`
		Orders int64   `gorm:"column:orders"`
	}
	if err := DB.Model(&SubscriptionOrder{}).
		Select("COALESCE(SUM(money), 0) AS money, COUNT(*) AS orders").
		Where("status = ? AND payment_method <> ?", common.TopUpStatusSuccess, PaymentMethodBalance).
		Scan(&subAll).Error; err != nil {
		return stats, err
	}

	var redAll struct {
		Quota int64 `gorm:"column:quota"`
		Count int64 `gorm:"column:cnt"`
	}
	if err := DB.Unscoped().Model(&Redemption{}).
		Select("COALESCE(SUM(quota), 0) AS quota, COUNT(*) AS cnt").
		Where("status = ?", common.RedemptionCodeStatusUsed).
		Scan(&redAll).Error; err != nil {
		return stats, err
	}
	stats.AllTimeRedemptionQuota = redAll.Quota
	stats.AllTimeRedemptionMoney = adminOpsQuotaToMoney(redAll.Quota)

	var adminAdjustCount int64
	stats.AllTimeAdminAdjustQuota, adminAdjustCount = summarizeAdminQuotaAdjustments(adminAdjustments, 0, 0)
	stats.AllTimeAdminAdjustMoney = adminOpsQuotaToMoney(stats.AllTimeAdminAdjustQuota)

	stats.AllTimeRevenueMoney = roundAdminOpsMoney(
		topUpAll.Money + subAll.Money + stats.AllTimeRedemptionMoney + stats.AllTimeAdminAdjustMoney,
	)
	stats.AllTimeTopUpOrders = topUpAll.Orders + subAll.Orders + redAll.Count + adminAdjustCount

	if err := DB.Model(&UserSubscription{}).
		Where("status = ? AND (end_time = 0 OR end_time > ?)", "active", nowUnix).
		Count(&stats.ActiveSubscriptions).Error; err != nil {
		return stats, err
	}

	var channelAgg struct {
		TotalChannels   int64 `gorm:"column:total_channels"`
		EnabledChannels int64 `gorm:"column:enabled_channels"`
	}
	if err := DB.Model(&Channel{}).
		Select("COUNT(*) AS total_channels, COALESCE(SUM(CASE WHEN status = ? THEN 1 ELSE 0 END), 0) AS enabled_channels", common.ChannelStatusEnabled).
		Scan(&channelAgg).Error; err != nil {
		return stats, err
	}
	stats.TotalChannels = channelAgg.TotalChannels
	stats.EnabledChannels = channelAgg.EnabledChannels

	if err := DB.Model(&ReferralRebate{}).
		Select("COALESCE(SUM(quota), 0)").
		Scan(&stats.TotalReferralRebateQuota).Error; err != nil {
		return stats, err
	}

	return stats, nil
}

func queryActiveRemainingQuotas(nowUnix int64, hasQuotaDataTable bool, todayPrecomputed *adminOpsTodayConsume) (int64, int64, error) {
	cutoff7d := nowUnix - 7*secondsPerDay
	cutoff14d := nowUnix - 14*secondsPerDay

	var activeRows []struct {
		UserID     int   `gorm:"column:user_id"`
		LastUsedAt int64 `gorm:"column:last_used_at"`
	}
	if hasQuotaDataTable && common.DataExportEnabled {
		if err := DB.Model(&QuotaData{}).
			Select("user_id, MAX(created_at) AS last_used_at").
			Where("created_at >= ? AND user_id > 0 AND (count > 0 OR quota > 0)", cutoff14d).
			Group("user_id").
			Scan(&activeRows).Error; err != nil {
			return 0, 0, err
		}
	}
	if len(activeRows) == 0 {
		if err := adminOpsLogDB().Model(&Log{}).
			Select("user_id, MAX(created_at) AS last_used_at").
			Where("type = ? AND created_at >= ? AND user_id > 0", LogTypeConsume, cutoff14d).
			Group("user_id").
			Scan(&activeRows).Error; err != nil {
			return 0, 0, err
		}
	}

	lastUsedByUser := make(map[int]int64, len(activeRows))
	for _, row := range activeRows {
		if row.UserID > 0 && row.LastUsedAt > lastUsedByUser[row.UserID] {
			lastUsedByUser[row.UserID] = row.LastUsedAt
		}
	}
	if todayPrecomputed != nil {
		for userID := range todayPrecomputed.activeUserIDs {
			if userID > 0 && nowUnix > lastUsedByUser[userID] {
				lastUsedByUser[userID] = nowUnix
			}
		}
	}

	var positiveUsers []struct {
		ID    int   `gorm:"column:id"`
		Quota int64 `gorm:"column:quota"`
	}
	if err := DB.Model(&User{}).
		Select("id, quota").
		Where("status = ? AND role < ? AND quota > 0", common.UserStatusEnabled, common.RoleAdminUser).
		Scan(&positiveUsers).Error; err != nil {
		return 0, 0, err
	}

	var active7d, active14d int64
	for _, user := range positiveUsers {
		lastUsed, ok := lastUsedByUser[user.ID]
		if !ok || lastUsed < cutoff14d {
			continue
		}
		active14d += user.Quota
		if lastUsed >= cutoff7d {
			active7d += user.Quota
		}
	}
	return active7d, active14d, nil
}

func countDistinctPayingUsers(startTime int64, endTime int64, adminAdjustments []adminQuotaAdjustmentRecord) (int64, error) {
	bounded := startTime > 0 && endTime > 0
	userSet := make(map[int]struct{})

	topUpQuery := DB.Model(&TopUp{}).Where("status = ? AND user_id > 0", common.TopUpStatusSuccess)
	if bounded {
		topUpQuery = topUpQuery.Where("("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?", startTime, endTime)
	}
	var topUpIDs []int
	if err := topUpQuery.Distinct("user_id").Pluck("user_id", &topUpIDs).Error; err != nil {
		return 0, err
	}
	for _, id := range topUpIDs {
		userSet[id] = struct{}{}
	}

	subQuery := DB.Model(&SubscriptionOrder{}).Where("status = ? AND payment_method <> ? AND user_id > 0", common.TopUpStatusSuccess, PaymentMethodBalance)
	if bounded {
		subQuery = subQuery.Where("("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?", startTime, endTime)
	}
	var subIDs []int
	if err := subQuery.Distinct("user_id").Pluck("user_id", &subIDs).Error; err != nil {
		return 0, err
	}
	for _, id := range subIDs {
		userSet[id] = struct{}{}
	}

	redQuery := DB.Unscoped().Model(&Redemption{}).Where("status = ? AND used_user_id > 0", common.RedemptionCodeStatusUsed)
	if bounded {
		redQuery = redQuery.Where("redeemed_time >= ? AND redeemed_time < ?", startTime, endTime)
	}
	var redIDs []int
	if err := redQuery.Distinct("used_user_id").Pluck("used_user_id", &redIDs).Error; err != nil {
		return 0, err
	}
	for _, id := range redIDs {
		userSet[id] = struct{}{}
	}

	for _, rec := range adminAdjustments {
		if rec.DeltaQuota <= 0 || rec.TargetUserID <= 0 {
			continue
		}
		if bounded && (rec.CreatedAt < startTime || rec.CreatedAt >= endTime) {
			continue
		}
		userSet[rec.TargetUserID] = struct{}{}
	}

	return int64(len(userSet)), nil
}

func populateAdminOperationsDailyTrend(points []AdminOperationsDailyPoint, rangeStart int64, todayStart int64, endTime int64, todayStats AdminOperationsPeriodStats, useQuotaData bool, adminAdjustments []adminQuotaAdjustmentRecord) error {
	logDB := adminOpsLogDB()
	n := len(points)
	if n == 0 {
		return nil
	}

	// 1. Daily new users
	userBucket := mainDBDayBucketExpr("created_at", rangeStart)
	var userRows []struct {
		DayIndex int   `gorm:"column:day_index"`
		NewUsers int64 `gorm:"column:new_users"`
	}
	if err := DB.Model(&User{}).
		Select(userBucket+" AS day_index, COUNT(*) AS new_users").
		Where("created_at >= ? AND created_at < ?", rangeStart, endTime).
		Group(userBucket).
		Scan(&userRows).Error; err != nil {
		return err
	}
	for _, row := range userRows {
		if row.DayIndex >= 0 && row.DayIndex < n {
			points[row.DayIndex].NewUsers = row.NewUsers
		}
	}

	// 2. Daily top-up revenue
	orderBucket := mainDBDayBucketExpr(adminOpsEffectiveOrderTimeExpr, rangeStart)
	var topUpRows []struct {
		DayIndex int     `gorm:"column:day_index"`
		Money    float64 `gorm:"column:money"`
		Orders   int64   `gorm:"column:orders"`
	}
	if err := DB.Model(&TopUp{}).
		Select(orderBucket+" AS day_index, COALESCE(SUM(money), 0) AS money, COUNT(*) AS orders").
		Where("status = ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, rangeStart, endTime).
		Group(orderBucket).
		Scan(&topUpRows).Error; err != nil {
		return err
	}
	for _, row := range topUpRows {
		if row.DayIndex >= 0 && row.DayIndex < n {
			points[row.DayIndex].TopUpMoney = roundAdminOpsMoney(row.Money)
			points[row.DayIndex].OrderCount += row.Orders
		}
	}

	// 3. Daily external subscription revenue
	var subRows []struct {
		DayIndex int     `gorm:"column:day_index"`
		Money    float64 `gorm:"column:money"`
		Orders   int64   `gorm:"column:orders"`
	}
	if err := DB.Model(&SubscriptionOrder{}).
		Select(orderBucket+" AS day_index, COALESCE(SUM(money), 0) AS money, COUNT(*) AS orders").
		Where("status = ? AND payment_method <> ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, PaymentMethodBalance, rangeStart, endTime).
		Group(orderBucket).
		Scan(&subRows).Error; err != nil {
		return err
	}
	for _, row := range subRows {
		if row.DayIndex >= 0 && row.DayIndex < n {
			points[row.DayIndex].SubscriptionMoney = roundAdminOpsMoney(row.Money)
			points[row.DayIndex].OrderCount += row.Orders
		}
	}
	// 4. Daily redemptions
	redBucket := mainDBDayBucketExpr("redeemed_time", rangeStart)
	var redRows []struct {
		DayIndex int   `gorm:"column:day_index"`
		Quota    int64 `gorm:"column:quota"`
		Count    int64 `gorm:"column:cnt"`
	}
	if err := DB.Unscoped().Model(&Redemption{}).
		Select(redBucket+" AS day_index, COALESCE(SUM(quota), 0) AS quota, COUNT(*) AS cnt").
		Where("status = ? AND redeemed_time >= ? AND redeemed_time < ?",
			common.RedemptionCodeStatusUsed, rangeStart, endTime).
		Group(redBucket).
		Scan(&redRows).Error; err != nil {
		return err
	}
	for _, row := range redRows {
		if row.DayIndex >= 0 && row.DayIndex < n {
			points[row.DayIndex].RedemptionQuota = row.Quota
			points[row.DayIndex].RedemptionMoney = adminOpsQuotaToMoney(row.Quota)
			points[row.DayIndex].RedemptionCount = row.Count
			points[row.DayIndex].OrderCount += row.Count
		}
	}

	// 4b. Daily admin manual quota adjustments
	for _, rec := range adminAdjustments {
		if rec.CreatedAt < rangeStart || rec.CreatedAt >= endTime {
			continue
		}
		dayIdx := int((rec.CreatedAt - rangeStart) / secondsPerDay)
		if dayIdx >= 0 && dayIdx < n {
			points[dayIdx].AdminAdjustQuota += rec.DeltaQuota
			points[dayIdx].AdminAdjustCount++
			points[dayIdx].OrderCount++
		}
	}
	for i := range points {
		points[i].AdminAdjustMoney = adminOpsQuotaToMoney(points[i].AdminAdjustQuota)
		points[i].TotalRevenueMoney = roundAdminOpsMoney(
			points[i].TopUpMoney + points[i].SubscriptionMoney + points[i].RedemptionMoney + points[i].AdminAdjustMoney,
		)
	}

	// 5. Daily consumption, tokens, requests & DAU
	if useQuotaData {
		todayIdx := n - 1
		points[todayIdx].ConsumeQuota = todayStats.ConsumeQuota
		points[todayIdx].RequestCount = todayStats.RequestCount
		points[todayIdx].TotalTokens = todayStats.TotalTokens
		points[todayIdx].ActiveUsers = todayStats.ActiveUsers
		points[todayIdx].ErrorCount = todayStats.ErrorCount

		if rangeStart < todayStart {
			qdBucket := mainDBDayBucketExpr("created_at", rangeStart)
			var consumeRows []struct {
				DayIndex     int   `gorm:"column:day_index"`
				ConsumeQuota int64 `gorm:"column:consume_quota"`
				RequestCount int64 `gorm:"column:request_count"`
				TotalTokens  int64 `gorm:"column:total_tokens"`
				ActiveUsers  int64 `gorm:"column:active_users"`
			}
			if err := DB.Model(&QuotaData{}).
				Select(qdBucket+" AS day_index, COALESCE(SUM(quota), 0) AS consume_quota, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(token_used), 0) AS total_tokens, COUNT(DISTINCT CASE WHEN user_id > 0 THEN user_id END) AS active_users").
				Where("created_at >= ? AND created_at < ?", rangeStart, todayStart).
				Group(qdBucket).
				Scan(&consumeRows).Error; err != nil {
				return err
			}
			for _, row := range consumeRows {
				if row.DayIndex >= 0 && row.DayIndex < todayIdx {
					points[row.DayIndex].ConsumeQuota = row.ConsumeQuota
					points[row.DayIndex].RequestCount = row.RequestCount
					points[row.DayIndex].TotalTokens = row.TotalTokens
					points[row.DayIndex].ActiveUsers = row.ActiveUsers
				}
			}

			// 6. Historical daily error count from LOG_DB (index-only scan on created_at+type)
			logBucket := logDBDayBucketExpr("created_at", rangeStart)
			var errRows []struct {
				DayIndex   int   `gorm:"column:day_index"`
				ErrorCount int64 `gorm:"column:error_count"`
			}
			if err := logDB.Model(&Log{}).
				Select(logBucket+" AS day_index, COUNT(*) AS error_count").
				Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeError, rangeStart, todayStart).
				Group(logBucket).
				Scan(&errRows).Error; err != nil {
				return err
			}
			for _, row := range errRows {
				if row.DayIndex >= 0 && row.DayIndex < todayIdx {
					points[row.DayIndex].ErrorCount = row.ErrorCount
				}
			}
		}
	} else {
		logBucket := logDBDayBucketExpr("created_at", rangeStart)
		var consumeRows []struct {
			DayIndex     int   `gorm:"column:day_index"`
			ConsumeQuota int64 `gorm:"column:consume_quota"`
			RequestCount int64 `gorm:"column:request_count"`
			TotalTokens  int64 `gorm:"column:total_tokens"`
			ActiveUsers  int64 `gorm:"column:active_users"`
		}
		if err := logDB.Model(&Log{}).
			Select(logBucket+" AS day_index, COALESCE(SUM(quota), 0) AS consume_quota, COUNT(*) AS request_count, COALESCE(SUM(prompt_tokens), 0) + COALESCE(SUM(completion_tokens), 0) AS total_tokens, COUNT(DISTINCT CASE WHEN user_id > 0 THEN user_id END) AS active_users").
			Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeConsume, rangeStart, endTime).
			Group(logBucket).
			Scan(&consumeRows).Error; err != nil {
			return err
		}
		for _, row := range consumeRows {
			if row.DayIndex >= 0 && row.DayIndex < n {
				points[row.DayIndex].ConsumeQuota = row.ConsumeQuota
				points[row.DayIndex].RequestCount = row.RequestCount
				points[row.DayIndex].TotalTokens = row.TotalTokens
				points[row.DayIndex].ActiveUsers = row.ActiveUsers
			}
		}

		// 6. Daily error count from LOG_DB
		var errRows []struct {
			DayIndex   int   `gorm:"column:day_index"`
			ErrorCount int64 `gorm:"column:error_count"`
		}
		if err := logDB.Model(&Log{}).
			Select(logBucket+" AS day_index, COUNT(*) AS error_count").
			Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeError, rangeStart, endTime).
			Group(logBucket).
			Scan(&errRows).Error; err != nil {
			return err
		}
		for _, row := range errRows {
			if row.DayIndex >= 0 && row.DayIndex < n {
				points[row.DayIndex].ErrorCount = row.ErrorCount
			}
		}
	}

	return nil
}

func enrichMissingUsernames(rows []AdminOperationsTopUser) {
	missingIDs := make([]int, 0)
	for _, row := range rows {
		if row.Username == "" && row.UserId > 0 {
			missingIDs = append(missingIDs, row.UserId)
		}
	}
	if len(missingIDs) == 0 {
		return
	}
	nameByID := fetchUsernamesByIDs(missingIDs)
	for i := range rows {
		if rows[i].Username == "" {
			rows[i].Username = nameByID[rows[i].UserId]
		}
	}
}

func fetchUsernamesByIDs(ids []int) map[int]string {
	result := make(map[int]string, len(ids))
	if len(ids) == 0 {
		return result
	}
	var users []struct {
		Id       int    `gorm:"column:id"`
		Username string `gorm:"column:username"`
	}
	if err := DB.Unscoped().Model(&User{}).
		Select("id, username").
		Where("id IN ?", ids).
		Scan(&users).Error; err != nil {
		return result
	}
	for _, u := range users {
		result[u.Id] = u.Username
	}
	return result
}

func queryAdminOperationsTopModels(startTime int64, endTime int64, limit int) ([]AdminOperationsTopModel, error) {
	logDB := adminOpsLogDB()
	var rows []AdminOperationsTopModel
	if err := logDB.Model(&Log{}).
		Select("model_name, COALESCE(SUM(quota), 0) AS consume_quota, COUNT(*) AS request_count, COALESCE(SUM(prompt_tokens), 0) + COALESCE(SUM(completion_tokens), 0) AS total_tokens, COUNT(DISTINCT CASE WHEN user_id > 0 THEN user_id END) AS active_users").
		Where("type = ? AND created_at >= ? AND created_at < ? AND model_name <> ''", LogTypeConsume, startTime, endTime).
		Group("model_name").
		Order("consume_quota DESC, request_count DESC").
		Limit(limit).
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	if rows == nil {
		rows = make([]AdminOperationsTopModel, 0)
	}
	return rows, nil
}

func queryAdminOperationsPaymentBreakdown(startTime int64, endTime int64, adminAdjustments []adminQuotaAdjustmentRecord) ([]AdminOperationsPaymentStat, error) {
	stats := make([]AdminOperationsPaymentStat, 0)

	var topUpRows []struct {
		PaymentMethod string  `gorm:"column:payment_method"`
		OrderCount    int64   `gorm:"column:order_count"`
		TotalMoney    float64 `gorm:"column:total_money"`
		CreditUSD     int64   `gorm:"column:credit_usd"`
	}
	if err := DB.Model(&TopUp{}).
		Select("payment_method, COUNT(*) AS order_count, COALESCE(SUM(money), 0) AS total_money, COALESCE(SUM(amount), 0) AS credit_usd").
		Where("status = ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, startTime, endTime).
		Group("payment_method").
		Scan(&topUpRows).Error; err != nil {
		return nil, err
	}
	for _, r := range topUpRows {
		stats = append(stats, AdminOperationsPaymentStat{
			PaymentMethod: r.PaymentMethod,
			Source:        "topup",
			OrderCount:    r.OrderCount,
			TotalMoney:    roundAdminOpsMoney(r.TotalMoney),
			CreditUSD:     r.CreditUSD,
		})
	}

	var subRows []struct {
		PaymentMethod string  `gorm:"column:payment_method"`
		OrderCount    int64   `gorm:"column:order_count"`
		TotalMoney    float64 `gorm:"column:total_money"`
	}
	if err := DB.Model(&SubscriptionOrder{}).
		Select("payment_method, COUNT(*) AS order_count, COALESCE(SUM(money), 0) AS total_money").
		Where("status = ? AND payment_method <> ? AND ("+adminOpsEffectiveOrderTimeExpr+") >= ? AND ("+adminOpsEffectiveOrderTimeExpr+") < ?",
			common.TopUpStatusSuccess, PaymentMethodBalance, startTime, endTime).
		Group("payment_method").
		Scan(&subRows).Error; err != nil {
		return nil, err
	}
	for _, r := range subRows {
		stats = append(stats, AdminOperationsPaymentStat{
			PaymentMethod: r.PaymentMethod,
			Source:        "subscription",
			OrderCount:    r.OrderCount,
			TotalMoney:    roundAdminOpsMoney(r.TotalMoney),
		})
	}

	var redAgg struct {
		Quota int64 `gorm:"column:quota"`
		Count int64 `gorm:"column:cnt"`
	}
	if err := DB.Unscoped().Model(&Redemption{}).
		Select("COALESCE(SUM(quota), 0) AS quota, COUNT(*) AS cnt").
		Where("status = ? AND redeemed_time >= ? AND redeemed_time < ?",
			common.RedemptionCodeStatusUsed, startTime, endTime).
		Scan(&redAgg).Error; err != nil {
		return nil, err
	}
	if redAgg.Count > 0 {
		stats = append(stats, AdminOperationsPaymentStat{
			PaymentMethod: "redemption",
			Source:        "redemption",
			OrderCount:    redAgg.Count,
			TotalMoney:    adminOpsQuotaToMoney(redAgg.Quota),
		})
	}

	adminAdjustQuota, adminAdjustCount := summarizeAdminQuotaAdjustments(adminAdjustments, startTime, endTime)
	if adminAdjustCount > 0 {
		stats = append(stats, AdminOperationsPaymentStat{
			PaymentMethod: "admin_adjust",
			Source:        "admin_adjust",
			OrderCount:    adminAdjustCount,
			TotalMoney:    adminOpsQuotaToMoney(adminAdjustQuota),
		})
	}

	slices.SortFunc(stats, func(a, b AdminOperationsPaymentStat) int {
		if c := cmp.Compare(b.TotalMoney, a.TotalMoney); c != 0 {
			return c
		}
		if c := cmp.Compare(b.OrderCount, a.OrderCount); c != 0 {
			return c
		}
		return cmp.Compare(a.PaymentMethod, b.PaymentMethod)
	})

	return stats, nil
}

func queryAdminOperationsRecentTopUps(limit int, adminAdjustments []adminQuotaAdjustmentRecord) ([]AdminOperationsRecentTopUp, error) {
	items := make([]AdminOperationsRecentTopUp, 0, limit*4)

	var topUps []struct {
		Id            int     `gorm:"column:id"`
		UserId        int     `gorm:"column:user_id"`
		PaymentMethod string  `gorm:"column:payment_method"`
		Amount        int64   `gorm:"column:amount"`
		Money         float64 `gorm:"column:money"`
		CompletedAt   int64   `gorm:"column:completed_at"`
	}
	if err := DB.Model(&TopUp{}).
		Select("id, user_id, payment_method, amount, money, "+adminOpsEffectiveOrderTimeExpr+" AS completed_at").
		Where("status = ?", common.TopUpStatusSuccess).
		Order("completed_at DESC, id DESC").
		Limit(limit).
		Scan(&topUps).Error; err != nil {
		return nil, err
	}
	for _, row := range topUps {
		items = append(items, AdminOperationsRecentTopUp{
			Id:            row.Id,
			UserId:        row.UserId,
			Source:        "topup",
			PaymentMethod: row.PaymentMethod,
			Amount:        row.Amount,
			Money:         roundAdminOpsMoney(row.Money),
			CompletedAt:   row.CompletedAt,
		})
	}

	var subs []struct {
		Id            int     `gorm:"column:id"`
		UserId        int     `gorm:"column:user_id"`
		PaymentMethod string  `gorm:"column:payment_method"`
		Money         float64 `gorm:"column:money"`
		CompletedAt   int64   `gorm:"column:completed_at"`
	}
	if err := DB.Model(&SubscriptionOrder{}).
		Select("id, user_id, payment_method, money, "+adminOpsEffectiveOrderTimeExpr+" AS completed_at").
		Where("status = ? AND payment_method <> ?", common.TopUpStatusSuccess, PaymentMethodBalance).
		Order("completed_at DESC, id DESC").
		Limit(limit).
		Scan(&subs).Error; err != nil {
		return nil, err
	}
	for _, row := range subs {
		items = append(items, AdminOperationsRecentTopUp{
			Id:            row.Id,
			UserId:        row.UserId,
			Source:        "subscription",
			PaymentMethod: row.PaymentMethod,
			Money:         roundAdminOpsMoney(row.Money),
			CompletedAt:   row.CompletedAt,
		})
	}

	var redemptions []struct {
		Id           int   `gorm:"column:id"`
		UsedUserId   int   `gorm:"column:used_user_id"`
		Quota        int64 `gorm:"column:quota"`
		RedeemedTime int64 `gorm:"column:redeemed_time"`
	}
	if err := DB.Unscoped().Model(&Redemption{}).
		Select("id, used_user_id, quota, redeemed_time").
		Where("status = ?", common.RedemptionCodeStatusUsed).
		Order("redeemed_time DESC, id DESC").
		Limit(limit).
		Scan(&redemptions).Error; err != nil {
		return nil, err
	}
	for _, row := range redemptions {
		items = append(items, AdminOperationsRecentTopUp{
			Id:            row.Id,
			UserId:        row.UsedUserId,
			Source:        "redemption",
			PaymentMethod: "redemption",
			Quota:         row.Quota,
			Money:         adminOpsQuotaToMoney(row.Quota),
			CompletedAt:   row.RedeemedTime,
		})
	}

	startIdx := max(0, len(adminAdjustments)-limit)
	for i := len(adminAdjustments) - 1; i >= startIdx; i-- {
		rec := adminAdjustments[i]
		items = append(items, AdminOperationsRecentTopUp{
			Id:            rec.ID,
			UserId:        rec.TargetUserID,
			Username:      rec.TargetUsername,
			Source:        "admin_adjust",
			PaymentMethod: rec.Action,
			Quota:         rec.DeltaQuota,
			Money:         adminOpsQuotaToMoney(rec.DeltaQuota),
			CompletedAt:   rec.CreatedAt,
		})
	}

	slices.SortFunc(items, func(a, b AdminOperationsRecentTopUp) int {
		if c := cmp.Compare(b.CompletedAt, a.CompletedAt); c != 0 {
			return c
		}
		if c := cmp.Compare(b.Id, a.Id); c != 0 {
			return c
		}
		return cmp.Compare(a.Source, b.Source)
	})
	if len(items) > limit {
		items = items[:limit]
	}

	ids := make([]int, 0, len(items))
	for _, item := range items {
		if item.UserId > 0 {
			ids = append(ids, item.UserId)
		}
	}
	nameByID := fetchUsernamesByIDs(ids)
	for i := range items {
		if name := nameByID[items[i].UserId]; name != "" {
			items[i].Username = name
		}
	}

	return items, nil
}
