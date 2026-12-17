package controller

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	studioMediaPrefix            = "/api/studio/media/"
	studioMediaMaxBytes          = 25 << 20
	studioMaxMediaPerItem        = 16
	studioMaxPromptRunes         = 12000
	studioMaxGroupNameLen        = 100
	studioMaxGroupDescLen        = 500
	studioDefaultMediaPath       = "data/studio_media"
	studioCleanupInterval        = 10 * time.Minute
	studioCleanupBatchSize       = 200
	studioSignedURLTTLSeconds    = 6 * 3600
	studioSignedURLBucketSeconds = 3600
	studioMediaCapScope          = "studio_media_v1"
	studioItemVideoCapScope      = "studio_item_video_v1"
	studioPlazaCapScope          = "studio_plaza_v1"
	studioCapabilitySigLen       = 43 // base64.RawURLEncoding length of 32-byte HMAC-SHA256
)

var (
	studioCleanupOnce    sync.Once
	studioCleanupRunning atomic.Bool
)

var studioMediaFilenamePattern = regexp.MustCompile(`^([0-9]+)_[0-9a-f]{16,32}\.(png|jpg|webp|gif)$`)

type StudioMediaAsset struct {
	Kind          string  `json:"kind"`
	MimeType      string  `json:"mime_type,omitempty"`
	URL           string  `json:"url,omitempty"`
	B64JSON       string  `json:"b64_json,omitempty"`
	FileName      string  `json:"file_name,omitempty"`
	Width         int     `json:"width,omitempty"`
	Height        int     `json:"height,omitempty"`
	Duration      float64 `json:"duration,omitempty"`
	RevisedPrompt string  `json:"revised_prompt,omitempty"`
}

type StudioItemResponse struct {
	ID            int64              `json:"id"`
	GroupId       int64              `json:"group_id"`
	Kind          string             `json:"kind"`
	Mode          string             `json:"mode"`
	Model         string             `json:"model"`
	Vendor        string             `json:"vendor"`
	TokenId       int                `json:"token_id"`
	TokenName     string             `json:"token_name"`
	Prompt        string             `json:"prompt"`
	Params        map[string]any     `json:"params"`
	TaskID        string             `json:"task_id,omitempty"`
	Status        string             `json:"status"`
	Progress      string             `json:"progress,omitempty"`
	FailReason    string             `json:"fail_reason,omitempty"`
	Media         []StudioMediaAsset `json:"media"`
	Favorite      bool               `json:"favorite"`
	SharedToPlaza bool               `json:"shared_to_plaza"`
	SharedAt      int64              `json:"shared_at,omitempty"`
	CreatedAt     int64              `json:"created_at"`
	UpdatedAt     int64              `json:"updated_at"`
	ExpiresAt     int64              `json:"expires_at"`
}

type StudioPlazaItemResponse struct {
	ID         int64          `json:"id"`
	Mode       string         `json:"mode"`
	Model      string         `json:"model"`
	Vendor     string         `json:"vendor"`
	Prompt     string         `json:"prompt"`
	Params     map[string]any `json:"params"`
	VideoURL   string         `json:"video_url"`
	AuthorName string         `json:"author_name"`
	IsOwner    bool           `json:"is_owner"`
	CanUnshare bool           `json:"can_unshare"`
	SharedAt   int64          `json:"shared_at"`
	CreatedAt  int64          `json:"created_at"`
	ExpiresAt  int64          `json:"expires_at"`
}

type StudioCatalogModel struct {
	ModelName              string                               `json:"model_name"`
	Kind                   string                               `json:"kind"`
	Series                 string                               `json:"series"`
	VendorName             string                               `json:"vendor_name,omitempty"`
	VendorIcon             string                               `json:"vendor_icon,omitempty"`
	Icon                   string                               `json:"icon,omitempty"`
	Description            string                               `json:"description,omitempty"`
	EnableGroups           []string                             `json:"enable_groups"`
	Modes                  []string                             `json:"modes"`
	Durations              []int                                `json:"durations,omitempty"`
	AspectRatios           []string                             `json:"aspect_ratios,omitempty"`
	Resolutions            []string                             `json:"resolutions,omitempty"`
	Sizes                  []string                             `json:"sizes,omitempty"`
	Qualities              []string                             `json:"qualities,omitempty"`
	MaxCount               int                                  `json:"max_count,omitempty"`
	SupportsReferenceImage bool                                 `json:"supports_reference_image"`
	SupportsReferenceVideo bool                                 `json:"supports_reference_video"`
	SupportsReferenceAudio bool                                 `json:"supports_reference_audio"`
	MaxReferenceImages     int                                  `json:"max_reference_images,omitempty"`
	UsageSchema            map[string]jsplugin.UsageFieldSchema `json:"usage_schema,omitempty"`
}

type studioGroupRequest struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

type studioCreateItemRequest struct {
	GroupId       int64              `json:"group_id"`
	Kind          string             `json:"kind"`
	Mode          string             `json:"mode"`
	Model         string             `json:"model"`
	Vendor        string             `json:"vendor"`
	TokenId       int                `json:"token_id"`
	TokenName     string             `json:"token_name"`
	Prompt        string             `json:"prompt"`
	Params        map[string]any     `json:"params"`
	TaskID        string             `json:"task_id"`
	Status        string             `json:"status"`
	Progress      string             `json:"progress"`
	FailReason    string             `json:"fail_reason"`
	Media         []StudioMediaAsset `json:"media"`
	SharedToPlaza bool               `json:"shared_to_plaza"`
}

type studioUpdateItemRequest struct {
	GroupId       *int64              `json:"group_id"`
	Favorite      *bool               `json:"favorite"`
	SharedToPlaza *bool               `json:"shared_to_plaza"`
	TaskID        *string             `json:"task_id"`
	Status        *string             `json:"status"`
	Progress      *string             `json:"progress"`
	FailReason    *string             `json:"fail_reason"`
	Media         *[]StudioMediaAsset `json:"media"`
}

func signStudioCapability(scope string, exp int64, parts ...string) (string, bool) {
	if common.CryptoSecret == "" || exp <= 0 {
		return "", false
	}
	mac := hmac.New(sha256.New, []byte(common.CryptoSecret))
	_, _ = mac.Write([]byte(scope))
	_, _ = mac.Write([]byte{0})
	_, _ = mac.Write([]byte(strconv.FormatInt(exp, 10)))
	for _, part := range parts {
		_, _ = mac.Write([]byte{0})
		_, _ = mac.Write([]byte(part))
	}
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), true
}

