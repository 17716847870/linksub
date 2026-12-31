package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel/advancedcustom"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"

	"github.com/gin-gonic/gin"
)

// https://github.com/songquanpeng/one-api/issues/79

type OpenAISubscriptionResponse struct {
	Object             string  `json:"object"`
	HasPaymentMethod   bool    `json:"has_payment_method"`
	SoftLimitUSD       float64 `json:"soft_limit_usd"`
	HardLimitUSD       float64 `json:"hard_limit_usd"`
	SystemHardLimitUSD float64 `json:"system_hard_limit_usd"`
	AccessUntil        int64   `json:"access_until"`
}

type OpenAIUsageDailyCost struct {
	Timestamp float64 `json:"timestamp"`
	LineItems []struct {
		Name string  `json:"name"`
		Cost float64 `json:"cost"`
	}
}

type OpenAICreditGrants struct {
	Object         string   `json:"object"`
	TotalGranted   float64  `json:"total_granted"`
	TotalUsed      *float64 `json:"total_used"`
	TotalAvailable float64  `json:"total_available"`
}

const maxAdvancedCustomBalanceResponseBytes = 256 << 10

type channelBalanceResult struct {
	Balance             float64
	UpstreamUsed        *float64
	UpstreamTodayUsed   *float64
	RawResponse         string
	UpstreamUsageSynced *bool
}

// sub2apiUsageRetryBackoff is the base delay before retrying a Sub2API
// /v1/usage request that returned a valid balance without usage metrics
// (which Sub2API can omit under rapid burst queries). Tests override it to 0.
var sub2apiUsageRetryBackoff = 1500 * time.Millisecond

func finiteNonNegativeFloatPtr(value *float64) *float64 {
	if value == nil {
		return nil
	}
	v := *value
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return nil
	}
	return &v
}

func firstFiniteNonNegativeFloat(values ...*float64) *float64 {
	for _, value := range values {
		if valid := finiteNonNegativeFloatPtr(value); valid != nil {
			return valid
		}
	}
	return nil
}

type OpenAIUsageResponse struct {
	Object string `json:"object"`
	//DailyCosts []OpenAIUsageDailyCost `json:"daily_costs"`
	TotalUsage float64 `json:"total_usage"` // unit: 0.01 dollar
}

type OpenAISBUsageResponse struct {
	Msg  string `json:"msg"`
	Data *struct {
		Credit string `json:"credit"`
	} `json:"data"`
}

type AIProxyUserOverviewResponse struct {
	Success   bool   `json:"success"`
	Message   string `json:"message"`
	ErrorCode int    `json:"error_code"`
	Data      struct {
		TotalPoints float64 `json:"totalPoints"`
	} `json:"data"`
}

type API2GPTUsageResponse struct {
	Object         string   `json:"object"`
	TotalGranted   float64  `json:"total_granted"`
	TotalUsed      *float64 `json:"total_used"`
	TotalRemaining float64  `json:"total_remaining"`
}

type APGC2DGPTUsageResponse struct {
	//Grants         interface{} `json:"grants"`
	Object         string   `json:"object"`
	TotalAvailable float64  `json:"total_available"`
	TotalGranted   float64  `json:"total_granted"`
	TotalUsed      *float64 `json:"total_used"`
}

type SiliconFlowUsageResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Status  bool   `json:"status"`
	Data    struct {
		ID            string `json:"id"`
		Name          string `json:"name"`
		Image         string `json:"image"`
		Email         string `json:"email"`
		IsAdmin       bool   `json:"isAdmin"`
		Balance       string `json:"balance"`
		Status        string `json:"status"`
		Introduction  string `json:"introduction"`
		Role          string `json:"role"`
		ChargeBalance string `json:"chargeBalance"`
		TotalBalance  string `json:"totalBalance"`
		Category      string `json:"category"`
	} `json:"data"`
}

type DeepSeekUsageResponse struct {
	IsAvailable  bool `json:"is_available"`
	BalanceInfos []struct {
		Currency        string `json:"currency"`
		TotalBalance    string `json:"total_balance"`
		GrantedBalance  string `json:"granted_balance"`
		ToppedUpBalance string `json:"topped_up_balance"`
	} `json:"balance_infos"`
}

