package model

import (
	"errors"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/shopspring/decimal"

	"gorm.io/gorm"
)

type Redemption struct {
	Id           int            `json:"id"`
	UserId       int            `json:"user_id"`
	Key          string         `json:"key" gorm:"type:char(32);uniqueIndex"`
	Status       int            `json:"status" gorm:"default:1"`
	Name         string         `json:"name" gorm:"index"`
	Quota        int            `json:"quota" gorm:"default:100"`
	CreatedTime  int64          `json:"created_time" gorm:"bigint"`
	RedeemedTime int64          `json:"redeemed_time" gorm:"bigint"`
	Count        int            `json:"count" gorm:"-:all"` // only for api request
	UsedUserId   int            `json:"used_user_id"`
	DeletedAt    gorm.DeletedAt `gorm:"index"`
	ExpiredTime  int64          `json:"expired_time" gorm:"bigint"` // 过期时间，0 表示不过期
}

func GetAllRedemptions(startIdx int, num int) (redemptions []*Redemption, total int64, err error) {
	// 开始事务
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	// 获取总数
	err = tx.Model(&Redemption{}).Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// 获取分页数据
	err = tx.Order("id desc").Limit(num).Offset(startIdx).Find(&redemptions).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// 提交事务
	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return redemptions, total, nil
}

func SearchRedemptions(keyword string, status string, startIdx int, num int) (redemptions []*Redemption, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&Redemption{})

	if keyword != "" {
		if id, err := strconv.Atoi(keyword); err == nil {
			query = query.Where("id = ? OR name LIKE ?", id, keyword+"%")
		} else {
			query = query.Where("name LIKE ?", keyword+"%")
		}
	}

	if status != "" {
		now := common.GetTimestamp()
		switch status {
		case "expired":
			query = query.Where(
				"status = ? AND expired_time != 0 AND expired_time < ?",
				common.RedemptionCodeStatusEnabled,
				now,
			)
		case strconv.Itoa(common.RedemptionCodeStatusEnabled):
			query = query.Where(
				"status = ? AND (expired_time = 0 OR expired_time >= ?)",
				common.RedemptionCodeStatusEnabled,
				now,
			)
		case strconv.Itoa(common.RedemptionCodeStatusDisabled):
			query = query.Where("status = ?", common.RedemptionCodeStatusDisabled)
		case strconv.Itoa(common.RedemptionCodeStatusUsed):
			query = query.Where("status = ?", common.RedemptionCodeStatusUsed)
		}
	}

	// Get total count
	err = query.Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Get paginated data
	err = query.Order("id desc").Limit(num).Offset(startIdx).Find(&redemptions).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return redemptions, total, nil
}

func GetRedemptionById(id int) (*Redemption, error) {
	if id == 0 {
		return nil, common.NewMessage("ID is empty")
	}
	redemption := Redemption{Id: id}
	var err error = nil
	err = DB.First(&redemption, "id = ?", id).Error
	return &redemption, err
}

type RedeemResult struct {
	RedemptionId int    `json:"redemption_id"`
	BaseQuota    int    `json:"base_quota"`
	BonusQuota   int    `json:"bonus_quota"`
	TotalQuota   int    `json:"total_quota"`
	CampaignId   int    `json:"campaign_id,omitempty"`
	CampaignName string `json:"campaign_name,omitempty"`
}

func Redeem(key string, userId int) (quota int, err error) {
	result, err := RedeemWithDetail(key, userId)
	if err != nil {
		return 0, err
	}
	return result.TotalQuota, nil
}

