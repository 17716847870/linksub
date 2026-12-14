package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func setupCardShopTestDB(t *testing.T) {
	t.Helper()
	confirmPaymentComplianceForTest(t)
	originalDB := model.DB
	originalLogDB := model.LOG_DB
	originalRedis := common.RedisEnabled
	originalClient := cardShopHTTPClient

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Discard})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.CardShop{}, &model.Redemption{}, &model.User{}, &model.Log{}))

	model.DB = db
	model.LOG_DB = db
	common.RedisEnabled = false
	t.Cleanup(func() {
		model.DB = originalDB
		model.LOG_DB = originalLogDB
		common.RedisEnabled = originalRedis
		cardShopHTTPClient = originalClient
	})
}

func TestParseCurlCredentialsExtractsYunmaoFields(t *testing.T) {
	rawCurl := `curl --url 'https://catfk.com/merchantApi/GoodsCardStorage/add' \
  -H 'Content-Type: application/json' \
  -b 'https_waf_cookie=waf-123; merchant-token=tok-abc-999; PHPSESSID=sess-1' \
  -H 'Merchant-Token: tok-abc-999' \
  --data-raw '{"goods_id":61522}'`

	parsed := service.ParseCurlCredentials(rawCurl)
	assert.Equal(t, "https://catfk.com", parsed.BaseURL)
	assert.Equal(t, "tok-abc-999", parsed.MerchantToken)
	assert.Equal(t, "https_waf_cookie=waf-123; merchant-token=tok-abc-999; PHPSESSID=sess-1", parsed.Cookie)
}

