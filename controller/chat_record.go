package controller

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

type ChatRecordWireItem struct {
	Id               int                         `json:"id"`
	UserId           int                         `json:"user_id"`
	Username         string                      `json:"username"`
	TokenId          int                         `json:"token_id"`
	TokenName        string                      `json:"token_name"`
	ChannelId        int                         `json:"channel_id"`
	ModelName        string                      `json:"model_name"`
	Source           string                      `json:"source"`
	Format           string                      `json:"format"`
	RequestPath      string                      `json:"request_path"`
	RequestId        string                      `json:"request_id"`
	IsStream         bool                        `json:"is_stream"`
	StatusCode       int                         `json:"status_code"`
	PromptTokens     int                         `json:"prompt_tokens"`
	CompletionTokens int                         `json:"completion_tokens"`
	EncryptedPayload string                      `json:"encrypted_payload"`
	KeyFingerprint   string                      `json:"key_fingerprint"`
	Messages         []service.ChatRecordMessage `json:"messages,omitempty"`
	ResponseContent  string                      `json:"response_content,omitempty"`
	ReasoningContent string                      `json:"reasoning_content,omitempty"`
	Truncated        bool                        `json:"truncated"`
	CreatedAt        int64                       `json:"created_at"`
}

type UpdateChatRecordTargetRequest struct {
	Enabled bool `json:"enabled"`
}

type ChatVaultSetupChallengeContext struct {
	SignPublicKey    string `json:"sign_public_key"`
	EncryptPublicKey string `json:"encrypt_public_key"`
}

type ChatVaultExportContext struct {
	Format            string `json:"format"`
	DeleteAfterExport bool   `json:"delete_after_export"`
	IDs               []int  `json:"ids,omitempty"`
	UserId            int    `json:"user_id,omitempty"`
	Username          string `json:"username,omitempty"`
	ModelName         string `json:"model_name,omitempty"`
	Source            string `json:"source,omitempty"`
	FormatFilter      string `json:"format_filter,omitempty"`
	Keyword           string `json:"keyword,omitempty"`
	StartTimestamp    int64  `json:"start_timestamp,omitempty"`
	EndTimestamp      int64  `json:"end_timestamp,omitempty"`
}

type ChatVaultChallengeRequest struct {
	Purpose       string                          `json:"purpose"`
	SetupContext  *ChatVaultSetupChallengeContext `json:"setup_context,omitempty"`
	ExportContext *ChatVaultExportContext         `json:"export_context,omitempty"`
}

type ChatVaultSetupRequest struct {
	SignPublicKey    string `json:"sign_public_key"`
	EncryptPublicKey string `json:"encrypt_public_key"`
	FlowToken        string `json:"flow_token"`
	Signature        string `json:"signature"`
}

type ChatVaultUnlockRequest struct {
	FlowToken string `json:"flow_token"`
	Signature string `json:"signature"`
}

type ExportChatRecordsRequest struct {
	Format            string `json:"format"`
	DeleteAfterExport *bool  `json:"delete_after_export"`
	IDs               []int  `json:"ids"`
	UserId            int    `json:"user_id"`
	Username          string `json:"username"`
	ModelName         string `json:"model_name"`
	Source            string `json:"source"`
	FormatFilter      string `json:"format_filter"`
	Keyword           string `json:"keyword"`
	StartTimestamp    int64  `json:"start_timestamp"`
	EndTimestamp      int64  `json:"end_timestamp"`
	VaultFlowToken    string `json:"vault_flow_token"`
	VaultSignature    string `json:"vault_signature"`
}

type ChatRecordsExportChunkRequest struct {
	JobToken           string `json:"job_token"`
	AckDeleteLastBatch bool   `json:"ack_delete_last_batch"`
	BatchSize          int    `json:"batch_size"`
}

type ChatRecordsExportFinishRequest struct {
	JobToken           string `json:"job_token"`
	AckDeleteLastBatch bool   `json:"ack_delete_last_batch"`
}

type DeleteChatRecordsRequest struct {
	IDs            []int  `json:"ids"`
	UserId         int    `json:"user_id"`
	Username       string `json:"username"`
	ModelName      string `json:"model_name"`
	Source         string `json:"source"`
	FormatFilter   string `json:"format_filter"`
	Keyword        string `json:"keyword"`
	StartTimestamp int64  `json:"start_timestamp"`
	EndTimestamp   int64  `json:"end_timestamp"`
	DeleteAll      bool   `json:"delete_all"`
}

