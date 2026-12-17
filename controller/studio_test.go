package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	_ "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// 1x1 transparent PNG
const studioTestPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

func setupStudioControllerTest(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.StudioGroup{}, &model.StudioItem{}, &model.Task{}, &model.User{}))
	require.NoError(t, db.Create(&model.User{
		Id:          101,
		Username:    "alice",
		DisplayName: "Alice Creator",
		Password:    "hashed-placeholder",
		AffCode:     "aff101",
	}).Error)
	require.NoError(t, db.Create(&model.User{
		Id:          202,
		Username:    "bob",
		DisplayName: "Bob Viewer",
		Password:    "hashed-placeholder",
		AffCode:     "aff202",
	}).Error)
	oldDB := model.DB
	model.DB = db
	oldSecret := common.CryptoSecret
	common.CryptoSecret = "studio-controller-test-secret"
	t.Cleanup(func() {
		model.DB = oldDB
		common.CryptoSecret = oldSecret
	})
	t.Setenv("STUDIO_MEDIA_DIR", t.TempDir())

	engine := gin.New()
	engine.Use(func(c *gin.Context) {
		if rawUser := c.GetHeader("X-Test-User"); rawUser != "" {
			var uid int
			_, _ = fmt.Sscanf(rawUser, "%d", &uid)
			c.Set("id", uid)
		}
		c.Next()
	})
	studio := engine.Group("/api/studio")
	studio.GET("/groups", ListStudioGroups)
	studio.POST("/groups", CreateStudioGroup)
	studio.PUT("/groups/:id", UpdateStudioGroup)
	studio.DELETE("/groups/:id", DeleteStudioGroup)
	studio.GET("/items", ListStudioItems)
	studio.POST("/items", CreateStudioItem)
	studio.PATCH("/items/:id", UpdateStudioItem)
	studio.POST("/items/:id/sync", SyncStudioItem)
	studio.GET("/items/:id/content", GetStudioItemVideoContent)
	studio.HEAD("/items/:id/content", GetStudioItemVideoContent)
	studio.DELETE("/items/:id", DeleteStudioItem)
	studio.GET("/media/:name", GetStudioMedia)
	studio.GET("/plaza", ListStudioPlazaVideos)
	studio.GET("/plaza/:id/content", GetStudioPlazaVideoContent)
	studio.HEAD("/plaza/:id/content", GetStudioPlazaVideoContent)
	studio.POST("/plaza/:id/unshare", UnshareStudioPlazaVideo)
	return engine
}