func verifyStudioCapability(rawExp, rawSig, scope string, parts ...string) bool {
	if len(rawSig) != studioCapabilitySigLen || common.CryptoSecret == "" {
		return false
	}
	exp, err := strconv.ParseInt(rawExp, 10, 64)
	if err != nil || exp <= 0 || rawExp != strconv.FormatInt(exp, 10) || common.GetTimestamp() > exp {
		return false
	}
	actualSig, err := base64.RawURLEncoding.Strict().DecodeString(rawSig)
	if err != nil || len(actualSig) != sha256.Size {
		return false
	}
	mac := hmac.New(sha256.New, []byte(common.CryptoSecret))
	_, _ = mac.Write([]byte(scope))
	_, _ = mac.Write([]byte{0})
	_, _ = mac.Write([]byte(rawExp))
	for _, part := range parts {
		_, _ = mac.Write([]byte{0})
		_, _ = mac.Write([]byte(part))
	}
	return hmac.Equal(actualSig, mac.Sum(nil))
}

func buildStudioSignedURL(basePath, scope string, expiresAt int64, parts ...string) string {
	now := common.GetTimestamp()
	bucketEnd := ((now / studioSignedURLBucketSeconds) + 1) * studioSignedURLBucketSeconds
	exp := bucketEnd + studioSignedURLTTLSeconds
	if expiresAt > 0 && expiresAt < exp {
		exp = expiresAt
	}
	sig, ok := signStudioCapability(scope, exp, parts...)
	if !ok {
		return basePath
	}
	return fmt.Sprintf("%s?exp=%d&sig=%s", basePath, exp, sig)
}

func studioMediaDir() string {
	if custom := strings.TrimSpace(os.Getenv("STUDIO_MEDIA_DIR")); custom != "" {
		return custom
	}
	return studioDefaultMediaPath
}

func studioAllowedStatus(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case model.StudioStatusQueued:
		return model.StudioStatusQueued
	case model.StudioStatusInProgress:
		return model.StudioStatusInProgress
	case model.StudioStatusSucceeded:
		return model.StudioStatusSucceeded
	case model.StudioStatusFailed:
		return model.StudioStatusFailed
	default:
		return model.StudioStatusQueued
	}
}

func studioTaskStatusToItemStatus(status model.TaskStatus) string {
	switch status {
	case model.TaskStatusNotStart, model.TaskStatusSubmitted, model.TaskStatusQueued:
		return model.StudioStatusQueued
	case model.TaskStatusInProgress:
		return model.StudioStatusInProgress
	case model.TaskStatusSuccess:
		return model.StudioStatusSucceeded
	case model.TaskStatusFailure:
		return model.StudioStatusFailed
	default:
		return model.StudioStatusInProgress
	}
}

func persistStudioMediaAssets(userId int, rawAssets []StudioMediaAsset) ([]StudioMediaAsset, error) {
	if len(rawAssets) == 0 {
		return []StudioMediaAsset{}, nil
	}
	if len(rawAssets) > studioMaxMediaPerItem {
		return nil, fmt.Errorf("too many media items (max %d)", studioMaxMediaPerItem)
	}
	result := make([]StudioMediaAsset, 0, len(rawAssets))
	for _, asset := range rawAssets {
		kind := strings.ToLower(strings.TrimSpace(asset.Kind))
		if kind != model.StudioKindVideo && kind != model.StudioKindImage {
			kind = model.StudioKindImage
		}
		cleaned := StudioMediaAsset{
			Kind:          kind,
			MimeType:      strings.TrimSpace(asset.MimeType),
			FileName:      strings.TrimSpace(asset.FileName),
			Width:         max(asset.Width, 0),
			Height:        max(asset.Height, 0),
			Duration:      asset.Duration,
			RevisedPrompt: strings.TrimSpace(asset.RevisedPrompt),
		}
		if cleaned.Duration < 0 {
			cleaned.Duration = 0
		}

		rawB64 := strings.TrimSpace(asset.B64JSON)
		if rawB64 == "" && strings.HasPrefix(strings.ToLower(strings.TrimSpace(asset.URL)), "data:image/") {
			if _, payload, ok := strings.Cut(strings.TrimSpace(asset.URL), ","); ok {
				rawB64 = payload
			}
		}

		if rawB64 != "" {
			savedURL, detectedMime, err := saveStudioBase64Image(userId, rawB64)
			if err != nil {
				return nil, err
			}
			cleaned.URL = savedURL
			cleaned.MimeType = detectedMime
			result = append(result, cleaned)
			continue
		}

		rawURL := strings.TrimSpace(asset.URL)
		if rawURL != "" {
			normalizedURL, ok := normalizeStudioMediaURL(userId, rawURL)
			if !ok {
				return nil, errors.New("unsupported media URL scheme")
			}
			cleaned.URL = normalizedURL
		}
		result = append(result, cleaned)
	}
	return result, nil
}

func normalizeStudioMediaURL(userId int, rawURL string) (string, bool) {
	lower := strings.ToLower(rawURL)
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") {
		return rawURL, true
	}
	if rest, ok := strings.CutPrefix(rawURL, studioMediaPrefix); ok {
		name, _, _ := strings.Cut(rest, "?")
		matches := studioMediaFilenamePattern.FindStringSubmatch(name)
		if len(matches) == 3 && matches[1] == strconv.Itoa(userId) {
			return studioMediaPrefix + name, true
		}
	}
	return "", false
}

func saveStudioBase64Image(userId int, encoded string) (string, string, error) {
	if _, after, ok := strings.Cut(encoded, ","); ok {
		encoded = after
	}
	encoded = strings.TrimSpace(encoded)
	if len(encoded) == 0 {
		return "", "", errors.New("empty image payload")
	}
	if base64.StdEncoding.DecodedLen(len(encoded)) > studioMediaMaxBytes {
		return "", "", errors.New("image exceeds maximum allowed size")
	}
	decoded, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		decoded, err = base64.RawStdEncoding.DecodeString(encoded)
		if err != nil {
			return "", "", errors.New("invalid base64 image payload")
		}
	}
	if len(decoded) == 0 || len(decoded) > studioMediaMaxBytes {
		return "", "", errors.New("image exceeds maximum allowed size")
	}

	mimeType := http.DetectContentType(decoded)
	var ext string
	switch mimeType {
	case "image/png":
		ext = "png"
	case "image/jpeg":
		ext = "jpg"
	case "image/webp":
		ext = "webp"
	case "image/gif":
		ext = "gif"
	default:
		return "", "", fmt.Errorf("unsupported image content type: %s", mimeType)
	}

	var token [12]byte
	if _, err := rand.Read(token[:]); err != nil {
		return "", "", err
	}
	fileName := fmt.Sprintf("%d_%s.%s", userId, hex.EncodeToString(token[:]), ext)
	dir := studioMediaDir()
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return "", "", err
	}
	fullPath := filepath.Join(dir, fileName)
	if err := os.WriteFile(fullPath, decoded, 0o640); err != nil {
		return "", "", err
	}
	return studioMediaPrefix + fileName, mimeType, nil
}