func normalizeChatVaultExportContext(ctx ChatVaultExportContext) (ChatVaultExportContext, error) {
	format := strings.ToLower(strings.TrimSpace(ctx.Format))
	if format == "" {
		format = "markdown"
	}
	if format != "jsonl" && format != "json" && format != "markdown" {
		return ChatVaultExportContext{}, common.NewMessage("Unsupported export format")
	}
	normalizedIDs := make([]int, 0, len(ctx.IDs))
	for _, id := range ctx.IDs {
		if id > 0 {
			normalizedIDs = append(normalizedIDs, id)
		}
	}
	slices.Sort(normalizedIDs)
	normalizedIDs = slices.Compact(normalizedIDs)

	return ChatVaultExportContext{
		Format:            format,
		DeleteAfterExport: ctx.DeleteAfterExport,
		IDs:               normalizedIDs,
		UserId:            ctx.UserId,
		Username:          strings.TrimSpace(ctx.Username),
		ModelName:         strings.TrimSpace(ctx.ModelName),
		Source:            strings.TrimSpace(ctx.Source),
		FormatFilter:      strings.TrimSpace(ctx.FormatFilter),
		Keyword:           strings.TrimSpace(ctx.Keyword),
		StartTimestamp:    ctx.StartTimestamp,
		EndTimestamp:      ctx.EndTimestamp,
	}, nil
}

func requireAdminSessionForChatVault(c *gin.Context) (service.AuthIdentity, bool) {
	identity, ok := middleware.GetSessionAuthIdentity(c)
	if !ok {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "An active browser admin session is required",
		})
		return service.AuthIdentity{}, false
	}
	return identity, true
}

func requireUnlockedChatVault(c *gin.Context) (service.AuthIdentity, *model.ChatRecordVault, bool) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return service.AuthIdentity{}, nil, false
	}
	vault, err := model.GetChatRecordVault()
	if err != nil {
		if errors.Is(err, model.ErrChatRecordVaultNotConfigured) {
			c.JSON(http.StatusForbidden, gin.H{
				"success": false,
				"code":    "CHAT_VAULT_NOT_CONFIGURED",
				"message": "Chat records vault key is not configured",
			})
			return service.AuthIdentity{}, nil, false
		}
		common.ApiError(c, err)
		return service.AuthIdentity{}, nil, false
	}
	if _, unlocked := service.ValidateChatVaultSession(c, identity, vault); !unlocked {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"code":    "CHAT_VAULT_LOCKED",
			"message": "Chat records vault is locked. Verify with your local private key first.",
		})
		return service.AuthIdentity{}, nil, false
	}
	return identity, vault, true
}

func buildChatRecordWireItem(rec *model.ChatRecord) ChatRecordWireItem {
	item := ChatRecordWireItem{
		Id:               rec.Id,
		UserId:           rec.UserId,
		Username:         rec.Username,
		TokenId:          rec.TokenId,
		TokenName:        rec.TokenName,
		ChannelId:        rec.ChannelId,
		ModelName:        rec.ModelName,
		Source:           rec.Source,
		Format:           rec.Format,
		RequestPath:      rec.RequestPath,
		RequestId:        rec.RequestId,
		IsStream:         rec.IsStream,
		StatusCode:       rec.StatusCode,
		PromptTokens:     rec.PromptTokens,
		CompletionTokens: rec.CompletionTokens,
		EncryptedPayload: string(rec.EncryptedPayload),
		KeyFingerprint:   rec.KeyFingerprint,
		Truncated:        rec.Truncated,
		CreatedAt:        rec.CreatedAt,
	}
	// Legacy fallback only for records saved before E2EE was enabled.
	if item.EncryptedPayload == "" {
		if strings.TrimSpace(string(rec.RequestMessages)) != "" {
			var msgs []service.ChatRecordMessage
			if err := common.Unmarshal([]byte(rec.RequestMessages), &msgs); err == nil && msgs != nil {
				item.Messages = msgs
			}
		}
		item.ResponseContent = string(rec.ResponseContent)
		item.ReasoningContent = string(rec.ReasoningContent)
	}
	return item
}