func doStudioJSON(t *testing.T, router *gin.Engine, userID int, method, path string, payload any) *httptest.ResponseRecorder {
	t.Helper()
	var body []byte
	if payload != nil {
		var err error
		body, err = common.Marshal(payload)
		require.NoError(t, err)
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Test-User", fmt.Sprintf("%d", userID))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestStudioGroupsItemsMediaAndIsolation(t *testing.T) {
	router := setupStudioControllerTest(t)

	// 1. Create and rename a group for user 101.
	createGroupRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/groups", map[string]any{
		"name":        "Landscape",
		"description": "Ink landscapes",
	})
	require.Equal(t, http.StatusOK, createGroupRec.Code)
	var groupResp struct {
		Success bool              `json:"success"`
		Data    model.StudioGroup `json:"data"`
	}
	require.NoError(t, common.Unmarshal(createGroupRec.Body.Bytes(), &groupResp))
	require.True(t, groupResp.Success)
	require.Positive(t, groupResp.Data.ID)
	groupID := groupResp.Data.ID

	renameRec := doStudioJSON(t, router, 101, http.MethodPut, fmt.Sprintf("/api/studio/groups/%d", groupID), map[string]any{
		"name":        "Ink Landscapes",
		"description": "Updated",
	})
	require.Equal(t, http.StatusOK, renameRec.Code)

	// 2. Create an image item with base64 PNG persisted to local media store.
	createItemRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/items", map[string]any{
		"group_id":   groupID,
		"kind":       "image",
		"mode":       "text_to_image",
		"model":      "muse-image",
		"vendor":     "Meta",
		"token_id":   7,
		"token_name": "Default Key",
		"prompt":     "Ink cloud sea with white cranes",
		"params":     map[string]any{"size": "1024x1024", "n": 1},
		"status":     "succeeded",
		"media": []map[string]any{
			{"kind": "image", "b64_json": studioTestPNG},
		},
	})
	require.Equal(t, http.StatusOK, createItemRec.Code, createItemRec.Body.String())
	var itemResp struct {
		Success bool               `json:"success"`
		Data    StudioItemResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(createItemRec.Body.Bytes(), &itemResp))
	require.True(t, itemResp.Success)
	require.Len(t, itemResp.Data.Media, 1)
	mediaURL := itemResp.Data.Media[0].URL
	assert.Contains(t, mediaURL, "/api/studio/media/101_")
	assert.Contains(t, mediaURL, "?exp=")
	assert.Contains(t, mediaURL, "&sig=")
	assert.Equal(t, "image/png", itemResp.Data.Media[0].MimeType)
	mediaPathOnly, _, _ := strings.Cut(mediaURL, "?")
	mediaFileName := strings.TrimPrefix(mediaPathOnly, studioMediaPrefix)
	expectedPNG, err := base64.StdEncoding.DecodeString(studioTestPNG)
	require.NoError(t, err)

	// Browser <img> request with valid signed capability URL succeeds without Authorization/session header.
	signedMediaRec := httptest.NewRecorder()
	router.ServeHTTP(signedMediaRec, httptest.NewRequest(http.MethodGet, mediaURL, nil))
	require.Equal(t, http.StatusOK, signedMediaRec.Code)
	assert.Equal(t, expectedPNG, signedMediaRec.Body.Bytes())
	assert.Equal(t, "nosniff", signedMediaRec.Header().Get("X-Content-Type-Options"))
	assert.Equal(t, "no-referrer", signedMediaRec.Header().Get("Referrer-Policy"))
	assert.Equal(t, "private, no-store", signedMediaRec.Header().Get("Cache-Control"))

	// Authenticated owner can also fetch via clean path.
	ownerMediaReq := httptest.NewRequest(http.MethodGet, mediaPathOnly, nil)
	ownerMediaReq.Header.Set("X-Test-User", "101")
	ownerMediaRec := httptest.NewRecorder()
	router.ServeHTTP(ownerMediaRec, ownerMediaReq)
	require.Equal(t, http.StatusOK, ownerMediaRec.Code)
	assert.Equal(t, expectedPNG, ownerMediaRec.Body.Bytes())

	// Unsigned, tampered, expired, cross-file/cross-scope replayed, or different-user requests get 404.
	expiredExp := common.GetTimestamp() - 30
	expiredMediaSig, ok := signStudioCapability(studioMediaCapScope, expiredExp, "101", mediaFileName)
	require.True(t, ok)
	futureExp := common.GetTimestamp() + 3600
	wrongFileSig, ok := signStudioCapability(studioMediaCapScope, futureExp, "101", "101_0000000000000000.png")
	require.True(t, ok)
	wrongScopeSig, ok := signStudioCapability(studioPlazaCapScope, futureExp, "101", mediaFileName)
	require.True(t, ok)
	for _, badURL := range []string{
		mediaPathOnly,
		mediaURL + "x",
		fmt.Sprintf("%s?exp=%d&sig=%s", mediaPathOnly, expiredExp, expiredMediaSig),
		fmt.Sprintf("%s?exp=%d&sig=%s", mediaPathOnly, futureExp, wrongFileSig),
		fmt.Sprintf("%s?exp=%d&sig=%s", mediaPathOnly, futureExp, wrongScopeSig),
	} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, badURL, nil))
		assert.Equal(t, http.StatusNotFound, rec.Code, "expected 404 for %s", badURL)
	}

	otherMediaReq := httptest.NewRequest(http.MethodGet, mediaURL, nil)
	otherMediaReq.Header.Set("X-Test-User", "202")
	otherMediaRec := httptest.NewRecorder()
	router.ServeHTTP(otherMediaRec, otherMediaReq)
	assert.Equal(t, http.StatusNotFound, otherMediaRec.Code)

	// Re-submitting the signed media URL normalizes back to the clean path in DB without error.
	resaveRec := doStudioJSON(t, router, 101, http.MethodPatch, fmt.Sprintf("/api/studio/items/%d", itemResp.Data.ID), map[string]any{
		"media": []map[string]any{
			{"kind": "image", "url": mediaURL, "mime_type": "image/png"},
		},
	})
	require.Equal(t, http.StatusOK, resaveRec.Code)

	// User 202 cannot update or delete user 101's item or group.
	assert.Equal(t, http.StatusNotFound, doStudioJSON(t, router, 202, http.MethodPatch, fmt.Sprintf("/api/studio/items/%d", itemResp.Data.ID), map[string]any{"favorite": true}).Code)
	assert.Equal(t, http.StatusNotFound, doStudioJSON(t, router, 202, http.MethodDelete, fmt.Sprintf("/api/studio/groups/%d", groupID), nil).Code)

	// 3. Favorite & search filter work cleanly.
	favRec := doStudioJSON(t, router, 101, http.MethodPatch, fmt.Sprintf("/api/studio/items/%d", itemResp.Data.ID), map[string]any{"favorite": true})
	require.Equal(t, http.StatusOK, favRec.Code)

	listRec := doStudioJSON(t, router, 101, http.MethodGet, "/api/studio/items?favorite=true&keyword=CRANES", nil)
	require.Equal(t, http.StatusOK, listRec.Code)
	var listResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items         []StudioItemResponse `json:"items"`
			Total         int64                `json:"total"`
			FavoriteTotal int64                `json:"favorite_total"`
			RetentionDays int                  `json:"retention_days"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(listRec.Body.Bytes(), &listResp))
	assert.Equal(t, int64(1), listResp.Data.Total)
	assert.Equal(t, int64(1), listResp.Data.FavoriteTotal)
	assert.Equal(t, model.StudioRetentionDays, listResp.Data.RetentionDays)
	require.Len(t, listResp.Data.Items, 1)
	assert.True(t, listResp.Data.Items[0].Favorite)
	assert.Equal(t, listResp.Data.Items[0].CreatedAt+model.StudioRetentionSeconds, listResp.Data.Items[0].ExpiresAt)

	// 4. Deleting the custom group moves its item back to default group 0.
	delGroupRec := doStudioJSON(t, router, 101, http.MethodDelete, fmt.Sprintf("/api/studio/groups/%d", groupID), nil)
	require.Equal(t, http.StatusOK, delGroupRec.Code)

	groupsRec := doStudioJSON(t, router, 101, http.MethodGet, "/api/studio/groups", nil)
	require.Equal(t, http.StatusOK, groupsRec.Code)
	var groupsResp struct {
		Success bool `json:"success"`
		Data    struct {
			Groups       []model.StudioGroupWithCount `json:"groups"`
			DefaultCount int64                        `json:"default_count"`
			TotalCount   int64                        `json:"total_count"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(groupsRec.Body.Bytes(), &groupsResp))
	assert.Empty(t, groupsResp.Data.Groups)
	assert.Equal(t, int64(1), groupsResp.Data.DefaultCount)
	assert.Equal(t, int64(1), groupsResp.Data.TotalCount)

	// 5. Async video item hydrates status, progress, and signed artifact URL from tasks table.
	require.NoError(t, model.DB.Create(&model.Task{
		TaskID:   "task_studio_vid_1",
		Platform: constant.TaskPlatform("openai-video"),
		UserId:   101,
		Status:   model.TaskStatusSuccess,
		Progress: "100%",
		PrivateData: model.TaskPrivateData{
			Execution: &model.TaskExecutionSnapshot{
				TaskPlugin: &model.TaskPluginSnapshot{Key: "openai-video"},
			},
		},
		Data: json.RawMessage(`{"status":"completed","video":{"url":"/v1/videos/upstream_1/content"}}`),
	}).Error)

	vidCreateRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/items", map[string]any{
		"group_id": 0,
		"kind":     "video",
		"mode":     "text_to_video",
		"model":    "muse-video",
		"vendor":   "Meta",
		"prompt":   "Ocean waves at sunset",
		"task_id":  "task_studio_vid_1",
		"status":   "queued",
	})
	require.Equal(t, http.StatusOK, vidCreateRec.Code)
	var vidResp struct {
		Success bool               `json:"success"`
		Data    StudioItemResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(vidCreateRec.Body.Bytes(), &vidResp))
	assert.Equal(t, model.StudioStatusSucceeded, vidResp.Data.Status)
	assert.Equal(t, "100%", vidResp.Data.Progress)
	require.Len(t, vidResp.Data.Media, 1)
	assert.Contains(t, vidResp.Data.Media[0].URL, fmt.Sprintf("/api/studio/items/%d/content?", vidResp.Data.ID))
	assert.Contains(t, vidResp.Data.Media[0].URL, "uid=101")

	// 6. Deleting item also removes local media file and revokes the previously signed URL immediately.
	delItemRec := doStudioJSON(t, router, 101, http.MethodDelete, fmt.Sprintf("/api/studio/items/%d", itemResp.Data.ID), nil)
	require.Equal(t, http.StatusOK, delItemRec.Code)
	afterDelRec := httptest.NewRecorder()
	router.ServeHTTP(afterDelRec, httptest.NewRequest(http.MethodGet, mediaURL, nil))
	assert.Equal(t, http.StatusNotFound, afterDelRec.Code)

	// 7. 7-day auto cleanup removes expired image/video records and their stored media files,
	// while keeping fresh records intact.
	expiredImgRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/items", map[string]any{
		"group_id": 0,
		"kind":     "image",
		"mode":     "text_to_image",
		"model":    "muse-image",
		"prompt":   "Soon to expire image",
		"status":   "succeeded",
		"media": []map[string]any{
			{"kind": "image", "b64_json": studioTestPNG},
		},
	})
	require.Equal(t, http.StatusOK, expiredImgRec.Code)
	var expiredImgResp struct {
		Success bool               `json:"success"`
		Data    StudioItemResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(expiredImgRec.Body.Bytes(), &expiredImgResp))
	expiredMediaURL := expiredImgResp.Data.Media[0].URL
	expiredMediaPath, _, _ := strings.Cut(expiredMediaURL, "?")
	expiredFileName := strings.TrimPrefix(expiredMediaPath, studioMediaPrefix)
	expiredFilePath := filepath.Join(studioMediaDir(), expiredFileName)
	_, statErr := os.Stat(expiredFilePath)
	require.NoError(t, statErr)

	expiredTs := common.GetTimestamp() - model.StudioRetentionSeconds - 120
	require.NoError(t, model.DB.Model(&model.StudioItem{}).
		Where("id = ?", expiredImgResp.Data.ID).
		Update("created_at", expiredTs).Error)
	require.NoError(t, model.DB.Create(&model.StudioItem{
		UserId:    101,
		GroupId:   0,
		Kind:      model.StudioKindVideo,
		Mode:      "text_to_video",
		Model:     "muse-video",
		Prompt:    "Expired video record",
		Status:    model.StudioStatusSucceeded,
		MediaJSON: `[]`,
		CreatedAt: expiredTs,
		UpdatedAt: expiredTs,
	}).Error)

	// Orphan expired media file should also be swept.
	orphanPath := filepath.Join(studioMediaDir(), "101_0123456789abcdef.png")
	require.NoError(t, os.WriteFile(orphanPath, expectedPNG, 0o640))
	oldTime := time.Now().Add(-8 * 24 * time.Hour)
	require.NoError(t, os.Chtimes(orphanPath, oldTime, oldTime))

	removedCount, cleanupErr := CleanupExpiredStudioItems()
	require.NoError(t, cleanupErr)
	assert.Equal(t, 2, removedCount)

	_, err = os.Stat(expiredFilePath)
	assert.True(t, os.IsNotExist(err))
	_, err = os.Stat(orphanPath)
	assert.True(t, os.IsNotExist(err))

	// Fresh video item from step 5 must still exist.
	remainingRec := doStudioJSON(t, router, 101, http.MethodGet, "/api/studio/items", nil)
	require.Equal(t, http.StatusOK, remainingRec.Code)
	var remainingResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []StudioItemResponse `json:"items"`
			Total int64                `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(remainingRec.Body.Bytes(), &remainingResp))
	// 8. Video Plaza strict rules: images and taskless videos cannot be shared; Studio-generated videos can.
	shareImgRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/items", map[string]any{
		"group_id":        0,
		"kind":            "image",
		"mode":            "text_to_image",
		"model":           "muse-image",
		"prompt":          "Try to share image",
		"status":          "succeeded",
		"shared_to_plaza": true,
	})
	assert.Equal(t, http.StatusOK, shareImgRec.Code)
	var shareImgResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, common.Unmarshal(shareImgRec.Body.Bytes(), &shareImgResp))
	assert.False(t, shareImgResp.Success)
	assert.Contains(t, shareImgResp.Message, "Only Studio-generated videos")

	shareForgedRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/items", map[string]any{
		"group_id":        0,
		"kind":            "video",
		"mode":            "text_to_video",
		"model":           "muse-video",
		"prompt":          "Forged upload attempt",
		"task_id":         "nonexistent_task",
		"status":          "succeeded",
		"shared_to_plaza": true,
	})
	require.NoError(t, common.Unmarshal(shareForgedRec.Body.Bytes(), &shareImgResp))
	assert.False(t, shareImgResp.Success)

	// Share the legitimate Studio video created in step 5.
	shareVidRec := doStudioJSON(t, router, 101, http.MethodPatch, fmt.Sprintf("/api/studio/items/%d", vidResp.Data.ID), map[string]any{
		"shared_to_plaza": true,
	})
	require.Equal(t, http.StatusOK, shareVidRec.Code)
	var sharedVidResp struct {
		Success bool               `json:"success"`
		Data    StudioItemResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(shareVidRec.Body.Bytes(), &sharedVidResp))
	require.True(t, sharedVidResp.Success)
	assert.True(t, sharedVidResp.Data.SharedToPlaza)
	assert.Positive(t, sharedVidResp.Data.SharedAt)

	// Another user (202) sees the shared video in Video Plaza, without task_id or token details,
	// and cannot unshare user 101's video.
	plazaRec := doStudioJSON(t, router, 202, http.MethodGet, "/api/studio/plaza?keyword=ocean", nil)
	require.Equal(t, http.StatusOK, plazaRec.Code)
	var plazaResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items         []StudioPlazaItemResponse `json:"items"`
			Total         int64                     `json:"total"`
			Models        []string                  `json:"models"`
			RetentionDays int                       `json:"retention_days"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(plazaRec.Body.Bytes(), &plazaResp))
	require.True(t, plazaResp.Success)
	assert.Equal(t, int64(1), plazaResp.Data.Total)
	assert.Equal(t, model.StudioRetentionDays, plazaResp.Data.RetentionDays)
	assert.Equal(t, []string{"muse-video"}, plazaResp.Data.Models)
	require.Len(t, plazaResp.Data.Items, 1)
	assert.Equal(t, "Alice Creator", plazaResp.Data.Items[0].AuthorName)
	assert.False(t, plazaResp.Data.Items[0].IsOwner)
	assert.False(t, plazaResp.Data.Items[0].CanUnshare)
	plazaVideoURL := plazaResp.Data.Items[0].VideoURL
	expectedPlazaPath := fmt.Sprintf("/api/studio/plaza/%d/content", vidResp.Data.ID)
	parsedPlazaURL, parseErr := url.Parse(plazaVideoURL)
	require.NoError(t, parseErr)
	assert.Equal(t, expectedPlazaPath, parsedPlazaURL.Path)
	assert.NotEmpty(t, parsedPlazaURL.Query().Get("sig"))
	plazaExp, expErr := strconv.ParseInt(parsedPlazaURL.Query().Get("exp"), 10, 64)
	require.NoError(t, expErr)
	assert.Greater(t, plazaExp, common.GetTimestamp())
	assert.LessOrEqual(t, plazaExp, plazaResp.Data.Items[0].ExpiresAt)

	// Verify unauthenticated Video Plaza playback security: unsigned, tampered, expired,
	// cross-item replayed, and cross-scope replayed requests MUST return 401.
	expiredPlazaSig, ok := signStudioCapability(studioPlazaCapScope, expiredExp, strconv.FormatInt(vidResp.Data.ID, 10))
	require.True(t, ok)
	wrongItemSig, ok := signStudioCapability(studioPlazaCapScope, futureExp, strconv.FormatInt(vidResp.Data.ID+999, 10))
	require.True(t, ok)
	wrongPlazaScopeSig, ok := signStudioCapability(studioMediaCapScope, futureExp, strconv.FormatInt(vidResp.Data.ID, 10))
	require.True(t, ok)
	for _, badURL := range []string{
		expectedPlazaPath,
		plazaVideoURL + "x",
		fmt.Sprintf("%s?exp=%d&sig=%s", expectedPlazaPath, expiredExp, expiredPlazaSig),
		fmt.Sprintf("%s?exp=%d&sig=%s", expectedPlazaPath, futureExp, wrongItemSig),
		fmt.Sprintf("%s?exp=%d&sig=%s", expectedPlazaPath, futureExp, wrongPlazaScopeSig),
	} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, badURL, nil))
		assert.Equal(t, http.StatusUnauthorized, rec.Code, "expected 401 for %s", badURL)
	}

	// Verify real browser <video> playback (no Authorization / X-Test-User header) streams 200 OK
	// with another user's shared Studio video via the signed capability URL.
	mp4Payload := []byte("fake-mp4-video-stream-bytes")
	require.NoError(t, model.DB.Create(&model.Task{
		TaskID:   "task_studio_vid_stream",
		Platform: constant.TaskPlatform("kling"),
		Action:   constant.TaskActionTextToVideo,
		UserId:   101,
		Status:   model.TaskStatusSuccess,
		Progress: "100%",
		PrivateData: model.TaskPrivateData{
			ResultURL: "data:video/mp4;base64," + base64.StdEncoding.EncodeToString(mp4Payload),
		},
	}).Error)
	streamItemRec := doStudioJSON(t, router, 101, http.MethodPost, "/api/studio/items", map[string]any{
		"group_id":        0,
		"kind":            "video",
		"mode":            "text_to_video",
		"model":           "muse-video",
		"prompt":          "Streamable shared video",
		"task_id":         "task_studio_vid_stream",
		"status":          "succeeded",
		"shared_to_plaza": true,
	})
	require.Equal(t, http.StatusOK, streamItemRec.Code)
	var streamItemResp struct {
		Success bool               `json:"success"`
		Data    StudioItemResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(streamItemRec.Body.Bytes(), &streamItemResp))
	require.True(t, streamItemResp.Success)

	streamPlazaListRec := doStudioJSON(t, router, 202, http.MethodGet, "/api/studio/plaza?keyword=Streamable", nil)
	require.Equal(t, http.StatusOK, streamPlazaListRec.Code)
	require.NoError(t, common.Unmarshal(streamPlazaListRec.Body.Bytes(), &plazaResp))
	require.Len(t, plazaResp.Data.Items, 1)
	streamSignedURL := plazaResp.Data.Items[0].VideoURL

	// Browser <video> GET & HEAD without Authorization header succeed with 200 OK and exact bytes,
	// serving from local disk cache with Accept-Ranges, ETag, 206 Partial Content, and 304 Not Modified.
	videoGetRec := httptest.NewRecorder()
	router.ServeHTTP(videoGetRec, httptest.NewRequest(http.MethodGet, streamSignedURL, nil))
	require.Equal(t, http.StatusOK, videoGetRec.Code)
	assert.Equal(t, mp4Payload, videoGetRec.Body.Bytes())
	assert.Equal(t, "bytes", videoGetRec.Header().Get("Accept-Ranges"))
	assert.Equal(t, "private, no-cache", videoGetRec.Header().Get("Cache-Control"))
	assert.Equal(t, "no-referrer", videoGetRec.Header().Get("Referrer-Policy"))
	videoETag := videoGetRec.Header().Get("ETag")
	require.NotEmpty(t, videoETag)

	// HTTP Range seek returns exact 206 Partial Content from local disk cache.
	rangeReq := httptest.NewRequest(http.MethodGet, streamSignedURL, nil)
	rangeReq.Header.Set("Range", "bytes=5-14")
	rangeRec := httptest.NewRecorder()
	router.ServeHTTP(rangeRec, rangeReq)
	require.Equal(t, http.StatusPartialContent, rangeRec.Code)
	assert.Equal(t, mp4Payload[5:15], rangeRec.Body.Bytes())
	assert.Equal(t, fmt.Sprintf("bytes 5-14/%d", len(mp4Payload)), rangeRec.Header().Get("Content-Range"))

	// Conditional ETag request returns 304 Not Modified with zero body bytes.
	etagReq := httptest.NewRequest(http.MethodGet, streamSignedURL, nil)
	etagReq.Header.Set("If-None-Match", videoETag)
	etagRec := httptest.NewRecorder()
	router.ServeHTTP(etagRec, etagReq)
	require.Equal(t, http.StatusNotModified, etagRec.Code)
	assert.Empty(t, etagRec.Body.Bytes())

	// Studio item video endpoint serves the same cached video via signed URL and rejects unsigned / other-user requests.
	require.Len(t, streamItemResp.Data.Media, 1)
	studioItemVideoURL := streamItemResp.Data.Media[0].URL
	studioVideoGetRec := httptest.NewRecorder()
	router.ServeHTTP(studioVideoGetRec, httptest.NewRequest(http.MethodGet, studioItemVideoURL, nil))
	require.Equal(t, http.StatusOK, studioVideoGetRec.Code)
	assert.Equal(t, mp4Payload, studioVideoGetRec.Body.Bytes())
	assert.Equal(t, videoETag, studioVideoGetRec.Header().Get("ETag"))

	otherUserStudioVideoReq := httptest.NewRequest(http.MethodGet, studioItemVideoURL, nil)
	otherUserStudioVideoReq.Header.Set("X-Test-User", "202")
	otherUserStudioVideoRec := httptest.NewRecorder()
	router.ServeHTTP(otherUserStudioVideoRec, otherUserStudioVideoReq)
	assert.Equal(t, http.StatusNotFound, otherUserStudioVideoRec.Code)

	unsignedStudioVideoPath, _, _ := strings.Cut(studioItemVideoURL, "?")
	unsignedStudioVideoRec := httptest.NewRecorder()
	router.ServeHTTP(unsignedStudioVideoRec, httptest.NewRequest(http.MethodGet, unsignedStudioVideoPath, nil))
	assert.Equal(t, http.StatusNotFound, unsignedStudioVideoRec.Code)

	videoHeadRec := httptest.NewRecorder()
	router.ServeHTTP(videoHeadRec, httptest.NewRequest(http.MethodHead, streamSignedURL, nil))
	require.Equal(t, http.StatusOK, videoHeadRec.Code)
	assert.Empty(t, videoHeadRec.Body.Bytes())

	unauthUnshareRec := doStudioJSON(t, router, 202, http.MethodPost, fmt.Sprintf("/api/studio/plaza/%d/unshare", vidResp.Data.ID), nil)
	assert.Equal(t, http.StatusNotFound, unauthUnshareRec.Code)

	// Owner (101) can unshare; video disappears immediately from Plaza and previously valid signed URL returns 404.
	ownerUnshareRec := doStudioJSON(t, router, 101, http.MethodPost, fmt.Sprintf("/api/studio/plaza/%d/unshare", vidResp.Data.ID), nil)
	require.Equal(t, http.StatusOK, ownerUnshareRec.Code)
	ownerUnshareStreamRec := doStudioJSON(t, router, 101, http.MethodPost, fmt.Sprintf("/api/studio/plaza/%d/unshare", streamItemResp.Data.ID), nil)
	require.Equal(t, http.StatusOK, ownerUnshareStreamRec.Code)

	plazaAfterUnshare := doStudioJSON(t, router, 202, http.MethodGet, "/api/studio/plaza", nil)
	require.NoError(t, common.Unmarshal(plazaAfterUnshare.Body.Bytes(), &plazaResp))
	assert.Equal(t, int64(0), plazaResp.Data.Total)
	assert.Empty(t, plazaResp.Data.Items)

	// Previously valid signed capability URL MUST be revoked immediately upon unshare.
	signedAfterUnshareRec := httptest.NewRecorder()
	router.ServeHTTP(signedAfterUnshareRec, httptest.NewRequest(http.MethodGet, streamSignedURL, nil))
	assert.Equal(t, http.StatusNotFound, signedAfterUnshareRec.Code)

	contentAfterUnshareReq := httptest.NewRequest(http.MethodGet, expectedPlazaPath, nil)
	contentAfterUnshareReq.Header.Set("X-Test-User", "202")
	contentAfterUnshareRec := httptest.NewRecorder()
	router.ServeHTTP(contentAfterUnshareRec, contentAfterUnshareReq)
	assert.Equal(t, http.StatusNotFound, contentAfterUnshareRec.Code)
}

