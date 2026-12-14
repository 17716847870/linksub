package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const (
	CardShopYunmaoDefaultBaseURL   = "https://catfk.com"
	CardShopLiandongDefaultBaseURL = "https://wzyp.cn"
	cardShopHTTPTimeout            = 20 * time.Second
	cardShopMaxResponseBytes       = 4 << 20
	cardShopUserAgent              = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
)

var ErrCardShopSessionExpired = errors.New("card shop login session expired")

type CardShopProduct struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	Price      float64 `json:"price"`
	StockCount int     `json:"stock_count"`
	SellCount  int     `json:"sell_count"`
	Status     int     `json:"status"`
	Link       string  `json:"link,omitempty"`
}

type CardShopPushResult struct {
	Message     string `json:"message"`
	PushedCount int    `json:"pushed_count"`
	Ambiguous   bool   `json:"-"`
}

type ParsedCurlCredentials struct {
	BaseURL       string `json:"base_url"`
	MerchantToken string `json:"merchant_token"`
	Cookie        string `json:"cookie"`
}

type CardShopProvider interface {
	ListProducts(ctx context.Context, baseURL, merchantToken, cookie string) ([]CardShopProduct, error)
	AddCards(ctx context.Context, baseURL, merchantToken, cookie string, goodsID int64, codes []string) (*CardShopPushResult, error)
}

func NormalizeCardShopBaseURL(raw string, shopType string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		switch shopType {
		case model.CardShopTypeYunmao:
			trimmed = CardShopYunmaoDefaultBaseURL
		case model.CardShopTypeLiandong:
			trimmed = CardShopLiandongDefaultBaseURL
		default:
			return "", errors.New("card shop base URL is required")
		}
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return "", errors.New("card shop base URL must be a valid http or https URL")
	}
	return fmt.Sprintf("%s://%s", parsed.Scheme, parsed.Host), nil
}

func GetCardShopProvider(shopType string, client *http.Client) (CardShopProvider, error) {
	if client == nil {
		client = &http.Client{Timeout: cardShopHTTPTimeout}
	}
	switch strings.TrimSpace(strings.ToLower(shopType)) {
	case model.CardShopTypeYunmao, model.CardShopTypeLiandong:
		return &yunmaoCardShopProvider{client: client}, nil
	default:
		return nil, fmt.Errorf("unsupported card shop type: %s", shopType)
	}
}

type yunmaoCardShopProvider struct {
	client *http.Client
}

func (p *yunmaoCardShopProvider) applyHeaders(req *http.Request, baseURL, refererPath, merchantToken, cookie string) {
	req.Header.Set("Accept", "application/json, text/plain, */*")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
	req.Header.Set("Cache-Control", "no-cache")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", baseURL)
	req.Header.Set("Pragma", "no-cache")
	req.Header.Set("Referer", baseURL+refererPath)
	req.Header.Set("User-Agent", cardShopUserAgent)

	token := strings.TrimSpace(merchantToken)
	if token == "" && cookie != "" {
		token = ExtractTokenFromCookie(cookie)
	}
	if token != "" {
		req.Header.Set("Merchant-Token", token)
	}

	mergedCookie := mergeMerchantTokenCookie(cookie, token)
	if mergedCookie != "" {
		req.Header.Set("Cookie", mergedCookie)
	}
}

func mergeMerchantTokenCookie(cookie string, token string) string {
	cookie = strings.TrimSpace(cookie)
	token = strings.TrimSpace(token)
	if token == "" {
		return cookie
	}
	if cookie == "" {
		return "merchant-token=" + token
	}
	parts := strings.Split(cookie, ";")
	found := false
	out := make([]string, 0, len(parts)+1)
	for _, rawPart := range parts {
		part := strings.TrimSpace(rawPart)
		if part == "" {
			continue
		}
		k, _, ok := strings.Cut(part, "=")
		if ok && strings.EqualFold(strings.TrimSpace(k), "merchant-token") {
			out = append(out, "merchant-token="+token)
			found = true
			continue
		}
		out = append(out, part)
	}
	if !found {
		out = append(out, "merchant-token="+token)
	}
	return strings.Join(out, "; ")
}

