package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	maxCardShopNameRunes            = 32
	maxCardShopTokenBytes           = 4096
	maxCardShopCookieBytes          = 16384
	maxCardShopCurlBytes            = 32768
	maxCardShopSyncBodyBytes        = 32768
	maxRestockRedemptionCount       = 100
	cardShopSyncVerifyTimeout       = 10 * time.Second
	cardShopPreparedBatchTTLSeconds = 600
)

// cardShopHTTPClient is nil in production (uses service default timeout client)
// and may be overridden in tests.
var cardShopHTTPClient *http.Client

type saveCardShopRequest struct {
	Name          string `json:"name"`
	Type          string `json:"type"`
	BaseURL       string `json:"base_url"`
	MerchantToken string `json:"merchant_token"`
	Cookie        string `json:"cookie"`
	CurlCommand   string `json:"curl_command"`
}

type syncCardShopSessionRequest struct {
	SyncSecret    string `json:"sync_secret"`
	MerchantToken string `json:"merchant_token"`
	Cookie        string `json:"cookie"`
	Origin        string `json:"origin"`
}

type restockCardShopRequest struct {
	GoodsID   int64  `json:"goods_id"`
	GoodsName string `json:"goods_name"`
	Quota     int    `json:"quota"`
	Count     int    `json:"count"`
}

type finalizeCardShopRestockRequest struct {
	BatchToken      string `json:"batch_token"`
	Status          string `json:"status"`
	UpstreamMessage string `json:"upstream_message"`
}

type cardShopPreparedBatch struct {
	ShopID         int    `json:"shop_id"`
	UserID         int    `json:"user_id"`
	GoodsID        int64  `json:"goods_id"`
	RedemptionName string `json:"name"`
	Quota          int    `json:"quota"`
	IDs            []int  `json:"ids"`
	ExpiresAt      int64  `json:"exp"`
}

func buildRestockRedemptionName(shopName string, goodsName string) string {
	combined := strings.TrimSpace(shopName) + strings.TrimSpace(goodsName)
	if combined == "" {
		return "卡网补货"
	}
	runes := []rune(combined)
	if len(runes) > 64 {
		return string(runes[:64])
	}
	return combined
}

func resolveCardShopCredentialsInput(req saveCardShopRequest) (baseURL string, token string, cookie string, err error) {
	baseURL = strings.TrimSpace(req.BaseURL)
	token = strings.TrimSpace(req.MerchantToken)
	cookie = strings.TrimSpace(req.Cookie)

	if strings.TrimSpace(req.CurlCommand) != "" {
		if len(req.CurlCommand) > maxCardShopCurlBytes {
			return "", "", "", common.NewMessage("cURL command is too long")
		}
		parsed := service.ParseCurlCredentials(req.CurlCommand)
		if baseURL == "" && parsed.BaseURL != "" {
			baseURL = parsed.BaseURL
		}
		if token == "" && parsed.MerchantToken != "" {
			token = parsed.MerchantToken
		}
		if cookie == "" && parsed.Cookie != "" {
			cookie = parsed.Cookie
		}
	}
	if token == "" && cookie != "" {
		token = service.ExtractTokenFromCookie(cookie)
	}
	if len(token) > maxCardShopTokenBytes {
		return "", "", "", common.NewMessage("Merchant token is too long")
	}
	if len(cookie) > maxCardShopCookieBytes {
		return "", "", "", common.NewMessage("Cookie is too long")
	}
	return baseURL, token, cookie, nil
}

func ListCardShops(c *gin.Context) {
	shops, err := model.ListCardShops()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	views := make([]model.CardShopView, 0, len(shops))
	for _, shop := range shops {
		views = append(views, shop.ToView())
	}
	common.ApiSuccess(c, views)
}