func TestCardShopBookmarkletSyncAndRestockLifecycle(t *testing.T) {
	setupCardShopTestDB(t)
	gin.SetMode(gin.TestMode)

	var pushedGoodsID int64
	var pushedContent string
	var pushedToken string
	var pushedCookie string

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/merchantApi/Goods/list":
			if r.Header.Get("Merchant-Token") != "valid-token-123456" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"code": 1,
				"msg": "success",
				"data": {
					"total": 2,
					"list": [
						{"id": 61529, "name": "50元", "price": 50, "status": 1, "sell_count": 10, "extend": {"stock_count": 32}},
						{"id": 61526, "name": "10元", "price": 10, "status": 1, "sell_count": 50, "extend": {"stock_count": 46}}
					]
				}
			}`))
		case "/merchantApi/GoodsCardStorage/add":
			pushedToken = r.Header.Get("Merchant-Token")
			pushedCookie = r.Header.Get("Cookie")
			var req struct {
				GoodsID      int64  `json:"goods_id"`
				Content      string `json:"content"`
				First        int    `json:"first"`
				RemoveRepeat int    `json:"remove_repeat"`
			}
			require.NoError(t, common.DecodeJson(r.Body, &req))
			pushedGoodsID = req.GoodsID
			pushedContent = req.Content
			assert.Equal(t, 0, req.First)
			assert.Equal(t, 0, req.RemoveRepeat)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code": 1, "msg": "共 3 张卡密，成功添加 3 张卡密！", "data": null}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	cardShopHTTPClient = upstream.Client()

	// 1. Create shop via API (without initial credentials).
	createRec := httptest.NewRecorder()
	createCtx, _ := gin.CreateTestContext(createRec)
	createCtx.Set("id", 1)
	createBody, err := common.Marshal(map[string]any{
		"name":     "云猫卡网",
		"type":     model.CardShopTypeYunmao,
		"base_url": upstream.URL,
	})
	require.NoError(t, err)
	createCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/", bytes.NewReader(createBody))
	CreateCardShop(createCtx)
	require.Equal(t, http.StatusOK, createRec.Code)

	var createResp struct {
		Success bool `json:"success"`
		Data    struct {
			Shop       model.CardShopView `json:"shop"`
			SyncSecret string             `json:"sync_secret"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(createRec.Body.Bytes(), &createResp))
	require.True(t, createResp.Success)
	shopID := createResp.Data.Shop.Id
	syncSecret := createResp.Data.SyncSecret
	require.NotEmpty(t, syncSecret)

	// 2. Reject invalid sync_secret with 401.
	badSyncRec := httptest.NewRecorder()
	badSyncCtx, _ := gin.CreateTestContext(badSyncRec)
	badSyncCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	badSyncCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop_sync/"+strconv.Itoa(shopID), strings.NewReader(`{"sync_secret":"wrong","merchant_token":"valid-token-123456"}`))
	SyncCardShopSession(badSyncCtx)
	assert.Equal(t, http.StatusUnauthorized, badSyncRec.Code)

	// 3. Reject mismatched origin host so bookmarklet clicked on another site cannot overwrite credentials.
	badOriginRec := httptest.NewRecorder()
	badOriginCtx, _ := gin.CreateTestContext(badOriginRec)
	badOriginCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	badOriginBody, err := common.Marshal(map[string]any{
		"sync_secret":    syncSecret,
		"merchant_token": "valid-token-123456",
		"origin":         "https://evil.example.com",
	})
	require.NoError(t, err)
	badOriginCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop_sync/"+strconv.Itoa(shopID), bytes.NewReader(badOriginBody))
	SyncCardShopSession(badOriginCtx)
	assert.Equal(t, http.StatusBadRequest, badOriginRec.Code)

	// 4. Valid bookmarklet sync succeeds and verifies live product count.
	syncRec := httptest.NewRecorder()
	syncCtx, _ := gin.CreateTestContext(syncRec)
	syncCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	syncBody, err := common.Marshal(map[string]any{
		"sync_secret":    syncSecret,
		"merchant_token": "valid-token-123456",
		"cookie":         "https_waf_cookie=waf-ok; merchant-token=valid-token-123456",
		"origin":         upstream.URL,
	})
	require.NoError(t, err)
	syncCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop_sync/"+strconv.Itoa(shopID), bytes.NewReader(syncBody))
	syncCtx.Request.Header.Set("Content-Type", "text/plain")
	SyncCardShopSession(syncCtx)
	require.Equal(t, http.StatusOK, syncRec.Code)

	var syncResp struct {
		Success bool `json:"success"`
		Data    struct {
			Verified     bool `json:"verified"`
			ProductCount int  `json:"product_count"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(syncRec.Body.Bytes(), &syncResp))
	assert.True(t, syncResp.Success)
	assert.True(t, syncResp.Data.Verified)
	assert.Equal(t, 2, syncResp.Data.ProductCount)

	// 5. List products returns sorted items with live stock counts.
	listRec := httptest.NewRecorder()
	listCtx, _ := gin.CreateTestContext(listRec)
	listCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	listCtx.Request = httptest.NewRequest(http.MethodGet, "/api/card_shop/"+strconv.Itoa(shopID)+"/products", nil)
	ListCardShopProducts(listCtx)
	require.Equal(t, http.StatusOK, listRec.Code)

	var listResp struct {
		Success bool `json:"success"`
		Data    struct {
			Products []service.CardShopProduct `json:"products"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(listRec.Body.Bytes(), &listResp))
	require.True(t, listResp.Success)
	require.Len(t, listResp.Data.Products, 2)
	assert.Equal(t, "10元", listResp.Data.Products[0].Name)
	assert.Equal(t, 46, listResp.Data.Products[0].StockCount)
	assert.Equal(t, "50元", listResp.Data.Products[1].Name)

	// 6. Restock generates infinite-expiry redemptions named "云猫卡网10元" and pushes them to Yunmao.
	restockRec := httptest.NewRecorder()
	restockCtx, _ := gin.CreateTestContext(restockRec)
	restockCtx.Set("id", 7)
	restockCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	restockCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/"+strconv.Itoa(shopID)+"/restock", strings.NewReader(`{
		"goods_id": 61526,
		"goods_name": "10元",
		"quota": 5000000,
		"count": 3
	}`))
	RestockCardShop(restockCtx)
	require.Equal(t, http.StatusOK, restockRec.Code)

	var restockResp struct {
		Success bool `json:"success"`
		Data    struct {
			Name            string   `json:"name"`
			Count           int      `json:"count"`
			Quota           int      `json:"quota"`
			Codes           []string `json:"codes"`
			UpstreamMessage string   `json:"upstream_message"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(restockRec.Body.Bytes(), &restockResp))
	require.True(t, restockResp.Success)
	assert.Equal(t, "云猫卡网10元", restockResp.Data.Name)
	assert.Equal(t, 3, restockResp.Data.Count)
	assert.Len(t, restockResp.Data.Codes, 3)
	assert.Equal(t, int64(61526), pushedGoodsID)
	assert.Equal(t, "valid-token-123456", pushedToken)
	assert.Contains(t, pushedCookie, "https_waf_cookie=waf-ok")
	assert.Equal(t, strings.Join(restockResp.Data.Codes, "\n")+"\n", pushedContent)

	var saved []model.Redemption
	require.NoError(t, model.DB.Find(&saved).Error)
	require.Len(t, saved, 3)
	for _, r := range saved {
		assert.Equal(t, "云猫卡网10元", r.Name)
		assert.Equal(t, 5000000, r.Quota)
		assert.Equal(t, int64(0), r.ExpiredTime, "restocked codes must never expire")
	}

	// 7. Rotate sync secret immediately invalidates the old bookmarklet secret.
	rotateRec := httptest.NewRecorder()
	rotateCtx, _ := gin.CreateTestContext(rotateRec)
	rotateCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	rotateCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/"+strconv.Itoa(shopID)+"/rotate_sync_secret", nil)
	RotateCardShopSyncSecret(rotateCtx)
	require.Equal(t, http.StatusOK, rotateRec.Code)

	replayRec := httptest.NewRecorder()
	replayCtx, _ := gin.CreateTestContext(replayRec)
	replayCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shopID)}}
	replayCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop_sync/"+strconv.Itoa(shopID), bytes.NewReader(syncBody))
	SyncCardShopSession(replayCtx)
	assert.Equal(t, http.StatusUnauthorized, replayRec.Code)
}