type OpenRouterCreditResponse struct {
	Data struct {
		TotalCredits float64  `json:"total_credits"`
		TotalUsage   *float64 `json:"total_usage"`
	} `json:"data"`
}

// GetAuthHeader get auth header
func GetAuthHeader(token string) http.Header {
	h := http.Header{}
	h.Add("Authorization", fmt.Sprintf("Bearer %s", token))
	return h
}

// GetClaudeAuthHeader get claude auth header
func GetClaudeAuthHeader(token string) http.Header {
	h := http.Header{}
	h.Add("x-api-key", token)
	h.Add("anthropic-version", "2023-06-01")
	return h
}

func GetResponseBody(method, url string, channel *model.Channel, headers http.Header) ([]byte, error) {
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		return nil, err
	}
	for k := range headers {
		req.Header.Add(k, headers.Get(k))
	}
	setting := channel.GetSetting()
	client, err := service.GetHttpClientWithProxySettings(setting.Proxy, setting)
	if err != nil {
		return nil, err
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status code: %d", res.StatusCode)
	}
	body, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, err
	}
	err = res.Body.Close()
	if err != nil {
		return nil, err
	}
	return body, nil
}

func updateChannelCloseAIBalance(channel *model.Channel) (channelBalanceResult, error) {
	url := fmt.Sprintf("%s/dashboard/billing/credit_grants", channel.GetBaseURL())
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))

	if err != nil {
		return channelBalanceResult{}, err
	}
	response := OpenAICreditGrants{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return channelBalanceResult{}, err
	}
	upstreamUsed := finiteNonNegativeFloatPtr(response.TotalUsed)
	channel.UpdateBalanceWithUsage(response.TotalAvailable, upstreamUsed, nil)
	return channelBalanceResult{
		Balance:      response.TotalAvailable,
		UpstreamUsed: upstreamUsed,
	}, nil
}

func updateChannelOpenAISBBalance(channel *model.Channel) (float64, error) {
	url := fmt.Sprintf("https://api.openai-sb.com/sb-api/user/status?api_key=%s", channel.Key)
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return 0, err
	}
	response := OpenAISBUsageResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return 0, err
	}
	if response.Data == nil {
		return 0, errors.New(response.Msg)
	}
	balance, err := strconv.ParseFloat(response.Data.Credit, 64)
	if err != nil {
		return 0, err
	}
	channel.UpdateBalance(balance)
	return balance, nil
}

func updateChannelAIProxyBalance(channel *model.Channel) (float64, error) {
	url := "https://aiproxy.io/api/report/getUserOverview"
	headers := http.Header{}
	headers.Add("Api-Key", channel.Key)
	body, err := GetResponseBody("GET", url, channel, headers)
	if err != nil {
		return 0, err
	}
	response := AIProxyUserOverviewResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return 0, err
	}
	if !response.Success {
		return 0, fmt.Errorf("code: %d, message: %s", response.ErrorCode, response.Message)
	}
	channel.UpdateBalance(response.Data.TotalPoints)
	return response.Data.TotalPoints, nil
}

func updateChannelAPI2GPTBalance(channel *model.Channel) (channelBalanceResult, error) {
	url := "https://api.api2gpt.com/dashboard/billing/credit_grants"
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))

	if err != nil {
		return channelBalanceResult{}, err
	}
	response := API2GPTUsageResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return channelBalanceResult{}, err
	}
	upstreamUsed := finiteNonNegativeFloatPtr(response.TotalUsed)
	channel.UpdateBalanceWithUsage(response.TotalRemaining, upstreamUsed, nil)
	return channelBalanceResult{
		Balance:      response.TotalRemaining,
		UpstreamUsed: upstreamUsed,
	}, nil
}

func updateChannelSiliconFlowBalance(channel *model.Channel) (float64, error) {
	url := "https://api.siliconflow.cn/v1/user/info"
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return 0, err
	}
	response := SiliconFlowUsageResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return 0, err
	}
	if response.Code != 20000 {
		return 0, fmt.Errorf("code: %d, message: %s", response.Code, response.Message)
	}
	balance, err := strconv.ParseFloat(response.Data.TotalBalance, 64)
	if err != nil {
		return 0, err
	}
	channel.UpdateBalance(balance)
	return balance, nil
}