func TestStudioVideoCacheSingleflightAndCleanup(t *testing.T) {
	allowPrivateTaskMediaTest(t)
	router := setupStudioControllerTest(t)

	videoBytes := bytes.Repeat([]byte("0123456789abcdef"), 256) // 4 KiB deterministic payload
	var upstreamHits atomic.Int32
	gate := make(chan struct{})
	firstHit := make(chan struct{}, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if upstreamHits.Add(1) == 1 {
			firstHit <- struct{}{}
			<-gate
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Length", strconv.Itoa(len(videoBytes)))
		_, _ = w.Write(videoBytes)
	}))
	defer upstream.Close()

	require.NoError(t, model.DB.Create(&model.Task{
		TaskID:   "task_studio_singleflight_1",
		Platform: constant.TaskPlatform("kling"),
		Action:   constant.TaskActionTextToVideo,
		UserId:   101,
		Status:   model.TaskStatusSuccess,
		Progress: "100%",
		PrivateData: model.TaskPrivateData{
			ResultURL: upstream.URL + "/video.mp4",
		},
	}).Error)

	// Create item directly in DB so background pre-warming does not race our controlled singleflight barrier.
	now := common.GetTimestamp()
	item := &model.StudioItem{
		UserId:        101,
		GroupId:       0,
		Kind:          model.StudioKindVideo,
		Mode:          "text_to_video",
		Model:         "muse-video",
		Prompt:        "Singleflight cached video",
		TaskID:        "task_studio_singleflight_1",
		Status:        model.StudioStatusSucceeded,
		MediaJSON:     `[]`,
		SharedToPlaza: true,
		SharedAt:      now,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	require.NoError(t, model.DB.Create(item).Error)

	plazaSignedURL := buildStudioSignedURL(
		fmt.Sprintf("/api/studio/plaza/%d/content", item.ID),
		studioPlazaCapScope,
		item.CreatedAt+model.StudioRetentionSeconds,
		strconv.FormatInt(item.ID, 10),
	)
	itemSignedURL := buildStudioItemVideoURL(item, item.CreatedAt+model.StudioRetentionSeconds)

	// Fire 4 concurrent Range requests across both Plaza and Studio endpoints; singleflight MUST
	// coalesce them into exactly 1 upstream fetch while serving every Range request accurately.
	type rangeResult struct {
		code int
		body []byte
	}
	ranges := [][2]int{{0, 63}, {64, 127}, {500, 627}, {len(videoBytes) - 32, len(videoBytes) - 1}}
	results := make([]rangeResult, len(ranges))
	var wg sync.WaitGroup
	for i, span := range ranges {
		targetURL := plazaSignedURL
		if i%2 == 1 {
			targetURL = itemSignedURL
		}
		wg.Go(func() {
			req := httptest.NewRequest(http.MethodGet, targetURL, nil)
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", span[0], span[1]))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			results[i] = rangeResult{code: rec.Code, body: rec.Body.Bytes()}
		})
	}

	<-firstHit
	close(gate)
	wg.Wait()

	assert.Equal(t, int32(1), upstreamHits.Load(), "concurrent Range requests must coalesce to 1 upstream download")
	for i, span := range ranges {
		assert.Equal(t, http.StatusPartialContent, results[i].code)
		assert.Equal(t, videoBytes[span[0]:span[1]+1], results[i].body)
	}

	// Subsequent full playback hits local disk cache with zero upstream calls.
	cachedRec := httptest.NewRecorder()
	router.ServeHTTP(cachedRec, httptest.NewRequest(http.MethodGet, plazaSignedURL, nil))
	require.Equal(t, http.StatusOK, cachedRec.Code)
	assert.Equal(t, videoBytes, cachedRec.Body.Bytes())
	assert.Equal(t, int32(1), upstreamHits.Load())

	// Deleting the Studio item removes the cached video file immediately.
	cachedEntry, ok := findStudioCachedVideo(item.TaskID, "video")
	require.True(t, ok)
	delRec := doStudioJSON(t, router, 101, http.MethodDelete, fmt.Sprintf("/api/studio/items/%d", item.ID), nil)
	require.Equal(t, http.StatusOK, delRec.Code)
	_, statErr := os.Stat(cachedEntry.path)
	assert.True(t, os.IsNotExist(statErr))

	// Expired cached video files (> 7 days) are also swept by CleanupExpiredStudioItems.
	require.NoError(t, os.MkdirAll(studioVideoCacheDir(), 0o750))
	staleVideoPath := filepath.Join(studioVideoCacheDir(), "0123456789abcdef_01234567.mp4")
	require.NoError(t, os.WriteFile(staleVideoPath, videoBytes, 0o640))
	oldTime := time.Now().Add(-8 * 24 * time.Hour)
	require.NoError(t, os.Chtimes(staleVideoPath, oldTime, oldTime))

	_, cleanupErr := CleanupExpiredStudioItems()
	require.NoError(t, cleanupErr)
	_, statErr = os.Stat(staleVideoPath)
	assert.True(t, os.IsNotExist(statErr))
}