func isLikelySessionExpired(statusCode int, code int, msg string) bool {
	if statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden {
		return true
	}
	if code == 401 || code == 403 || code == -1 {
		return true
	}
	lower := strings.ToLower(msg)
	return strings.Contains(lower, "token") ||
		strings.Contains(lower, "login") ||
		strings.Contains(lower, "unauth") ||
		strings.Contains(msg, "登录") ||
		strings.Contains(msg, "登陆") ||
		strings.Contains(msg, "过期") ||
		strings.Contains(msg, "失效")
}

func (p *yunmaoCardShopProvider) ListProducts(ctx context.Context, baseURL, merchantToken, cookie string) ([]CardShopProduct, error) {
	normalizedBase, err := NormalizeCardShopBaseURL(baseURL, model.CardShopTypeYunmao)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(merchantToken) == "" && strings.TrimSpace(cookie) == "" {
		return nil, fmt.Errorf("%w: merchant token is not configured", ErrCardShopSessionExpired)
	}

	payload := map[string]any{
		"goods_type": "card",
		"is_proxy":   0,
		"current":    1,
		"pageSize":   10000,
		"status":     999,
	}
	bodyBytes, err := common.Marshal(payload)
	if err != nil {
		return nil, err
	}

	endpoint := normalizedBase + "/merchantApi/Goods/list"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	p.applyHeaders(req, normalizedBase, "/merchant/goods/goods_card_storage_add", merchantToken, cookie)

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request card shop failed: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, cardShopMaxResponseBytes))
	if err != nil {
		return nil, fmt.Errorf("failed to read card shop response: %w", err)
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("%w (HTTP %d)", ErrCardShopSessionExpired, resp.StatusCode)
	}

	var parsed struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Data *struct {
			Total int `json:"total"`
			List  []struct {
				ID        int64   `json:"id"`
				Name      string  `json:"name"`
				Price     float64 `json:"price"`
				Status    int     `json:"status"`
				SellCount int     `json:"sell_count"`
				Link      string  `json:"link"`
				Extend    *struct {
					StockCount int `json:"stock_count"`
				} `json:"extend"`
			} `json:"list"`
		} `json:"data"`
	}
	if err := common.Unmarshal(respBody, &parsed); err != nil {
		if resp.StatusCode >= 400 {
			return nil, fmt.Errorf("card shop returned HTTP %d", resp.StatusCode)
		}
		return nil, fmt.Errorf("%w: upstream returned non-JSON response (possible WAF challenge; update credentials via cURL)", ErrCardShopSessionExpired)
	}
	if parsed.Code != 1 {
		msg := strings.TrimSpace(parsed.Msg)
		if msg == "" {
			msg = fmt.Sprintf("code=%d", parsed.Code)
		}
		if isLikelySessionExpired(resp.StatusCode, parsed.Code, msg) {
			return nil, fmt.Errorf("%w: %s", ErrCardShopSessionExpired, msg)
		}
		return nil, fmt.Errorf("card shop error: %s", msg)
	}

	var products []CardShopProduct
	if parsed.Data != nil {
		products = make([]CardShopProduct, 0, len(parsed.Data.List))
		for _, item := range parsed.Data.List {
			stock := 0
			if item.Extend != nil {
				stock = item.Extend.StockCount
			}
			products = append(products, CardShopProduct{
				ID:         item.ID,
				Name:       strings.TrimSpace(item.Name),
				Price:      item.Price,
				StockCount: stock,
				SellCount:  item.SellCount,
				Status:     item.Status,
				Link:       item.Link,
			})
		}
	}

	// Sort enabled products first, then by ascending price, then by ID.
	slices.SortFunc(products, func(a, b CardShopProduct) int {
		aEnabled := a.Status == 1
		bEnabled := b.Status == 1
		if aEnabled != bEnabled {
			if aEnabled {
				return -1
			}
			return 1
		}
		if a.Price != b.Price {
			if a.Price < b.Price {
				return -1
			}
			return 1
		}
		if a.ID < b.ID {
			return -1
		}
		if a.ID > b.ID {
			return 1
		}
		return 0
	})

	return products, nil
}

