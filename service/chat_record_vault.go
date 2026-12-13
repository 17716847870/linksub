package service

import (
	"bytes"
	"compress/gzip"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	ChatVaultCookieName = "new_api_chat_vault"

	ChatVaultPurposeSetup  = "setup"
	ChatVaultPurposeUnlock = "unlock"
	ChatVaultPurposeExport = "export"

	chatVaultChallengeTTL  = 2 * time.Minute
	chatVaultSessionTTL    = 15 * time.Minute
	chatVaultChallengeSize = 32
	chatVaultE2EEInfo      = "new-api-chat-record-e2ee-v1"
)

var (
	ErrChatVaultInvalidKey        = errors.New("Invalid vault public key format")
	ErrChatVaultLocked            = errors.New("Chat records vault is locked")
	ErrChatVaultVerificationError = errors.New("Private key verification failed")
)

type ChatRecordEncryptedEnvelope struct {
	Version int    `json:"v"`
	Z       int    `json:"z,omitempty"`
	EPK     string `json:"epk"`
	Salt    string `json:"salt"`
	IV      string `json:"iv"`
	CT      string `json:"ct"`
}

type chatVaultChallengePayload struct {
	Challenge       string `json:"challenge"`
	Purpose         string `json:"purpose"`
	ContextHash     string `json:"context_hash"`
	UserAuthVersion int64  `json:"auth_version"`
	SessionVersion  int64  `json:"session_version"`
}

type chatVaultSessionPayload struct {
	Fingerprint     string `json:"fingerprint"`
	UserAuthVersion int64  `json:"auth_version"`
	SessionVersion  int64  `json:"session_version"`
}

// ParseAndValidateVaultPublicKeys parses SPKI PEM public keys for ECDSA P-256 signing
// and ECDH P-256 encryption, returning both keys and their canonical SHA-256 fingerprint.
func ParseAndValidateVaultPublicKeys(signPubPEM string, encPubPEM string) (*ecdsa.PublicKey, *ecdh.PublicKey, string, error) {
	signDER, signECDSA, err := parseP256SPKIPublicKey(signPubPEM)
	if err != nil {
		return nil, nil, "", ErrChatVaultInvalidKey
	}
	encDER, encECDSA, err := parseP256SPKIPublicKey(encPubPEM)
	if err != nil {
		return nil, nil, "", ErrChatVaultInvalidKey
	}
	encECDH, err := encECDSA.ECDH()
	if err != nil {
		return nil, nil, "", ErrChatVaultInvalidKey
	}
	// Require strict key separation: signing key and encryption key must be distinct.
	if subtle.ConstantTimeCompare(signDER, encDER) == 1 {
		return nil, nil, "", ErrChatVaultInvalidKey
	}
	fingerprint := ComputeChatVaultFingerprint(signDER, encDER)
	return signECDSA, encECDH, fingerprint, nil
}

func parseP256SPKIPublicKey(pemText string) ([]byte, *ecdsa.PublicKey, error) {
	block, _ := pem.Decode([]byte(strings.TrimSpace(pemText)))
	if block == nil || block.Type != "PUBLIC KEY" {
		return nil, nil, ErrChatVaultInvalidKey
	}
	pubAny, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return nil, nil, ErrChatVaultInvalidKey
	}
	pub, ok := pubAny.(*ecdsa.PublicKey)
	if !ok || pub.Curve != elliptic.P256() {
		return nil, nil, ErrChatVaultInvalidKey
	}
	return block.Bytes, pub, nil
}

func ComputeChatVaultFingerprint(signSPKIDER []byte, encSPKIDER []byte) string {
	h := sha256.New()
	h.Write([]byte("new-api-chat-vault-v1:"))
	h.Write(signSPKIDER)
	h.Write([]byte(":"))
	h.Write(encSPKIDER)
	return hex.EncodeToString(h.Sum(nil))
}

func BuildChatVaultSigningMessage(purpose string, userID int, sessionID string, challenge string, contextHash string) []byte {
	msg := fmt.Sprintf(
		"new-api-chat-vault-v1\npurpose=%s\nuser_id=%d\nsession_id=%s\nchallenge=%s\ncontext_hash=%s",
		purpose, userID, sessionID, challenge, contextHash,
	)
	return []byte(msg)
}

func VerifyChatVaultSignature(pubKey *ecdsa.PublicKey, message []byte, sigBase64 string) bool {
	if pubKey == nil || len(message) == 0 || strings.TrimSpace(sigBase64) == "" {
		return false
	}
	sigBytes, err := decodeFlexibleBase64(strings.TrimSpace(sigBase64))
	if err != nil || len(sigBytes) != 64 {
		return false
	}
	r := new(big.Int).SetBytes(sigBytes[:32])
	s := new(big.Int).SetBytes(sigBytes[32:])
	if r.Sign() <= 0 || s.Sign() <= 0 {
		return false
	}
	digest := sha256.Sum256(message)
	return ecdsa.Verify(pubKey, digest[:], r, s)
}