func CreateCardShop(c *gin.Context) {
	var req saveCardShopRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	shopType := strings.TrimSpace(strings.ToLower(req.Type))
	if shopType == "" {
		shopType = model.CardShopTypeYunmao
	}
	if _, err := service.GetCardShopProvider(shopType, cardShopHTTPClient); err != nil {
		common.ApiError(c, err)
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		if shopType == model.CardShopTypeLiandong {
			name = "链动卡网"
		} else {
			name = "云猫卡网"
		}
	}
	if utf8.RuneCountInString(name) > maxCardShopNameRunes {
		common.ApiErrorT(c, "Card shop name is too long")
		return
	}

	rawBaseURL, token, cookie, err := resolveCardShopCredentialsInput(req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	baseURL, err := service.NormalizeCardShopBaseURL(rawBaseURL, shopType)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	syncSecret, err := model.GenerateCardShopSyncSecret()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	shop := &model.CardShop{
		Name:    name,
		Type:    shopType,
		BaseURL: baseURL,
	}
	if err := shop.SetSyncSecret(syncSecret); err != nil {
		common.ApiError(c, err)
		return
	}
	if token != "" || cookie != "" {
		if err := shop.SetCredentials(token, cookie); err != nil {
			common.ApiError(c, err)
			return
		}
		shop.SessionUpdatedTime = common.GetTimestamp()
	}

	if err := shop.Insert(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "redemption.card_shop.create", map[string]any{
		"shop_id":  shop.Id,
		"name":     shop.Name,
		"type":     shop.Type,
		"base_url": shop.BaseURL,
	})
	common.ApiSuccess(c, gin.H{
		"shop":        shop.ToView(),
		"sync_secret": syncSecret,
	})
}

func UpdateCardShop(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	shop, err := model.GetCardShopById(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorT(c, "Card shop not found")
			return
		}
		common.ApiError(c, err)
		return
	}

	var req saveCardShopRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	if req.Name != "" {
		name := strings.TrimSpace(req.Name)
		if utf8.RuneCountInString(name) == 0 || utf8.RuneCountInString(name) > maxCardShopNameRunes {
			common.ApiErrorT(c, "Card shop name is too long")
			return
		}
		shop.Name = name
	}
	if req.Type != "" {
		shopType := strings.TrimSpace(strings.ToLower(req.Type))
		if _, err := service.GetCardShopProvider(shopType, cardShopHTTPClient); err != nil {
			common.ApiError(c, err)
			return
		}
		shop.Type = shopType
	}

	rawBaseURL, token, cookie, err := resolveCardShopCredentialsInput(req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if rawBaseURL != "" {
		baseURL, err := service.NormalizeCardShopBaseURL(rawBaseURL, shop.Type)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		shop.BaseURL = baseURL
	}

	if token != "" || cookie != "" {
		existingToken, existingCookie, err := shop.GetCredentials()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		nextToken := token
		if nextToken == "" {
			nextToken = existingToken
		}
		nextCookie := cookie
		if nextCookie == "" && strings.TrimSpace(req.CurlCommand) == "" && req.Cookie == "" {
			nextCookie = existingCookie
		}
		if err := shop.SetCredentials(nextToken, nextCookie); err != nil {
			common.ApiError(c, err)
			return
		}
		shop.SessionUpdatedTime = common.GetTimestamp()
	}

	if err := shop.Update(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "redemption.card_shop.update", map[string]any{
		"shop_id":             shop.Id,
		"name":                shop.Name,
		"type":                shop.Type,
		"base_url":            shop.BaseURL,
		"credentials_updated": token != "" || cookie != "",
	})
	common.ApiSuccess(c, shop.ToView())
}

func DeleteCardShop(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	if err := model.DeleteCardShopById(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "redemption.card_shop.delete", map[string]any{
		"shop_id": id,
	})
	common.ApiSuccess(c, nil)
}

func GetCardShopSyncConfig(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	shop, err := model.GetCardShopById(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorT(c, "Card shop not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	secret, err := shop.GetSyncSecret()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if secret == "" {
		secret, err = model.GenerateCardShopSyncSecret()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if err := shop.SetSyncSecret(secret); err != nil {
			common.ApiError(c, err)
			return
		}
		if err := shop.Update(); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	common.ApiSuccess(c, gin.H{
		"shop_id":     shop.Id,
		"shop_name":   shop.Name,
		"shop_type":   shop.Type,
		"base_url":    shop.BaseURL,
		"sync_secret": secret,
	})
}

func RotateCardShopSyncSecret(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	shop, err := model.GetCardShopById(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorT(c, "Card shop not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	secret, err := model.GenerateCardShopSyncSecret()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := shop.SetSyncSecret(secret); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := shop.Update(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "redemption.card_shop.rotate_sync_secret", map[string]any{
		"shop_id": shop.Id,
	})
	common.ApiSuccess(c, gin.H{
		"shop_id":     shop.Id,
		"sync_secret": secret,
	})
}

// SyncCardShopSession receives a login session pushed from the admin's browser
// bookmarklet on the card shop page. It authenticates using the shop's
// per-shop 256-bit CSPRNG sync_secret compared in constant time.
func SyncCardShopSession(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{
			"success": false,
			"message": "Invalid sync credentials",
		})
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, maxCardShopSyncBodyBytes+1))
	if err != nil || len(rawBody) == 0 || len(rawBody) > maxCardShopSyncBodyBytes {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "Invalid sync payload",
		})
		return
	}

	var req syncCardShopSessionRequest
	if err := common.Unmarshal(rawBody, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "Invalid sync JSON payload",
		})
		return
	}

	shop, err := model.GetCardShopById(id)
	if err != nil || !shop.VerifySyncSecret(req.SyncSecret) {
		c.JSON(http.StatusUnauthorized, gin.H{
			"success": false,
			"message": "Invalid sync credentials",
		})
		return
	}

	if originStr := strings.TrimSpace(req.Origin); originStr != "" {
		originURL, originErr := url.Parse(originStr)
		shopURL, shopErr := url.Parse(shop.BaseURL)
		if originErr != nil || shopErr != nil || !strings.EqualFold(originURL.Host, shopURL.Host) {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"message": fmt.Sprintf("当前页面域名与卡网配置（%s）不一致，请在对应卡网商家后台点击该书签", shop.BaseURL),
			})
			return
		}
	}

	token := strings.TrimSpace(req.MerchantToken)
	cookie := strings.TrimSpace(req.Cookie)
	if token == "" && cookie != "" {
		token = service.ExtractTokenFromCookie(cookie)
	}
	if token == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "未检测到登录 Token，请先登录卡网商家后台后再同步",
		})
		return
	}
	if len(token) > maxCardShopTokenBytes || len(cookie) > maxCardShopCookieBytes {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "同步凭证长度超出限制",
		})
		return
	}

	if err := shop.SetCredentials(token, cookie); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": "Failed to store synced session",
		})
		return
	}
	shop.SessionUpdatedTime = common.GetTimestamp()
	if err := shop.Update(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": "Failed to save synced session",
		})
		return
	}

	// Best-effort live check so the bookmarklet immediately confirms whether
	// Token/JS-cookie alone works or if WAF HttpOnly cookies require cURL fallback.
	verified := false
	productCount := 0
	verifyMsg := fmt.Sprintf("%s 登录态已同步", shop.Name)
	if provider, pErr := service.GetCardShopProvider(shop.Type, cardShopHTTPClient); pErr == nil {
		verifyCtx, cancel := context.WithTimeout(c.Request.Context(), cardShopSyncVerifyTimeout)
		products, listErr := provider.ListProducts(verifyCtx, shop.BaseURL, token, cookie)
		cancel()
		if listErr == nil {
			verified = true
			productCount = len(products)
			verifyMsg = fmt.Sprintf("%s 登录态同步成功，已读取到 %d 个商品", shop.Name, productCount)
		} else {
			verifyMsg = fmt.Sprintf("%s Token 已同步，但接口校验失败（可能需完整 Cookie，建议回 new-api 用「粘贴 cURL」兜底）：%s", shop.Name, listErr.Error())
		}
	}

	common.SysLog(common.LogText("card shop session synced: shop_id=%d, verified=%v, products=%d", shop.Id, verified, productCount))
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": verifyMsg,
		"data": gin.H{
			"shop_id":       shop.Id,
			"shop_name":     shop.Name,
			"verified":      verified,
			"product_count": productCount,
		},
	})
}

