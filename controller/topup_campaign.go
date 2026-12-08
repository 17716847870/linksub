package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

type topUpCampaignRequest struct {
	Name                  string                    `json:"name"`
	Description           string                    `json:"description"`
	RuleText              string                    `json:"rule_text"`
	Status                *int                      `json:"status,omitempty"`
	StartTime             int64                     `json:"start_time"`
	EndTime               int64                     `json:"end_time"`
	ShowBanner            *bool                     `json:"show_banner,omitempty"`
	BannerStartTime       int64                     `json:"banner_start_time"`
	ExcludeReferralRebate *bool                     `json:"exclude_referral_rebate,omitempty"`
	Rules                 []model.TopUpCampaignRule `json:"rules"`
}

func GetTopUpCampaignBanner(c *gin.Context) {
	banner, err := model.GetBannerTopUpCampaign(common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, banner)
}

func AdminListTopUpCampaigns(c *gin.Context) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 || page.PageSize < 1 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	status := strings.TrimSpace(c.Query("status"))
	if !model.IsValidTopUpCampaignFilterStatus(status) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	items, total, err := model.ListTopUpCampaigns(keyword, status, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":     items,
		"total":     total,
		"page":      page.Page,
		"page_size": page.PageSize,
	})
}

func AdminGetTopUpCampaign(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	campaign, err := model.GetTopUpCampaignById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, campaign)
}

func AdminCreateTopUpCampaign(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	var req topUpCampaignRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	status := model.TopUpCampaignStatusEnabled
	if req.Status != nil {
		status = *req.Status
	}
	excludeRebate := true
	if req.ExcludeReferralRebate != nil {
		excludeRebate = *req.ExcludeReferralRebate
	}
	showBanner := true
	if req.ShowBanner != nil {
		showBanner = *req.ShowBanner
	}
	campaign := &model.TopUpCampaign{
		Name:                  req.Name,
		Description:           req.Description,
		RuleText:              req.RuleText,
		Status:                status,
		StartTime:             req.StartTime,
		EndTime:               req.EndTime,
		ShowBanner:            showBanner,
		BannerStartTime:       req.BannerStartTime,
		ExcludeReferralRebate: excludeRebate,
		Rules:                 req.Rules,
		CreatedBy:             c.GetInt("id"),
	}
	if err := model.CreateTopUpCampaign(campaign); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "topup_campaign.create", map[string]any{
		"id":                      campaign.Id,
		"name":                    campaign.Name,
		"status":                  campaign.Status,
		"exclude_referral_rebate": campaign.ExcludeReferralRebate,
	})
	common.ApiSuccess(c, campaign)
}

func AdminUpdateTopUpCampaign(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var req topUpCampaignRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	status := model.TopUpCampaignStatusEnabled
	if req.Status != nil {
		status = *req.Status
	}
	excludeRebate := true
	if req.ExcludeReferralRebate != nil {
		excludeRebate = *req.ExcludeReferralRebate
	}
	showBanner := true
	if req.ShowBanner != nil {
		showBanner = *req.ShowBanner
	}
	updated, err := model.UpdateTopUpCampaign(id, &model.TopUpCampaign{
		Name:                  req.Name,
		Description:           req.Description,
		RuleText:              req.RuleText,
		Status:                status,
		StartTime:             req.StartTime,
		EndTime:               req.EndTime,
		ShowBanner:            showBanner,
		BannerStartTime:       req.BannerStartTime,
		ExcludeReferralRebate: excludeRebate,
		Rules:                 req.Rules,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "topup_campaign.update", map[string]any{
		"id":                      updated.Id,
		"name":                    updated.Name,
		"status":                  updated.Status,
		"exclude_referral_rebate": updated.ExcludeReferralRebate,
	})
	common.ApiSuccess(c, updated)
}

func AdminUpdateTopUpCampaignStatus(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var req struct {
		Status int `json:"status"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if req.Status == model.TopUpCampaignStatusEnabled && !requirePaymentCompliance(c) {
		return
	}
	updated, err := model.UpdateTopUpCampaignStatus(id, req.Status)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "topup_campaign.status_update", map[string]any{
		"id":     updated.Id,
		"name":   updated.Name,
		"status": updated.Status,
	})
	common.ApiSuccess(c, updated)
}

func AdminDeleteTopUpCampaign(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	deleted, err := model.DeleteTopUpCampaign(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "topup_campaign.delete", map[string]any{
		"id":   deleted.Id,
		"name": deleted.Name,
	})
	common.ApiSuccess(c, nil)
}

func AdminListTopUpCampaignRecords(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 || page.PageSize < 1 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	items, total, err := model.ListTopUpCampaignRecords(id, keyword, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":     items,
		"total":     total,
		"page":      page.Page,
		"page_size": page.PageSize,
	})
}