func GetChatVaultStatus(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	vault, err := model.GetChatRecordVault()
	if err != nil {
		if errors.Is(err, model.ErrChatRecordVaultNotConfigured) {
			c.JSON(http.StatusOK, gin.H{
				"success": true,
				"message": "",
				"data": gin.H{
					"configured":        false,
					"fingerprint":       "",
					"unlocked":          false,
					"unlock_expires_at": 0,
				},
			})
			return
		}
		common.ApiError(c, err)
		return
	}

	expiresAt, unlocked := service.ValidateChatVaultSession(c, identity, vault)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"configured":        true,
			"fingerprint":       vault.Fingerprint,
			"unlocked":          unlocked,
			"unlock_expires_at": expiresAt,
		},
	})
}

func CreateChatVaultChallenge(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	var req ChatVaultChallengeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	purpose := strings.TrimSpace(req.Purpose)
	var contextHash string
	var err error

	switch purpose {
	case service.ChatVaultPurposeSetup:
		if _, vaultErr := model.GetChatRecordVault(); vaultErr == nil {
			c.JSON(http.StatusConflict, gin.H{
				"success": false,
				"message": "Chat records vault key is already configured",
			})
			return
		}
		if req.SetupContext == nil {
			common.ApiErrorT(c, "Invalid vault public key format")
			return
		}
		if _, _, _, keyErr := service.ParseAndValidateVaultPublicKeys(req.SetupContext.SignPublicKey, req.SetupContext.EncryptPublicKey); keyErr != nil {
			common.ApiErrorT(c, "Invalid vault public key format")
			return
		}
		contextHash, err = service.ComputeChatVaultContextHash(ChatVaultSetupChallengeContext{
			SignPublicKey:    strings.TrimSpace(req.SetupContext.SignPublicKey),
			EncryptPublicKey: strings.TrimSpace(req.SetupContext.EncryptPublicKey),
		})
	case service.ChatVaultPurposeUnlock:
		if _, vaultErr := model.GetChatRecordVault(); vaultErr != nil {
			if errors.Is(vaultErr, model.ErrChatRecordVaultNotConfigured) {
				c.JSON(http.StatusForbidden, gin.H{
					"success": false,
					"code":    "CHAT_VAULT_NOT_CONFIGURED",
					"message": "Chat records vault key is not configured",
				})
				return
			}
			common.ApiError(c, vaultErr)
			return
		}
		contextHash, err = service.ComputeChatVaultContextHash(nil)
	case service.ChatVaultPurposeExport:
		_, _, unlocked := requireUnlockedChatVault(c)
		if !unlocked {
			return
		}
		if req.ExportContext == nil {
			common.ApiErrorT(c, "Invalid request parameters")
			return
		}
		normalized, normErr := normalizeChatVaultExportContext(*req.ExportContext)
		if normErr != nil {
			common.ApiError(c, normErr)
			return
		}
		contextHash, err = service.ComputeChatVaultContextHash(normalized)
	default:
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	if err != nil {
		common.ApiError(c, err)
		return
	}

	flowToken, challenge, expiresAt, err := service.CreateChatVaultChallenge(identity, purpose, contextHash)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"flow_token":   flowToken,
			"challenge":    challenge,
			"context_hash": contextHash,
			"user_id":      identity.UserID,
			"session_id":   identity.SessionID,
			"expires_at":   expiresAt,
		},
	})
}