func getDeepSeekBalanceUSD(response DeepSeekUsageResponse, usdExchangeRate float64) (float64, error) {
	var usdBalance *string
	var cnyBalance *string

	for i := range response.BalanceInfos {
		balanceInfo := &response.BalanceInfos[i]
		switch balanceInfo.Currency {
		case "USD":
			if usdBalance == nil {
				usdBalance = &balanceInfo.TotalBalance
			}
		case "CNY":
			if cnyBalance == nil {
				cnyBalance = &balanceInfo.TotalBalance
			}
		}
	}

	if usdBalance != nil {
		balance, err := strconv.ParseFloat(*usdBalance, 64)
		if err != nil {
			return 0, err
		}
		if math.IsNaN(balance) || math.IsInf(balance, 0) {
			return 0, errors.New("USD balance must be finite")
		}
		if balance < 0 {
			return 0, errors.New("USD balance must be non-negative")
		}
		if balance > 0 {
			return balance, nil
		}
	}
	if cnyBalance == nil {
		// An empty USD wallet is a valid balance. Only report a missing
		// currency when the response carried neither USD nor CNY.
		if usdBalance != nil {
			return 0, nil
		}
		return 0, errors.New("currency USD or CNY not found")
	}
	if math.IsNaN(usdExchangeRate) || math.IsInf(usdExchangeRate, 0) {
		return 0, errors.New("USD exchange rate must be finite")
	}
	if usdExchangeRate <= 0 {
		return 0, errors.New("USD exchange rate must be greater than zero")
	}

	balanceCNY, err := strconv.ParseFloat(*cnyBalance, 64)
	if err != nil {
		return 0, err
	}
	if math.IsNaN(balanceCNY) || math.IsInf(balanceCNY, 0) {
		return 0, errors.New("CNY balance must be finite")
	}
	if balanceCNY < 0 {
		return 0, errors.New("CNY balance must be non-negative")
	}
	balanceUSD := decimal.NewFromFloat(balanceCNY).Div(decimal.NewFromFloat(usdExchangeRate)).InexactFloat64()
	if math.IsNaN(balanceUSD) || math.IsInf(balanceUSD, 0) {
		return 0, errors.New("converted USD balance must be finite")
	}
	if balanceUSD < 0 {
		return 0, errors.New("converted USD balance must be non-negative")
	}
	return balanceUSD, nil
}

func updateChannelDeepSeekBalance(channel *model.Channel) (float64, error) {
	url := "https://api.deepseek.com/user/balance"
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return 0, err
	}
	response := DeepSeekUsageResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return 0, err
	}
	balance, err := getDeepSeekBalanceUSD(response, operation_setting.USDExchangeRate)
	if err != nil {
		return 0, err
	}
	channel.UpdateBalance(balance)
	return balance, nil
}

func updateChannelAIGC2DBalance(channel *model.Channel) (channelBalanceResult, error) {
	url := "https://api.aigc2d.com/dashboard/billing/credit_grants"
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return channelBalanceResult{}, err
	}
	response := APGC2DGPTUsageResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return channelBalanceResult{}, err
	}
	upstreamUsed := finiteNonNegativeFloatPtr(response.TotalUsed)
	channel.UpdateBalanceWithUsage(response.TotalAvailable, upstreamUsed, nil)
	return channelBalanceResult{
		Balance:      response.TotalAvailable,
		UpstreamUsed: upstreamUsed,
	}, nil
}

func updateChannelOpenRouterBalance(channel *model.Channel) (channelBalanceResult, error) {
	url := "https://openrouter.ai/api/v1/credits"
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return channelBalanceResult{}, err
	}
	response := OpenRouterCreditResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return channelBalanceResult{}, err
	}
	totalUsage := 0.0
	if response.Data.TotalUsage != nil {
		totalUsage = *response.Data.TotalUsage
	}
	balance := response.Data.TotalCredits - totalUsage
	upstreamUsed := finiteNonNegativeFloatPtr(response.Data.TotalUsage)
	channel.UpdateBalanceWithUsage(balance, upstreamUsed, nil)
	return channelBalanceResult{
		Balance:      balance,
		UpstreamUsed: upstreamUsed,
	}, nil
}