func decodeFlexibleBase64(s string) ([]byte, error) {
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	if b, err := base64.URLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.RawStdEncoding.DecodeString(s)
}

func BuildChatRecordAAD(userID int, modelName string, requestID string, createdAt int64, keyFingerprint string) []byte {
	return []byte(fmt.Sprintf(
		"v1|uid=%d|model=%s|req=%s|ts=%d|fp=%s",
		userID, modelName, requestID, createdAt, keyFingerprint,
	))
}

// EncryptChatRecordPayload encrypts plaintext with hybrid ECDH P-256 + HKDF-SHA256 + AES-256-GCM
// using ONLY the server-stored public key. The server cannot decrypt the resulting ciphertext.
func EncryptChatRecordPayload(vault *model.ChatRecordVault, rec *model.ChatRecord, plaintext []byte) (string, error) {
	if vault == nil || rec == nil {
		return "", model.ErrChatRecordVaultNotConfigured
	}
	_, recipientPub, _, err := ParseAndValidateVaultPublicKeys(string(vault.SignPublicKey), string(vault.EncryptPublicKey))
	if err != nil {
		return "", err
	}
	ephPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", fmt.Errorf("generate ephemeral ecdh key: %w", err)
	}
	sharedSecret, err := ephPriv.ECDH(recipientPub)
	if err != nil {
		return "", fmt.Errorf("derive shared secret: %w", err)
	}

	salt := make([]byte, 32)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}
	iv := make([]byte, 12)
	if _, err := rand.Read(iv); err != nil {
		return "", fmt.Errorf("generate iv: %w", err)
	}

	aesKey, err := hkdf.Key(sha256.New, sharedSecret, salt, chatVaultE2EEInfo, 32)
	if err != nil {
		return "", fmt.Errorf("derive aes key: %w", err)
	}
	block, err := aes.NewCipher(aesKey)
	if err != nil {
		return "", err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}

	plainToEncrypt := plaintext
	compressedFlag := 0
	if len(plaintext) >= 1024 {
		var gzBuf bytes.Buffer
		gzWriter, gzErr := gzip.NewWriterLevel(&gzBuf, gzip.DefaultCompression)
		if gzErr == nil {
			if _, wErr := gzWriter.Write(plaintext); wErr == nil && gzWriter.Close() == nil && gzBuf.Len() < len(plaintext) {
				plainToEncrypt = gzBuf.Bytes()
				compressedFlag = 1
			}
		}
	}

	aad := BuildChatRecordAAD(rec.UserId, rec.ModelName, rec.RequestId, rec.CreatedAt, vault.Fingerprint)
	ct := aead.Seal(nil, iv, plainToEncrypt, aad)

	env := ChatRecordEncryptedEnvelope{
		Version: 1,
		Z:       compressedFlag,
		EPK:     base64.RawURLEncoding.EncodeToString(ephPriv.PublicKey().Bytes()),
		Salt:    base64.RawURLEncoding.EncodeToString(salt),
		IV:      base64.RawURLEncoding.EncodeToString(iv),
		CT:      base64.RawURLEncoding.EncodeToString(ct),
	}
	encoded, err := common.Marshal(env)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// DecryptChatRecordPayload decrypts a v1 E2EE envelope using the holder's ECDH P-256 private key.