func removeOwnedStudioMediaFiles(userId int, mediaJSON string) {
	if strings.TrimSpace(mediaJSON) == "" {
		return
	}
	var assets []StudioMediaAsset
	if err := common.UnmarshalJsonStr(mediaJSON, &assets); err != nil {
		return
	}
	ownerPrefix := strconv.Itoa(userId)
	dir := studioMediaDir()
	for _, asset := range assets {
		rest, ok := strings.CutPrefix(strings.TrimSpace(asset.URL), studioMediaPrefix)
		if !ok {
			continue
		}
		name, _, _ := strings.Cut(rest, "?")
		matches := studioMediaFilenamePattern.FindStringSubmatch(name)
		if len(matches) != 3 || matches[1] != ownerPrefix {
			continue
		}
		_ = os.Remove(filepath.Join(dir, filepath.Base(name)))
	}
}

func hydrateStudioItem(userId int, item *model.StudioItem) StudioItemResponse {
	params := map[string]any{}
	if strings.TrimSpace(item.ParamsJSON) != "" {
		_ = common.UnmarshalJsonStr(item.ParamsJSON, &params)
	}
	media := []StudioMediaAsset{}
	if strings.TrimSpace(item.MediaJSON) != "" {
		_ = common.UnmarshalJsonStr(item.MediaJSON, &media)
	}

	status := item.Status
	progress := item.Progress
	failReason := item.FailReason
	expiresAt := item.CreatedAt + model.StudioRetentionSeconds

	if item.TaskID != "" {
		task, exists, err := model.GetByTaskId(userId, item.TaskID)
		if err == nil && exists && task != nil {
			nextStatus := studioTaskStatusToItemStatus(task.Status)
			nextProgress := task.Progress
			nextFailReason := task.FailReason
			if nextStatus != status || nextProgress != progress || nextFailReason != failReason {
				status = nextStatus
				progress = nextProgress
				failReason = nextFailReason
				_, _ = model.UpdateStudioItemFields(userId, item.ID, map[string]any{
					"status":      status,
					"progress":    progress,
					"fail_reason": failReason,
				})
			}
			if task.Status == model.TaskStatusSuccess {
				if hydrated := buildTaskStudioMedia(item, task, expiresAt); len(hydrated) > 0 {
					media = hydrated
				}
			}
		}
	}

	ownerStr := strconv.Itoa(userId)
	for i := range media {
		if rest, ok := strings.CutPrefix(strings.TrimSpace(media[i].URL), studioMediaPrefix); ok {
			name, _, _ := strings.Cut(rest, "?")
			if matches := studioMediaFilenamePattern.FindStringSubmatch(name); len(matches) == 3 && matches[1] == ownerStr {
				media[i].URL = buildStudioSignedURL(studioMediaPrefix+name, studioMediaCapScope, expiresAt, ownerStr, name)
			}
		}
	}

	return StudioItemResponse{
		ID:            item.ID,
		GroupId:       item.GroupId,
		Kind:          item.Kind,
		Mode:          item.Mode,
		Model:         item.Model,
		Vendor:        item.Vendor,
		TokenId:       item.TokenId,
		TokenName:     item.TokenName,
		Prompt:        item.Prompt,
		Params:        params,
		TaskID:        item.TaskID,
		Status:        status,
		Progress:      progress,
		FailReason:    failReason,
		Media:         media,
		Favorite:      item.Favorite,
		SharedToPlaza: item.SharedToPlaza,
		SharedAt:      item.SharedAt,
		CreatedAt:     item.CreatedAt,
		UpdatedAt:     item.UpdatedAt,
		ExpiresAt:     expiresAt,
	}
}

func resolveTaskVideoArtifactKey(task *model.Task) string {
	if task == nil || task.Status != model.TaskStatusSuccess || !task.ResultRetrievable() {
		return ""
	}
	if artifacts, err := projectTaskArtifacts(task); err == nil {
		for _, artifact := range artifacts {
			if artifact.Type == model.StudioKindVideo && strings.TrimSpace(artifact.Key) != "" {
				return artifact.Key
			}
		}
	}
	if legacyVideoAvailable(task) {
		return "video"
	}
	return ""
}

func validateStudioVideoForPlaza(userId int, kind, taskID string, requireCompleted bool) string {
	if kind != model.StudioKindVideo {
		return "Only Studio-generated videos can be shared to the Video Plaza"
	}
	trimmedTaskID := strings.TrimSpace(taskID)
	if trimmedTaskID == "" {
		return "Only Studio-generated videos can be shared to the Video Plaza"
	}
	task, exists, err := model.GetByTaskId(userId, trimmedTaskID)
	if err != nil || !exists || task == nil {
		return "Only Studio-generated videos can be shared to the Video Plaza"
	}
	if requireCompleted && resolveTaskVideoArtifactKey(task) == "" {
		return "Wait for the video to finish generating before sharing"
	}
	return ""
}

func buildStudioItemVideoURL(item *model.StudioItem, expiresAt int64) string {
	if item == nil || item.ID <= 0 || item.UserId <= 0 {
		return ""
	}
	userStr := strconv.Itoa(item.UserId)
	signed := buildStudioSignedURL(
		fmt.Sprintf("/api/studio/items/%d/content", item.ID),
		studioItemVideoCapScope,
		expiresAt,
		userStr,
		strconv.FormatInt(item.ID, 10),
	)
	if strings.Contains(signed, "?") {
		return signed + "&uid=" + userStr
	}
	return signed
}