func ListCardShopProducts(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	shop, err := model.GetCardShopById(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorT(c, "Card shop not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	token, cookie, err := shop.GetCredentials()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	provider, err := service.GetCardShopProvider(shop.Type, cardShopHTTPClient)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	products, err := provider.ListProducts(c.Request.Context(), shop.BaseURL, token, cookie)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success":         false,
			"message":         err.Error(),
			"session_expired": errors.Is(err, service.ErrCardShopSessionExpired),
		})
		return
	}
	common.ApiSuccess(c, gin.H{
		"shop":     shop.ToView(),
		"products": products,
	})
}

func validateRestockCardShopRequest(req restockCardShopRequest) error {
	if req.GoodsID <= 0 || strings.TrimSpace(req.GoodsName) == "" {
		return common.NewMessage("Please select a product to restock")
	}
	if req.Count <= 0 {
		return common.NewMessage("Redemption code count must be greater than 0")
	}
	if req.Count > maxRestockRedemptionCount {
		return common.NewMessage("Maximum 100 redemption codes can be generated at once")
	}
	if req.Quota <= 0 {
		return common.NewMessage("Redemption quota must be positive")
	}
	return common.ValidateWalletQuota(req.Quota)
}

func mintCardShopRestockRedemptions(shop *model.CardShop, userID int, req restockCardShopRequest) (string, []string, []int, error) {
	redemptionName := buildRestockRedemptionName(shop.Name, req.GoodsName)
	createdAt := common.GetTimestamp()
	keys := make([]string, 0, req.Count)
	insertedIDs := make([]int, 0, req.Count)

	for range req.Count {
		key := common.GetUUID()
		entry := model.Redemption{
			UserId:      userID,
			Name:        redemptionName,
			Key:         key,
			Status:      common.RedemptionCodeStatusEnabled,
			CreatedTime: createdAt,
			Quota:       req.Quota,
			ExpiredTime: 0, // Always infinite (never expires)
		}
		if err := entry.Insert(); err != nil {
			_ = model.HardDeleteRedemptionsByIds(insertedIDs)
			return "", nil, nil, err
		}
		keys = append(keys, key)
		insertedIDs = append(insertedIDs, entry.Id)
	}
	return redemptionName, keys, insertedIDs, nil
}