func TestStudioCatalogListsAllModelsForSelectedToken(t *testing.T) {
	router := setupStudioControllerTest(t)
	router.GET("/api/studio/catalog", GetStudioCatalog)

	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Token{}, &model.Model{}, &model.Vendor{}, &model.Option{}))
	prevSelfUse := operation_setting.SelfUseModeEnabled
	prevMemoryCache := common.MemoryCacheEnabled
	prevRedisEnabled := common.RedisEnabled
	prevModelPrice := ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() {
		operation_setting.SelfUseModeEnabled = prevSelfUse
		common.MemoryCacheEnabled = prevMemoryCache
		common.RedisEnabled = prevRedisEnabled
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(prevModelPrice))
		model.InvalidatePricingCache()
	})
	common.MemoryCacheEnabled = false
	common.RedisEnabled = false
	operation_setting.SelfUseModeEnabled = false
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-image-2.5-flare":0.01,"Nano-banana-Pro":0.12,"无限制-NovelAI-V5":0.2,"other-group-model":0.1}`))

	chDraw := model.Channel{
		Id: 10, Name: "draw-ch", Type: constant.ChannelTypeOpenAI, Key: "k1",
		Status: common.ChannelStatusEnabled, Group: "draw",
		Models: "gpt-image-2.5-flare,Nano-banana-Pro,无限制-NovelAI-V5",
	}
	chOther := model.Channel{
		Id: 11, Name: "other-ch", Type: constant.ChannelTypeOpenAI, Key: "k2",
		Status: common.ChannelStatusEnabled, Group: "other",
		Models: "other-group-model",
	}
	for _, ch := range []*model.Channel{&chDraw, &chOther} {
		require.NoError(t, model.DB.Create(ch).Error)
		require.NoError(t, ch.AddAbilities(model.DB))
	}
	model.InvalidatePricingCache()

	tokenAll := model.Token{
		Id: 501, UserId: 101, Key: "tok-draw-all", Name: "draw-all",
		Status: common.TokenStatusEnabled, Group: "draw",
	}
	tokenLimited := model.Token{
		Id: 502, UserId: 101, Key: "tok-draw-lim", Name: "draw-lim",
		Status: common.TokenStatusEnabled, Group: "draw",
		ModelLimitsEnabled: true, ModelLimits: "Nano-banana-Pro,无限制-NovelAI-V5",
	}
	tokenOtherUser := model.Token{
		Id: 503, UserId: 202, Key: "tok-bob", Name: "bob-key",
		Status: common.TokenStatusEnabled, Group: "other",
	}
	for _, tok := range []*model.Token{&tokenAll, &tokenLimited, &tokenOtherUser} {
		require.NoError(t, model.DB.Create(tok).Error)
	}

	// 1) Token in group "draw" returns ALL 3 models (including custom names that don't match image heuristics).
	recAll := doStudioJSON(t, router, 101, http.MethodGet, "/api/studio/catalog?token_id=501", nil)
	require.Equal(t, http.StatusOK, recAll.Code)
	var respAll struct {
		Success bool `json:"success"`
		Data    struct {
			TokenModels []StudioCatalogModel `json:"token_models"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recAll.Body.Bytes(), &respAll))
	require.True(t, respAll.Success)
	gotAll := make([]string, 0, len(respAll.Data.TokenModels))
	for _, m := range respAll.Data.TokenModels {
		gotAll = append(gotAll, m.ModelName)
	}
	assert.Equal(t, []string{"Nano-banana-Pro", "gpt-image-2.5-flare", "无限制-NovelAI-V5"}, gotAll)

	// 2) Token with ModelLimitsEnabled only lists its allowed models.
	recLim := doStudioJSON(t, router, 101, http.MethodGet, "/api/studio/catalog?token_id=502", nil)
	require.Equal(t, http.StatusOK, recLim.Code)
	var respLim struct {
		Success bool `json:"success"`
		Data    struct {
			TokenModels []StudioCatalogModel `json:"token_models"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recLim.Body.Bytes(), &respLim))
	gotLim := make([]string, 0, len(respLim.Data.TokenModels))
	for _, m := range respLim.Data.TokenModels {
		gotLim = append(gotLim, m.ModelName)
	}
	assert.Equal(t, []string{"Nano-banana-Pro", "无限制-NovelAI-V5"}, gotLim)

	// 3) Requesting another user's token_id returns an empty token_models list.
	recOther := doStudioJSON(t, router, 101, http.MethodGet, "/api/studio/catalog?token_id=503", nil)
	require.Equal(t, http.StatusOK, recOther.Code)
	var respOther struct {
		Success bool `json:"success"`
		Data    struct {
			TokenModels []StudioCatalogModel `json:"token_models"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recOther.Body.Bytes(), &respOther))
	assert.Empty(t, respOther.Data.TokenModels)
}