func SetupChatVault(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	var req ChatVaultSetupRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	signPubPEM := strings.TrimSpace(req.SignPublicKey)
	encPubPEM := strings.TrimSpace(req.EncryptPublicKey)
	signPub, _, fingerprint, err := service.ParseAndValidateVaultPublicKeys(signPubPEM, encPubPEM)
	if err != nil {
		common.ApiErrorT(c, "Invalid vault public key format")
		return
	}

	expectedHash, err := service.ComputeChatVaultContextHash(ChatVaultSetupChallengeContext{
		SignPublicKey:    signPubPEM,
		EncryptPublicKey: encPubPEM,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if err := service.ConsumeAndVerifyChatVaultChallenge(
		identity,
		service.ChatVaultPurposeSetup,
		req.FlowToken,
		expectedHash,
		req.Signature,
		signPub,
	); err != nil {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "Private key verification failed",
		})
		return
	}

	vault, err := model.CreateChatRecordVault(signPubPEM, encPubPEM, fingerprint, identity.UserID)
	if err != nil {
		if errors.Is(err, model.ErrChatRecordVaultAlreadyConfigured) {
			c.JSON(http.StatusConflict, gin.H{
				"success": false,
				"message": "Chat records vault key is already configured",
			})
			return
		}
		common.ApiError(c, err)
		return
	}

	expiresAt, err := service.IssueChatVaultSession(c, identity, vault.Fingerprint)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	recordManageAudit(c, "chat_record.vault_setup", map[string]any{
		"fingerprint": vault.Fingerprint[:16],
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"configured":        true,
			"fingerprint":       vault.Fingerprint,
			"unlocked":          true,
			"unlock_expires_at": expiresAt,
		},
	})
}

func UnlockChatVault(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	vault, err := model.GetChatRecordVault()
	if err != nil {
		if errors.Is(err, model.ErrChatRecordVaultNotConfigured) {
			c.JSON(http.StatusForbidden, gin.H{
				"success": false,
				"code":    "CHAT_VAULT_NOT_CONFIGURED",
				"message": "Chat records vault key is not configured",
			})
			return
		}
		common.ApiError(c, err)
		return
	}

	var req ChatVaultUnlockRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	expectedHash, err := service.ComputeChatVaultContextHash(nil)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if err := service.ConsumeAndVerifyChatVaultChallenge(
		identity,
		service.ChatVaultPurposeUnlock,
		req.FlowToken,
		expectedHash,
		req.Signature,
		nil,
	); err != nil {
		recordManageAudit(c, "chat_record.vault_unlock_failed", map[string]any{
			"fingerprint": vault.Fingerprint[:16],
		})
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "Private key verification failed",
		})
		return
	}

	expiresAt, err := service.IssueChatVaultSession(c, identity, vault.Fingerprint)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	recordManageAudit(c, "chat_record.vault_unlock", map[string]any{
		"fingerprint": vault.Fingerprint[:16],
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"configured":        true,
			"fingerprint":       vault.Fingerprint,
			"unlocked":          true,
			"unlock_expires_at": expiresAt,
		},
	})
}

func LockChatVault(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	service.ClearChatVaultSession(c, identity)
	recordManageAudit(c, "chat_record.vault_lock", map[string]any{})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"unlocked": false,
		},
	})
}

func parseChatRecordFilterFromQuery(c *gin.Context) model.ChatRecordFilter {
	userID, _ := strconv.Atoi(strings.TrimSpace(c.Query("user_id")))
	startTS, _ := strconv.ParseInt(strings.TrimSpace(c.Query("start_timestamp")), 10, 64)
	endTS, _ := strconv.ParseInt(strings.TrimSpace(c.Query("end_timestamp")), 10, 64)
	return model.ChatRecordFilter{
		UserId:         userID,
		Username:       c.Query("username"),
		ModelName:      c.Query("model_name"),
		Source:         c.Query("source"),
		Format:         c.Query("format"),
		Keyword:        c.Query("keyword"),
		StartTimestamp: startTS,
		EndTimestamp:   endTS,
	}
}

func GetChatRecords(c *gin.Context) {
	if _, _, unlocked := requireUnlockedChatVault(c); !unlocked {
		return
	}
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	filter := parseChatRecordFilterFromQuery(c)

	records, total, err := model.ListChatRecords(filter, page, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	stats, err := model.GetChatRecordStats()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	items := make([]ChatRecordWireItem, 0, len(records))
	for _, rec := range records {
		items = append(items, buildChatRecordWireItem(rec))
	}

	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":     items,
			"total":     total,
			"page":      page,
			"page_size": pageSize,
			"stats":     stats,
		},
	})
}

func GetChatRecordDetail(c *gin.Context) {
	if _, _, unlocked := requireUnlockedChatVault(c); !unlocked {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid chat record ID")
		return
	}
	rec, err := model.GetChatRecordByID(id)
	if err != nil {
		if model.IsRecordNotFoundError(err) {
			c.JSON(http.StatusNotFound, gin.H{
				"success": false,
				"message": "Chat record not found",
			})
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    buildChatRecordWireItem(rec),
	})
}

