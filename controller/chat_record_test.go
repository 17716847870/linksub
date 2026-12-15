package controller

import (
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type testVaultKeyBundle struct {
	signPriv    *ecdsa.PrivateKey
	signPubPEM  string
	encPriv     *ecdh.PrivateKey
	encPubPEM   string
	fingerprint string
}

func generateTestVaultKeyBundle(t *testing.T) *testVaultKeyBundle {
	t.Helper()
	signPriv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	signDER, err := x509.MarshalPKIXPublicKey(&signPriv.PublicKey)
	require.NoError(t, err)
	signPubPEM := string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: signDER}))

	encECDSA, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	encDER, err := x509.MarshalPKIXPublicKey(&encECDSA.PublicKey)
	require.NoError(t, err)
	encPubPEM := string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: encDER}))
	encPriv, err := encECDSA.ECDH()
	require.NoError(t, err)

	return &testVaultKeyBundle{
		signPriv:    signPriv,
		signPubPEM:  signPubPEM,
		encPriv:     encPriv,
		encPubPEM:   encPubPEM,
		fingerprint: service.ComputeChatVaultFingerprint(signDER, encDER),
	}
}

func (b *testVaultKeyBundle) signP1363(t *testing.T, msg []byte) string {
	t.Helper()
	digest := sha256.Sum256(msg)
	r, s, err := ecdsa.Sign(rand.Reader, b.signPriv, digest[:])
	require.NoError(t, err)
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return base64.RawURLEncoding.EncodeToString(sig)
}

func setupChatRecordTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)

	dialect := strings.ToLower(strings.TrimSpace(os.Getenv("TEST_CHAT_RECORD_DIALECT")))
	if dialect == "" {
		dialect = "sqlite"
	}
	databaseTypes := map[string]common.DatabaseType{
		"sqlite":   common.DatabaseTypeSQLite,
		"mysql":    common.DatabaseTypeMySQL,
		"postgres": common.DatabaseTypePostgreSQL,
	}
	dbType, ok := databaseTypes[dialect]
	require.True(t, ok, "unsupported dialect %q", dialect)

	dsn := os.Getenv("TEST_" + strings.ToUpper(dialect) + "_DSN")
	db, _ := newAuditTestDatabase(t, dialect, dsn)

	previousDB := model.DB
	previousLogDB := model.LOG_DB
	previousMainType := common.MainDatabaseType()
	previousLogType := common.LogDatabaseType()
	previousRedisEnabled := common.RedisEnabled
	previousMemoryCache := common.MemoryCacheEnabled

	model.DB = db
	model.LOG_DB = db
	common.SetDatabaseTypes(dbType, dbType)
	model.InitDialectColumns()
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false

	modelsToMigrate := []any{
		&model.User{},
		&model.UserSession{},
		&model.AuthFlow{},
		&model.Log{},
		&model.AuditLog{},
		&model.ChatRecord{},
		&model.ChatRecordTarget{},
		&model.ChatRecordVault{},
	}
	require.NoError(t, db.AutoMigrate(modelsToMigrate...))
	require.NoError(t, model.EnsureChatRecordTableOptimizations())
	// Second AutoMigrate + optimization pass verifies idempotency across SQLite, MySQL, and PostgreSQL.
	require.NoError(t, db.AutoMigrate(modelsToMigrate...))
	require.NoError(t, model.EnsureChatRecordTableOptimizations())
	model.SyncChatRecordTargetCache()

	versionQuery := "SELECT version()"
	if dialect == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("database: %s %s", dialect, version)

	t.Cleanup(func() {
		model.DB = previousDB
		model.LOG_DB = previousLogDB
		common.SetDatabaseTypes(previousMainType, previousLogType)
		common.RedisEnabled = previousRedisEnabled
		common.MemoryCacheEnabled = previousMemoryCache
		model.InitDialectColumns()
		model.SyncChatRecordTargetCache()
	})

	return db
}

type chatRecordAdminSession struct {
	userID          int
	username        string
	role            int
	sessionID       string
	userAuthVersion int64
	sessionVersion  int64
	vaultCookie     *http.Cookie
}

func performChatRecordAdminReq(
	t *testing.T,
	method string,
	path string,
	body string,
	sess *chatRecordAdminSession,
	handler gin.HandlerFunc,
	params gin.Params,
) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if sess != nil && sess.vaultCookie != nil {
		req.AddCookie(sess.vaultCookie)
	}
	c.Request = req
	c.Params = params
	if sess != nil {
		c.Set("id", sess.userID)
		c.Set("username", sess.username)
		c.Set("role", sess.role)
		if sess.sessionID != "" {
			c.Set("session_id", sess.sessionID)
			c.Set("auth_version", sess.userAuthVersion)
			c.Set("session_version", sess.sessionVersion)
		}
	}
	handler(c)
	return w
}

func findVaultCookie(w *httptest.ResponseRecorder) *http.Cookie {
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == service.ChatVaultCookieName {
			return cookie
		}
	}
	return nil
}

type chatVaultChallengeResp struct {
	Success bool `json:"success"`
	Data    struct {
		FlowToken   string `json:"flow_token"`
		Challenge   string `json:"challenge"`
		ContextHash string `json:"context_hash"`
		UserID      int    `json:"user_id"`
		SessionID   string `json:"session_id"`
		ExpiresAt   int64  `json:"expires_at"`
	} `json:"data"`
}

func requestChatVaultChallenge(t *testing.T, sess *chatRecordAdminSession, body any) chatVaultChallengeResp {
	t.Helper()
	raw, err := common.Marshal(body)
	require.NoError(t, err)
	w := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/challenge", string(raw), sess, CreateChatVaultChallenge, nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var resp chatVaultChallengeResp
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
	require.True(t, resp.Success)
	require.NotEmpty(t, resp.Data.FlowToken)
	require.NotEmpty(t, resp.Data.Challenge)
	return resp
}