func TestRestockCardShopRollsBackOnCleanUpstreamRejectionAndKeepsCodesOn5xx(t *testing.T) {
	setupCardShopTestDB(t)
	gin.SetMode(gin.TestMode)

	mode := "reject"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if mode == "reject" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code": 401, "msg": "请先登录"}`))
			return
		}
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer upstream.Close()
	cardShopHTTPClient = upstream.Client()

	shop := &model.CardShop{Name: "云猫卡网", Type: model.CardShopTypeYunmao, BaseURL: upstream.URL}
	require.NoError(t, shop.SetCredentials("expired-token", ""))
	require.NoError(t, shop.Insert())

	// Case 1: Clean rejection -> rolls back redemptions and reports session_expired=true.
	rec1 := httptest.NewRecorder()
	ctx1, _ := gin.CreateTestContext(rec1)
	ctx1.Set("id", 1)
	ctx1.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	ctx1.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/restock", strings.NewReader(`{"goods_id":61526,"goods_name":"10元","quota":500000,"count":2}`))
	RestockCardShop(ctx1)

	var resp1 struct {
		Success        bool `json:"success"`
		SessionExpired bool `json:"session_expired"`
	}
	require.NoError(t, common.Unmarshal(rec1.Body.Bytes(), &resp1))
	assert.False(t, resp1.Success)
	assert.True(t, resp1.SessionExpired)

	var countAfterReject int64
	require.NoError(t, model.DB.Unscoped().Model(&model.Redemption{}).Count(&countAfterReject).Error)
	assert.Zero(t, countAfterReject, "clean upstream rejection must roll back generated codes")

	// Case 2: Ambiguous 502 error -> keeps generated codes in DB and returns them to admin.
	mode = "502"
	rec2 := httptest.NewRecorder()
	ctx2, _ := gin.CreateTestContext(rec2)
	ctx2.Set("id", 1)
	ctx2.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	ctx2.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/restock", strings.NewReader(`{"goods_id":61526,"goods_name":"10元","quota":500000,"count":2}`))
	RestockCardShop(ctx2)

	var resp2 struct {
		Success bool `json:"success"`
		Data    struct {
			Ambiguous bool     `json:"ambiguous"`
			Codes     []string `json:"codes"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec2.Body.Bytes(), &resp2))
	assert.False(t, resp2.Success)
	assert.True(t, resp2.Data.Ambiguous)
	assert.Len(t, resp2.Data.Codes, 2)

	var countAfter502 int64
	require.NoError(t, model.DB.Model(&model.Redemption{}).Count(&countAfter502).Error)
	assert.Equal(t, int64(2), countAfter502, "ambiguous 5xx failure must keep codes in DB so none are lost")
}

func TestCardShopLiandongDefaultsAndRestock(t *testing.T) {
	setupCardShopTestDB(t)
	gin.SetMode(gin.TestMode)

	normalized, err := service.NormalizeCardShopBaseURL("", model.CardShopTypeLiandong)
	require.NoError(t, err)
	assert.Equal(t, "https://wzyp.cn", normalized)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/merchantApi/GoodsCardStorage/add":
			assert.Equal(t, "ld-token-123", r.Header.Get("Merchant-Token"))
			assert.Contains(t, r.Header.Get("Cookie"), "ssxmod_itna=waf-val")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code": 1, "msg": "共 2 张卡密，成功添加 2 张卡密！", "data": null}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	cardShopHTTPClient = upstream.Client()

	createRec := httptest.NewRecorder()
	createCtx, _ := gin.CreateTestContext(createRec)
	createCtx.Set("id", 1)
	createBody, err := common.Marshal(map[string]any{
		"type":           model.CardShopTypeLiandong,
		"base_url":       upstream.URL,
		"merchant_token": "ld-token-123",
		"cookie":         "ssxmod_itna=waf-val; merchant-token=ld-token-123",
	})
	require.NoError(t, err)
	createCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/", bytes.NewReader(createBody))
	CreateCardShop(createCtx)
	require.Equal(t, http.StatusOK, createRec.Code)

	var created struct {
		Success bool `json:"success"`
		Data    struct {
			Shop model.CardShopView `json:"shop"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(createRec.Body.Bytes(), &created))
	require.True(t, created.Success)
	assert.Equal(t, "链动卡网", created.Data.Shop.Name)
	assert.Equal(t, model.CardShopTypeLiandong, created.Data.Shop.Type)

	restockRec := httptest.NewRecorder()
	restockCtx, _ := gin.CreateTestContext(restockRec)
	restockCtx.Set("id", 1)
	restockCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(created.Data.Shop.Id)}}
	restockCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/restock", strings.NewReader(`{
		"goods_id": 909020,
		"goods_name": "10刀",
		"quota": 5000000,
		"count": 2
	}`))
	RestockCardShop(restockCtx)
	require.Equal(t, http.StatusOK, restockRec.Code)

	var restockResp struct {
		Success bool `json:"success"`
		Data    struct {
			Name  string   `json:"name"`
			Codes []string `json:"codes"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(restockRec.Body.Bytes(), &restockResp))
	require.True(t, restockResp.Success)
	assert.Equal(t, "链动卡网10刀", restockResp.Data.Name)
	assert.Len(t, restockResp.Data.Codes, 2)
}