func updateChannelMoonshotBalance(channel *model.Channel) (float64, error) {
	url := "https://api.moonshot.cn/v1/users/me/balance"
	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return 0, err
	}

	type MoonshotBalanceData struct {
		AvailableBalance float64 `json:"available_balance"`
		VoucherBalance   float64 `json:"voucher_balance"`
		CashBalance      float64 `json:"cash_balance"`
	}

	type MoonshotBalanceResponse struct {
		Code   int                 `json:"code"`
		Data   MoonshotBalanceData `json:"data"`
		Scode  string              `json:"scode"`
		Status bool                `json:"status"`
	}

	response := MoonshotBalanceResponse{}
	err = common.Unmarshal(body, &response)
	if err != nil {
		return 0, err
	}
	if !response.Status || response.Code != 0 {
		return 0, fmt.Errorf("failed to update moonshot balance, status: %v, code: %d, scode: %s", response.Status, response.Code, response.Scode)
	}
	availableBalanceCny := response.Data.AvailableBalance
	availableBalanceUsd := decimal.NewFromFloat(availableBalanceCny).Div(decimal.NewFromFloat(operation_setting.Price)).InexactFloat64()
	channel.UpdateBalance(availableBalanceUsd)
	return availableBalanceUsd, nil
}

func updateChannelSub2APIBalance(channel *model.Channel) (channelBalanceResult, error) {
	baseURL := channel.GetBaseURL()
	if baseURL == "" {
		return channelBalanceResult{}, errors.New("Sub2API channel is missing base_url")
	}
	url := fmt.Sprintf("%s/v1/usage", strings.TrimRight(baseURL, "/"))

	type sub2apiUsageMetrics struct {
		Cost       *float64 `json:"cost"`
		ActualCost *float64 `json:"actual_cost"`
	}
	type sub2apiUsageResponse struct {
		Balance   *float64 `json:"balance"`
		Remaining *float64 `json:"remaining"`
		IsValid   *bool    `json:"isValid"`
		TotalUsed *float64 `json:"total_used"`
		Quota     *struct {
			Limit     *float64 `json:"limit"`
			Used      *float64 `json:"used"`
			Remaining *float64 `json:"remaining"`
		} `json:"quota"`
		Subscription *struct {
			DailyLimitUSD   *float64 `json:"daily_limit_usd"`
			WeeklyLimitUSD  *float64 `json:"weekly_limit_usd"`
			MonthlyLimitUSD *float64 `json:"monthly_limit_usd"`
			DailyUsageUSD   *float64 `json:"daily_usage_usd"`
		} `json:"subscription"`
		Usage *struct {
			Today *sub2apiUsageMetrics `json:"today"`
			Total *sub2apiUsageMetrics `json:"total"`
		} `json:"usage"`
	}

	extractSpend := func(resp *sub2apiUsageResponse) (*float64, *float64) {
		var usageTotalActual, usageTotalCost, quotaUsed *float64
		var usageTodayActual, usageTodayCost, subDailyUsage *float64
		if resp.Usage != nil {
			if resp.Usage.Total != nil {
				usageTotalActual = resp.Usage.Total.ActualCost
				usageTotalCost = resp.Usage.Total.Cost
			}
			if resp.Usage.Today != nil {
				usageTodayActual = resp.Usage.Today.ActualCost
				usageTodayCost = resp.Usage.Today.Cost
			}
		}
		if resp.Quota != nil {
			quotaUsed = resp.Quota.Used
		}
		if resp.Subscription != nil {
			subDailyUsage = resp.Subscription.DailyUsageUSD
		}
		// Prefer actual_cost (net cost after upstream group multipliers) over list-price cost.
		return firstFiniteNonNegativeFloat(usageTotalActual, usageTotalCost, quotaUsed, resp.TotalUsed),
			firstFiniteNonNegativeFloat(usageTodayActual, usageTodayCost, subDailyUsage)
	}

	fetchUsage := func() (sub2apiUsageResponse, error) {
		body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
		if err != nil {
			return sub2apiUsageResponse{}, err
		}
		var parsed sub2apiUsageResponse
		if err := common.Unmarshal(body, &parsed); err != nil {
			return sub2apiUsageResponse{}, err
		}
		if parsed.IsValid != nil && !*parsed.IsValid {
			return sub2apiUsageResponse{}, errors.New("Sub2API key is invalid (isValid=false)")
		}
		return parsed, nil
	}

	usage, err := fetchUsage()
	if err != nil {
		return channelBalanceResult{}, err
	}
	upstreamUsed, upstreamTodayUsed := extractSpend(&usage)

	// Sub2API /v1/usage can drop the usage block under burst queries to the same
	// upstream host while still returning balance/remaining. Retry with short
	// backoff so balance+spend sync stays complete without failing the balance
	// update if a retry encounters a transient error.
	if upstreamUsed == nil && upstreamTodayUsed == nil {
		maxRetries := 1
		if channel.UpstreamUsed != nil || channel.UpstreamTodayUsed != nil {
			maxRetries = 2
		}
		for attempt := 1; attempt <= maxRetries; attempt++ {
			if delay := time.Duration(attempt) * sub2apiUsageRetryBackoff; delay > 0 {
				time.Sleep(delay)
			}
			retryUsage, retryErr := fetchUsage()
			if retryErr != nil {
				break
			}
			retryUsed, retryToday := extractSpend(&retryUsage)
			if retryUsed != nil || retryToday != nil {
				usage = retryUsage
				upstreamUsed = retryUsed
				upstreamTodayUsed = retryToday
				break
			}
		}
	}
	usageSynced := upstreamUsed != nil || upstreamTodayUsed != nil

	balance := usage.Remaining
	if balance == nil && usage.Quota != nil {
		balance = usage.Quota.Remaining
	}
	if balance == nil {
		balance = usage.Balance
	}
	if balance == nil {
		if usageSynced {
			channel.UpdateUpstreamUsage(upstreamUsed, upstreamTodayUsed)
			return channelBalanceResult{
				Balance:             channel.Balance,
				UpstreamUsed:        upstreamUsed,
				UpstreamTodayUsed:   upstreamTodayUsed,
				UpstreamUsageSynced: &usageSynced,
			}, nil
		}
		return channelBalanceResult{}, errors.New("Sub2API /v1/usage response is missing remaining and balance fields (the key may belong to a subscription group without an available balance)")
	}
	// Sub2API reports remaining=-1 for a subscription group with no daily, weekly,
	// or monthly limit. A wallet balance can legitimately be negative, so detect
	// the unlimited case from the subscription limits rather than the value.
	subscription := usage.Subscription
	if subscription != nil && subscription.DailyLimitUSD == nil && subscription.WeeklyLimitUSD == nil && subscription.MonthlyLimitUSD == nil {
		if usageSynced {
			channel.UpdateUpstreamUsage(upstreamUsed, upstreamTodayUsed)
			return channelBalanceResult{
				Balance:             channel.Balance,
				UpstreamUsed:        upstreamUsed,
				UpstreamTodayUsed:   upstreamTodayUsed,
				UpstreamUsageSynced: &usageSynced,
			}, nil
		}
		return channelBalanceResult{}, errors.New("Sub2API /v1/usage reports an unlimited subscription without a finite balance")
	}
	channel.UpdateBalanceWithUsage(*balance, upstreamUsed, upstreamTodayUsed)
	return channelBalanceResult{
		Balance:             *balance,
		UpstreamUsed:        upstreamUsed,
		UpstreamTodayUsed:   upstreamTodayUsed,
		UpstreamUsageSynced: &usageSynced,
	}, nil
}