// Used strictly in tests to verify Go-to-WebCrypto wire interoperability; servers never hold private keys.
func DecryptChatRecordPayload(encPrivKey *ecdh.PrivateKey, rec *model.ChatRecord) ([]byte, error) {
	if encPrivKey == nil || rec == nil {
		return nil, errors.New("missing decryption parameters")
	}
	var env ChatRecordEncryptedEnvelope
	if err := common.Unmarshal([]byte(rec.EncryptedPayload), &env); err != nil {
		return nil, err
	}
	if env.Version != 1 {
		return nil, errors.New("unsupported envelope version")
	}
	epkRaw, err := base64.RawURLEncoding.DecodeString(env.EPK)
	if err != nil {
		return nil, err
	}
	salt, err := base64.RawURLEncoding.DecodeString(env.Salt)
	if err != nil {
		return nil, err
	}
	iv, err := base64.RawURLEncoding.DecodeString(env.IV)
	if err != nil {
		return nil, err
	}
	ct, err := base64.RawURLEncoding.DecodeString(env.CT)
	if err != nil {
		return nil, err
	}
	ephPub, err := ecdh.P256().NewPublicKey(epkRaw)
	if err != nil {
		return nil, err
	}
	sharedSecret, err := encPrivKey.ECDH(ephPub)
	if err != nil {
		return nil, err
	}
	aesKey, err := hkdf.Key(sha256.New, sharedSecret, salt, chatVaultE2EEInfo, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(aesKey)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	aad := BuildChatRecordAAD(rec.UserId, rec.ModelName, rec.RequestId, rec.CreatedAt, rec.KeyFingerprint)
	plain, err := aead.Open(nil, iv, ct, aad)
	if err != nil {
		return nil, err
	}
	if env.Z == 1 {
		gzReader, gzErr := gzip.NewReader(bytes.NewReader(plain))
		if gzErr != nil {
			return nil, gzErr
		}
		defer gzReader.Close()
		return io.ReadAll(gzReader)
	}
	return plain, nil
}

func ComputeChatVaultContextHash(canonicalPayload any) (string, error) {
	if canonicalPayload == nil {
		sum := sha256.Sum256(nil)
		return hex.EncodeToString(sum[:]), nil
	}
	raw, err := common.Marshal(canonicalPayload)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

func CreateChatVaultChallenge(identity AuthIdentity, purpose string, contextHash string) (string, string, int64, error) {
	switch purpose {
	case ChatVaultPurposeSetup, ChatVaultPurposeUnlock, ChatVaultPurposeExport:
	default:
		return "", "", 0, ErrChatVaultVerificationError
	}
	if identity.UserID <= 0 || identity.SessionID == "" {
		return "", "", 0, ErrChatVaultVerificationError
	}
	rawChallenge := make([]byte, chatVaultChallengeSize)
	if _, err := rand.Read(rawChallenge); err != nil {
		return "", "", 0, fmt.Errorf("generate vault challenge: %w", err)
	}
	challenge := base64.RawURLEncoding.EncodeToString(rawChallenge)
	payloadBytes, err := common.Marshal(chatVaultChallengePayload{
		Challenge:       challenge,
		Purpose:         purpose,
		ContextHash:     contextHash,
		UserAuthVersion: identity.UserAuthVersion,
		SessionVersion:  identity.SessionVersion,
	})
	if err != nil {
		return "", "", 0, err
	}
	expiresAt := time.Now().Add(chatVaultChallengeTTL)
	flowToken, _, err := model.CreateAuthFlow(model.AuthFlowCreate{
		Purpose:   model.AuthFlowPurposeChatVaultChallenge,
		Intent:    purpose,
		UserId:    identity.UserID,
		SessionId: identity.SessionID,
		Payload:   string(payloadBytes),
		ExpiresAt: expiresAt,
	})
	if err != nil {
		return "", "", 0, err
	}
	return flowToken, challenge, expiresAt.Unix(), nil
}

// ConsumeAndVerifyChatVaultChallenge atomically consumes a single-use challenge
// (so even failed signatures cannot be retried on the same nonce) and verifies
// session validity, purpose/context binding, and ECDSA P-256 signature.
func ConsumeAndVerifyChatVaultChallenge(
	identity AuthIdentity,
	purpose string,
	flowToken string,
	expectedContextHash string,
	signature string,
	overrideSignPub *ecdsa.PublicKey,
) error {
	if strings.TrimSpace(flowToken) == "" || strings.TrimSpace(signature) == "" {
		return ErrChatVaultVerificationError
	}
	var payload chatVaultChallengePayload
	_, err := model.ConsumeAuthFlowWithAction(flowToken, model.AuthFlowMatch{
		Purpose:   model.AuthFlowPurposeChatVaultChallenge,
		Intent:    purpose,
		UserId:    identity.UserID,
		SessionId: identity.SessionID,
	}, func(tx *gorm.DB, flow *model.AuthFlow) error {
		if err := model.ValidateAuthSessionWithTx(tx, model.AuthSessionIdentity{
			UserID:          identity.UserID,
			SessionID:       identity.SessionID,
			UserAuthVersion: identity.UserAuthVersion,
			SessionVersion:  identity.SessionVersion,
		}); err != nil {
			return ErrChatVaultVerificationError
		}
		if err := common.Unmarshal([]byte(flow.Payload), &payload); err != nil {
			return ErrChatVaultVerificationError
		}
		return nil
	})
	if err != nil {
		return ErrChatVaultVerificationError
	}
	if payload.Purpose != purpose ||
		payload.UserAuthVersion != identity.UserAuthVersion ||
		payload.SessionVersion != identity.SessionVersion ||
		subtle.ConstantTimeCompare([]byte(payload.ContextHash), []byte(expectedContextHash)) != 1 {
		return ErrChatVaultVerificationError
	}

	signPub := overrideSignPub
	if signPub == nil {
		vault, vaultErr := model.GetChatRecordVault()
		if vaultErr != nil {
			return ErrChatVaultVerificationError
		}
		signPub, _, _, vaultErr = ParseAndValidateVaultPublicKeys(string(vault.SignPublicKey), string(vault.EncryptPublicKey))
		if vaultErr != nil {
			return ErrChatVaultVerificationError
		}
	}

	signingMessage := BuildChatVaultSigningMessage(
		purpose,
		identity.UserID,
		identity.SessionID,
		payload.Challenge,
		payload.ContextHash,
	)
	if !VerifyChatVaultSignature(signPub, signingMessage, signature) {
		return ErrChatVaultVerificationError
	}
	return nil
}

func IssueChatVaultSession(c *gin.Context, identity AuthIdentity, fingerprint string) (int64, error) {
	// Revoke any prior unlock flow for this session in the database before issuing a rotated token.
	if c != nil && c.Request != nil {
		if cookie, err := c.Request.Cookie(ChatVaultCookieName); err == nil && strings.TrimSpace(cookie.Value) != "" {
			_, _ = model.ConsumeAuthFlow(cookie.Value, model.AuthFlowMatch{
				Purpose:   model.AuthFlowPurposeChatVaultSession,
				UserId:    identity.UserID,
				SessionId: identity.SessionID,
			})
		}
	}

	payloadBytes, err := common.Marshal(chatVaultSessionPayload{
		Fingerprint:     fingerprint,
		UserAuthVersion: identity.UserAuthVersion,
		SessionVersion:  identity.SessionVersion,
	})
	if err != nil {
		return 0, err
	}
	expiresAt := time.Now().Add(chatVaultSessionTTL)
	rawToken, _, err := model.CreateAuthFlow(model.AuthFlowCreate{
		Purpose:   model.AuthFlowPurposeChatVaultSession,
		UserId:    identity.UserID,
		SessionId: identity.SessionID,
		Payload:   string(payloadBytes),
		ExpiresAt: expiresAt,
	})
	if err != nil {
		return 0, err
	}
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     ChatVaultCookieName,
		Value:    rawToken,
		Path:     "/api/chat_records",
		HttpOnly: true,
		Secure:   common.SessionCookieSecure,
		SameSite: http.SameSiteStrictMode,
	})
	return expiresAt.Unix(), nil
}

