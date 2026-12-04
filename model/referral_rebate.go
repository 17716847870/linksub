package model

import (
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Recharge rebates have their own balances; legacy registration rewards are never mixed in.
type ReferralRebateAccount struct {
	UserId     int `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	Quota      int `json:"available_quota" gorm:"type:bigint;not null"`
	TotalQuota int `json:"total_quota" gorm:"type:bigint;not null"`
}

type ReferralRebate struct {
	Id            int    `json:"id"`
	TopUpId       *int   `json:"top_up_id,omitempty" gorm:"uniqueIndex"`
	RedemptionId  *int   `json:"redemption_id,omitempty" gorm:"uniqueIndex"`
	Source        string `json:"source" gorm:"type:varchar(32);not null;default:topup"`
	OperatorId    int    `json:"operator_id,omitempty"`
	InviterId     int    `json:"inviter_id" gorm:"index:idx_rebate_inviter_invitee;not null"`
	InviteeId     int    `json:"invitee_id" gorm:"index:idx_rebate_inviter_invitee;not null"`
	CreditedQuota int    `json:"credited_quota" gorm:"type:bigint;not null"`
	Rate          int    `json:"rate" gorm:"not null"`
	Quota         int    `json:"quota" gorm:"type:bigint;not null"`
	CreatedAt     int64  `json:"created_at" gorm:"autoCreateTime"`
}

type ReferralRebateTransfer struct {
	Id        int   `json:"id"`
	UserId    int   `json:"user_id" gorm:"index;not null"`
	Quota     int   `json:"quota" gorm:"type:bigint;not null"`
	CreatedAt int64 `json:"created_at" gorm:"autoCreateTime"`
}

// Older installations required a payment order for every rebate. GORM's
// AutoMigrate does not loosen NOT NULL automatically. Its SQLite migrator
// rebuilds the table instead of issuing unsupported ALTER COLUMN syntax;
// rebuilding and restoring indexes share a transaction to preserve uniqueness.
func migrateReferralRebateSources(db *gorm.DB) error {
	if !db.Migrator().HasTable(&ReferralRebate{}) {
		return nil
	}
	columns, err := db.Migrator().ColumnTypes(&ReferralRebate{})
	if err != nil {
		return err
	}
	for _, column := range columns {
		if column.Name() != "top_up_id" {
			continue
		}
		nullable, known := column.Nullable()
		if known && !nullable {
			if db.Dialector.Name() == "sqlite" {
				return db.Transaction(func(tx *gorm.DB) error {
					if err := tx.Migrator().AlterColumn(&ReferralRebate{}, "TopUpId"); err != nil {
						return err
					}
					return tx.AutoMigrate(&ReferralRebate{})
				})
			}
			return db.Migrator().AlterColumn(&ReferralRebate{}, "TopUpId")
		}
	}
	return nil
}

func ReferralRebateRate() int {
	common.OptionMapRWMutex.RLock()
	value, exists := common.OptionMap["ReferralRebatePercent"]
	common.OptionMapRWMutex.RUnlock()
	if !exists {
		return 5
	}
	rate, err := strconv.Atoi(value)
	if err != nil || rate < 0 || rate > 100 {
		return 0
	}
	return rate
}

// creditPaidTopUp performs both credits inside the caller's order transaction.
func creditPaidTopUp(tx *gorm.DB, topUp *TopUp, quota int, updates map[string]any) error {
	if err := creditTopUpQuota(tx, topUp.UserId, quota, updates); err != nil {
		return err
	}
	switch topUp.PaymentProvider {
	case PaymentProviderEpay, PaymentProviderStripe, PaymentProviderCreem, PaymentProviderWaffo, PaymentProviderWaffoPancake:
	default:
		return nil
	}
	if topUp.Status != common.TopUpStatusSuccess || topUp.Money <= 0 {
		return nil
	}
	_, err := creditReferralRebate(tx, &ReferralRebate{TopUpId: &topUp.Id, Source: "topup", InviteeId: topUp.UserId, CreditedQuota: quota})
	return err
}

// creditReferralRebate records the immutable credit source and updates the
// inviter account in the same transaction as the balance increase.
func creditReferralRebate(tx *gorm.DB, entry *ReferralRebate) (int, error) {
	if entry.CreditedQuota <= 0 || entry.CreditedQuota > common.MaxWalletQuota {
		return 0, ErrInvalidTopUpQuota
	}
	rate := ReferralRebateRate()
	if rate == 0 || !operation_setting.IsPaymentComplianceConfirmed() {
		return 0, nil
	}
	var invitee User
	if err := tx.Select("id", "inviter_id").First(&invitee, entry.InviteeId).Error; err != nil {
		return 0, err
	}
	if invitee.InviterId <= 0 || invitee.InviterId == invitee.Id {
		return 0, nil
	}
	var inviter User
	err := tx.Select("id", "status").First(&inviter, invitee.InviterId).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if inviter.Status != common.UserStatusEnabled {
		return 0, nil
	}
	// Truncate sub-unit fractions; the ledger records the rate and credited basis.
	rebate, err := common.WalletQuotaFromDecimalStrict(decimal.NewFromInt(int64(entry.CreditedQuota)).Mul(decimal.NewFromInt(int64(rate))).Div(decimal.NewFromInt(100)).Truncate(0))
	if err != nil {
		return 0, ErrInvalidTopUpQuota
	}
	if rebate == 0 {
		return 0, nil
	}
	account := ReferralRebateAccount{UserId: inviter.Id}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&account).Error; err != nil {
		return 0, err
	}
	if err := lockForUpdate(tx).First(&account, "user_id = ?", inviter.Id).Error; err != nil {
		return 0, err
	}
	if account.Quota > common.MaxWalletQuota-rebate || account.TotalQuota > common.MaxWalletQuota-rebate {
		return 0, ErrWalletQuotaLimitExceeded
	}
	entry.InviterId, entry.Rate, entry.Quota = inviter.Id, rate, rebate
	if err := tx.Create(entry).Error; err != nil {
		return 0, err
	}
	if err := tx.Model(&account).Updates(map[string]any{"quota": account.Quota + rebate, "total_quota": account.TotalQuota + rebate}).Error; err != nil {
		return 0, err
	}
	return rebate, nil
}

type ReferralInvitee struct {
	Id          int    `json:"id"`
	Username    string `json:"username"`
	Email       string `json:"email"`
	CreatedAt   int64  `json:"created_at"`
	RebateQuota int    `json:"rebate_quota" gorm:"-"`
}

type ReferralOverview struct {
	Rate                int               `json:"rate"`
	ComplianceConfirmed bool              `json:"compliance_confirmed"`
	AvailableQuota      int               `json:"available_quota"`
	TotalQuota          int               `json:"total_quota"`
	InvitedCount        int64             `json:"invited_count"`
	Items               []ReferralInvitee `json:"items"`
}

func GetReferralOverview(userId, offset, limit int) (*ReferralOverview, error) {
	result := &ReferralOverview{Rate: ReferralRebateRate(), ComplianceConfirmed: operation_setting.IsPaymentComplianceConfirmed(), Items: []ReferralInvitee{}}
	account := ReferralRebateAccount{}
	err := DB.First(&account, "user_id = ?", userId).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	result.AvailableQuota, result.TotalQuota = account.Quota, account.TotalQuota
	users := DB.Model(&User{}).Where("inviter_id = ? AND id <> ?", userId, userId)
	if err := users.Count(&result.InvitedCount).Error; err != nil {
		return nil, err
	}
	if err := users.Select("id", "username", "email", "created_at").Order("id DESC").Offset(max(0, offset)).Limit(min(100, max(1, limit))).Find(&result.Items).Error; err != nil {
		return nil, err
	}
	ids := make([]int, 0, len(result.Items))
	for _, item := range result.Items {
		ids = append(ids, item.Id)
	}
	if len(ids) == 0 {
		return result, nil
	}
	var totals []struct {
		InviteeId int
		Quota     int
	}
	if err := DB.Model(&ReferralRebate{}).Select("invitee_id, SUM(quota) AS quota").Where("inviter_id = ? AND invitee_id IN ?", userId, ids).Group("invitee_id").Scan(&totals).Error; err != nil {
		return nil, err
	}
	byUser := make(map[int]int, len(totals))
	for _, total := range totals {
		byUser[total.InviteeId] = total.Quota
	}
	for i := range result.Items {
		result.Items[i].Email = common.MaskEmail(result.Items[i].Email)
		result.Items[i].RebateQuota = byUser[result.Items[i].Id]
	}
	return result, nil
}

func TransferReferralRebate(userId, quota int) error {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		return common.NewMessage("Referral reward transfer is disabled until the administrator confirms compliance terms.")
	}
	if quota <= 0 || quota > common.MaxWalletQuota {
		return common.NewMessage("Invalid transfer amount")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		// User before account matches the ordering used by paid top-ups.
		var user User
		if err := lockForUpdate(tx).Select("id", "status").First(&user, userId).Error; err != nil {
			return err
		}
		if user.Status != common.UserStatusEnabled {
			return common.NewMessage("User is disabled")
		}
		var account ReferralRebateAccount
		if err := lockForUpdate(tx).First(&account, "user_id = ?", userId).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("No rewards available to transfer")
			}
			return err
		}
		if account.Quota != quota {
			return common.NewMessage("Referral balance changed. Refresh and try again.")
		}
		if err := creditTopUpQuota(tx, userId, quota, nil); err != nil {
			return err
		}
		if err := tx.Model(&account).Update("quota", 0).Error; err != nil {
			return err
		}
		return tx.Create(&ReferralRebateTransfer{UserId: userId, Quota: quota}).Error
	})
	if err != nil {
		return err
	}
	syncCreditUserQuotaCache(userId, quota, "referral rebate transfer")
	return nil
}

type AdminReferralSummary struct {
	Rate                int   `json:"rate"`
	ComplianceConfirmed bool  `json:"compliance_confirmed"`
	TotalQuota          int64 `json:"total_quota"`
	AvailableQuota      int64 `json:"available_quota"`
	TransferredQuota    int64 `json:"transferred_quota"`
	InviterCount        int64 `json:"inviter_count"`
	InvitedCount        int64 `json:"invited_count"`
	RebateCount         int64 `json:"rebate_count"`
}

type AdminReferralInviter struct {
	UserId           int    `json:"user_id"`
	Username         string `json:"username"`
	Email            string `json:"email"`
	InvitedCount     int64  `json:"invited_count"`
	RebateCount      int64  `json:"rebate_count"`
	AvailableQuota   int64  `json:"available_quota"`
	TransferredQuota int64  `json:"transferred_quota" gorm:"-"`
	TotalQuota       int64  `json:"total_quota"`
}

type AdminReferralRecord struct {
	Id               int    `json:"id"`
	Source           string `json:"source"`
	TopUpId          *int   `json:"top_up_id,omitempty"`
	RedemptionId     *int   `json:"redemption_id,omitempty"`
	OperatorId       int    `json:"operator_id,omitempty"`
	OperatorUsername string `json:"operator_username,omitempty" gorm:"-"`
	InviterId        int    `json:"inviter_id"`
	InviterUsername  string `json:"inviter_username"`
	InviteeId        int    `json:"invitee_id"`
	InviteeUsername  string `json:"invitee_username"`
	CreditedQuota    int    `json:"credited_quota"`
	Rate             int    `json:"rate"`
	Quota            int    `json:"quota"`
	CreatedAt        int64  `json:"created_at"`
}

func IsValidReferralRebateSource(source string) bool {
	switch source {
	case "", "topup", "redemption", "admin_adjustment":
		return true
	default:
		return false
	}
}

func referralTableName(value any) (string, error) {
	stmt := &gorm.Statement{DB: DB}
	if err := stmt.Parse(value); err != nil {
		return "", err
	}
	return stmt.Table, nil
}

func referralInviterBaseQuery(userTable, accountTable, rebateTable string) *gorm.DB {
	return DB.Table(userTable + " AS u").
		Joins("LEFT JOIN " + accountTable + " AS acc ON acc.user_id = u.id").
		Joins(
			"LEFT JOIN (SELECT inviter_id, COUNT(*) AS invited_count FROM " + userTable +
				" WHERE inviter_id > 0 AND inviter_id <> id AND deleted_at IS NULL GROUP BY inviter_id) AS inv ON inv.inviter_id = u.id",
		).
		Joins(
			"LEFT JOIN (SELECT inviter_id, COUNT(*) AS rebate_count FROM " + rebateTable +
				" GROUP BY inviter_id) AS reb ON reb.inviter_id = u.id",
		).
		Where("COALESCE(acc.total_quota, 0) > 0 OR COALESCE(acc.quota, 0) > 0 OR COALESCE(inv.invited_count, 0) > 0")
}

func GetAdminReferralSummary() (*AdminReferralSummary, error) {
	userTable, err := referralTableName(&User{})
	if err != nil {
		return nil, err
	}
	accountTable, err := referralTableName(&ReferralRebateAccount{})
	if err != nil {
		return nil, err
	}
	rebateTable, err := referralTableName(&ReferralRebate{})
	if err != nil {
		return nil, err
	}

	result := &AdminReferralSummary{
		Rate:                ReferralRebateRate(),
		ComplianceConfirmed: operation_setting.IsPaymentComplianceConfirmed(),
	}
	var totals struct {
		TotalQuota     int64
		AvailableQuota int64
	}
	if err := DB.Model(&ReferralRebateAccount{}).
		Select("COALESCE(SUM(total_quota), 0) AS total_quota, COALESCE(SUM(quota), 0) AS available_quota").
		Scan(&totals).Error; err != nil {
		return nil, err
	}
	result.TotalQuota = totals.TotalQuota
	result.AvailableQuota = totals.AvailableQuota
	result.TransferredQuota = max(int64(0), totals.TotalQuota-totals.AvailableQuota)

	if err := DB.Model(&User{}).Where("inviter_id > 0 AND inviter_id <> id").Count(&result.InvitedCount).Error; err != nil {
		return nil, err
	}
	if err := DB.Model(&ReferralRebate{}).Count(&result.RebateCount).Error; err != nil {
		return nil, err
	}
	if err := referralInviterBaseQuery(userTable, accountTable, rebateTable).Count(&result.InviterCount).Error; err != nil {
		return nil, err
	}
	return result, nil
}

func GetAdminReferralInviters(keyword string, offset, limit int) ([]AdminReferralInviter, int64, error) {
	userTable, err := referralTableName(&User{})
	if err != nil {
		return nil, 0, err
	}
	accountTable, err := referralTableName(&ReferralRebateAccount{})
	if err != nil {
		return nil, 0, err
	}
	rebateTable, err := referralTableName(&ReferralRebate{})
	if err != nil {
		return nil, 0, err
	}

	query := referralInviterBaseQuery(userTable, accountTable, rebateTable)
	trimmed := strings.TrimSpace(keyword)
	if trimmed != "" {
		like := "%" + strings.ToLower(trimmed) + "%"
		if userID, convErr := strconv.Atoi(trimmed); convErr == nil && userID > 0 {
			query = query.Where("LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR u.id = ?", like, like, userID)
		} else {
			query = query.Where("LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ?", like, like)
		}
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []AdminReferralInviter{}, 0, nil
	}

	items := make([]AdminReferralInviter, 0)
	if err := query.Session(&gorm.Session{}).
		Select(
			"u.id AS user_id, u.username, u.email, " +
				"COALESCE(inv.invited_count, 0) AS invited_count, " +
				"COALESCE(reb.rebate_count, 0) AS rebate_count, " +
				"COALESCE(acc.quota, 0) AS available_quota, " +
				"COALESCE(acc.total_quota, 0) AS total_quota",
		).
		Order("COALESCE(acc.total_quota, 0) DESC, COALESCE(inv.invited_count, 0) DESC, u.id DESC").
		Offset(max(0, offset)).
		Limit(min(100, max(1, limit))).
		Scan(&items).Error; err != nil {
		return nil, 0, err
	}
	for i := range items {
		items[i].TransferredQuota = max(int64(0), items[i].TotalQuota-items[i].AvailableQuota)
	}
	return items, total, nil
}

func GetAdminReferralRecords(keyword, source string, offset, limit int) ([]AdminReferralRecord, int64, error) {
	userTable, err := referralTableName(&User{})
	if err != nil {
		return nil, 0, err
	}
	rebateTable, err := referralTableName(&ReferralRebate{})
	if err != nil {
		return nil, 0, err
	}

	query := DB.Table(rebateTable + " AS r").
		Joins("LEFT JOIN " + userTable + " AS inviter ON inviter.id = r.inviter_id").
		Joins("LEFT JOIN " + userTable + " AS invitee ON invitee.id = r.invitee_id")

	if source != "" {
		query = query.Where("r.source = ?", source)
	}
	trimmed := strings.TrimSpace(keyword)
	if trimmed != "" {
		like := "%" + strings.ToLower(trimmed) + "%"
		if userID, convErr := strconv.Atoi(trimmed); convErr == nil && userID > 0 {
			query = query.Where(
				"LOWER(inviter.username) LIKE ? OR LOWER(inviter.email) LIKE ? OR LOWER(invitee.username) LIKE ? OR LOWER(invitee.email) LIKE ? OR r.inviter_id = ? OR r.invitee_id = ?",
				like, like, like, like, userID, userID,
			)
		} else {
			query = query.Where(
				"LOWER(inviter.username) LIKE ? OR LOWER(inviter.email) LIKE ? OR LOWER(invitee.username) LIKE ? OR LOWER(invitee.email) LIKE ?",
				like, like, like, like,
			)
		}
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []AdminReferralRecord{}, 0, nil
	}

	items := make([]AdminReferralRecord, 0)
	if err := query.Session(&gorm.Session{}).
		Select(
			"r.id, r.source, r.top_up_id, r.redemption_id, r.operator_id, " +
				"r.inviter_id, COALESCE(inviter.username, '') AS inviter_username, " +
				"r.invitee_id, COALESCE(invitee.username, '') AS invitee_username, " +
				"r.credited_quota, r.rate, r.quota, r.created_at",
		).
		Order("r.id DESC").
		Offset(max(0, offset)).
		Limit(min(100, max(1, limit))).
		Scan(&items).Error; err != nil {
		return nil, 0, err
	}

	operatorIDs := make([]int, 0)
	for i := range items {
		if items[i].OperatorId > 0 && !slices.Contains(operatorIDs, items[i].OperatorId) {
			operatorIDs = append(operatorIDs, items[i].OperatorId)
		}
	}
	if len(operatorIDs) > 0 {
		var operators []User
		if err := DB.Unscoped().Model(&User{}).Select("id", "username").Where("id IN ?", operatorIDs).Find(&operators).Error; err != nil {
			return nil, 0, err
		}
		byID := make(map[int]string, len(operators))
		for _, op := range operators {
			byID[op.Id] = op.Username
		}
		for i := range items {
			if items[i].OperatorId > 0 {
				items[i].OperatorUsername = byID[items[i].OperatorId]
			}
		}
	}
	return items, total, nil
}