func TestCardShopPrepareAndFinalizeBrowserExtensionRestock(t *testing.T) {
	setupCardShopTestDB(t)
	gin.SetMode(gin.TestMode)

	shop := &model.CardShop{
		Name:    "链动卡网",
		Type:    model.CardShopTypeLiandong,
		BaseURL: "https://wzyp.cn",
	}
	require.NoError(t, shop.Insert())

	// 1. Prepare restock works WITHOUT any server-stored card shop credentials.
	prepRec := httptest.NewRecorder()
	prepCtx, _ := gin.CreateTestContext(prepRec)
	prepCtx.Set("id", 7)
	prepCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	prepCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/prepare_restock", strings.NewReader(`{
		"goods_id": 909020,
		"goods_name": "10刀",
		"quota": 5000000,
		"count": 2
	}`))
	PrepareCardShopRestock(prepCtx)
	require.Equal(t, http.StatusOK, prepRec.Code)

	var prepResp struct {
		Success bool `json:"success"`
		Data    struct {
			Name       string   `json:"name"`
			Count      int      `json:"count"`
			Codes      []string `json:"codes"`
			BatchToken string   `json:"batch_token"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(prepRec.Body.Bytes(), &prepResp))
	require.True(t, prepResp.Success)
	assert.Equal(t, "链动卡网10刀", prepResp.Data.Name)
	assert.Len(t, prepResp.Data.Codes, 2)
	require.NotEmpty(t, prepResp.Data.BatchToken)

	// 2. Different admin cannot finalize/rollback another admin's batch token.
	wrongAdminRec := httptest.NewRecorder()
	wrongAdminCtx, _ := gin.CreateTestContext(wrongAdminRec)
	wrongAdminCtx.Set("id", 99)
	wrongAdminCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	wrongBody, err := common.Marshal(map[string]any{
		"batch_token": prepResp.Data.BatchToken,
		"status":      "rollback",
	})
	require.NoError(t, err)
	wrongAdminCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/finalize_restock", bytes.NewReader(wrongBody))
	FinalizeCardShopRestock(wrongAdminCtx)
	var wrongResp struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(wrongAdminRec.Body.Bytes(), &wrongResp))
	assert.False(t, wrongResp.Success)

	// 3. Mark one code as already used, then rollback: only the unused code is deleted.
	require.NoError(t, model.DB.Model(&model.Redemption{}).Where("key = ?", prepResp.Data.Codes[0]).Update("status", common.RedemptionCodeStatusUsed).Error)

	rollbackRec := httptest.NewRecorder()
	rollbackCtx, _ := gin.CreateTestContext(rollbackRec)
	rollbackCtx.Set("id", 7)
	rollbackCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	rollbackBody, err := common.Marshal(map[string]any{
		"batch_token": prepResp.Data.BatchToken,
		"status":      "rollback",
	})
	require.NoError(t, err)
	rollbackCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/finalize_restock", bytes.NewReader(rollbackBody))
	FinalizeCardShopRestock(rollbackCtx)

	var rollbackResp struct {
		Success bool `json:"success"`
		Data    struct {
			RolledBack int `json:"rolled_back"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rollbackRec.Body.Bytes(), &rollbackResp))
	require.True(t, rollbackResp.Success)
	assert.Equal(t, 1, rollbackResp.Data.RolledBack)

	var remaining int64
	require.NoError(t, model.DB.Model(&model.Redemption{}).Count(&remaining).Error)
	assert.Equal(t, int64(1), remaining, "used redemption must never be rolled back")

	// 4. Second batch finalized as succeeded keeps all generated codes.
	prepRec2 := httptest.NewRecorder()
	prepCtx2, _ := gin.CreateTestContext(prepRec2)
	prepCtx2.Set("id", 7)
	prepCtx2.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	prepCtx2.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/prepare_restock", strings.NewReader(`{
		"goods_id": 909020,
		"goods_name": "20刀",
		"quota": 10000000,
		"count": 2
	}`))
	PrepareCardShopRestock(prepCtx2)
	var prepResp2 struct {
		Success bool `json:"success"`
		Data    struct {
			BatchToken string `json:"batch_token"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(prepRec2.Body.Bytes(), &prepResp2))
	require.True(t, prepResp2.Success)

	okRec := httptest.NewRecorder()
	okCtx, _ := gin.CreateTestContext(okRec)
	okCtx.Set("id", 7)
	okCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(shop.Id)}}
	okBody, err := common.Marshal(map[string]any{
		"batch_token":      prepResp2.Data.BatchToken,
		"status":           "succeeded",
		"upstream_message": "共 2 张卡密，成功添加 2 张卡密！",
	})
	require.NoError(t, err)
	okCtx.Request = httptest.NewRequest(http.MethodPost, "/api/card_shop/finalize_restock", bytes.NewReader(okBody))
	FinalizeCardShopRestock(okCtx)
	var okResp struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(okRec.Body.Bytes(), &okResp))
	assert.True(t, okResp.Success)
}
