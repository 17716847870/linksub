package common

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"strings"
	"sync"

	"golang.org/x/crypto/bcrypt"
)

const secretEnvelopePrefix = "enc:v1:"

// EncryptSecret encrypts a secret string using AES-256-GCM with a key derived
// from CryptoSecret. Empty strings remain empty.
func EncryptSecret(plaintext string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	key := sha256.Sum256([]byte(CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return secretEnvelopePrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

// DecryptSecret decrypts values produced by EncryptSecret.
func DecryptSecret(encoded string) (string, error) {
	if encoded == "" {
		return "", nil
	}
	payload, ok := strings.CutPrefix(encoded, secretEnvelopePrefix)
	if !ok {
		return "", errors.New("unsupported encrypted secret format")
	}
	raw, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		return "", err
	}
	key := sha256.Sum256([]byte(CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonceSize := gcm.NonceSize()
	if len(raw) < nonceSize {
		return "", errors.New("encrypted secret payload is truncated")
	}
	plaintext, err := gcm.Open(nil, raw[:nonceSize], raw[nonceSize:], nil)
	if err != nil {
		return "", err
	}
	return string(plaintext), nil
}

func GenerateHMACWithKey(key []byte, data string) string {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(data))
	return hex.EncodeToString(h.Sum(nil))
}

func GenerateHMAC(data string) string {
	h := hmac.New(sha256.New, []byte(CryptoSecret))
	h.Write([]byte(data))
	return hex.EncodeToString(h.Sum(nil))
}

func Password2Hash(password string) (string, error) {
	passwordBytes := []byte(password)
	hashedPassword, err := bcrypt.GenerateFromPassword(passwordBytes, bcrypt.DefaultCost)
	return string(hashedPassword), err
}

var (
	dummyPasswordHashOnce sync.Once
	dummyPasswordHash     string
)

// DummyPasswordVerify performs a dummy password KDF check so failed logins for
// nonexistent, passwordless, or locked accounts spend comparable CPU time to
// real password verification.
func DummyPasswordVerify(password string) {
	dummyPasswordHashOnce.Do(func() {
		hash, err := HashAccountPassword("dummy-timing-guard-password-0000")
		if err != nil {
			hash, _ = Password2Hash("dummy-timing-guard-password-0000")
		}
		dummyPasswordHash = hash
	})
	if dummyPasswordHash != "" {
		_ = ValidatePasswordAndHash(password, dummyPasswordHash)
	}
}

func ValidatePasswordAndHash(password string, hash string) bool {
	if strings.HasPrefix(hash, "$argon2id$") {
		return validateArgon2AccountPassword(password, hash)
	}
	err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password))
	return err == nil
}