func buildTaskStudioMedia(item *model.StudioItem, task *model.Task, expiresAt int64) []StudioMediaAsset {
	assets := make([]StudioMediaAsset, 0, 2)
	primaryVideoKey := resolveTaskVideoArtifactKey(task)
	itemVideoURL := buildStudioItemVideoURL(item, expiresAt)
	if artifacts, err := projectTaskArtifacts(task); err == nil && len(artifacts) > 0 {
		for _, artifact := range artifacts {
			if artifact.Type != "video" && artifact.Type != "image" {
				continue
			}
			if artifact.Type == model.StudioKindVideo && artifact.Key == primaryVideoKey && itemVideoURL != "" {
				warmStudioTaskVideoCacheAsync(task, artifact.Key)
				assets = append(assets, StudioMediaAsset{
					Kind:     artifact.Type,
					MimeType: artifact.MimeType,
					URL:      itemVideoURL,
				})
				continue
			}
			contentURL, buildErr := service.BuildTaskArtifactContentURL(task.TaskID, artifact.Key)
			if buildErr != nil {
				continue
			}
			assets = append(assets, StudioMediaAsset{
				Kind:     artifact.Type,
				MimeType: artifact.MimeType,
				URL:      contentURL,
			})
		}
	}
	if len(assets) == 0 && legacyVideoAvailable(task) {
		if itemVideoURL != "" && primaryVideoKey != "" {
			warmStudioTaskVideoCacheAsync(task, primaryVideoKey)
			assets = append(assets, StudioMediaAsset{
				Kind:     model.StudioKindVideo,
				MimeType: "video/mp4",
				URL:      itemVideoURL,
			})
		} else if contentURL, buildErr := service.BuildTaskArtifactContentURL(task.TaskID, "video"); buildErr == nil {
			assets = append(assets, StudioMediaAsset{
				Kind:     model.StudioKindVideo,
				MimeType: "video/mp4",
				URL:      contentURL,
			})
		}
	}
	return assets
}

func pluginSupportsProtocolForModel(plugin *jsplugin.LoadedPlugin, protocolName, modelName string) bool {
	if plugin == nil {
		return false
	}
	for _, claim := range plugin.Meta.Protocols {
		if claim.Name != protocolName {
			continue
		}
		if len(claim.Models) == 0 || slices.Contains(claim.Models, modelName) {
			return true
		}
	}
	return false
}

func inferStudioSeries(modelName, vendorName string) string {
	lower := strings.ToLower(modelName)
	switch {
	case strings.Contains(lower, "seedance"):
		return "Seedance"
	case strings.Contains(lower, "seedream"):
		return "Seedream"
	case strings.HasPrefix(lower, "muse-"):
		return "Muse"
	case strings.HasPrefix(lower, "sora"):
		return "Sora"
	case strings.HasPrefix(lower, "veo"):
		return "Veo"
	case strings.HasPrefix(lower, "kling"):
		return "Kling"
	case strings.HasPrefix(lower, "vidu"):
		return "Vidu"
	case strings.Contains(lower, "hailuo") || strings.HasPrefix(lower, "minimax-"):
		return "Hailuo"
	case strings.HasPrefix(lower, "wan") || strings.HasPrefix(lower, "qwen-image"):
		return "Wan / Qwen"
	case strings.Contains(lower, "grok-imagine"):
		return "Grok"
	case strings.HasPrefix(lower, "gpt-image") || strings.HasPrefix(lower, "dall-e"):
		return "OpenAI"
	case strings.HasPrefix(lower, "imagen"):
		return "Imagen"
	case strings.HasPrefix(lower, "flux"):
		return "FLUX"
	}
	if strings.TrimSpace(vendorName) != "" {
		return strings.TrimSpace(vendorName)
	}
	return "Other"
}

func isLikelyVideoModel(modelName string, endpoints []constant.EndpointType, plugins []*jsplugin.LoadedPlugin) bool {
	for _, plugin := range plugins {
		if pluginSupportsProtocolForModel(plugin, "openai_video", modelName) {
			return true
		}
	}
	if slices.Contains(endpoints, constant.EndpointTypeOpenAIVideo) {
		return true
	}
	lower := strings.ToLower(modelName)
	for _, token := range []string{"muse-video", "sora", "seedance", "veo-", "kling", "vidu", "hailuo", "grok-imagine-video", "-t2v", "-i2v", "jimeng_vgfm"} {
		if strings.Contains(lower, token) {
			return true
		}
	}
	return false
}

func isLikelyImageModel(modelName string, endpoints []constant.EndpointType, plugins []*jsplugin.LoadedPlugin) bool {
	for _, plugin := range plugins {
		if pluginSupportsProtocolForModel(plugin, "openai_image", modelName) {
			return true
		}
	}
	if slices.Contains(endpoints, constant.EndpointTypeImageGeneration) || common.IsImageGenerationModel(modelName) {
		return true
	}
	lower := strings.ToLower(modelName)
	for _, token := range []string{"muse-image", "seedream", "gpt-image", "dall-e", "flux", "ideogram", "imagen"} {
		if strings.Contains(lower, token) {
			return true
		}
	}
	return false
}

