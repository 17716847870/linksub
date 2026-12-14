package model

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

const (
	CardShopTypeYunmao   = "yunmao"
	CardShopTypeLiandong = "liandong"
)

// CardShop stores configuration and encrypted session credentials for an
// external card-vending platform (e.g. Yunmao / catfk.com) used to restock
// generated redemption codes.
type CardShop struct {
	Id                 int    `json:"id"`
	Name               string `json:"name" gorm:"type:varchar(64);not null"`
	Type               string `json:"type" gorm:"type:varchar(32);not null;index"`
	BaseURL            string `json:"base_url" gorm:"type:varchar(255);not null"`
	MerchantTokenEnc   string `json:"-" gorm:"type:text"`
	CookieEnc          string `json:"-" gorm:"type:text"`
	SyncSecretHash     string `json:"-" gorm:"type:varchar(64);index"`
	SyncSecretEnc      string `json:"-" gorm:"type:text"`
	SessionUpdatedTime int64  `json:"session_updated_time" gorm:"bigint"`
	CreatedTime        int64  `json:"created_time" gorm:"bigint"`
	UpdatedTime        int64  `json:"updated_time" gorm:"bigint"`
}

// CardShopView is the safe admin representation that never exposes raw secrets.
type CardShopView struct {
	Id                 int    `json:"id"`
	Name               string `json:"name"`
	Type               string `json:"type"`
	BaseURL            string `json:"base_url"`
	HasToken           bool   `json:"has_token"`
	HasCookie          bool   `json:"has_cookie"`
	TokenPreview       string `json:"token_preview"`
	SessionUpdatedTime int64  `json:"session_updated_time"`
	CreatedTime        int64  `json:"created_time"`
	UpdatedTime        int64  `json:"updated_time"`
}

func GenerateCardShopSyncSecret() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func HashCardShopSyncSecret(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

func (shop *CardShop) SetSyncSecret(secret string) error {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return errors.New("sync secret cannot be empty")
	}
	enc, err := common.EncryptSecret(secret)
	if err != nil {
		return err
	}
	shop.SyncSecretHash = HashCardShopSyncSecret(secret)
	shop.SyncSecretEnc = enc
	return nil
}

func (shop *CardShop) GetSyncSecret() (string, error) {
	if shop.SyncSecretEnc == "" {
		return "", nil
	}
	return common.DecryptSecret(shop.SyncSecretEnc)
}

func (shop *CardShop) VerifySyncSecret(candidate string) bool {
	if shop.SyncSecretHash == "" || strings.TrimSpace(candidate) == "" {
		return false
	}
	expected := HashCardShopSyncSecret(strings.TrimSpace(candidate))
	return subtle.ConstantTimeCompare([]byte(expected), []byte(shop.SyncSecretHash)) == 1
}

func (shop *CardShop) SetCredentials(merchantToken string, cookie string) error {
	encToken, err := common.EncryptSecret(strings.TrimSpace(merchantToken))
	if err != nil {
		return err
	}
	encCookie, err := common.EncryptSecret(strings.TrimSpace(cookie))
	if err != nil {
		return err
	}
	shop.MerchantTokenEnc = encToken
	shop.CookieEnc = encCookie
	return nil
}

func (shop *CardShop) GetCredentials() (merchantToken string, cookie string, err error) {
	if shop.MerchantTokenEnc != "" {
		merchantToken, err = common.DecryptSecret(shop.MerchantTokenEnc)
		if err != nil {
			return "", "", err
		}
	}
	if shop.CookieEnc != "" {
		cookie, err = common.DecryptSecret(shop.CookieEnc)
		if err != nil {
			return "", "", err
		}
	}
	return merchantToken, cookie, nil
}

func maskCardShopToken(token string) string {
	token = strings.TrimSpace(token)
	if token == "" {
		return ""
	}
	runes := []rune(token)
	if len(runes) <= 8 {
		return "****"
	}
	return string(runes[:4]) + "..." + string(runes[len(runes)-4:])
}

func (shop *CardShop) ToView() CardShopView {
	token, _, err := shop.GetCredentials()
	preview := ""
	if err == nil {
		preview = maskCardShopToken(token)
	}
	return CardShopView{
		Id:                 shop.Id,
		Name:               shop.Name,
		Type:               shop.Type,
		BaseURL:            shop.BaseURL,
		HasToken:           shop.MerchantTokenEnc != "",
		HasCookie:          shop.CookieEnc != "",
		TokenPreview:       preview,
		SessionUpdatedTime: shop.SessionUpdatedTime,
		CreatedTime:        shop.CreatedTime,
		UpdatedTime:        shop.UpdatedTime,
	}
}

func ListCardShops() ([]*CardShop, error) {
	var shops []*CardShop
	if err := DB.Order("id asc").Find(&shops).Error; err != nil {
		return nil, err
	}
	return shops, nil
}

func GetCardShopById(id int) (*CardShop, error) {
	if id <= 0 {
		return nil, common.NewMessage("ID is empty")
	}
	shop := &CardShop{}
	if err := DB.First(shop, "id = ?", id).Error; err != nil {
		return nil, err
	}
	return shop, nil
}

func (shop *CardShop) Insert() error {
	now := common.GetTimestamp()
	if shop.CreatedTime == 0 {
		shop.CreatedTime = now
	}
	shop.UpdatedTime = now
	return DB.Create(shop).Error
}

func (shop *CardShop) Update() error {
	shop.UpdatedTime = common.GetTimestamp()
	return DB.Model(&CardShop{}).Where("id = ?", shop.Id).Updates(map[string]any{
		"name":                 shop.Name,
		"type":                 shop.Type,
		"base_url":             shop.BaseURL,
		"merchant_token_enc":   shop.MerchantTokenEnc,
		"cookie_enc":           shop.CookieEnc,
		"sync_secret_hash":     shop.SyncSecretHash,
		"sync_secret_enc":      shop.SyncSecretEnc,
		"session_updated_time": shop.SessionUpdatedTime,
		"updated_time":         shop.UpdatedTime,
	}).Error
}

func DeleteCardShopById(id int) error {
	if id <= 0 {
		return common.NewMessage("ID is empty")
	}
	return DB.Delete(&CardShop{}, "id = ?", id).Error
}

// HardDeleteRedemptionsByIds permanently removes freshly created unused
// redemption codes when an external card-shop restock is cleanly rejected.
func HardDeleteRedemptionsByIds(ids []int) error {
	if len(ids) == 0 {
		return nil
	}
	return DB.Unscoped().Where("id IN ?", ids).Delete(&Redemption{}).Error
}