// updateChannelNewAPIBalance reads the upstream key's remaining quota. When the
// upstream also returns its owner's quota, the smaller of the two is what the
// key can still spend. Quota converts to USD with the upstream's quota_per_unit.
func updateChannelNewAPIBalance(channel *model.Channel) (channelBalanceResult, error) {
	baseURL := strings.TrimRight(channel.GetBaseURL(), "/")
	if baseURL == "" {
		return channelBalanceResult{}, errors.New("New API channel is missing base_url")
	}
	body, err := GetResponseBody("GET", baseURL+"/api/usage/token/", channel, GetAuthHeader(channel.Key))
	if err != nil {
		return channelBalanceResult{}, err
	}
	var usage struct {
		Code    bool   `json:"code"`
		Message string `json:"message"`
		Data    struct {
			TotalUsed      *float64 `json:"total_used"`
			TotalAvailable float64  `json:"total_available"`
			UnlimitedQuota bool     `json:"unlimited_quota"`
			UserQuota      *struct {
				TotalAvailable float64 `json:"total_available"`
			} `json:"user_quota"`
		} `json:"data"`
	}
	if err := common.Unmarshal(body, &usage); err != nil {
		return channelBalanceResult{}, err
	}
	if !usage.Code {
		return channelBalanceResult{}, fmt.Errorf("New API usage query failed: %s", usage.Message)
	}
	remaining := usage.Data.TotalAvailable
	if usage.Data.UnlimitedQuota {
		remaining = math.Inf(1)
	}
	if userQuota := usage.Data.UserQuota; userQuota != nil {
		remaining = min(remaining, userQuota.TotalAvailable)
	}
	if math.IsInf(remaining, 1) {
		return channelBalanceResult{}, common.NewMessage(`The upstream key has unlimited quota. Turn on "Allow querying user quota" for this key on the upstream to see the real balance.`)
	}

	body, err = GetResponseBody("GET", baseURL+"/api/status", channel, nil)
	if err != nil {
		return channelBalanceResult{}, err
	}
	var status struct {
		Data struct {
			QuotaPerUnit float64 `json:"quota_per_unit"`
		} `json:"data"`
	}
	if err := common.Unmarshal(body, &status); err != nil {
		return channelBalanceResult{}, err
	}
	if status.Data.QuotaPerUnit <= 0 {
		return channelBalanceResult{}, errors.New("New API /api/status response is missing quota_per_unit")
	}
	balance := remaining / status.Data.QuotaPerUnit
	var upstreamUsed *float64
	if usage.Data.TotalUsed != nil {
		usedUSD := *usage.Data.TotalUsed / status.Data.QuotaPerUnit
		upstreamUsed = finiteNonNegativeFloatPtr(&usedUSD)
	}
	channel.UpdateBalanceWithUsage(balance, upstreamUsed, nil)
	return channelBalanceResult{
		Balance:      balance,
		UpstreamUsed: upstreamUsed,
	}, nil
}