func resolveStudioTokenModels(
	c *gin.Context,
	tokenID int,
	pricingByName map[string]model.Pricing,
	vendorByID map[int]model.PricingVendor,
	videoByName map[string]StudioCatalogModel,
	imageByName map[string]StudioCatalogModel,
) []StudioCatalogModel {
	userID := c.GetInt("id")
	if userID <= 0 || tokenID <= 0 {
		return []StudioCatalogModel{}
	}
	token, err := model.GetTokenByIds(tokenID, userID)
	if err != nil || token == nil {
		return []StudioCatalogModel{}
	}

	tokenGroup := strings.TrimSpace(token.Group)
	userGroup := ""
	if tokenGroup == "" || tokenGroup == "auto" {
		userGroup, _ = model.GetUserGroup(userID, false)
	}

	var ownerGroups []string
	if tokenGroup == "auto" {
		if autoGroups, autoErr := token.GetAutoGroups(); autoErr == nil && len(autoGroups) > 0 {
			ownerGroups = autoGroups
		} else {
			ownerGroups = service.GetUserAutoGroup(userGroup)
		}
	} else if tokenGroup != "" {
		ownerGroups = []string{tokenGroup}
	} else if userGroup != "" {
		ownerGroups = []string{userGroup}
	}

	acceptUnsetRatioModel := operation_setting.SelfUseModeEnabled
	if !acceptUnsetRatioModel {
		userSettings, _ := model.GetUserSetting(userID, false)
		if userSettings.AcceptUnsetRatioModel {
			acceptUnsetRatioModel = true
		}
	}

	limitMap := token.GetModelLimitsMap()
	enabledModels := service.GetGroupsEnabledModels(ownerGroups)
	allowedNames := make([]string, 0, len(enabledModels))
	for _, modelName := range enabledModels {
		if token.ModelLimitsEnabled {
			matchingName := ratio_setting.RoutingMatchModelName(modelName)
			if !limitMap[modelName] && !limitMap[matchingName] {
				continue
			}
		}
		if !acceptUnsetRatioModel && !helper.HasModelBillingConfig(modelName) {
			continue
		}
		allowedNames = append(allowedNames, modelName)
	}
	slices.Sort(allowedNames)

	result := make([]StudioCatalogModel, 0, len(allowedNames))
	for _, modelName := range allowedNames {
		videoEntry, hasVideo := videoByName[modelName]
		imageEntry, hasImage := imageByName[modelName]
		switch {
		case hasVideo && hasImage:
			merged := videoEntry
			merged.Modes = append(append([]string(nil), videoEntry.Modes...), imageEntry.Modes...)
			merged.Sizes = imageEntry.Sizes
			merged.Qualities = imageEntry.Qualities
			merged.MaxCount = imageEntry.MaxCount
			result = append(result, merged)
		case hasImage:
			result = append(result, imageEntry)
		case hasVideo:
			result = append(result, videoEntry)
		default:
			pricingItem, hasPricing := pricingByName[modelName]
			vendor := model.PricingVendor{}
			groups := ownerGroups
			var usageSchema map[string]jsplugin.UsageFieldSchema
			var icon, desc string
			if hasPricing {
				vendor = vendorByID[pricingItem.VendorID]
				if len(pricingItem.EnableGroup) > 0 {
					groups = pricingItem.EnableGroup
				}
				usageSchema = pricingItem.BillingUsageSchema
				icon = pricingItem.Icon
				desc = pricingItem.Description
			}
			if groups == nil {
				groups = []string{}
			}
			ratios := []string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}
			resolutions := []string{"480p", "720p", "1080p"}
			sizes := []string{"1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"}
			if schema, ok := usageSchema["aspect_ratio"]; ok && len(schema.Enum) > 0 {
				ratios = schema.Enum
			}
			if schema, ok := usageSchema["resolution"]; ok && len(schema.Enum) > 0 {
				resolutions = schema.Enum
			}
			if schema, ok := usageSchema["size"]; ok && len(schema.Enum) > 0 {
				sizes = schema.Enum
			}
			result = append(result, StudioCatalogModel{
				ModelName:              modelName,
				Kind:                   "",
				Series:                 inferStudioSeries(modelName, vendor.Name),
				VendorName:             vendor.Name,
				VendorIcon:             vendor.Icon,
				Icon:                   icon,
				Description:            desc,
				EnableGroups:           groups,
				Modes:                  []string{"text_to_image", "image_to_image", "omni_reference", "text_to_video"},
				Durations:              []int{4, 5, 6, 8, 10},
				AspectRatios:           ratios,
				Resolutions:            resolutions,
				Sizes:                  sizes,
				Qualities:              []string{"auto", "standard", "hd"},
				MaxCount:               4,
				SupportsReferenceImage: true,
				MaxReferenceImages:     9,
				UsageSchema:            usageSchema,
			})
		}
	}
	return result
}

func GetStudioCatalog(c *gin.Context) {
	pricingList := model.GetPricing()
	vendors := model.GetVendors()
	vendorByID := make(map[int]model.PricingVendor, len(vendors))
	for _, vendor := range vendors {
		vendorByID[vendor.ID] = vendor
	}
	generation := jsplugin.DefaultRegistry.Generation()

	videoModels := make([]StudioCatalogModel, 0)
	imageModels := make([]StudioCatalogModel, 0)
	pricingByName := make(map[string]model.Pricing, len(pricingList))
	videoByName := make(map[string]StudioCatalogModel)
	imageByName := make(map[string]StudioCatalogModel)

	for _, item := range pricingList {
		pricingByName[item.ModelName] = item
		plugins := model.TaskPluginsForModel(generation, item.ModelName)
		vendor := vendorByID[item.VendorID]
		series := inferStudioSeries(item.ModelName, vendor.Name)
		groups := item.EnableGroup
		if groups == nil {
			groups = []string{}
		}

		if isLikelyVideoModel(item.ModelName, item.SupportedEndpointTypes, plugins) {
			ratios := []string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}
			resolutions := []string{"480p", "720p", "1080p"}
			durations := []int{4, 5, 6, 8, 10}
			if schema, ok := item.BillingUsageSchema["aspect_ratio"]; ok && len(schema.Enum) > 0 {
				ratios = schema.Enum
			}
			if schema, ok := item.BillingUsageSchema["resolution"]; ok && len(schema.Enum) > 0 {
				resolutions = schema.Enum
			}
			lowerModel := strings.ToLower(item.ModelName)
			supportsRefImage := true
			supportsRefVideo := false
			supportsRefAudio := false
			maxRefImages := 1
			modes := []string{"omni_reference", "text_to_video"}

			switch {
			case strings.Contains(lowerModel, "seedance-2") || strings.Contains(lowerModel, "seedance_2") || strings.Contains(lowerModel, "seedance-2.5"):
				supportsRefVideo = true
				supportsRefAudio = true
				maxRefImages = 9
				modes = []string{"omni_reference", "first_last_frame", "text_to_video"}
			case lowerModel == "grok-imagine-video":
				supportsRefVideo = true
				maxRefImages = 1
				modes = []string{"omni_reference", "text_to_video"}
			case strings.Contains(lowerModel, "seedance") || strings.HasPrefix(lowerModel, "kling") || strings.HasPrefix(lowerModel, "vidu") || strings.Contains(lowerModel, "hailuo") || strings.HasPrefix(lowerModel, "wan"):
				maxRefImages = 2
				if strings.HasPrefix(lowerModel, "vidu") {
					maxRefImages = 7
				}
				modes = []string{"omni_reference", "first_last_frame", "text_to_video"}
			}

			videoEntry := StudioCatalogModel{
				ModelName:              item.ModelName,
				Kind:                   model.StudioKindVideo,
				Series:                 series,
				VendorName:             vendor.Name,
				VendorIcon:             vendor.Icon,
				Icon:                   item.Icon,
				Description:            item.Description,
				EnableGroups:           groups,
				Modes:                  modes,
				Durations:              durations,
				AspectRatios:           ratios,
				Resolutions:            resolutions,
				SupportsReferenceImage: supportsRefImage,
				SupportsReferenceVideo: supportsRefVideo,
				SupportsReferenceAudio: supportsRefAudio,
				MaxReferenceImages:     maxRefImages,
				UsageSchema:            item.BillingUsageSchema,
			}
			videoModels = append(videoModels, videoEntry)
			videoByName[item.ModelName] = videoEntry
		}

		if isLikelyImageModel(item.ModelName, item.SupportedEndpointTypes, plugins) {
			sizes := []string{"1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"}
			if schema, ok := item.BillingUsageSchema["size"]; ok && len(schema.Enum) > 0 {
				sizes = schema.Enum
			}
			imageEntry := StudioCatalogModel{
				ModelName:              item.ModelName,
				Kind:                   model.StudioKindImage,
				Series:                 series,
				VendorName:             vendor.Name,
				VendorIcon:             vendor.Icon,
				Icon:                   item.Icon,
				Description:            item.Description,
				EnableGroups:           groups,
				Modes:                  []string{"text_to_image", "image_to_image"},
				Sizes:                  sizes,
				Qualities:              []string{"auto", "standard", "hd"},
				MaxCount:               4,
				SupportsReferenceImage: true,
				MaxReferenceImages:     9,
				UsageSchema:            item.BillingUsageSchema,
			}
			imageModels = append(imageModels, imageEntry)
			imageByName[item.ModelName] = imageEntry
		}
	}

	data := gin.H{
		"video_models":   videoModels,
		"image_models":   imageModels,
		"retention_days": model.StudioRetentionDays,
	}
	if rawTokenID := strings.TrimSpace(c.Query("token_id")); rawTokenID != "" {
		if tokenID, err := strconv.Atoi(rawTokenID); err == nil && tokenID > 0 {
			data["token_models"] = resolveStudioTokenModels(c, tokenID, pricingByName, vendorByID, videoByName, imageByName)
		} else {
			data["token_models"] = []StudioCatalogModel{}
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    data,
	})
}