func ValidateChatVaultSession(c *gin.Context, identity AuthIdentity, vault *model.ChatRecordVault) (int64, bool) {
	if c == nil || c.Request == nil || vault == nil || identity.UserID <= 0 || identity.SessionID == "" {
		return 0, false
	}
	cookie, err := c.Request.Cookie(ChatVaultCookieName)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		return 0, false
	}
	flow, err := model.GetAuthFlow(cookie.Value, model.AuthFlowMatch{
		Purpose:   model.AuthFlowPurposeChatVaultSession,
		UserId:    identity.UserID,
		SessionId: identity.SessionID,
	})
	if err != nil {
		return 0, false
	}
	var payload chatVaultSessionPayload
	if err := common.Unmarshal([]byte(flow.Payload), &payload); err != nil {
		return 0, false
	}
	if payload.Fingerprint != vault.Fingerprint ||
		payload.UserAuthVersion != identity.UserAuthVersion ||
		payload.SessionVersion != identity.SessionVersion {
		return 0, false
	}
	session, err := model.GetUserSessionCached(identity.SessionID)
	if err != nil || session == nil || session.UserID != identity.UserID ||
		session.UserAuthVersion != identity.UserAuthVersion ||
		session.Version != identity.SessionVersion {
		return 0, false
	}
	return flow.ExpiresAt.Unix(), true
}

func ClearChatVaultSession(c *gin.Context, identity AuthIdentity) {
	if c == nil {
		return
	}
	if c.Request != nil {
		if cookie, err := c.Request.Cookie(ChatVaultCookieName); err == nil && strings.TrimSpace(cookie.Value) != "" {
			_, _ = model.ConsumeAuthFlow(cookie.Value, model.AuthFlowMatch{
				Purpose:   model.AuthFlowPurposeChatVaultSession,
				UserId:    identity.UserID,
				SessionId: identity.SessionID,
			})
		}
	}
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     ChatVaultCookieName,
		Value:    "",
		Path:     "/api/chat_records",
		MaxAge:   -1,
		Expires:  time.Unix(1, 0),
		HttpOnly: true,
		Secure:   common.SessionCookieSecure,
		SameSite: http.SameSiteStrictMode,
	})
}