func fetchAdvancedCustomBalance(channel *model.Channel) (channelBalanceResult, error) {
	key := strings.TrimSpace(channel.Key)
	info := &relaycommon.RelayInfo{
		RelayFormat:    types.RelayFormatOpenAI,
		RelayMode:      relayconstant.RelayModeUnknown,
		RequestURLPath: dto.AdvancedCustomBalancePath,
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:          constant.ChannelTypeAdvancedCustom,
			ChannelBaseUrl:       channel.GetBaseURL(),
			ApiKey:               key,
			ChannelOtherSettings: channel.GetOtherSettings(),
		},
	}
	requestURL, headers, err := (&advancedcustom.Adaptor{}).BuildBalanceRequest(info)
	if err != nil {
		return channelBalanceResult{}, sanitizeFetchModelsError(err, key)
	}
	if err := applyFetchModelsHeaderOverrides(channel, key, headers); err != nil {
		return channelBalanceResult{}, sanitizeFetchModelsError(err, key)
	}

	request, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return channelBalanceResult{}, sanitizeFetchModelsError(err, key)
	}
	for name, values := range headers {
		for _, value := range values {
			request.Header.Add(name, value)
		}
		if strings.EqualFold(name, "Host") {
			request.Host = headers.Get(name)
		}
	}
	setting := channel.GetSetting()
	client, err := service.GetHttpClientWithProxySettings(setting.Proxy, setting)
	if err != nil {
		return channelBalanceResult{}, sanitizeFetchModelsError(err, key)
	}
	response, err := client.Do(request)
	if err != nil {
		return channelBalanceResult{}, sanitizeAdvancedCustomRequestError(err, key, requestURL)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return channelBalanceResult{}, fmt.Errorf("status code: %d", response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxAdvancedCustomBalanceResponseBytes+1))
	if err != nil {
		return channelBalanceResult{}, sanitizeAdvancedCustomRequestError(err, key, requestURL)
	}
	if len(body) > maxAdvancedCustomBalanceResponseBytes {
		return channelBalanceResult{}, fmt.Errorf("balance response exceeds %d bytes", maxAdvancedCustomBalanceResponseBytes)
	}

	var validated json.RawMessage
	if err := common.Unmarshal(body, &validated); err != nil {
		return channelBalanceResult{}, fmt.Errorf("invalid balance JSON response: %w", err)
	}
	if common.GetJsonType(validated) == "object" {
		var creditSummary struct {
			Object         string          `json:"object"`
			TotalAvailable json.RawMessage `json:"total_available"`
			TotalUsed      json.RawMessage `json:"total_used"`
		}
		if err := common.Unmarshal(body, &creditSummary); err != nil {
			return channelBalanceResult{}, fmt.Errorf("invalid balance JSON response: %w", err)
		}
		if creditSummary.Object == "credit_summary" &&
			common.GetJsonType(creditSummary.TotalAvailable) == "number" {
			var balance float64
			if err := common.Unmarshal(creditSummary.TotalAvailable, &balance); err == nil &&
				balance >= 0 &&
				!math.IsNaN(balance) &&
				!math.IsInf(balance, 0) {
				var upstreamUsed *float64
				if common.GetJsonType(creditSummary.TotalUsed) == "number" {
					var parsedUsed float64
					if err := common.Unmarshal(creditSummary.TotalUsed, &parsedUsed); err == nil {
						upstreamUsed = finiteNonNegativeFloatPtr(&parsedUsed)
					}
				}
				channel.UpdateBalanceWithUsage(balance, upstreamUsed, nil)
				return channelBalanceResult{
					Balance:      balance,
					UpstreamUsed: upstreamUsed,
				}, nil
			}
		}
	}

	formatted, err := common.IndentJson(body)
	if err != nil {
		return channelBalanceResult{}, fmt.Errorf("invalid balance JSON response: %w", err)
	}
	return channelBalanceResult{RawResponse: string(formatted)}, nil
}