func RestockCardShop(c *gin.Context) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		common.ApiErrorT(c, "Payment, redemption, subscription, and invitation reward features are disabled. The administrator must confirm compliance terms before enabling them.")
		return
	}

	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	shop, err := model.GetCardShopById(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorT(c, "Card shop not found")
			return
		}
		common.ApiError(c, err)
		return
	}

	var req restockCardShopRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := validateRestockCardShopRequest(req); err != nil {
		common.ApiError(c, err)
		return
	}

	token, cookie, err := shop.GetCredentials()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if token == "" && cookie == "" {
		c.JSON(http.StatusOK, gin.H{
			"success":         false,
			"message":         "Card shop login session is not configured",
			"session_expired": true,
		})
		return
	}

	provider, err := service.GetCardShopProvider(shop.Type, cardShopHTTPClient)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	redemptionName, keys, insertedIDs, err := mintCardShopRestockRedemptions(shop, c.GetInt("id"), req)
	if err != nil {
		common.SysError(common.LogText("failed to insert redemption for card shop restock: %s", err.Error()))
		common.ApiErrorT(c, "Failed to create redemption code, please try again later")
		return
	}

	pushResult, pushErr := provider.AddCards(c.Request.Context(), shop.BaseURL, token, cookie, req.GoodsID, keys)
	if pushErr != nil {
		ambiguous := pushResult != nil && pushResult.Ambiguous
		if !ambiguous {
			// Upstream cleanly rejected the request before adding cards; clean up freshly created codes.
			if delErr := model.HardDeleteRedemptionsByIds(insertedIDs); delErr != nil {
				common.SysError(common.LogText("failed to roll back redemptions after card shop rejection: %s", delErr.Error()))
			}
			c.JSON(http.StatusOK, gin.H{
				"success":         false,
				"message":         pushErr.Error(),
				"session_expired": errors.Is(pushErr, service.ErrCardShopSessionExpired),
			})
			return
		}
		// Ambiguous network/5xx error: keep codes in DB and return them so nothing is lost.
		recordManageAudit(c, "redemption.card_shop.restock_ambiguous", map[string]any{
			"shop_id":  shop.Id,
			"goods_id": req.GoodsID,
			"name":     redemptionName,
			"count":    req.Count,
			"quota":    logger.FormatQuota(req.Quota),
		})
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": pushErr.Error(),
			"data": gin.H{
				"name":      redemptionName,
				"count":     len(keys),
				"quota":     req.Quota,
				"codes":     keys,
				"ambiguous": true,
			},
		})
		return
	}

	recordManageAudit(c, "redemption.card_shop.restock", map[string]any{
		"shop_id":  shop.Id,
		"goods_id": req.GoodsID,
		"name":     redemptionName,
		"count":    req.Count,
		"quota":    logger.FormatQuota(req.Quota),
	})

	common.ApiSuccess(c, gin.H{
		"name":             redemptionName,
		"count":            len(keys),
		"quota":            req.Quota,
		"codes":            keys,
		"upstream_message": pushResult.Message,
	})
}