func TestChatRecordCaptureAndExportDeleteLifecycle(t *testing.T) {
	db := setupChatRecordTestDB(t)

	admin := model.User{
		Username: "chat-admin", Password: "hash", Role: common.RoleAdminUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "cadm",
	}
	alice := model.User{
		Username: "alice", Password: "hash", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "cal1",
	}
	bob := model.User{
		Username: "bob", Password: "hash", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "cbob",
	}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&alice).Error)
	require.NoError(t, db.Create(&bob).Error)

	now := time.Now().Unix()
	primaryDBSession := model.UserSession{
		SID:             "sid-chat-admin-primary",
		UserID:          admin.Id,
		Version:         1,
		UserAuthVersion: 1,
		Status:          model.UserSessionStatusActive,
		RefreshHash:     strings.Repeat("a", 64),
		LoginMethod:     "password",
		CreatedAt:       now,
		LastActiveAt:    now,
		ExpiresAt:       now + 3600,
	}
	secondaryDBSession := model.UserSession{
		SID:             "sid-chat-admin-secondary",
		UserID:          admin.Id,
		Version:         1,
		UserAuthVersion: 1,
		Status:          model.UserSessionStatusActive,
		RefreshHash:     strings.Repeat("b", 64),
		LoginMethod:     "password",
		CreatedAt:       now,
		LastActiveAt:    now,
		ExpiresAt:       now + 3600,
	}
	require.NoError(t, db.Create(&primaryDBSession).Error)
	require.NoError(t, db.Create(&secondaryDBSession).Error)

	adminSess := &chatRecordAdminSession{
		userID:          admin.Id,
		username:        admin.Username,
		role:            common.RoleAdminUser,
		sessionID:       primaryDBSession.SID,
		userAuthVersion: 1,
		sessionVersion:  1,
	}
	secondarySess := &chatRecordAdminSession{
		userID:          admin.Id,
		username:        admin.Username,
		role:            common.RoleAdminUser,
		sessionID:       secondaryDBSession.SID,
		userAuthVersion: 1,
		sessionVersion:  1,
	}

	// Seed an unrelated consume log to verify chat record deletes never touch logs.
	unrelatedLog := model.Log{
		UserId: alice.Id, Username: alice.Username, Type: model.LogTypeConsume,
		ModelName: "gpt-4o", Content: "existing consume log", CreatedAt: common.GetTimestamp(),
	}
	require.NoError(t, db.Create(&unrelatedLog).Error)

	// 1. Pre-setup fail-closed checks: PAT-like request without session rejected; vault unconfigured blocks data & capture.
	patOnlySess := &chatRecordAdminSession{userID: admin.Id, username: admin.Username, role: common.RoleAdminUser}
	patW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/vault/status", "", patOnlySess, GetChatVaultStatus, nil)
	assert.Equal(t, http.StatusForbidden, patW.Code)

	statusBeforeW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/vault/status", "", adminSess, GetChatVaultStatus, nil)
	require.Equal(t, http.StatusOK, statusBeforeW.Code)
	assert.Contains(t, statusBeforeW.Body.String(), `"configured":false`)

	unconfiguredListW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/", "", adminSess, GetChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, unconfiguredListW.Code)
	assert.Contains(t, unconfiguredListW.Body.String(), "CHAT_VAULT_NOT_CONFIGURED")

	// Even if a target exists directly in DB before setup, capture MUST fail closed and never store plaintext.
	require.NoError(t, model.SetChatRecordTargetEnabled(alice.Id, true, admin.Id))
	preSetupW := httptest.NewRecorder()
	preSetupCtx, _ := gin.CreateTestContext(preSetupW)
	preSetupCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"must not store"}]}`))
	preSetupCtx.Set("id", alice.Id)
	assert.Nil(t, service.StartChatRecordCapture(preSetupCtx, types.RelayFormatOpenAI))

	// 2. Setup vault: reject identical signing/encryption keys, reject wrong signature, accept valid proof-of-possession.
	vaultKeys := generateTestVaultKeyBundle(t)
	wrongKeys := generateTestVaultKeyBundle(t)

	_, _, _, sameKeyErr := service.ParseAndValidateVaultPublicKeys(vaultKeys.signPubPEM, vaultKeys.signPubPEM)
	assert.ErrorIs(t, sameKeyErr, service.ErrChatVaultInvalidKey)

	badSetupChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeSetup,
		SetupContext: &ChatVaultSetupChallengeContext{
			SignPublicKey:    vaultKeys.signPubPEM,
			EncryptPublicKey: vaultKeys.encPubPEM,
		},
	})
	badSetupMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeSetup, badSetupChal.Data.UserID, badSetupChal.Data.SessionID,
		badSetupChal.Data.Challenge, badSetupChal.Data.ContextHash,
	)
	badSetupBody, err := common.Marshal(ChatVaultSetupRequest{
		SignPublicKey:    vaultKeys.signPubPEM,
		EncryptPublicKey: vaultKeys.encPubPEM,
		FlowToken:        badSetupChal.Data.FlowToken,
		Signature:        wrongKeys.signP1363(t, badSetupMsg),
	})
	require.NoError(t, err)
	badSetupW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/setup", string(badSetupBody), adminSess, SetupChatVault, nil)
	assert.Equal(t, http.StatusForbidden, badSetupW.Code)

	// Replaying the failed setup flow_token with the correct key must still fail (single-use consumed).
	replaySetupBody, err := common.Marshal(ChatVaultSetupRequest{
		SignPublicKey:    vaultKeys.signPubPEM,
		EncryptPublicKey: vaultKeys.encPubPEM,
		FlowToken:        badSetupChal.Data.FlowToken,
		Signature:        vaultKeys.signP1363(t, badSetupMsg),
	})
	require.NoError(t, err)
	replaySetupW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/setup", string(replaySetupBody), adminSess, SetupChatVault, nil)
	assert.Equal(t, http.StatusForbidden, replaySetupW.Code)

	// Valid setup succeeds and issues HttpOnly SameSite=Strict unlock cookie.
	setupChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeSetup,
		SetupContext: &ChatVaultSetupChallengeContext{
			SignPublicKey:    vaultKeys.signPubPEM,
			EncryptPublicKey: vaultKeys.encPubPEM,
		},
	})
	setupMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeSetup, setupChal.Data.UserID, setupChal.Data.SessionID,
		setupChal.Data.Challenge, setupChal.Data.ContextHash,
	)
	setupBody, err := common.Marshal(ChatVaultSetupRequest{
		SignPublicKey:    vaultKeys.signPubPEM,
		EncryptPublicKey: vaultKeys.encPubPEM,
		FlowToken:        setupChal.Data.FlowToken,
		Signature:        vaultKeys.signP1363(t, setupMsg),
	})
	require.NoError(t, err)
	setupW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/setup", string(setupBody), adminSess, SetupChatVault, nil)
	require.Equal(t, http.StatusOK, setupW.Code, setupW.Body.String())
	assert.Contains(t, setupW.Body.String(), vaultKeys.fingerprint)

	vaultCookie := findVaultCookie(setupW)
	require.NotNil(t, vaultCookie)
	assert.True(t, vaultCookie.HttpOnly)
	assert.Equal(t, http.SameSiteStrictMode, vaultCookie.SameSite)
	assert.Equal(t, "/api/chat_records", vaultCookie.Path)
	adminSess.vaultCookie = vaultCookie

	// Second setup attempt must fail with 409 Conflict.
	dupChalBody, err := common.Marshal(ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeSetup,
		SetupContext: &ChatVaultSetupChallengeContext{
			SignPublicKey:    wrongKeys.signPubPEM,
			EncryptPublicKey: wrongKeys.encPubPEM,
		},
	})
	require.NoError(t, err)
	dupChalW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/challenge", string(dupChalBody), adminSess, CreateChatVaultChallenge, nil)
	assert.Equal(t, http.StatusConflict, dupChalW.Code)

	// 3. Re-enabling alice via admin API must be idempotent across all 3 DBs; bob stays disabled.
	enableAgainW := performChatRecordAdminReq(
		t, http.MethodPut, fmt.Sprintf("/api/chat_records/targets/%d", alice.Id),
		`{"enabled":true}`, adminSess, UpdateChatRecordTarget,
		gin.Params{{Key: "user_id", Value: fmt.Sprintf("%d", alice.Id)}},
	)
	require.Equal(t, http.StatusOK, enableAgainW.Code, enableAgainW.Body.String())
	assert.True(t, model.IsChatRecordEnabledForUser(alice.Id))
	assert.False(t, model.IsChatRecordEnabledForUser(bob.Id))

	// Unmonitored user bob produces nil capture session (zero overhead).
	bobW := httptest.NewRecorder()
	bobCtx, _ := gin.CreateTestContext(bobW)
	bobCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"secret"}]}`))
	bobCtx.Set("id", bob.Id)
	assert.Nil(t, service.StartChatRecordCapture(bobCtx, types.RelayFormatOpenAI))

	// 4. Capture OpenAI stream + base64 redaction + Playground chat for alice (encrypted at rest!).
	b64Payload := "data:image/png;base64," + strings.Repeat("QUFB", 40)
	reqBody := fmt.Sprintf(`{"model":"gpt-6-astra","stream":true,"messages":[{"role":"system","content":"Be brief."},{"role":"user","content":[{"type":"text","text":"Check this %s"},{"type":"image_url","image_url":{"url":"%s"}}]}]}`, b64Payload, b64Payload)
	streamW := httptest.NewRecorder()
	streamCtx, _ := gin.CreateTestContext(streamW)
	streamCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(reqBody))
	streamCtx.Set("id", alice.Id)
	streamCtx.Set("username", alice.Username)
	streamCtx.Set("token_id", 9)
	streamCtx.Set("token_name", "alice-key")
	streamCtx.Set("channel_id", 3)
	streamCtx.Set("original_model", "gpt-6-astra")
	streamCtx.Set(common.RequestIdKey, "req-stream-1")

	capSession := service.StartChatRecordCapture(streamCtx, types.RelayFormatOpenAI)
	require.NotNil(t, capSession)
	streamCtx.Writer.Header().Set("Content-Type", "text/event-stream")
	_, _ = streamCtx.Writer.WriteString("data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"think...\"}}]}\n\n")
	_, _ = streamCtx.Writer.WriteString("data: {\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\n")
	_, _ = streamCtx.Writer.WriteString("data: {\"choices\":[{\"delta\":{\"content\":\"Alice!\"}}],\"usage\":{\"prompt_tokens\":12,\"completion_tokens\":4}}\n\n")
	_, _ = streamCtx.Writer.WriteString("data: [DONE]\n\n")
	capSession.Finish(streamCtx, nil, nil)

	pgW := httptest.NewRecorder()
	pgCtx, _ := gin.CreateTestContext(pgW)
	pgCtx.Request = httptest.NewRequest(http.MethodPost, "/pg/chat/completions", strings.NewReader(`{"model":"claude-sonnet-4","messages":[{"role":"user","content":"Playground hi"}]}`))
	pgCtx.Set("id", alice.Id)
	pgCtx.Set("username", alice.Username)
	pgCtx.Set("original_model", "claude-sonnet-4")
	pgCap := service.StartChatRecordCapture(pgCtx, types.RelayFormatOpenAI)
	require.NotNil(t, pgCap)
	_, _ = pgCtx.Writer.WriteString(`{"choices":[{"message":{"role":"assistant","content":"Playground reply"}}],"usage":{"prompt_tokens":8,"completion_tokens":3}}`)
	pgCap.Finish(pgCtx, nil, nil)

	// Verify ZERO plaintext stored in DB columns and full E2EE + AAD integrity!
	var storedRecords []model.ChatRecord
	require.NoError(t, db.Order("id asc").Find(&storedRecords).Error)
	require.Len(t, storedRecords, 2)
	for i := range storedRecords {
		rec := &storedRecords[i]
		assert.Empty(t, string(rec.RequestMessages), "plaintext request_messages must be empty")
		assert.Empty(t, string(rec.ResponseContent), "plaintext response_content must be empty")
		assert.Empty(t, string(rec.ReasoningContent), "plaintext reasoning_content must be empty")
		assert.NotEmpty(t, string(rec.EncryptedPayload))
		assert.Equal(t, vaultKeys.fingerprint, rec.KeyFingerprint)
		assert.NotContains(t, string(rec.EncryptedPayload), "Hello Alice!")
		assert.NotContains(t, string(rec.EncryptedPayload), "Playground reply")

		// Wrong private key cannot decrypt.
		_, wrongDecErr := service.DecryptChatRecordPayload(wrongKeys.encPriv, rec)
		assert.Error(t, wrongDecErr)

		// Tampering bound AAD metadata (UserId or ModelName) fails GCM verification.
		tampered := *rec
		tampered.UserId = rec.UserId + 1
		_, aadErr := service.DecryptChatRecordPayload(vaultKeys.encPriv, &tampered)
		assert.Error(t, aadErr)
	}

	// Verify decrypted content of the stream record.
	streamRecID := storedRecords[0].Id
	ptBytes, err := service.DecryptChatRecordPayload(vaultKeys.encPriv, &storedRecords[0])
	require.NoError(t, err)
	var decryptedStream service.ChatRecordDecryptedPayload
	require.NoError(t, common.Unmarshal(ptBytes, &decryptedStream))
	require.Len(t, decryptedStream.Messages, 2)
	assert.Contains(t, decryptedStream.Messages[1].Content, "[base64 data omitted]")
	assert.Contains(t, decryptedStream.Messages[1].Content, "[image]")
	assert.Equal(t, "think...", decryptedStream.ReasoningContent)
	assert.Equal(t, "Hello Alice!", decryptedStream.ResponseContent)
	assert.True(t, decryptedStream.HasReasoning)

	// 5. Verify Responses, Claude, and Gemini parsers remain intact.
	respMsgs, _ := service.ParseChatRecordRequestMessages(model.ChatRecordFormatOpenAIResponses, []byte(`{"instructions":"Sys","input":"Ask responses"}`))
	require.Len(t, respMsgs, 2)
	assert.Equal(t, "system", respMsgs[0].Role)
	assert.Equal(t, "Ask responses", respMsgs[1].Content)
	respOut, respThink, respInTok, respOutTok, _ := service.ParseChatRecordResponse(model.ChatRecordFormatOpenAIResponses, true, []byte(
		"event: response.reasoning_summary_text.delta\ndata: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"plan\"}\n\n"+
			"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Done\"}\n\n"+
			"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":10,\"output_tokens\":2}}}\n\n",
	))
	assert.Equal(t, "Done", respOut)
	assert.Equal(t, "plan", respThink)
	assert.Equal(t, 10, respInTok)
	assert.Equal(t, 2, respOutTok)

	claudeOut, claudeThink, claudeIn, claudeOutTok, _ := service.ParseChatRecordResponse(model.ChatRecordFormatClaude, true, []byte(
		"data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":20}}}\n\n"+
			"data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"step1\"}}\n\n"+
			"data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Answer\"}}\n\n"+
			"data: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":7}}\n\n",
	))
	assert.Equal(t, "Answer", claudeOut)
	assert.Equal(t, "step1", claudeThink)
	assert.Equal(t, 20, claudeIn)
	assert.Equal(t, 7, claudeOutTok)

	geminiOut, geminiThink, gemIn, gemOut, _ := service.ParseChatRecordResponse(model.ChatRecordFormatGemini, false, []byte(
		`{"candidates":[{"content":{"parts":[{"text":"gem-think","thought":true},{"text":"gem-reply"}]}}],"usageMetadata":{"promptTokenCount":15,"candidatesTokenCount":6}}`,
	))
	assert.Equal(t, "gem-reply", geminiOut)
	assert.Equal(t, "gem-think", geminiThink)
	assert.Equal(t, 15, gemIn)
	assert.Equal(t, 6, gemOut)

	// 6. Lock / Unlock / Expiry / Replay / Session Revocation security checks.
	// Without cookie -> 403 CHAT_VAULT_LOCKED.
	noCookieSess := *adminSess
	noCookieSess.vaultCookie = nil
	lockedListW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/", "", &noCookieSess, GetChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, lockedListW.Code)
	assert.Contains(t, lockedListW.Body.String(), "CHAT_VAULT_LOCKED")

	// Lock endpoint revokes server-side vault session; reusing old cookie must fail.
	oldCookie := adminSess.vaultCookie
	lockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/lock", "", adminSess, LockChatVault, nil)
	require.Equal(t, http.StatusOK, lockW.Code)
	clearedCookie := findVaultCookie(lockW)
	require.NotNil(t, clearedCookie)
	assert.Equal(t, -1, clearedCookie.MaxAge)

	reusedCookieSess := *adminSess
	reusedCookieSess.vaultCookie = oldCookie
	afterLockListW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/", "", &reusedCookieSess, GetChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, afterLockListW.Code)
	adminSess.vaultCookie = nil

	// Unlock with wrong key -> 403; replaying same challenge with right key -> 403 (single-use).
	badUnlockChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{Purpose: service.ChatVaultPurposeUnlock})
	badUnlockMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeUnlock, badUnlockChal.Data.UserID, badUnlockChal.Data.SessionID,
		badUnlockChal.Data.Challenge, badUnlockChal.Data.ContextHash,
	)
	badUnlockBody, _ := common.Marshal(ChatVaultUnlockRequest{
		FlowToken: badUnlockChal.Data.FlowToken,
		Signature: wrongKeys.signP1363(t, badUnlockMsg),
	})
	badUnlockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/unlock", string(badUnlockBody), adminSess, UnlockChatVault, nil)
	assert.Equal(t, http.StatusForbidden, badUnlockW.Code)

	replayUnlockBody, _ := common.Marshal(ChatVaultUnlockRequest{
		FlowToken: badUnlockChal.Data.FlowToken,
		Signature: vaultKeys.signP1363(t, badUnlockMsg),
	})
	replayUnlockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/unlock", string(replayUnlockBody), adminSess, UnlockChatVault, nil)
	assert.Equal(t, http.StatusForbidden, replayUnlockW.Code)

	// Expired challenge must fail.
	expUnlockChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{Purpose: service.ChatVaultPurposeUnlock})
	require.NoError(t, db.Model(&model.AuthFlow{}).
		Where("purpose = ? AND user_id = ?", model.AuthFlowPurposeChatVaultChallenge, admin.Id).
		Update("expires_at", time.Now().Add(-time.Minute)).Error)
	expUnlockMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeUnlock, expUnlockChal.Data.UserID, expUnlockChal.Data.SessionID,
		expUnlockChal.Data.Challenge, expUnlockChal.Data.ContextHash,
	)
	expUnlockBody, _ := common.Marshal(ChatVaultUnlockRequest{
		FlowToken: expUnlockChal.Data.FlowToken,
		Signature: vaultKeys.signP1363(t, expUnlockMsg),
	})
	expUnlockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/unlock", string(expUnlockBody), adminSess, UnlockChatVault, nil)
	assert.Equal(t, http.StatusForbidden, expUnlockW.Code)

	// Unlock secondary session and verify revoking the DB session immediately invalidates its vault cookie.
	secUnlockChal := requestChatVaultChallenge(t, secondarySess, ChatVaultChallengeRequest{Purpose: service.ChatVaultPurposeUnlock})
	secUnlockMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeUnlock, secUnlockChal.Data.UserID, secUnlockChal.Data.SessionID,
		secUnlockChal.Data.Challenge, secUnlockChal.Data.ContextHash,
	)
	secUnlockBody, _ := common.Marshal(ChatVaultUnlockRequest{
		FlowToken: secUnlockChal.Data.FlowToken,
		Signature: vaultKeys.signP1363(t, secUnlockMsg),
	})
	secUnlockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/unlock", string(secUnlockBody), secondarySess, UnlockChatVault, nil)
	require.Equal(t, http.StatusOK, secUnlockW.Code)
	secondarySess.vaultCookie = findVaultCookie(secUnlockW)
	require.NotNil(t, secondarySess.vaultCookie)

	revoked, revokeErr := model.RevokeUserSession(admin.Id, secondaryDBSession.SID, "test_logout")
	require.NoError(t, revokeErr)
	require.True(t, revoked)
	afterRevokeListW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/", "", secondarySess, GetChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, afterRevokeListW.Code)

	// Valid unlock for primary admin session.
	unlockChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{Purpose: service.ChatVaultPurposeUnlock})
	unlockMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeUnlock, unlockChal.Data.UserID, unlockChal.Data.SessionID,
		unlockChal.Data.Challenge, unlockChal.Data.ContextHash,
	)
	unlockBody, _ := common.Marshal(ChatVaultUnlockRequest{
		FlowToken: unlockChal.Data.FlowToken,
		Signature: vaultKeys.signP1363(t, unlockMsg),
	})
	unlockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/unlock", string(unlockBody), adminSess, UnlockChatVault, nil)
	require.Equal(t, http.StatusOK, unlockW.Code, unlockW.Body.String())
	adminSess.vaultCookie = findVaultCookie(unlockW)
	require.NotNil(t, adminSess.vaultCookie)

	// 7. List & detail return encrypted wire items (metadata keyword filter works; zero plaintext leaked).
	listW := performChatRecordAdminReq(t, http.MethodGet, "/api/chat_records/?keyword=GPT-6", "", adminSess, GetChatRecords, nil)
	require.Equal(t, http.StatusOK, listW.Code, listW.Body.String())
	var listResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []ChatRecordWireItem  `json:"items"`
			Total int64                 `json:"total"`
			Stats model.ChatRecordStats `json:"stats"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(listW.Body.Bytes(), &listResp))
	require.True(t, listResp.Success)
	require.EqualValues(t, 1, listResp.Data.Total)
	assert.EqualValues(t, 2, listResp.Data.Stats.StoredTotal)
	assert.EqualValues(t, 1, listResp.Data.Stats.EnabledUserCount)
	assert.Greater(t, listResp.Data.Stats.StoredBytes, int64(0))
	assert.Greater(t, listResp.Data.Stats.DiskTotalBytes, uint64(0))
	assert.Greater(t, listResp.Data.Stats.DiskFreeBytes, uint64(0))
	assert.Equal(t, streamRecID, listResp.Data.Items[0].Id)
	assert.NotEmpty(t, listResp.Data.Items[0].EncryptedPayload)
	assert.Empty(t, listResp.Data.Items[0].ResponseContent)
	assert.Empty(t, listResp.Data.Items[0].Messages)

	detailW := performChatRecordAdminReq(
		t, http.MethodGet, fmt.Sprintf("/api/chat_records/%d", streamRecID),
		"", adminSess, GetChatRecordDetail,
		gin.Params{{Key: "id", Value: fmt.Sprintf("%d", streamRecID)}},
	)
	require.Equal(t, http.StatusOK, detailW.Code)
	var detailResp struct {
		Success bool               `json:"success"`
		Data    ChatRecordWireItem `json:"data"`
	}
	require.NoError(t, common.Unmarshal(detailW.Body.Bytes(), &detailResp))
	assert.NotEmpty(t, detailResp.Data.EncryptedPayload)
	assert.Empty(t, detailResp.Data.ResponseContent)

	// 8. Export enforces fresh per-export private key signature, purpose binding, context binding, and single-use.
	// 8a. Missing vault signature while unlocked -> 403.
	unsignedExportW := performChatRecordAdminReq(
		t, http.MethodPost, "/api/chat_records/export",
		fmt.Sprintf(`{"format":"jsonl","ids":[%d]}`, streamRecID),
		adminSess, ExportChatRecords, nil,
	)
	assert.Equal(t, http.StatusForbidden, unsignedExportW.Code)

	// 8b. Cross-purpose replay (signing an unlock challenge for export) -> 403.
	crossPurposeChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{Purpose: service.ChatVaultPurposeUnlock})
	crossMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeUnlock, crossPurposeChal.Data.UserID, crossPurposeChal.Data.SessionID,
		crossPurposeChal.Data.Challenge, crossPurposeChal.Data.ContextHash,
	)
	deleteTrue := true
	crossExportBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "jsonl",
		DeleteAfterExport: &deleteTrue,
		IDs:               []int{streamRecID},
		VaultFlowToken:    crossPurposeChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, crossMsg),
	})
	crossExportW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export", string(crossExportBody), adminSess, ExportChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, crossExportW.Code)

	// 8c. Context-mismatch tampering (challenge signed for delete_after_export=true, submitted with false) -> 403.
	tamperChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "jsonl",
			DeleteAfterExport: true,
			IDs:               []int{streamRecID},
		},
	})
	tamperMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, tamperChal.Data.UserID, tamperChal.Data.SessionID,
		tamperChal.Data.Challenge, tamperChal.Data.ContextHash,
	)
	deleteFalse := false
	tamperExportBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "jsonl",
		DeleteAfterExport: &deleteFalse,
		IDs:               []int{streamRecID},
		VaultFlowToken:    tamperChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, tamperMsg),
	})
	tamperExportW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export", string(tamperExportBody), adminSess, ExportChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, tamperExportW.Code)

	// 8d. Valid signed export of streamRecID with delete_after_export=true returns encrypted items & deletes ONLY streamRecID.
	exportChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "jsonl",
			DeleteAfterExport: true,
			IDs:               []int{streamRecID},
		},
	})
	exportMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, exportChal.Data.UserID, exportChal.Data.SessionID,
		exportChal.Data.Challenge, exportChal.Data.ContextHash,
	)
	exportSig := vaultKeys.signP1363(t, exportMsg)
	exportBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "jsonl",
		DeleteAfterExport: &deleteTrue,
		IDs:               []int{streamRecID},
		VaultFlowToken:    exportChal.Data.FlowToken,
		VaultSignature:    exportSig,
	})
	exportW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export", string(exportBody), adminSess, ExportChatRecords, nil)
	require.Equal(t, http.StatusOK, exportW.Code, exportW.Body.String())

	var exportResp struct {
		Success bool `json:"success"`
		Data    struct {
			Format        string               `json:"format"`
			ExportedCount int                  `json:"exported_count"`
			DeletedCount  int64                `json:"deleted_count"`
			Items         []ChatRecordWireItem `json:"items"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(exportW.Body.Bytes(), &exportResp))
	require.True(t, exportResp.Success)
	assert.Equal(t, "jsonl", exportResp.Data.Format)
	assert.Equal(t, 1, exportResp.Data.ExportedCount)
	assert.EqualValues(t, 1, exportResp.Data.DeletedCount)
	require.Len(t, exportResp.Data.Items, 1)

	wireRec := &model.ChatRecord{
		UserId:           exportResp.Data.Items[0].UserId,
		ModelName:        exportResp.Data.Items[0].ModelName,
		RequestId:        exportResp.Data.Items[0].RequestId,
		CreatedAt:        exportResp.Data.Items[0].CreatedAt,
		KeyFingerprint:   exportResp.Data.Items[0].KeyFingerprint,
		EncryptedPayload: model.LongText(exportResp.Data.Items[0].EncryptedPayload),
	}
	expPlain, err := service.DecryptChatRecordPayload(vaultKeys.encPriv, wireRec)
	require.NoError(t, err)
	assert.Contains(t, string(expPlain), "Hello Alice!")

	// Replaying the exact same export flow_token & signature must fail (single-use).
	replayExportW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export", string(exportBody), adminSess, ExportChatRecords, nil)
	assert.Equal(t, http.StatusForbidden, replayExportW.Code)

	// Exported record deleted, Playground record remains, logs untouched.
	var remainingCount int64
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&remainingCount).Error)
	assert.EqualValues(t, 1, remainingCount)
	var logCount int64
	require.NoError(t, db.Model(&model.Log{}).Where("id = ?", unrelatedLog.Id).Count(&logCount).Error)
	assert.EqualValues(t, 1, logCount)

	// 8e. Valid signed export of remaining Playground record by source filter.
	pgExportChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "markdown",
			DeleteAfterExport: true,
			Source:            "playground",
		},
	})
	pgExportMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, pgExportChal.Data.UserID, pgExportChal.Data.SessionID,
		pgExportChal.Data.Challenge, pgExportChal.Data.ContextHash,
	)
	pgExportBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "markdown",
		DeleteAfterExport: &deleteTrue,
		Source:            "playground",
		VaultFlowToken:    pgExportChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, pgExportMsg),
	})
	pgExportW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export", string(pgExportBody), adminSess, ExportChatRecords, nil)
	require.Equal(t, http.StatusOK, pgExportW.Code, pgExportW.Body.String())

	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&remainingCount).Error)
	assert.EqualValues(t, 0, remainingCount)

	// 9. Empty unfiltered delete without delete_all is rejected safely.
	deleteGuardW := performChatRecordAdminReq(
		t, http.MethodPost, "/api/chat_records/delete",
		`{}`, adminSess, DeleteChatRecords, nil,
	)
	assert.Contains(t, deleteGuardW.Body.String(), "Please select records")

	// 10. Disable alice and verify target cache updates immediately.
	disableW := performChatRecordAdminReq(
		t, http.MethodPut, fmt.Sprintf("/api/chat_records/targets/%d", alice.Id),
		`{"enabled":false}`, adminSess, UpdateChatRecordTarget,
		gin.Params{{Key: "user_id", Value: fmt.Sprintf("%d", alice.Id)}},
	)
	require.Equal(t, http.StatusOK, disableW.Code)
	assert.False(t, model.IsChatRecordEnabledForUser(alice.Id))

	// 11. OWASP Audit Hygiene: audit logs must record vault events without any secrets, tokens, challenges, signatures, or plaintext chats.
	var audits []model.AuditLog
	require.NoError(t, db.Find(&audits).Error)
	require.NotEmpty(t, audits)
	var seenActions []string
	for _, a := range audits {
		seenActions = append(seenActions, a.Action)
		otherJSON, _ := common.Marshal(a.Other)
		combined := a.Action + " " + a.Content + " " + string(otherJSON)
		assert.NotContains(t, combined, "BEGIN PRIVATE KEY")
		assert.NotContains(t, combined, exportSig)
		assert.NotContains(t, combined, exportChal.Data.FlowToken)
		assert.NotContains(t, combined, exportChal.Data.Challenge)
		assert.NotContains(t, combined, adminSess.vaultCookie.Value)
		assert.NotContains(t, combined, "Hello Alice!")
		assert.NotContains(t, combined, "Playground reply")
	}
	assert.Contains(t, seenActions, "chat_record.vault_setup")
	assert.Contains(t, seenActions, "chat_record.vault_unlock_failed")
	assert.Contains(t, seenActions, "chat_record.vault_unlock")
	assert.Contains(t, seenActions, "chat_record.vault_lock")
	assert.Contains(t, seenActions, "chat_record.vault_export_verify_failed")
	assert.Contains(t, seenActions, "chat_record.export_delete")
}