func updateChannelBalance(channel *model.Channel) (channelBalanceResult, error) {
	if channel.Type == constant.ChannelTypeAdvancedCustom {
		return fetchAdvancedCustomBalance(channel)
	}
	return updateStandardChannelBalance(channel)
}

func updateStandardChannelBalance(channel *model.Channel) (channelBalanceResult, error) {
	baseURL := constant.GetChannelBaseURL(channel.Type)
	if channel.GetBaseURL() == "" {
		channel.BaseURL = &baseURL
	}
	switch channel.Type {
	case constant.ChannelTypeOpenAI:
		if channel.GetBaseURL() != "" {
			baseURL = channel.GetBaseURL()
		}
	case constant.ChannelTypeAzure:
		return channelBalanceResult{}, common.NewMessage("Not implemented yet")
	case constant.ChannelTypeCustom:
		baseURL = channel.GetBaseURL()
	//case common.ChannelTypeOpenAISB:
	//	return updateChannelOpenAISBBalance(channel)
	case constant.ChannelTypeAIProxy:
		balance, err := updateChannelAIProxyBalance(channel)
		return channelBalanceResult{Balance: balance}, err
	case constant.ChannelTypeAPI2GPT:
		return updateChannelAPI2GPTBalance(channel)
	case constant.ChannelTypeAIGC2D:
		return updateChannelAIGC2DBalance(channel)
	case constant.ChannelTypeSiliconFlow:
		balance, err := updateChannelSiliconFlowBalance(channel)
		return channelBalanceResult{Balance: balance}, err
	case constant.ChannelTypeDeepSeek:
		balance, err := updateChannelDeepSeekBalance(channel)
		return channelBalanceResult{Balance: balance}, err
	case constant.ChannelTypeOpenRouter:
		return updateChannelOpenRouterBalance(channel)
	case constant.ChannelTypeMoonshot:
		balance, err := updateChannelMoonshotBalance(channel)
		return channelBalanceResult{Balance: balance}, err
	case constant.ChannelTypeSub2API:
		return updateChannelSub2APIBalance(channel)
	case constant.ChannelTypeNewAPI:
		return updateChannelNewAPIBalance(channel)
	default:
		return channelBalanceResult{}, common.NewMessage("Not implemented yet")
	}
	url := fmt.Sprintf("%s/v1/dashboard/billing/subscription", baseURL)

	body, err := GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return channelBalanceResult{}, err
	}
	subscription := OpenAISubscriptionResponse{}
	err = common.Unmarshal(body, &subscription)
	if err != nil {
		return channelBalanceResult{}, err
	}
	now := time.Now()
	startDate := fmt.Sprintf("%s-01", now.Format("2006-01"))
	endDate := now.Format("2006-01-02")
	if !subscription.HasPaymentMethod {
		startDate = now.AddDate(0, 0, -100).Format("2006-01-02")
	}
	url = fmt.Sprintf("%s/v1/dashboard/billing/usage?start_date=%s&end_date=%s", baseURL, startDate, endDate)
	body, err = GetResponseBody("GET", url, channel, GetAuthHeader(channel.Key))
	if err != nil {
		return channelBalanceResult{}, err
	}
	var usage struct {
		TotalUsage *float64 `json:"total_usage"`
	}
	err = common.Unmarshal(body, &usage)
	if err != nil {
		return channelBalanceResult{}, err
	}
	usedUSD := 0.0
	var upstreamUsed *float64
	if usage.TotalUsage != nil {
		usedUSD = *usage.TotalUsage / 100
		upstreamUsed = finiteNonNegativeFloatPtr(&usedUSD)
	}
	balance := subscription.HardLimitUSD - usedUSD
	channel.UpdateBalanceWithUsage(balance, upstreamUsed, nil)
	return channelBalanceResult{
		Balance:      balance,
		UpstreamUsed: upstreamUsed,
	}, nil
}