// PrepareCardShopRestock generates infinite-validity redemption codes on the
// server and returns an authenticated batch token so the admin's local browser
// extension can push the codes over the admin's local network and then call
// FinalizeCardShopRestock to audit or cleanly roll back unused codes.
func PrepareCardShopRestock(c *gin.Context) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		common.ApiErrorT(c, "Payment, redemption, subscription, and invitation reward features are disabled. The administrator must confirm compliance terms before enabling them.")
		return
	}

	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}
	shop, err := model.GetCardShopById(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorT(c, "Card shop not found")
			return
		}
		common.ApiError(c, err)
		return
	}

	var req restockCardShopRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := validateRestockCardShopRequest(req); err != nil {
		common.ApiError(c, err)
		return
	}

	userID := c.GetInt("id")
	redemptionName, keys, insertedIDs, err := mintCardShopRestockRedemptions(shop, userID, req)
	if err != nil {
		common.SysError(common.LogText("failed to insert redemption for browser-extension card shop restock: %s", err.Error()))
		common.ApiErrorT(c, "Failed to create redemption code, please try again later")
		return
	}

	batchPayload, err := common.Marshal(cardShopPreparedBatch{
		ShopID:         shop.Id,
		UserID:         userID,
		GoodsID:        req.GoodsID,
		RedemptionName: redemptionName,
		Quota:          req.Quota,
		IDs:            insertedIDs,
		ExpiresAt:      common.GetTimestamp() + cardShopPreparedBatchTTLSeconds,
	})
	if err != nil {
		_ = model.HardDeleteRedemptionsByIds(insertedIDs)
		common.ApiError(c, err)
		return
	}
	batchToken, err := common.EncryptSecret(string(batchPayload))
	if err != nil {
		_ = model.HardDeleteRedemptionsByIds(insertedIDs)
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"name":        redemptionName,
		"count":       len(keys),
		"quota":       req.Quota,
		"codes":       keys,
		"batch_token": batchToken,
	})
}

func FinalizeCardShopRestock(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid card shop ID")
		return
	}

	var req finalizeCardShopRestockRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if strings.TrimSpace(req.BatchToken) == "" {
		common.ApiErrorT(c, "Invalid restock batch token")
		return
	}

	decrypted, err := common.DecryptSecret(strings.TrimSpace(req.BatchToken))
	if err != nil {
		common.ApiErrorT(c, "Invalid restock batch token")
		return
	}
	var batch cardShopPreparedBatch
	if err := common.UnmarshalJsonStr(decrypted, &batch); err != nil {
		common.ApiErrorT(c, "Invalid restock batch token")
		return
	}
	if batch.ShopID != id || batch.UserID != c.GetInt("id") || len(batch.IDs) == 0 {
		common.ApiErrorT(c, "Invalid restock batch token")
		return
	}
	if common.GetTimestamp() > batch.ExpiresAt {
		common.ApiErrorT(c, "Restock batch token has expired")
		return
	}

	switch strings.TrimSpace(req.Status) {
	case "succeeded":
		recordManageAudit(c, "redemption.card_shop.restock", map[string]any{
			"shop_id":  batch.ShopID,
			"goods_id": batch.GoodsID,
			"name":     batch.RedemptionName,
			"count":    len(batch.IDs),
			"quota":    logger.FormatQuota(batch.Quota),
			"mode":     "browser_extension",
		})
		common.ApiSuccess(c, gin.H{"status": "succeeded"})
	case "ambiguous":
		recordManageAudit(c, "redemption.card_shop.restock_ambiguous", map[string]any{
			"shop_id":  batch.ShopID,
			"goods_id": batch.GoodsID,
			"name":     batch.RedemptionName,
			"count":    len(batch.IDs),
			"quota":    logger.FormatQuota(batch.Quota),
			"mode":     "browser_extension",
		})
		common.ApiSuccess(c, gin.H{"status": "ambiguous"})
	case "rollback":
		unusedIDs := make([]int, 0, len(batch.IDs))
		for _, rid := range batch.IDs {
			r, getErr := model.GetRedemptionById(rid)
			if getErr != nil || r == nil {
				continue
			}
			if r.Status == common.RedemptionCodeStatusEnabled {
				unusedIDs = append(unusedIDs, rid)
			}
		}
		if err := model.HardDeleteRedemptionsByIds(unusedIDs); err != nil {
			common.SysError(common.LogText("failed to roll back redemptions after browser-extension rejection: %s", err.Error()))
			common.ApiError(c, err)
			return
		}
		recordManageAudit(c, "redemption.card_shop.restock_rolled_back", map[string]any{
			"shop_id":           batch.ShopID,
			"goods_id":          batch.GoodsID,
			"name":              batch.RedemptionName,
			"rolled_back_count": len(unusedIDs),
			"quota":             logger.FormatQuota(batch.Quota),
			"mode":              "browser_extension",
		})
		common.ApiSuccess(c, gin.H{
			"status":      "rollback",
			"rolled_back": len(unusedIDs),
		})
	default:
		common.ApiErrorT(c, "Invalid restock status")
	}
}