func TestChatRecordLargePayloadNoTruncation(t *testing.T) {
	db := setupChatRecordTestDB(t)

	admin := model.User{
		Username: "large-admin", Password: "hash", Role: common.RoleAdminUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "ladm",
	}
	alice := model.User{
		Username: "large-alice", Password: "hash", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "lal1",
	}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&alice).Error)

	vaultKeys := generateTestVaultKeyBundle(t)
	_, err := model.CreateChatRecordVault(vaultKeys.signPubPEM, vaultKeys.encPubPEM, vaultKeys.fingerprint, admin.Id)
	require.NoError(t, err)
	require.NoError(t, model.SetChatRecordTargetEnabled(alice.Id, true, admin.Id))

	// Build >1.2 MB request body (well above the old 512 KB cap) + >350 KB response + >200 KB reasoning.
	largeSegment := strings.Repeat("const payloadLine = 'deepseek-harness-context-preservation';\n", 200)
	rawMessages := make([]map[string]any, 0, 100)
	for i := range 100 {
		role := "user"
		if i%2 == 1 {
			role = "assistant"
		}
		rawMessages = append(rawMessages, map[string]any{
			"role":    role,
			"content": fmt.Sprintf("turn-%d:%s", i, largeSegment),
		})
	}
	reqBytes, err := common.Marshal(map[string]any{
		"model":    "deepseek-v4.1-flash",
		"messages": rawMessages,
	})
	require.NoError(t, err)
	require.Greater(t, len(reqBytes), 1024*1024)

	largeResponse := strings.Repeat("full-response-segment-", 16000)
	largeReasoning := strings.Repeat("full-reasoning-segment-", 9000)
	respBytes, err := common.Marshal(map[string]any{
		"choices": []map[string]any{
			{
				"message": map[string]any{
					"role":              "assistant",
					"content":           largeResponse,
					"reasoning_content": largeReasoning,
				},
			},
		},
		"usage": map[string]any{
			"prompt_tokens":     287583,
			"completion_tokens": 16000,
		},
	})
	require.NoError(t, err)

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(string(reqBytes)))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", alice.Id)
	c.Set("username", alice.Username)
	c.Set("original_model", "deepseek-v4.1-flash")
	c.Set(common.RequestIdKey, "req-large-1")

	capSession := service.StartChatRecordCapture(c, types.RelayFormatOpenAI)
	require.NotNil(t, capSession)
	_, _ = c.Writer.Write(respBytes)
	capSession.Finish(c, nil, nil)

	var rec model.ChatRecord
	require.NoError(t, db.First(&rec).Error)
	assert.False(t, rec.Truncated)
	assert.Contains(t, string(rec.EncryptedPayload), `"z":1`)
	assert.Less(t, len(rec.EncryptedPayload), len(reqBytes)/10, "gzip compression should shrink repetitive large contexts")

	pt, err := service.DecryptChatRecordPayload(vaultKeys.encPriv, &rec)
	require.NoError(t, err)
	var decrypted service.ChatRecordDecryptedPayload
	require.NoError(t, common.Unmarshal(pt, &decrypted))
	require.Len(t, decrypted.Messages, 100)
	assert.Equal(t, fmt.Sprintf("turn-99:%s", largeSegment), decrypted.Messages[99].Content)
	assert.Equal(t, largeResponse, decrypted.ResponseContent)
	assert.Equal(t, largeReasoning, decrypted.ReasoningContent)
}