func RedeemWithDetail(key string, userId int) (*RedeemResult, error) {
	if key == "" {
		return nil, errors.New("redemption code not provided")
	}
	if userId == 0 {
		return nil, errors.New("invalid user id")
	}
	redemption := &Redemption{}
	var result RedeemResult

	keyCol := "`key`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		keyCol = `"key"`
	}
	common.RandomSleep()
	err := DB.Transaction(func(tx *gorm.DB) error {
		now := common.GetTimestamp()
		err := lockForUpdate(tx).Where(keyCol+" = ?", key).First(redemption).Error
		if err != nil {
			return errors.New("invalid redemption code")
		}
		if redemption.Status != common.RedemptionCodeStatusEnabled {
			return errors.New("redemption code already used")
		}
		if redemption.ExpiredTime != 0 && redemption.ExpiredTime < now {
			return errors.New("redemption code expired")
		}
		// Compare-and-swap on status: only the transaction that flips
		// enabled -> used may credit quota, so a concurrent redeem of the
		// same code loses here even without a row lock (e.g. on SQLite).
		updateResult := tx.Model(&Redemption{}).
			Where("id = ? AND status = ?", redemption.Id, common.RedemptionCodeStatusEnabled).
			Updates(map[string]any{
				"redeemed_time": now,
				"status":        common.RedemptionCodeStatusUsed,
				"used_user_id":  userId,
			})
		if updateResult.Error != nil {
			return updateResult.Error
		}
		if updateResult.RowsAffected == 0 {
			return errors.New("redemption code already used")
		}

		campaign, err := findActiveTopUpCampaignForUpdate(tx, now)
		if err != nil {
			return err
		}
		var matchedRule *TopUpCampaignRule
		var bonusQuota int
		if campaign != nil {
			matchedRule, bonusQuota, err = MatchTopUpCampaignRule(campaign.Rules, redemption.Quota)
			if err != nil {
				return err
			}
		}

		totalQuota := redemption.Quota
		if bonusQuota > 0 {
			totalQuota, err = common.WalletQuotaFromDecimalStrict(
				decimal.NewFromInt(int64(redemption.Quota)).Add(decimal.NewFromInt(int64(bonusQuota))),
			)
			if err != nil {
				return ErrWalletQuotaLimitExceeded
			}
		}

		if err := creditTopUpQuota(tx, userId, totalQuota, nil); err != nil {
			return err
		}

		result = RedeemResult{
			RedemptionId: redemption.Id,
			BaseQuota:    redemption.Quota,
			BonusQuota:   bonusQuota,
			TotalQuota:   totalQuota,
		}

		if campaign != nil && matchedRule != nil && bonusQuota > 0 {
			result.CampaignId = campaign.Id
			result.CampaignName = campaign.Name

			record := &TopUpCampaignRecord{
				CampaignId:   campaign.Id,
				CampaignName: campaign.Name,
				UserId:       userId,
				RedemptionId: redemption.Id,
				BaseQuota:    redemption.Quota,
				BonusQuota:   bonusQuota,
				RuleMatch:    matchedRule.MatchType,
				BonusType:    matchedRule.BonusType,
				BonusPercent: matchedRule.BonusPercent,
			}
			if err := tx.Create(record).Error; err != nil {
				return err
			}
			if err := tx.Model(&TopUpCampaign{}).
				Where("id = ?", campaign.Id).
				Updates(map[string]any{
					"total_redemptions": gorm.Expr("total_redemptions + 1"),
					"total_base_quota":  gorm.Expr("total_base_quota + ?", redemption.Quota),
					"total_bonus_quota": gorm.Expr("total_bonus_quota + ?", bonusQuota),
				}).Error; err != nil {
				return err
			}
			if !campaign.ExcludeReferralRebate {
				_, err = creditReferralRebate(tx, &ReferralRebate{
					RedemptionId:  &redemption.Id,
					Source:        "redemption",
					InviteeId:     userId,
					CreditedQuota: redemption.Quota,
				})
				return err
			}
			return nil
		}

		_, err = creditReferralRebate(tx, &ReferralRebate{
			RedemptionId:  &redemption.Id,
			Source:        "redemption",
			InviteeId:     userId,
			CreditedQuota: redemption.Quota,
		})
		return err
	})
	if err != nil {
		common.SysError(common.LogText("redemption failed: %s", err.Error()))
		return nil, ErrRedeemFailed
	}
	syncCreditUserQuotaCache(userId, result.TotalQuota, common.LogText("redemption"))
	if result.BonusQuota > 0 {
		RecordLog(userId, LogTypeTopup, common.NewMessage(
			"Topped up {{quota}} with a redemption code (code ID {{id}}), plus {{bonus}} bonus from campaign {{campaign}}",
			map[string]any{
				"quota":    logger.FormatQuota(result.BaseQuota),
				"id":       redemption.Id,
				"bonus":    logger.FormatQuota(result.BonusQuota),
				"campaign": result.CampaignName,
			},
		))
	} else {
		RecordLog(userId, LogTypeTopup, common.NewMessage("Topped up {{quota}} with a redemption code, code ID {{id}}", map[string]any{"quota": logger.FormatQuota(result.BaseQuota), "id": redemption.Id}))
	}
	return &result, nil
}

func (redemption *Redemption) Insert() error {
	if redemption.Quota <= 0 {
		return errors.New("redemption quota must be positive")
	}
	if err := common.ValidateWalletQuota(redemption.Quota); err != nil {
		return err
	}
	var err error
	err = DB.Create(redemption).Error
	return err
}

func (redemption *Redemption) SelectUpdate() error {
	// This can update zero values
	return DB.Model(redemption).Select("redeemed_time", "status").Updates(redemption).Error
}

// Update Make sure your token's fields is completed, because this will update non-zero values
func (redemption *Redemption) Update() error {
	if redemption.Quota <= 0 {
		return errors.New("redemption quota must be positive")
	}
	if err := common.ValidateWalletQuota(redemption.Quota); err != nil {
		return err
	}
	var err error
	err = DB.Model(redemption).Select("name", "status", "quota", "redeemed_time", "expired_time").Updates(redemption).Error
	return err
}

func (redemption *Redemption) Delete() error {
	var err error
	err = DB.Delete(redemption).Error
	return err
}

func DeleteRedemptionById(id int) (err error) {
	if id == 0 {
		return common.NewMessage("ID is empty")
	}
	redemption := Redemption{Id: id}
	err = DB.Where(redemption).First(&redemption).Error
	if err != nil {
		return err
	}
	return redemption.Delete()
}

func DeleteInvalidRedemptions() (int64, error) {
	now := common.GetTimestamp()
	result := DB.Where("status IN ? OR (status = ? AND expired_time != 0 AND expired_time < ?)", []int{common.RedemptionCodeStatusUsed, common.RedemptionCodeStatusDisabled}, common.RedemptionCodeStatusEnabled, now).Delete(&Redemption{})
	return result.RowsAffected, result.Error
}

// BatchDeleteRedemptions soft-deletes the selected codes in one statement.
func BatchDeleteRedemptions(ids []int) (int64, error) {
	if len(ids) == 0 || len(ids) > 1000 {
		return 0, errors.New("select between 1 and 1000 redemption codes")
	}
	for _, id := range ids {
		if id <= 0 {
			return 0, errors.New("redemption IDs must be positive")
		}
	}
	result := DB.Where("id IN ?", ids).Delete(&Redemption{})
	return result.RowsAffected, result.Error
}