func (p *yunmaoCardShopProvider) AddCards(ctx context.Context, baseURL, merchantToken, cookie string, goodsID int64, codes []string) (*CardShopPushResult, error) {
	normalizedBase, err := NormalizeCardShopBaseURL(baseURL, model.CardShopTypeYunmao)
	if err != nil {
		return &CardShopPushResult{Ambiguous: false}, err
	}
	if goodsID <= 0 {
		return &CardShopPushResult{Ambiguous: false}, errors.New("goods_id must be positive")
	}
	if len(codes) == 0 {
		return &CardShopPushResult{Ambiguous: false}, errors.New("no redemption codes to push")
	}
	if strings.TrimSpace(merchantToken) == "" && strings.TrimSpace(cookie) == "" {
		return &CardShopPushResult{Ambiguous: false}, fmt.Errorf("%w: merchant token is not configured", ErrCardShopSessionExpired)
	}

	content := strings.Join(codes, "\n") + "\n"
	payload := map[string]any{
		"goods_id":      goodsID,
		"content":       content,
		"first":         0,
		"remove_repeat": 0,
	}
	bodyBytes, err := common.Marshal(payload)
	if err != nil {
		return &CardShopPushResult{Ambiguous: false}, err
	}

	endpoint := normalizedBase + "/merchantApi/GoodsCardStorage/add"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return &CardShopPushResult{Ambiguous: false}, err
	}
	p.applyHeaders(req, normalizedBase, fmt.Sprintf("/merchant/goods/goods_card_storage_add?goods_id=%d", goodsID), merchantToken, cookie)

	resp, err := p.client.Do(req)
	if err != nil {
		return &CardShopPushResult{Ambiguous: true}, fmt.Errorf("request card shop failed: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, cardShopMaxResponseBytes))
	if err != nil {
		return &CardShopPushResult{Ambiguous: true}, fmt.Errorf("failed to read card shop response: %w", err)
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return &CardShopPushResult{Ambiguous: false}, fmt.Errorf("%w (HTTP %d)", ErrCardShopSessionExpired, resp.StatusCode)
	}
	if resp.StatusCode >= 500 {
		return &CardShopPushResult{Ambiguous: true}, fmt.Errorf("card shop returned HTTP %d", resp.StatusCode)
	}

	var parsed struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
	}
	if err := common.Unmarshal(respBody, &parsed); err != nil {
		ambiguous := resp.StatusCode >= 200 && resp.StatusCode < 300
		return &CardShopPushResult{Ambiguous: ambiguous}, fmt.Errorf("unexpected non-JSON response from card shop (HTTP %d)", resp.StatusCode)
	}
	if parsed.Code != 1 {
		msg := strings.TrimSpace(parsed.Msg)
		if msg == "" {
			msg = fmt.Sprintf("code=%d", parsed.Code)
		}
		if isLikelySessionExpired(resp.StatusCode, parsed.Code, msg) {
			return &CardShopPushResult{Ambiguous: false}, fmt.Errorf("%w: %s", ErrCardShopSessionExpired, msg)
		}
		return &CardShopPushResult{Ambiguous: false}, fmt.Errorf("card shop rejected restock: %s", msg)
	}

	msg := strings.TrimSpace(parsed.Msg)
	if msg == "" {
		msg = fmt.Sprintf("Successfully pushed %d card(s)", len(codes))
	}
	return &CardShopPushResult{
		Message:     msg,
		PushedCount: len(codes),
	}, nil
}