func ListStudioGroups(c *gin.Context) {
	userId := c.GetInt("id")
	groups, defaultCount, totalCount, err := model.ListStudioGroupsWithCounts(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"groups":        groups,
			"default_count": defaultCount,
			"total_count":   totalCount,
		},
	})
}

func CreateStudioGroup(c *gin.Context) {
	userId := c.GetInt("id")
	var req studioGroupRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > studioMaxGroupNameLen {
		common.ApiErrorT(c, "Group name must be between 1 and 100 characters")
		return
	}
	if len([]rune(strings.TrimSpace(req.Description))) > studioMaxGroupDescLen {
		common.ApiErrorT(c, "Group description is too long")
		return
	}
	group, err := model.CreateStudioGroup(userId, name, req.Description)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    group,
	})
}

func UpdateStudioGroup(c *gin.Context) {
	userId := c.GetInt("id")
	groupId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || groupId <= 0 {
		common.ApiErrorT(c, "Invalid group ID")
		return
	}
	var req studioGroupRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > studioMaxGroupNameLen {
		common.ApiErrorT(c, "Group name must be between 1 and 100 characters")
		return
	}
	if len([]rune(strings.TrimSpace(req.Description))) > studioMaxGroupDescLen {
		common.ApiErrorT(c, "Group description is too long")
		return
	}
	group, err := model.UpdateStudioGroup(userId, groupId, name, req.Description)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Group not found"))
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    group,
	})
}

func DeleteStudioGroup(c *gin.Context) {
	userId := c.GetInt("id")
	groupId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || groupId <= 0 {
		common.ApiErrorT(c, "Invalid group ID")
		return
	}
	if err := model.DeleteStudioGroup(userId, groupId); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Group not found"))
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

func ListStudioItems(c *gin.Context) {
	userId := c.GetInt("id")
	query := model.StudioItemQuery{
		UserId:       userId,
		Kind:         strings.ToLower(strings.TrimSpace(c.Query("kind"))),
		FavoriteOnly: strings.EqualFold(strings.TrimSpace(c.Query("favorite")), "true") || c.Query("favorite") == "1",
		Keyword:      c.Query("keyword"),
	}
	if rawGroup := strings.TrimSpace(c.Query("group_id")); rawGroup != "" && rawGroup != "all" {
		parsed, err := strconv.ParseInt(rawGroup, 10, 64)
		if err != nil || parsed < 0 {
			common.ApiErrorT(c, "Invalid group ID")
			return
		}
		query.GroupId = &parsed
	}
	if p, err := strconv.Atoi(c.Query("p")); err == nil && p > 0 {
		query.Page = p
	}
	if pageSize, err := strconv.Atoi(c.Query("page_size")); err == nil && pageSize > 0 {
		query.PageSize = pageSize
	}

	result, err := model.ListStudioItems(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]StudioItemResponse, 0, len(result.Items))
	for _, item := range result.Items {
		items = append(items, hydrateStudioItem(userId, item))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":          items,
			"total":          result.Total,
			"favorite_total": result.FavoriteTotal,
			"retention_days": model.StudioRetentionDays,
		},
	})
}

func CreateStudioItem(c *gin.Context) {
	userId := c.GetInt("id")
	var req studioCreateItemRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	kind := strings.ToLower(strings.TrimSpace(req.Kind))
	if kind != model.StudioKindVideo && kind != model.StudioKindImage {
		common.ApiErrorT(c, "Invalid studio item kind")
		return
	}
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		common.ApiErrorT(c, "Model is required")
		return
	}
	prompt := strings.TrimSpace(req.Prompt)
	if len([]rune(prompt)) > studioMaxPromptRunes {
		common.ApiErrorT(c, "Prompt is too long")
		return
	}
	if req.GroupId < 0 {
		common.ApiErrorT(c, "Invalid group ID")
		return
	}
	if req.GroupId > 0 {
		if _, err := model.GetStudioGroupById(userId, req.GroupId); err != nil {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Group not found"))
			return
		}
	}
	trimmedTaskID := strings.TrimSpace(req.TaskID)
	var sharedAt int64
	if req.SharedToPlaza {
		if errMsg := validateStudioVideoForPlaza(userId, kind, trimmedTaskID, false); errMsg != "" {
			common.ApiErrorT(c, errMsg)
			return
		}
		sharedAt = common.GetTimestamp()
	}

	persistedMedia, err := persistStudioMediaAssets(userId, req.Media)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	paramsBytes, err := common.Marshal(req.Params)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	mediaBytes, err := common.Marshal(persistedMedia)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	item := &model.StudioItem{
		UserId:        userId,
		GroupId:       req.GroupId,
		Kind:          kind,
		Mode:          strings.TrimSpace(req.Mode),
		Model:         modelName,
		Vendor:        strings.TrimSpace(req.Vendor),
		TokenId:       max(req.TokenId, 0),
		TokenName:     strings.TrimSpace(req.TokenName),
		Prompt:        prompt,
		ParamsJSON:    string(paramsBytes),
		TaskID:        trimmedTaskID,
		Status:        studioAllowedStatus(req.Status),
		Progress:      strings.TrimSpace(req.Progress),
		FailReason:    strings.TrimSpace(req.FailReason),
		MediaJSON:     string(mediaBytes),
		Favorite:      false,
		SharedToPlaza: req.SharedToPlaza,
		SharedAt:      sharedAt,
	}
	if err := model.CreateStudioItem(item); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    hydrateStudioItem(userId, item),
	})
}