func GetChatRecordTargets(c *gin.Context) {
	if _, _, unlocked := requireUnlockedChatVault(c); !unlocked {
		return
	}
	targets, err := model.ListChatRecordTargets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	stats, err := model.GetChatRecordStats()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"targets": targets,
			"stats":   stats,
		},
	})
}

func UpdateChatRecordTarget(c *gin.Context) {
	identity, _, unlocked := requireUnlockedChatVault(c)
	if !unlocked {
		return
	}
	userID, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || userID <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	var req UpdateChatRecordTargetRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	if err := model.SetChatRecordTargetEnabled(userID, req.Enabled, identity.UserID); err != nil {
		common.ApiError(c, err)
		return
	}

	username := strconv.Itoa(userID)
	if user, userErr := model.GetUserById(userID, false); userErr == nil && user != nil && user.Username != "" {
		username = user.Username
	}
	action := "chat_record.target_disable"
	if req.Enabled {
		action = "chat_record.target_enable"
	}
	recordManageAudit(c, action, map[string]any{
		"user_id":  userID,
		"username": username,
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"user_id": userID,
			"enabled": req.Enabled,
		},
	})
}

// ExportChatRecords enforces a fresh, single-use, payload-bound local private key
// signature on every export, returns the encrypted records for local client-side
// decryption, and deletes the exact exported IDs from the server by default.
func ExportChatRecords(c *gin.Context) {
	identity, vault, unlocked := requireUnlockedChatVault(c)
	if !unlocked {
		return
	}
	var req ExportChatRecordsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	deleteAfterExport := true
	if req.DeleteAfterExport != nil {
		deleteAfterExport = *req.DeleteAfterExport
	}

	normalizedCtx, err := normalizeChatVaultExportContext(ChatVaultExportContext{
		Format:            req.Format,
		DeleteAfterExport: deleteAfterExport,
		IDs:               req.IDs,
		UserId:            req.UserId,
		Username:          req.Username,
		ModelName:         req.ModelName,
		Source:            req.Source,
		FormatFilter:      req.FormatFilter,
		Keyword:           req.Keyword,
		StartTimestamp:    req.StartTimestamp,
		EndTimestamp:      req.EndTimestamp,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	expectedHash, err := service.ComputeChatVaultContextHash(normalizedCtx)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if err := service.ConsumeAndVerifyChatVaultChallenge(
		identity,
		service.ChatVaultPurposeExport,
		req.VaultFlowToken,
		expectedHash,
		req.VaultSignature,
		nil,
	); err != nil {
		recordManageAudit(c, "chat_record.vault_export_verify_failed", map[string]any{
			"fingerprint": vault.Fingerprint[:16],
		})
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "Private key verification failed",
		})
		return
	}

	filter := model.ChatRecordFilter{
		UserId:         normalizedCtx.UserId,
		Username:       normalizedCtx.Username,
		ModelName:      normalizedCtx.ModelName,
		Source:         normalizedCtx.Source,
		Format:         normalizedCtx.FormatFilter,
		Keyword:        normalizedCtx.Keyword,
		StartTimestamp: normalizedCtx.StartTimestamp,
		EndTimestamp:   normalizedCtx.EndTimestamp,
	}

	records, err := model.ListChatRecordsForExport(filter, normalizedCtx.IDs, 0)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if len(records) == 0 {
		common.ApiErrorT(c, "No chat records found to export")
		return
	}

	items := make([]ChatRecordWireItem, 0, len(records))
	exportedIDs := make([]int, 0, len(records))
	for _, rec := range records {
		items = append(items, buildChatRecordWireItem(rec))
		exportedIDs = append(exportedIDs, rec.Id)
	}

	var deletedCount int64
	if normalizedCtx.DeleteAfterExport {
		deletedCount, err = model.DeleteChatRecordsByIDs(exportedIDs)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		recordManageAudit(c, "chat_record.export_delete", map[string]any{
			"exported": len(exportedIDs),
			"deleted":  deletedCount,
			"format":   normalizedCtx.Format,
		})
	} else {
		recordManageAudit(c, "chat_record.export", map[string]any{
			"exported": len(exportedIDs),
			"format":   normalizedCtx.Format,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"format":         normalizedCtx.Format,
			"exported_count": len(exportedIDs),
			"deleted_count":  deletedCount,
			"items":          items,
		},
	})
}