func TestChatRecordChunkedExportJobLifecycle(t *testing.T) {
	db := setupChatRecordTestDB(t)

	admin := model.User{
		Username: "chunk-admin", Password: "hash", Role: common.RoleAdminUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "cad2",
	}
	alice := model.User{
		Username: "chunk-alice", Password: "hash", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "cal2",
	}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&alice).Error)

	now := time.Now().Unix()
	dbSession := model.UserSession{
		SID:             "sid-chunk-admin",
		UserID:          admin.Id,
		Version:         1,
		UserAuthVersion: 1,
		Status:          model.UserSessionStatusActive,
		RefreshHash:     strings.Repeat("c", 64),
		LoginMethod:     "password",
		CreatedAt:       now,
		LastActiveAt:    now,
		ExpiresAt:       now + 3600,
	}
	require.NoError(t, db.Create(&dbSession).Error)
	adminSess := &chatRecordAdminSession{
		userID:          admin.Id,
		username:        admin.Username,
		role:            common.RoleAdminUser,
		sessionID:       dbSession.SID,
		userAuthVersion: 1,
		sessionVersion:  1,
	}

	vaultKeys := generateTestVaultKeyBundle(t)
	vault, err := model.CreateChatRecordVault(vaultKeys.signPubPEM, vaultKeys.encPubPEM, vaultKeys.fingerprint, admin.Id)
	require.NoError(t, err)

	// Unlock vault cookie.
	unlockChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{Purpose: service.ChatVaultPurposeUnlock})
	unlockMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeUnlock, unlockChal.Data.UserID, unlockChal.Data.SessionID,
		unlockChal.Data.Challenge, unlockChal.Data.ContextHash,
	)
	unlockBody, _ := common.Marshal(ChatVaultUnlockRequest{
		FlowToken: unlockChal.Data.FlowToken,
		Signature: vaultKeys.signP1363(t, unlockMsg),
	})
	unlockW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/vault/unlock", string(unlockBody), adminSess, UnlockChatVault, nil)
	require.Equal(t, http.StatusOK, unlockW.Code)
	adminSess.vaultCookie = findVaultCookie(unlockW)
	require.NotNil(t, adminSess.vaultCookie)

	seedEncryptedRecord := func(seq int) *model.ChatRecord {
		rec := &model.ChatRecord{
			UserId:         alice.Id,
			Username:       alice.Username,
			ModelName:      "deepseek-v4.1-flash",
			Source:         model.ChatRecordSourceAPI,
			Format:         model.ChatRecordFormatOpenAIChat,
			RequestId:      fmt.Sprintf("req-chunk-%d", seq),
			KeyFingerprint: vault.Fingerprint,
			CreatedAt:      now + int64(seq),
		}
		pt, marshalErr := common.Marshal(service.ChatRecordDecryptedPayload{
			Messages:        []service.ChatRecordMessage{{Role: "user", Content: fmt.Sprintf("msg-%d", seq)}},
			ResponseContent: fmt.Sprintf("reply-%d", seq),
			RequestPreview:  fmt.Sprintf("msg-%d", seq),
			ResponsePreview: fmt.Sprintf("reply-%d", seq),
			MessageCount:    1,
		})
		require.NoError(t, marshalErr)
		enc, encErr := service.EncryptChatRecordPayload(vault, rec, pt)
		require.NoError(t, encErr)
		rec.EncryptedPayload = model.LongText(enc)
		require.NoError(t, model.CreateChatRecord(rec))
		return rec
	}

	for i := 1; i <= 5; i++ {
		seedEncryptedRecord(i)
	}

	// 1. Unsigned /export/start must fail with 403.
	unsignedW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/start", `{"format":"jsonl","delete_after_export":true}`, adminSess, StartChatRecordsExport, nil)
	assert.Equal(t, http.StatusForbidden, unsignedW.Code)

	// 2. Signed /export/start creates job covering exact 5 records.
	deleteTrue := true
	startChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "jsonl",
			DeleteAfterExport: true,
		},
	})
	startMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, startChal.Data.UserID, startChal.Data.SessionID,
		startChal.Data.Challenge, startChal.Data.ContextHash,
	)
	startBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "jsonl",
		DeleteAfterExport: &deleteTrue,
		VaultFlowToken:    startChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, startMsg),
	})
	startW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/start", string(startBody), adminSess, StartChatRecordsExport, nil)
	require.Equal(t, http.StatusOK, startW.Code, startW.Body.String())
	if nextCookie := findVaultCookie(startW); nextCookie != nil {
		adminSess.vaultCookie = nextCookie
	}

	var startResp struct {
		Success bool `json:"success"`
		Data    struct {
			JobToken      string `json:"job_token"`
			TotalCount    int64  `json:"total_count"`
			SnapshotMaxID int    `json:"snapshot_max_id"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(startW.Body.Bytes(), &startResp))
	require.True(t, startResp.Success)
	require.NotEmpty(t, startResp.Data.JobToken)
	assert.EqualValues(t, 5, startResp.Data.TotalCount)

	// 3. Single-flight concurrency guard: a second concurrent /export/start returns 409 Conflict.
	dupChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "jsonl",
			DeleteAfterExport: true,
		},
	})
	dupMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, dupChal.Data.UserID, dupChal.Data.SessionID,
		dupChal.Data.Challenge, dupChal.Data.ContextHash,
	)
	dupBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "jsonl",
		DeleteAfterExport: &deleteTrue,
		VaultFlowToken:    dupChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, dupMsg),
	})
	dupW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/start", string(dupBody), adminSess, StartChatRecordsExport, nil)
	assert.Equal(t, http.StatusConflict, dupW.Code)

	// 4. Simulate live production traffic arriving AFTER snapshot: record #6 must NEVER be exported or deleted.
	liveRec := seedEncryptedRecord(6)

	callChunk := func(jobToken string, ack bool, batchSize int) (int, []ChatRecordWireItem, bool, int64, int64) {
		body, _ := common.Marshal(ChatRecordsExportChunkRequest{
			JobToken:           jobToken,
			AckDeleteLastBatch: ack,
			BatchSize:          batchSize,
		})
		w := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/chunk", string(body), adminSess, FetchChatRecordsExportChunk, nil)
		if w.Code != http.StatusOK {
			return w.Code, nil, false, 0, 0
		}
		var resp struct {
			Data struct {
				Items         []ChatRecordWireItem `json:"items"`
				HasMore       bool                 `json:"has_more"`
				ExportedCount int64                `json:"exported_count"`
				DeletedCount  int64                `json:"deleted_count"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
		return w.Code, resp.Data.Items, resp.Data.HasMore, resp.Data.ExportedCount, resp.Data.DeletedCount
	}

	// Chunk 1: fetches records 1..2; nothing deleted yet.
	code, items1, hasMore1, exp1, del1 := callChunk(startResp.Data.JobToken, false, 2)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, items1, 2)
	assert.True(t, hasMore1)
	assert.EqualValues(t, 2, exp1)
	assert.EqualValues(t, 0, del1)
	var dbCount int64
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 6, dbCount, "batch 1 must not be deleted until browser acks")

	// Chunk 2: acks & deletes 1..2, fetches 3..4.
	code, items2, hasMore2, exp2, del2 := callChunk(startResp.Data.JobToken, true, 2)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, items2, 2)
	assert.True(t, hasMore2)
	assert.EqualValues(t, 4, exp2)
	assert.EqualValues(t, 2, del2)

	// Chunk 3: acks & deletes 3..4, fetches final record 5 (has_more=false, ignores liveRec #6).
	code, items3, hasMore3, exp3, del3 := callChunk(startResp.Data.JobToken, true, 2)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, items3, 1)
	assert.False(t, hasMore3)
	assert.EqualValues(t, 5, exp3)
	assert.EqualValues(t, 4, del3)
	assert.NotEqual(t, liveRec.Id, items3[0].Id)

	// Finish: acks & deletes final record 5; ONLY liveRec #6 remains!
	finishBody, _ := common.Marshal(ChatRecordsExportFinishRequest{
		JobToken:           startResp.Data.JobToken,
		AckDeleteLastBatch: true,
	})
	finishW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/finish", string(finishBody), adminSess, FinishChatRecordsExport, nil)
	require.Equal(t, http.StatusOK, finishW.Code, finishW.Body.String())
	assert.Contains(t, finishW.Body.String(), `"exported_count":5`)
	assert.Contains(t, finishW.Body.String(), `"deleted_count":5`)

	var remaining []model.ChatRecord
	require.NoError(t, db.Find(&remaining).Error)
	require.Len(t, remaining, 1)
	assert.Equal(t, liveRec.Id, remaining[0].Id)

	// Replaying finished job_token on /chunk fails with 403.
	replayCode, _, _, _, _ := callChunk(startResp.Data.JobToken, false, 2)
	assert.Equal(t, http.StatusForbidden, replayCode)

	// 5. Starting a new job for liveRec #6 succeeds (slot released!), and cancelling preserves un-acked #6 safely.
	cancelChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "markdown",
			DeleteAfterExport: true,
		},
	})
	cancelMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, cancelChal.Data.UserID, cancelChal.Data.SessionID,
		cancelChal.Data.Challenge, cancelChal.Data.ContextHash,
	)
	cancelStartBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "markdown",
		DeleteAfterExport: &deleteTrue,
		VaultFlowToken:    cancelChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, cancelMsg),
	})
	cancelStartW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/start", string(cancelStartBody), adminSess, StartChatRecordsExport, nil)
	require.Equal(t, http.StatusOK, cancelStartW.Code, cancelStartW.Body.String())
	if nextCookie := findVaultCookie(cancelStartW); nextCookie != nil {
		adminSess.vaultCookie = nextCookie
	}
	var cancelStartResp struct {
		Data struct {
			JobToken string `json:"job_token"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(cancelStartW.Body.Bytes(), &cancelStartResp))

	code, itemsCancel, _, _, _ := callChunk(cancelStartResp.Data.JobToken, false, 2)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, itemsCancel, 1)

	cancelReqBody, _ := common.Marshal(ChatRecordsExportFinishRequest{JobToken: cancelStartResp.Data.JobToken})
	cancelW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/cancel", string(cancelReqBody), adminSess, CancelChatRecordsExport, nil)
	require.Equal(t, http.StatusOK, cancelW.Code)

	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 1, dbCount, "cancelled job must never delete un-acked records")

	// 6. Binary NCRB v1 framing + pipelined multi-batch ack_batch_seqs safety + chunked & ClearAll delete.
	seedEncryptedRecord(7)
	seedEncryptedRecord(8)
	seedEncryptedRecord(9)
	// Total in DB: #6, #7, #8, #9 (4 records).

	binChal := requestChatVaultChallenge(t, adminSess, ChatVaultChallengeRequest{
		Purpose: service.ChatVaultPurposeExport,
		ExportContext: &ChatVaultExportContext{
			Format:            "jsonl",
			DeleteAfterExport: true,
		},
	})
	binMsg := service.BuildChatVaultSigningMessage(
		service.ChatVaultPurposeExport, binChal.Data.UserID, binChal.Data.SessionID,
		binChal.Data.Challenge, binChal.Data.ContextHash,
	)
	binStartBody, _ := common.Marshal(ExportChatRecordsRequest{
		Format:            "jsonl",
		DeleteAfterExport: &deleteTrue,
		VaultFlowToken:    binChal.Data.FlowToken,
		VaultSignature:    vaultKeys.signP1363(t, binMsg),
	})
	binStartW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/start", string(binStartBody), adminSess, StartChatRecordsExport, nil)
	require.Equal(t, http.StatusOK, binStartW.Code, binStartW.Body.String())
	if nextCookie := findVaultCookie(binStartW); nextCookie != nil {
		adminSess.vaultCookie = nextCookie
	}
	var binStartResp struct {
		Data struct {
			JobToken string `json:"job_token"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(binStartW.Body.Bytes(), &binStartResp))

	callBinaryChunk := func(ackSeqs []int, batchSize int) (int, chatExportBinaryChunkHeader, []byte) {
		body, _ := common.Marshal(ChatRecordsExportChunkRequest{
			JobToken:     binStartResp.Data.JobToken,
			AckBatchSeqs: ackSeqs,
			BatchSize:    batchSize,
			Binary:       true,
		})
		w := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/chunk", string(body), adminSess, FetchChatRecordsExportChunk, nil)
		if w.Code != http.StatusOK {
			return w.Code, chatExportBinaryChunkHeader{}, nil
		}
		assert.Equal(t, "application/octet-stream", w.Header().Get("Content-Type"))
		assert.Equal(t, "ncrb-v1", w.Header().Get("X-Chat-Export-Format"))
		assert.NotEmpty(t, w.Header().Get("X-Chat-Export-Seq"))
		assert.Contains(t, []string{"0", "1"}, w.Header().Get("X-Chat-Export-Has-More"))
		raw := w.Body.Bytes()
		require.GreaterOrEqual(t, len(raw), 9)
		assert.Equal(t, "NCRB", string(raw[0:4]))
		assert.Equal(t, byte(1), raw[4])
		metaLen := int(binary.BigEndian.Uint32(raw[5:9]))
		require.LessOrEqual(t, 9+metaLen, len(raw))
		var hdr chatExportBinaryChunkHeader
		require.NoError(t, common.Unmarshal(raw[9:9+metaLen], &hdr))
		return w.Code, hdr, raw[9+metaLen:]
	}

	// Prefetch seq=1 and seq=2 ahead without acking either: all 4 rows remain in DB.
	bCode1, hdr1, binBody1 := callBinaryChunk(nil, 2)
	require.Equal(t, http.StatusOK, bCode1)
	assert.Equal(t, 1, hdr1.BatchSeq)
	require.Len(t, hdr1.Items, 2)
	assert.True(t, hdr1.HasMore)
	assert.Greater(t, hdr1.Items[0].CtLen, 0)
	assert.Equal(t, hdr1.Items[0].EpkLen+hdr1.Items[0].SaltLen+hdr1.Items[0].IvLen+hdr1.Items[0].CtLen+
		hdr1.Items[1].EpkLen+hdr1.Items[1].SaltLen+hdr1.Items[1].IvLen+hdr1.Items[1].CtLen, len(binBody1))

	// Tampered/unknown ack_batch_seqs=[999] must delete NOTHING when fetching seq=2.
	bCode2, hdr2, _ := callBinaryChunk([]int{999}, 2)
	require.Equal(t, http.StatusOK, bCode2)
	assert.Equal(t, 2, hdr2.BatchSeq)
	require.Len(t, hdr2.Items, 2)
	assert.False(t, hdr2.HasMore)
	assert.EqualValues(t, 0, hdr2.DeletedCount)
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 4, dbCount)

	// Ack ONLY seq=1 via a trailing chunk check; seq=2 stays intact until finish acks [2].
	bCode3, hdr3, _ := callBinaryChunk([]int{1}, 2)
	require.Equal(t, http.StatusOK, bCode3)
	assert.Empty(t, hdr3.Items)
	assert.False(t, hdr3.HasMore)
	assert.EqualValues(t, 2, hdr3.DeletedCount)
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 2, dbCount)

	binFinishBody, _ := common.Marshal(ChatRecordsExportFinishRequest{
		JobToken:     binStartResp.Data.JobToken,
		AckBatchSeqs: []int{2},
	})
	binFinishW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/export/finish", string(binFinishBody), adminSess, FinishChatRecordsExport, nil)
	require.Equal(t, http.StatusOK, binFinishW.Code, binFinishW.Body.String())
	assert.Contains(t, binFinishW.Body.String(), `"deleted_count":4`)
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 0, dbCount)

	// 7. Chunked filtered delete (batch_limit) + snapshot max_id protection + fast ClearAllChatRecords.
	seeded10 := seedEncryptedRecord(10)
	seeded11 := seedEncryptedRecord(11)
	seeded12 := seedEncryptedRecord(12)
	seeded13 := seedEncryptedRecord(13)
	seeded14 := seedEncryptedRecord(14)

	// Deleting with max_id = seeded12.Id must preserve newer records seeded13 and seeded14.
	snapshotDelW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/delete",
		fmt.Sprintf(`{"delete_all":true,"max_id":%d}`, seeded12.Id), adminSess, DeleteChatRecords, nil)
	require.Equal(t, http.StatusOK, snapshotDelW.Code)
	assert.Contains(t, snapshotDelW.Body.String(), `"deleted":3`)
	assert.Contains(t, snapshotDelW.Body.String(), `"truncated":false`)
	var surviving []model.ChatRecord
	require.NoError(t, db.Order("id ASC").Find(&surviving).Error)
	require.Len(t, surviving, 2)
	assert.Equal(t, seeded13.Id, surviving[0].Id)
	assert.Equal(t, seeded14.Id, surviving[1].Id)
	_ = seeded10
	_ = seeded11

	// Filtered chunked delete with batch_limit=1 & max_id=seeded13.Id deletes ONLY seeded13 and leaves seeded14 untouched.
	batchDelW1 := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/delete",
		fmt.Sprintf(`{"user_id":%d,"max_id":%d,"batch_limit":1}`, alice.Id, seeded13.Id), adminSess, DeleteChatRecords, nil)
	require.Equal(t, http.StatusOK, batchDelW1.Code)
	assert.Contains(t, batchDelW1.Body.String(), `"deleted":1`)
	assert.Contains(t, batchDelW1.Body.String(), `"has_more":false`)

	// When max_id covers the latest row (no newer rows exist), delete_all with max_id deletes it
	// (and atomically truncates on PostgreSQL without losing any newer row).
	statsBeforeClear, statsErr := model.GetChatRecordStats()
	require.NoError(t, statsErr)
	assert.Equal(t, seeded14.Id, statsBeforeClear.MaxID)

	clearAllW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/delete",
		fmt.Sprintf(`{"delete_all":true,"max_id":%d}`, seeded14.Id), adminSess, DeleteChatRecords, nil)
	require.Equal(t, http.StatusOK, clearAllW.Code)
	assert.Contains(t, clearAllW.Body.String(), `"deleted":1`)
	assert.Contains(t, clearAllW.Body.String(), `"has_more":false`)
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		assert.Contains(t, clearAllW.Body.String(), `"truncated":true`)
	}
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 0, dbCount)

	// Explicit full ClearAll (no max_id) always uses fast TRUNCATE/global delete.
	seedEncryptedRecord(15)
	fullClearW := performChatRecordAdminReq(t, http.MethodPost, "/api/chat_records/delete",
		`{"delete_all":true}`, adminSess, DeleteChatRecords, nil)
	require.Equal(t, http.StatusOK, fullClearW.Code)
	assert.Contains(t, fullClearW.Body.String(), `"deleted":1`)
	assert.Contains(t, fullClearW.Body.String(), `"truncated":true`)
	require.NoError(t, db.Model(&model.ChatRecord{}).Count(&dbCount).Error)
	assert.EqualValues(t, 0, dbCount)

	// 8. Legacy 10-index upgrade + idempotency + PostgreSQL TOAST/autovacuum verification.
	legacyCols := []struct {
		idx string
		col string
	}{
		{"idx_chat_records_username", "username"},
		{"idx_chat_records_token_id", "token_id"},
		{"idx_chat_records_channel_id", "channel_id"},
		{"idx_chat_records_model_name", "model_name"},
		{"idx_chat_records_source", "source"},
		{"idx_chat_records_request_id", "request_id"},
		{"idx_chat_records_key_fingerprint", "key_fingerprint"},
	}
	preservedRec := seedEncryptedRecord(99)
	for _, legacy := range legacyCols {
		createSQL := fmt.Sprintf("CREATE INDEX %s ON chat_records (%s)", legacy.idx, legacy.col)
		require.NoError(t, db.Exec(createSQL).Error)
		require.True(t, db.Migrator().HasIndex(&model.ChatRecord{}, legacy.idx))
	}
	require.NoError(t, db.AutoMigrate(&model.ChatRecord{}))
	require.NoError(t, model.EnsureChatRecordTableOptimizations())
	// Second pass proves idempotency on upgraded database.
	require.NoError(t, db.AutoMigrate(&model.ChatRecord{}))
	require.NoError(t, model.EnsureChatRecordTableOptimizations())

	for _, legacy := range legacyCols {
		assert.False(t, db.Migrator().HasIndex(&model.ChatRecord{}, legacy.idx), "redundant index %s should be dropped", legacy.idx)
	}
	assert.True(t, db.Migrator().HasIndex(&model.ChatRecord{}, "idx_chat_records_user_created"))
	assert.True(t, db.Migrator().HasIndex(&model.ChatRecord{}, "idx_chat_records_created_at"))

	gotPreserved, err := model.GetChatRecordByID(preservedRec.Id)
	require.NoError(t, err)
	assert.Equal(t, preservedRec.RequestId, gotPreserved.RequestId)

	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		var storage string
		require.NoError(t, db.Raw(
			"SELECT attstorage::text FROM pg_attribute WHERE attrelid = 'chat_records'::regclass AND attname = 'encrypted_payload'",
		).Scan(&storage).Error)
		assert.Equal(t, "e", storage, "encrypted_payload should use EXTERNAL TOAST storage on PostgreSQL")

		var relOpts string
		require.NoError(t, db.Raw(
			"SELECT COALESCE(array_to_string(reloptions, ','), '') FROM pg_class WHERE oid = 'chat_records'::regclass",
		).Scan(&relOpts).Error)
		assert.Contains(t, relOpts, "autovacuum_vacuum_cost_delay=0")

		var toastOpts string
		require.NoError(t, db.Raw(
			"SELECT COALESCE(array_to_string(t.reloptions, ','), '') FROM pg_class c JOIN pg_class t ON c.reltoastrelid = t.oid WHERE c.oid = 'chat_records'::regclass",
		).Scan(&toastOpts).Error)
		assert.Contains(t, toastOpts, "autovacuum_vacuum_cost_delay=0")
	}
}