// ExtractTokenFromCookie extracts a Yunmao merchant-token value from a Cookie string.
func ExtractTokenFromCookie(cookie string) string {
	for rawPart := range strings.SplitSeq(cookie, ";") {
		part := strings.TrimSpace(rawPart)
		if part == "" {
			continue
		}
		k, v, ok := strings.Cut(part, "=")
		if !ok {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(k))
		if key == "merchant-token" || key == "merchant_token" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// ParseCurlCredentials extracts base URL, Merchant-Token, and Cookie from a copied cURL command.
func ParseCurlCredentials(curlCmd string) ParsedCurlCredentials {
	tokens := tokenizeShellCommand(curlCmd)
	var result ParsedCurlCredentials

	for i := 0; i < len(tokens); i++ {
		tok := tokens[i]
		switch {
		case tok == "--url" && i+1 < len(tokens):
			i++
			if origin := extractOrigin(tokens[i]); origin != "" {
				result.BaseURL = origin
			}
		case strings.HasPrefix(tok, "--url="):
			if origin := extractOrigin(strings.TrimPrefix(tok, "--url=")); origin != "" {
				result.BaseURL = origin
			}
		case (tok == "-H" || tok == "--header") && i+1 < len(tokens):
			i++
			k, v, ok := strings.Cut(tokens[i], ":")
			if !ok {
				continue
			}
			headerName := strings.ToLower(strings.TrimSpace(k))
			headerVal := strings.TrimSpace(v)
			switch headerName {
			case "merchant-token", "merchant_token":
				if headerVal != "" {
					result.MerchantToken = headerVal
				}
			case "cookie":
				if headerVal != "" {
					result.Cookie = headerVal
				}
			case "origin":
				if result.BaseURL == "" {
					if origin := extractOrigin(headerVal); origin != "" {
						result.BaseURL = origin
					}
				}
			}
		case (tok == "-b" || tok == "--cookie") && i+1 < len(tokens):
			i++
			if v := strings.TrimSpace(tokens[i]); v != "" {
				result.Cookie = v
			}
		case strings.HasPrefix(tok, "http://") || strings.HasPrefix(tok, "https://"):
			if result.BaseURL == "" {
				if origin := extractOrigin(tok); origin != "" {
					result.BaseURL = origin
				}
			}
		}
	}

	if result.MerchantToken == "" && result.Cookie != "" {
		result.MerchantToken = ExtractTokenFromCookie(result.Cookie)
	}
	return result
}

func extractOrigin(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return ""
	}
	return fmt.Sprintf("%s://%s", parsed.Scheme, parsed.Host)
}

func tokenizeShellCommand(input string) []string {
	var tokens []string
	var current strings.Builder
	inSingle := false
	inDouble := false
	inToken := false

	for i := 0; i < len(input); i++ {
		ch := input[i]
		if inSingle {
			if ch == '\'' {
				inSingle = false
			} else {
				current.WriteByte(ch)
			}
			continue
		}
		if inDouble {
			if ch == '\\' && i+1 < len(input) {
				next := input[i+1]
				if next == '"' || next == '\\' || next == '$' || next == '`' {
					current.WriteByte(next)
					i++
					continue
				}
			}
			if ch == '"' {
				inDouble = false
			} else {
				current.WriteByte(ch)
			}
			continue
		}

		switch ch {
		case '\\':
			if i+1 < len(input) {
				next := input[i+1]
				if next == '\n' {
					i++
					continue
				}
				if next == '\r' && i+2 < len(input) && input[i+2] == '\n' {
					i += 2
					continue
				}
				current.WriteByte(next)
				inToken = true
				i++
			}
		case '\'':
			inSingle = true
			inToken = true
		case '"':
			inDouble = true
			inToken = true
		case ' ', '\t', '\n', '\r':
			if inToken {
				tokens = append(tokens, current.String())
				current.Reset()
				inToken = false
			}
		default:
			current.WriteByte(ch)
			inToken = true
		}
	}
	if inToken {
		tokens = append(tokens, current.String())
	}
	return tokens
}