// StartChatRecordsExport verifies a fresh single-use local private key signature
// and starts a low-impact, keyset-paginated streaming export job covering ALL
// matching records up to the snapshot high-water mark (no 5,000-row cap).
func StartChatRecordsExport(c *gin.Context) {
	identity, vault, unlocked := requireUnlockedChatVault(c)
	if !unlocked {
		return
	}
	var req ExportChatRecordsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	deleteAfterExport := true
	if req.DeleteAfterExport != nil {
		deleteAfterExport = *req.DeleteAfterExport
	}

	normalizedCtx, err := normalizeChatVaultExportContext(ChatVaultExportContext{
		Format:            req.Format,
		DeleteAfterExport: deleteAfterExport,
		IDs:               req.IDs,
		UserId:            req.UserId,
		Username:          req.Username,
		ModelName:         req.ModelName,
		Source:            req.Source,
		FormatFilter:      req.FormatFilter,
		Keyword:           req.Keyword,
		StartTimestamp:    req.StartTimestamp,
		EndTimestamp:      req.EndTimestamp,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	expectedHash, err := service.ComputeChatVaultContextHash(normalizedCtx)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if err := service.ConsumeAndVerifyChatVaultChallenge(
		identity,
		service.ChatVaultPurposeExport,
		req.VaultFlowToken,
		expectedHash,
		req.VaultSignature,
		nil,
	); err != nil {
		recordManageAudit(c, "chat_record.vault_export_verify_failed", map[string]any{
			"fingerprint": vault.Fingerprint[:16],
		})
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "Private key verification failed",
		})
		return
	}

	filter := model.ChatRecordFilter{
		UserId:         normalizedCtx.UserId,
		Username:       normalizedCtx.Username,
		ModelName:      normalizedCtx.ModelName,
		Source:         normalizedCtx.Source,
		Format:         normalizedCtx.FormatFilter,
		Keyword:        normalizedCtx.Keyword,
		StartTimestamp: normalizedCtx.StartTimestamp,
		EndTimestamp:   normalizedCtx.EndTimestamp,
	}

	totalCount, snapshotMaxID, err := model.SnapshotChatRecordExportScope(filter, normalizedCtx.IDs)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if totalCount == 0 || snapshotMaxID <= 0 {
		common.ApiErrorT(c, "No chat records found to export")
		return
	}

	jobToken, err := service.CreateChatVaultExportJob(
		identity,
		vault,
		normalizedCtx.Format,
		normalizedCtx.DeleteAfterExport,
		normalizedCtx.IDs,
		filter,
		totalCount,
		snapshotMaxID,
	)
	if err != nil {
		if errors.Is(err, service.ErrChatExportInProgress) {
			c.JSON(http.StatusConflict, gin.H{
				"success": false,
				"message": "Another chat records export is already in progress. Please wait for it to finish.",
			})
			return
		}
		common.ApiError(c, err)
		return
	}

	// Refresh unlock session cookie since the admin just freshly verified their private key.
	_, _ = service.IssueChatVaultSession(c, identity, vault.Fingerprint)

	recordManageAudit(c, "chat_record.export_start", map[string]any{
		"total":               totalCount,
		"format":              normalizedCtx.Format,
		"delete_after_export": normalizedCtx.DeleteAfterExport,
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"job_token":           jobToken,
			"format":              normalizedCtx.Format,
			"delete_after_export": normalizedCtx.DeleteAfterExport,
			"total_count":         totalCount,
			"snapshot_max_id":     snapshotMaxID,
		},
	})
}