func UpdateChannelBalance(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	channel, err := model.CacheGetChannel(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if channel.Type == constant.ChannelTypeTaskPlugin {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Task Plugin channels do not support balance queries"})
		return
	}
	if channel.ChannelInfo.IsMultiKey {
		common.ApiErrorT(c, "Multi-key channels do not support balance queries")
		return
	}
	result, err := updateChannelBalance(channel)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	response := gin.H{
		"success": true,
		"message": "",
	}
	if result.RawResponse == "" {
		usedQuota := channel.UsedQuota
		var todayUsedQuota int64
		if fresh, freshErr := model.GetChannelById(id, false); freshErr == nil && fresh != nil {
			usedQuota = fresh.UsedQuota
			attachChannelTodayUsedQuota(c, []*model.Channel{fresh})
			todayUsedQuota = fresh.TodayUsedQuota
		}
		response["balance"] = result.Balance
		response["used_quota"] = usedQuota
		response["today_used_quota"] = todayUsedQuota
		if result.UpstreamUsed != nil {
			response["upstream_used"] = *result.UpstreamUsed
		}
		if result.UpstreamTodayUsed != nil {
			response["upstream_today_used"] = *result.UpstreamTodayUsed
		}
		if result.UpstreamUsageSynced != nil {
			response["upstream_usage_synced"] = *result.UpstreamUsageSynced
		}
		if channel.UpstreamUsedUpdatedTime > 0 {
			response["upstream_used_updated_time"] = channel.UpstreamUsedUpdatedTime
		}
	} else {
		response["raw_response"] = result.RawResponse
	}
	c.JSON(http.StatusOK, response)
}

func updateAllChannelsBalance() error {
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return err
	}
	for _, channel := range channels {
		if channel.Status != common.ChannelStatusEnabled {
			continue
		}
		if channel.ChannelInfo.IsMultiKey {
			continue // skip multi-key channels
		}
		// TODO: support Azure
		//if channel.Type != common.ChannelTypeOpenAI && channel.Type != common.ChannelTypeCustom {
		//	continue
		//}
		// Balance queries are informational; dynamic protection reacts to
		// actual upstream quota rejections and obeys both protection switches.
		if _, err := updateChannelBalance(channel); err != nil {
			continue
		}

		time.Sleep(common.RequestInterval)
	}
	return nil
}

func UpdateAllChannelsBalance(c *gin.Context) {
	// TODO: make it async
	err := updateAllChannelsBalance()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

func AutomaticallyUpdateChannels(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Minute)
		common.SysLog(common.LogText("updating all channels"))
		_ = updateAllChannelsBalance()
		common.SysLog(common.LogText("channels update done"))
	}
}