func UpdateStudioItem(c *gin.Context) {
	userId := c.GetInt("id")
	itemId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || itemId <= 0 {
		common.ApiErrorT(c, "Invalid item ID")
		return
	}
	var req studioUpdateItemRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	updates := map[string]any{}
	if req.GroupId != nil {
		if *req.GroupId < 0 {
			common.ApiErrorT(c, "Invalid group ID")
			return
		}
		if *req.GroupId > 0 {
			if _, err := model.GetStudioGroupById(userId, *req.GroupId); err != nil {
				common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Group not found"))
				return
			}
		}
		updates["group_id"] = *req.GroupId
	}
	if req.Favorite != nil {
		updates["favorite"] = *req.Favorite
	}
	if req.SharedToPlaza != nil {
		if *req.SharedToPlaza {
			existing, getErr := model.GetStudioItemById(userId, itemId)
			if getErr != nil {
				if errors.Is(getErr, gorm.ErrRecordNotFound) {
					common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Item not found"))
					return
				}
				common.ApiError(c, getErr)
				return
			}
			taskID := existing.TaskID
			if req.TaskID != nil && strings.TrimSpace(*req.TaskID) != "" {
				taskID = strings.TrimSpace(*req.TaskID)
			}
			if errMsg := validateStudioVideoForPlaza(userId, existing.Kind, taskID, true); errMsg != "" {
				common.ApiErrorT(c, errMsg)
				return
			}
			updates["shared_to_plaza"] = true
			if existing.SharedAt == 0 {
				updates["shared_at"] = common.GetTimestamp()
			}
		} else {
			updates["shared_to_plaza"] = false
			updates["shared_at"] = int64(0)
		}
	}
	if req.TaskID != nil {
		updates["task_id"] = strings.TrimSpace(*req.TaskID)
	}
	if req.Status != nil {
		updates["status"] = studioAllowedStatus(*req.Status)
	}
	if req.Progress != nil {
		updates["progress"] = strings.TrimSpace(*req.Progress)
	}
	if req.FailReason != nil {
		updates["fail_reason"] = strings.TrimSpace(*req.FailReason)
	}
	if req.Media != nil {
		persistedMedia, mediaErr := persistStudioMediaAssets(userId, *req.Media)
		if mediaErr != nil {
			common.ApiError(c, mediaErr)
			return
		}
		mediaBytes, marshalErr := common.Marshal(persistedMedia)
		if marshalErr != nil {
			common.ApiError(c, marshalErr)
			return
		}
		updates["media_json"] = string(mediaBytes)
	}
	if len(updates) == 0 {
		existing, getErr := model.GetStudioItemById(userId, itemId)
		if getErr != nil {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Item not found"))
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": hydrateStudioItem(userId, existing)})
		return
	}

	updated, err := model.UpdateStudioItemFields(userId, itemId, updates)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Item not found"))
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    hydrateStudioItem(userId, updated),
	})
}

func SyncStudioItem(c *gin.Context) {
	userId := c.GetInt("id")
	itemId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || itemId <= 0 {
		common.ApiErrorT(c, "Invalid item ID")
		return
	}
	item, err := model.GetStudioItemById(userId, itemId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Item not found"))
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    hydrateStudioItem(userId, item),
	})
}

func DeleteStudioItem(c *gin.Context) {
	userId := c.GetInt("id")
	itemId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || itemId <= 0 {
		common.ApiErrorT(c, "Invalid item ID")
		return
	}
	deleted, err := model.DeleteStudioItem(userId, itemId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Item not found"))
			return
		}
		common.ApiError(c, err)
		return
	}
	removeOwnedStudioMediaFiles(userId, deleted.MediaJSON)
	removeStudioCachedTaskVideos(deleted.TaskID)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