func FetchChatRecordsExportChunk(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	vault, err := model.GetChatRecordVault()
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"code":    "CHAT_VAULT_NOT_CONFIGURED",
			"message": "Chat records vault key is not configured",
		})
		return
	}
	var req ChatRecordsExportChunkRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}
	batchSize := req.BatchSize
	if batchSize <= 0 || batchSize > 500 {
		batchSize = 500
	}

	result, err := service.AdvanceChatVaultExportJob(
		c.Request.Context(),
		identity,
		vault,
		req.JobToken,
		req.AckDeleteLastBatch,
		batchSize,
		4*1024*1024,
	)
	if err != nil {
		if errors.Is(err, service.ErrChatExportJobInvalid) {
			c.JSON(http.StatusForbidden, gin.H{
				"success": false,
				"message": "Chat records export session is invalid or expired",
			})
			return
		}
		common.ApiError(c, err)
		return
	}

	items := make([]ChatRecordWireItem, 0, len(result.Records))
	for _, rec := range result.Records {
		items = append(items, buildChatRecordWireItem(rec))
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"format":         result.Format,
			"items":          items,
			"has_more":       result.HasMore,
			"exported_count": result.ExportedCount,
			"deleted_count":  result.DeletedCount,
			"total_count":    result.TotalCount,
		},
	})
}

func FinishChatRecordsExport(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	vault, err := model.GetChatRecordVault()
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"code":    "CHAT_VAULT_NOT_CONFIGURED",
			"message": "Chat records vault key is not configured",
		})
		return
	}
	var req ChatRecordsExportFinishRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	state, err := service.FinishChatVaultExportJob(
		c.Request.Context(),
		identity,
		vault,
		req.JobToken,
		req.AckDeleteLastBatch,
	)
	if err != nil {
		if errors.Is(err, service.ErrChatExportJobInvalid) {
			c.JSON(http.StatusForbidden, gin.H{
				"success": false,
				"message": "Chat records export session is invalid or expired",
			})
			return
		}
		common.ApiError(c, err)
		return
	}

	if state.DeleteAfterExport {
		recordManageAudit(c, "chat_record.export_delete", map[string]any{
			"exported": state.ExportedCount,
			"deleted":  state.DeletedCount,
			"format":   state.Format,
		})
	} else {
		recordManageAudit(c, "chat_record.export", map[string]any{
			"exported": state.ExportedCount,
			"format":   state.Format,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"format":         state.Format,
			"exported_count": state.ExportedCount,
			"deleted_count":  state.DeletedCount,
		},
	})
}

func CancelChatRecordsExport(c *gin.Context) {
	identity, ok := requireAdminSessionForChatVault(c)
	if !ok {
		return
	}
	var req ChatRecordsExportFinishRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	state, err := service.CancelChatVaultExportJob(identity, req.JobToken)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"message": "",
			"data": gin.H{
				"exported_count": 0,
				"deleted_count":  0,
			},
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"exported_count": state.ExportedCount,
			"deleted_count":  state.DeletedCount,
		},
	})
}

func DeleteChatRecords(c *gin.Context) {
	if _, _, unlocked := requireUnlockedChatVault(c); !unlocked {
		return
	}
	var req DeleteChatRecordsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid request parameters")
		return
	}

	var deleted int64
	var err error
	if len(req.IDs) > 0 {
		deleted, err = model.DeleteChatRecordsByIDs(req.IDs)
	} else {
		filter := model.ChatRecordFilter{
			UserId:         req.UserId,
			Username:       req.Username,
			ModelName:      req.ModelName,
			Source:         req.Source,
			Format:         req.FormatFilter,
			Keyword:        req.Keyword,
			StartTimestamp: req.StartTimestamp,
			EndTimestamp:   req.EndTimestamp,
		}
		hasFilter := filter.UserId > 0 ||
			strings.TrimSpace(filter.Username) != "" ||
			strings.TrimSpace(filter.ModelName) != "" ||
			strings.TrimSpace(filter.Source) != "" ||
			strings.TrimSpace(filter.Format) != "" ||
			strings.TrimSpace(filter.Keyword) != "" ||
			filter.StartTimestamp > 0 ||
			filter.EndTimestamp > 0
		if !hasFilter && !req.DeleteAll {
			common.ApiErrorT(c, "Please select records, specify filters, or confirm deleting all chat records")
			return
		}
		deleted, err = model.DeleteChatRecordsByFilter(filter)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}

	recordManageAudit(c, "chat_record.delete", map[string]any{
		"deleted": deleted,
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"deleted": deleted,
		},
	})
}