func GetStudioItemVideoContent(c *gin.Context) {
	itemId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || itemId <= 0 {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	var ownerUserId int
	if viewerUserId := c.GetInt("id"); viewerUserId > 0 {
		if rawUID := strings.TrimSpace(c.Query("uid")); rawUID != "" && rawUID != strconv.Itoa(viewerUserId) {
			c.Header("Cache-Control", "private, no-store")
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		ownerUserId = viewerUserId
	} else {
		rawUID := c.Query("uid")
		uid, uidErr := strconv.Atoi(rawUID)
		if uidErr != nil || uid <= 0 || rawUID != strconv.Itoa(uid) ||
			!verifyStudioCapability(c.Query("exp"), c.Query("sig"), studioItemVideoCapScope, rawUID, strconv.FormatInt(itemId, 10)) {
			c.Header("Cache-Control", "private, no-store")
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		ownerUserId = uid
	}

	item, err := model.GetStudioItemById(ownerUserId, itemId)
	if err != nil || item == nil || strings.TrimSpace(item.TaskID) == "" {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	task, exists, err := model.GetByTaskId(item.UserId, item.TaskID)
	if err != nil || !exists || task == nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	artifactKey := resolveTaskVideoArtifactKey(task)
	if artifactKey == "" {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	serveCachedStudioTaskVideo(c, task, artifactKey)
}

func GetStudioMedia(c *gin.Context) {
	fileName := strings.TrimSpace(c.Param("name"))
	matches := studioMediaFilenamePattern.FindStringSubmatch(fileName)
	if len(matches) != 3 {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	ownerUserId := matches[1]
	if viewerUserId := c.GetInt("id"); viewerUserId > 0 {
		if ownerUserId != strconv.Itoa(viewerUserId) {
			c.Header("Cache-Control", "private, no-store")
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
	} else if !verifyStudioCapability(c.Query("exp"), c.Query("sig"), studioMediaCapScope, ownerUserId, fileName) {
		c.Header("Cache-Control", "private, no-store")
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	var contentType string
	switch matches[2] {
	case "png":
		contentType = "image/png"
	case "jpg":
		contentType = "image/jpeg"
	case "webp":
		contentType = "image/webp"
	case "gif":
		contentType = "image/gif"
	default:
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	fullPath := filepath.Join(studioMediaDir(), filepath.Base(fileName))
	info, statErr := os.Stat(fullPath)
	if statErr != nil || info.IsDir() {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	if time.Since(info.ModTime()) >= time.Duration(model.StudioRetentionSeconds)*time.Second {
		_ = os.Remove(fullPath)
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	data, err := os.ReadFile(fullPath)
	if err != nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("Content-Security-Policy", "sandbox; default-src 'none'")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, contentType, data)
}

func StartStudioCleanupTask() {
	studioCleanupOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), common.LogText("studio expired media cleanup task started: retention=%dd, interval=%s", model.StudioRetentionDays, studioCleanupInterval))
			ticker := time.NewTicker(studioCleanupInterval)
			defer ticker.Stop()

			runStudioCleanupOnce()
			for range ticker.C {
				runStudioCleanupOnce()
			}
		})
	})
}

func runStudioCleanupOnce() {
	if !studioCleanupRunning.CompareAndSwap(false, true) {
		return
	}
	defer studioCleanupRunning.Store(false)

	deleted, err := CleanupExpiredStudioItems()
	if err != nil {
		logger.LogWarn(context.Background(), common.LogText("studio expired media cleanup failed: %v", err))
		return
	}
	if deleted > 0 {
		logger.LogInfo(context.Background(), common.LogText("studio expired media cleanup removed %d expired records", deleted))
	}
}

func CleanupExpiredStudioItems() (int, error) {
	now := common.GetTimestamp()
	cutoff := model.StudioRetentionCutoff(now)
	totalDeleted := 0

	for {
		expired, err := model.DeleteExpiredStudioItems(cutoff, studioCleanupBatchSize)
		if err != nil {
			return totalDeleted, err
		}
		if len(expired) == 0 {
			break
		}
		for _, item := range expired {
			removeOwnedStudioMediaFiles(item.UserId, item.MediaJSON)
			removeStudioCachedTaskVideos(item.TaskID)
		}
		totalDeleted += len(expired)
		if len(expired) < studioCleanupBatchSize {
			break
		}
	}

	cutoffTime := time.Unix(cutoff, 0)
	cleanupExpiredStudioMediaFiles(cutoffTime)
	cleanupExpiredStudioVideoCacheFiles(cutoffTime)
	return totalDeleted, nil
}

func cleanupExpiredStudioMediaFiles(cutoff time.Time) {
	dir := studioMediaDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !studioMediaFilenamePattern.MatchString(name) {
			continue
		}
		info, infoErr := entry.Info()
		if infoErr != nil {
			continue
		}
		if !info.ModTime().After(cutoff) {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func ListStudioPlazaVideos(c *gin.Context) {
	viewerUserId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= common.RoleAdminUser

	query := model.StudioPlazaQuery{
		Model:   strings.TrimSpace(c.Query("model")),
		Keyword: c.Query("keyword"),
	}
	if strings.EqualFold(strings.TrimSpace(c.Query("mine")), "true") || c.Query("mine") == "1" {
		query.OwnerUserId = viewerUserId
	}
	if p, err := strconv.Atoi(c.Query("p")); err == nil && p > 0 {
		query.Page = p
	}
	if pageSize, err := strconv.Atoi(c.Query("page_size")); err == nil && pageSize > 0 {
		query.PageSize = pageSize
	}

	result, err := model.ListSharedStudioVideos(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	userIds := make([]int, 0, len(result.Items))
	for _, item := range result.Items {
		userIds = append(userIds, item.UserId)
	}
	authorNames, _ := model.GetStudioAuthorNames(userIds)

	items := make([]StudioPlazaItemResponse, 0, len(result.Items))
	warmQueued := 0
	for _, item := range result.Items {
		params := map[string]any{}
		if strings.TrimSpace(item.ParamsJSON) != "" {
			_ = common.UnmarshalJsonStr(item.ParamsJSON, &params)
		}
		authorName := authorNames[item.UserId]
		if authorName == "" {
			authorName = fmt.Sprintf("User #%d", item.UserId)
		}
		sharedAt := item.SharedAt
		if sharedAt == 0 {
			sharedAt = item.CreatedAt
		}
		isOwner := item.UserId == viewerUserId
		expiresAt := item.CreatedAt + model.StudioRetentionSeconds
		videoURL := buildStudioSignedURL(
			fmt.Sprintf("/api/studio/plaza/%d/content", item.ID),
			studioPlazaCapScope,
			expiresAt,
			strconv.FormatInt(item.ID, 10),
		)
		if warmQueued < studioVideoWarmConcurrency && strings.TrimSpace(item.TaskID) != "" {
			if _, cached := findStudioCachedVideo(item.TaskID, "video"); !cached {
				if task, exists, taskErr := model.GetByTaskId(item.UserId, item.TaskID); taskErr == nil && exists && task != nil {
					if artifactKey := resolveTaskVideoArtifactKey(task); artifactKey != "" {
						warmStudioTaskVideoCacheAsync(task, artifactKey)
						warmQueued++
					}
				}
			}
		}
		items = append(items, StudioPlazaItemResponse{
			ID:         item.ID,
			Mode:       item.Mode,
			Model:      item.Model,
			Vendor:     item.Vendor,
			Prompt:     item.Prompt,
			Params:     params,
			VideoURL:   videoURL,
			AuthorName: authorName,
			IsOwner:    isOwner,
			CanUnshare: isOwner || isAdmin,
			SharedAt:   sharedAt,
			CreatedAt:  item.CreatedAt,
			ExpiresAt:  expiresAt,
		})
	}

	models := result.AvailableModels
	if models == nil {
		models = []string{}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":          items,
			"total":          result.Total,
			"models":         models,
			"retention_days": model.StudioRetentionDays,
		},
	})
}

func GetStudioPlazaVideoContent(c *gin.Context) {
	itemId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || itemId <= 0 {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	if c.GetInt("id") <= 0 && !verifyStudioCapability(c.Query("exp"), c.Query("sig"), studioPlazaCapScope, strconv.FormatInt(itemId, 10)) {
		c.Header("Cache-Control", "private, no-store")
		c.AbortWithStatus(http.StatusUnauthorized)
		return
	}
	item, err := model.GetSharedStudioVideoById(itemId)
	if err != nil || item == nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	task, exists, err := model.GetByTaskId(item.UserId, item.TaskID)
	if err != nil || !exists || task == nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	artifactKey := resolveTaskVideoArtifactKey(task)
	if artifactKey == "" {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	c.Header("Referrer-Policy", "no-referrer")
	serveCachedStudioTaskVideo(c, task, artifactKey)
}

func UnshareStudioPlazaVideo(c *gin.Context) {
	viewerUserId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= common.RoleAdminUser
	itemId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || itemId <= 0 {
		common.ApiErrorT(c, "Invalid item ID")
		return
	}
	if err := model.UnshareStudioVideo(itemId, viewerUserId, isAdmin); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Item not found"))
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}
