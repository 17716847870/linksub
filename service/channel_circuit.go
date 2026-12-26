package service

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"html"
	"maps"
	"math/rand/v2"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

var channelCircuitBackground sync.WaitGroup

var ErrDynamicChannelsUnavailable = errors.New("channel_circuit_open")

const circuitAttemptContextKey = "dynamic_channel_attempt"

type channelCircuitAttempt struct {
	mu             sync.Mutex
	done           bool
	keys           []string
	command        circuitCommand
	channel        *model.Channel
	model          string
	key            string
	keyIndex       int
	stop           chan struct{}
	upstreamStatus int
	retryAfter     int64
}

func DynamicChannelProtectionEnabled(channel *model.Channel) bool {
	return channel != nil && channel.GetAutoBan() && model.CurrentRequestPolicy().DynamicChannelProtectionEnabled
}

func PrepareChannelCircuit(c *gin.Context, channel *model.Channel, modelName string) bool {
	if c != nil && common.GetContextKeyBool(c, constant.ContextKeyIsChannelTest) {
		AbandonChannelCircuit(c)
		return true
	}
	if channel != nil && channel.Status != common.ChannelStatusEnabled {
		return false
	}
	if c == nil || channel == nil {
		return true
	}
	if !DynamicChannelProtectionEnabled(channel) {
		AbandonChannelCircuit(c)
		return true
	}
	if pin, found, _ := GetChannelConstraints(c).ResolvedPin(); found && pin.Source == dto.PinSourceOriginTask && c.Request != nil && c.Request.Method == http.MethodGet {
		AbandonChannelCircuit(c)
		return true
	}
	if value, ok := c.Get(circuitAttemptContextKey); ok {
		previous := value.(*channelCircuitAttempt)
		previous.mu.Lock()
		same := !previous.done && previous.channel.Id == channel.Id && previous.model == modelName
		previous.mu.Unlock()
		if same {
			return true
		}
	}
	AbandonChannelCircuit(c)
	key, index, err := channel.GetNextEnabledKey()
	if err != nil {
		return false
	}
	keys := channel.GetKeys()
	var keyStatus map[int]int
	if !channel.ChannelInfo.IsMultiKey {
		keys = []string{key}
		index = 0
	} else {
		lock := model.GetChannelPollingLock(channel.Id)
		lock.Lock()
		keyStatus = maps.Clone(channel.ChannelInfo.MultiKeyStatusList)
		lock.Unlock()
	}
	prefix, modelHash, limits := channelCircuitIdentity(channel, modelName)
	for offset := range len(keys) {
		selected := (index + offset) % len(keys)
		if status, exists := keyStatus[selected]; channel.ChannelInfo.IsMultiKey && exists && status != common.ChannelStatusEnabled {
			continue
		}
		if PrepareChannelCircuitKey(c, channel, modelName, keys[selected], selected, prefix, modelHash, limits) {
			return true
		}
		// Channel- or model-wide circuits affect every key; don't poll them N times.
		if blocked := c.GetInt("dynamic_channel_blocked_scope"); blocked == 0 || blocked == 2 {
			break
		}
	}
	return false
}

func currentChannelCircuitLimits() circuitLimits {
	policy := model.CurrentRequestPolicy()
	return circuitLimits{
		Window:     int64(policy.ChannelFailureWindowSeconds) * 1000,
		Threshold:  policy.ChannelFailureThreshold,
		MinSamples: policy.ChannelFailureMinSamples,
		Rate:       policy.ChannelFailureRatePercent,
		Base:       int64(policy.ChannelCircuitBaseCooldownSeconds) * 1000,
		Max:        int64(policy.ChannelCircuitMaxCooldownSeconds) * 1000,
	}
}

func channelCircuitPrefix(channel *model.Channel, limits circuitLimits) string {
	fingerprint := sha256.Sum256([]byte(fmt.Sprintf("%d|%s|%s|%v|%s|%v", channel.Type, channel.GetBaseURL(), channel.Key, limits, channel.GetSetting().Proxy, channel.GetHeaderOverride())))
	return fmt.Sprintf("channel_circuit:v1:{%d}:%x:", channel.Id, fingerprint[:12])
}

func channelCircuitModelHash(channel *model.Channel, modelName string) string {
	healthModel := modelName
	var mapping map[string]string
	if common.UnmarshalJsonStr(channel.GetModelMapping(), &mapping) == nil {
		if mapped := mapping[healthModel]; mapped != "" {
			healthModel = mapped
		}
	}
	if normalized := ratio_setting.RoutingMatchModelName(healthModel); normalized != "" {
		healthModel = normalized
	}
	modelHash := sha256.Sum256([]byte(healthModel))
	return hex.EncodeToString(modelHash[:12])
}

func channelCircuitIdentity(channel *model.Channel, modelName string) (string, string, circuitLimits) {
	limits := currentChannelCircuitLimits()
	return channelCircuitPrefix(channel, limits), channelCircuitModelHash(channel, modelName), limits
}

func PrepareLockedChannelCircuit(c *gin.Context, channel *model.Channel, modelName, key string, index int) bool {
	if c != nil && common.GetContextKeyBool(c, constant.ContextKeyIsChannelTest) {
		AbandonChannelCircuit(c)
		return true
	}
	if !DynamicChannelProtectionEnabled(channel) {
		return true
	}
	AbandonChannelCircuit(c)
	prefix, modelHash, limits := channelCircuitIdentity(channel, modelName)
	return PrepareChannelCircuitKey(c, channel, modelName, key, index, prefix, modelHash, limits)
}

// InferStreamErrorStatus maps protocol-level stream error types/codes to an
// equivalent HTTP status so client-side stream rejections stay 4xx (neutral and
// non-retryable) while upstream faults default to 502.
func InferStreamErrorStatus(errorType, errorCode string) int {
	switch strings.ToLower(strings.TrimSpace(errorType)) {
	case "invalid_request_error", "content_policy_violation":
		return http.StatusBadRequest
	case "authentication_error":
		return http.StatusUnauthorized
	case "permission_error":
		return http.StatusForbidden
	case "not_found_error":
		return http.StatusNotFound
	case "rate_limit_error":
		return http.StatusTooManyRequests
	}
	switch strings.ToLower(strings.TrimSpace(errorCode)) {
	case "invalid_prompt", "context_length_exceeded", "content_policy_violation",
		"invalid_request_error", "max_tokens_exceeded", "unsupported_value",
		"missing_required_parameter", "invalid_type", "string_above_max_length",
		"invalid_value", "invalid_image", "invalid_image_url", "bad_request":
		return http.StatusBadRequest
	case "invalid_api_key":
		return http.StatusUnauthorized
	case "permission_denied":
		return http.StatusForbidden
	case "model_not_found":
		return http.StatusNotFound
	case "rate_limit_exceeded", "insufficient_quota":
		return http.StatusTooManyRequests
	}
	return http.StatusBadGateway
}

func streamOutcomeFailureError(outcome relaycommon.StreamOutcome) *types.NewAPIError {
	status := outcome.ErrorStatus
	if status == 0 {
		status = InferStreamErrorStatus(outcome.ErrorType, outcome.ErrorCode)
	}
	code := types.ErrorCode(outcome.ErrorCode)
	if code == "" {
		if outcome.Response == relaycommon.ResponseOutcomeFailed {
			code = types.ErrorCodeBadResponseStatusCode
		} else {
			code = types.ErrorCodeReadResponseBodyFailed
		}
	}
	msg := "upstream stream interrupted"
	if outcome.ErrorType != "" {
		msg = outcome.ErrorType
	}
	return types.NewOpenAIError(errors.New(msg), code, status)
}

func FinishChannelCircuitStream(c *gin.Context, stream *relaycommon.StreamStatus) {
	if stream == nil {
		FinishChannelCircuit(c, nil, true)
		return
	}
	outcome := stream.OutcomeSnapshot()
	if outcome.EndReason == relaycommon.StreamEndReasonClientGone || outcome.Response == relaycommon.ResponseOutcomeCancelled {
		AbandonChannelCircuit(c)
		return
	}
	truncated := outcome.IncompleteReason == "stream_eof" ||
		(outcome.ExpectsTerminal && outcome.Response == relaycommon.ResponseOutcomeUnknown && outcome.EndReason != relaycommon.StreamEndReasonDone)
	if stream.IsNormalEnd() && !outcome.HasErrors && outcome.Response != relaycommon.ResponseOutcomeFailed && !truncated {
		FinishChannelCircuit(c, nil, true)
		return
	}
	FinishChannelCircuit(c, streamOutcomeFailureError(outcome), false)
}

func PrepareChannelCircuitKey(c *gin.Context, channel *model.Channel, modelName, key string, index int, prefix, modelHash string, limits circuitLimits) bool {
	keyHash := sha256.Sum256([]byte(key))
	keyID := hex.EncodeToString(keyHash[:12])
	scopeKeys := []string{prefix + "channel", prefix + "key:" + keyID, prefix + "model:" + modelHash, prefix + "key_model:" + keyID + ":" + modelHash}
	token := uuid.NewString()
	requestID := c.GetString(common.RequestIdKey)
	if requestID == "" {
		requestID = token
	}
	// Share one sample per request across scopes so concurrent warmups preserve
	// the configured percentage instead of multiplying independent gates.
	sum := sha256.Sum256([]byte(requestID))
	sample := int(binary.BigEndian.Uint32(sum[:4]) % 100)
	samples := make([]int, len(scopeKeys))
	for i := range scopeKeys {
		samples[i] = sample
	}
	command := circuitCommand{Op: "acquire", Token: token, Samples: samples, Limits: limits, Jitter: rand.IntN(41)}
	result := executeChannelCircuits(scopeKeys, command)
	c.Set("dynamic_channel_blocked_scope", result.Blocked)
	if !result.Allowed {
		return false
	}
	attempt := &channelCircuitAttempt{keys: scopeKeys, command: command, channel: channel, model: modelName, key: key, keyIndex: index, stop: make(chan struct{})}
	c.Set(circuitAttemptContextKey, attempt)
	if result.Probe {
		requestContext := context.Background()
		if c.Request != nil {
			requestContext = c.Request.Context()
		}
		// Only recovery permits need a heartbeat; normal traffic has no goroutine.
		channelCircuitBackground.Go(func() {
			ticker := time.NewTicker(15 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-attempt.stop:
					return
				case <-requestContext.Done():
					attempt.mu.Lock()
					if !attempt.done {
						attempt.done = true
						close(attempt.stop)
						abandon := attempt.command
						abandon.Op = "abandon"
						executeChannelCircuits(attempt.keys, abandon)
					}
					attempt.mu.Unlock()
					return
				case <-ticker.C:
					attempt.mu.Lock()
					if !attempt.done {
						renew := attempt.command
						renew.Op = "renew"
						executeChannelCircuits(attempt.keys, renew)
					}
					attempt.mu.Unlock()
				}
			}
		})
	}
	return true
}

func SelectedChannelCircuitKey(c *gin.Context, channel *model.Channel, modelName string) (string, int, *types.NewAPIError) {
	if !PrepareChannelCircuit(c, channel, modelName) {
		return "", 0, types.NewErrorWithStatusCode(errors.New(i18n.T(c, "channel.circuit.unavailable")), types.ErrorCodeGetChannelFailed, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
	}
	if value, ok := c.Get(circuitAttemptContextKey); ok {
		attempt := value.(*channelCircuitAttempt)
		attempt.mu.Lock()
		defer attempt.mu.Unlock()
		if !attempt.done && attempt.channel.Id == channel.Id {
			return attempt.key, attempt.keyIndex, nil
		}
	}
	return channel.GetNextEnabledKey()
}

// ObserveChannelUpstreamResponse is called before status-code remapping. Only
// Retry-After and status are retained, never upstream headers or credentials.
func ObserveChannelUpstreamResponse(ctx context.Context, response *http.Response) {
	c, ok := ctx.(*gin.Context)
	if !ok || response == nil {
		return
	}
	value, exists := c.Get(circuitAttemptContextKey)
	if !exists {
		return
	}
	attempt := value.(*channelCircuitAttempt)
	attempt.mu.Lock()
	defer attempt.mu.Unlock()
	attempt.upstreamStatus = response.StatusCode
	raw := response.Header.Get("Retry-After")
	if seconds, err := strconv.ParseInt(raw, 10, 64); err == nil && seconds > 0 {
		attempt.retryAfter = min(seconds, int64(86400)) * 1000
	} else if date, err := http.ParseTime(raw); err == nil {
		attempt.retryAfter = min(max(time.Until(date).Milliseconds(), 0), int64(86400000))
	}
}

func classifyChannelCircuitFailure(c *gin.Context, err *types.NewAPIError, status int) (int, int) {
	if err == nil || errors.Is(err, context.Canceled) || c != nil && c.Request != nil && c.Request.Context().Err() != nil {
		return 0, 0
	}
	if status == 0 || status >= 200 && status < 300 {
		status = err.StatusCode
	}
	switch err.GetErrorCode() {
	case types.ErrorCodeDoRequestFailed:
		return 2, 0
	case types.ErrorCodeReadResponseBodyFailed, types.ErrorCodeBadResponseBody, types.ErrorCodeEmptyResponse:
		return 2, 2
	case types.ErrorCodeBadResponse:
		if status < 400 || status >= 500 {
			return 2, 2
		}
	case types.ErrorCodeChannelInvalidKey:
		return 4, 1
	case types.ErrorCodeBadResponseStatusCode:
	default:
		if err.GetErrorType() == types.ErrorTypeNewAPIError {
			return 0, 0
		}
	}
	message := strings.ToLower(err.Error() + " " + string(err.GetErrorCode()))
	if err.GetErrorCode() == types.ErrorCodePromptBlocked ||
		err.GetErrorCode() == types.ErrorCodeSensitiveWordsDetected ||
		strings.Contains(message, "content_policy") ||
		strings.Contains(message, "content filter") ||
		strings.Contains(message, "safety policy") ||
		strings.Contains(message, "prompt_blocked") ||
		strings.Contains(message, "moderation") ||
		strings.Contains(message, "内容审计") ||
		strings.Contains(message, "风险规则") ||
		strings.Contains(message, "安全策略") ||
		strings.Contains(message, "内容安全") ||
		strings.Contains(message, "敏感词") ||
		strings.Contains(message, "命中风控") {
		return 0, 0
	}
	if status == 401 || strings.Contains(message, "insufficient_quota") || strings.Contains(message, "exceeded your current quota") || strings.Contains(message, "credit balance is too low") || strings.Contains(message, "account has been disabled") || strings.Contains(message, "organization has been disabled") {
		return 4, 1
	}
	if status == 429 {
		return 3, 3
	}
	if status == 403 {
		if isEndpointDispatchForbidden(message) {
			return 0, 0
		}
		if isExplicitPermissionDenied(err, message) {
			return 4, 3
		}
		return 2, 3
	}
	if strings.Contains(message, "model_not_found") || (err != nil && strings.ToLower(string(err.GetErrorCode())) == "model_not_found") {
		return 4, 2
	}
	if status == 404 {
		if isUserResourceNotFound(c, message) {
			return 0, 0
		}
		if isExplicitModelNotFound(err, message) {
			return 4, 2
		}
		return 2, 2
	}
	if status >= 500 && status <= 599 {
		return 2, 2
	}
	return 0, 0
}

func isExplicitPermissionDenied(err *types.NewAPIError, message string) bool {
	if err != nil {
		code := strings.ToLower(string(err.GetErrorCode()))
		if code == "permission_denied" || code == "permission_error" || code == "forbidden_model" {
			return true
		}
	}
	for _, token := range []string{
		"permission_denied",
		"permission_error",
		"does not have access",
		"do not have access",
		"no access to model",
		"model access",
		"access to this model",
		"not authorized to access",
		"unauthorized access",
	} {
		if strings.Contains(message, token) {
			return true
		}
	}
	return false
}

func isExplicitModelNotFound(err *types.NewAPIError, message string) bool {
	if err != nil && strings.ToLower(string(err.GetErrorCode())) == "model_not_found" {
		return true
	}
	if strings.Contains(message, "model_not_found") ||
		strings.Contains(message, "model not found") ||
		strings.Contains(message, "no such model") ||
		strings.Contains(message, "unknown model") {
		return true
	}
	return strings.Contains(message, "model") &&
		(strings.Contains(message, "does not exist") || strings.Contains(message, "not exist"))
}

func isEndpointDispatchForbidden(message string) bool {
	for _, token := range []string{
		"does not allow /v1/",
		"does not support /v1/",
		"endpoint not allowed",
		"unsupported endpoint",
		"not allowed for this endpoint",
	} {
		if strings.Contains(message, token) {
			return true
		}
	}
	return strings.Contains(message, "dispatch") && (strings.Contains(message, "does not allow") || strings.Contains(message, "not allowed"))
}

func isUserResourceNotFound(c *gin.Context, message string) bool {
	for _, token := range []string{
		"previous response",
		"previous_response",
		"response with id",
		"no response found",
		"response not found",
		"response_not_found",
		"no such file",
		"file not found",
		"file_not_found",
		"no such batch",
		"batch not found",
		"no such thread",
		"thread not found",
		"no such assistant",
		"assistant not found",
		"no such vector",
		"vector store",
		"vector_store",
		"no such run",
		"no such message",
		"fine_tuning",
		"no such job",
		"task not found",
		"video not found",
		"container not found",
		"conversation not found",
		"item not found",
	} {
		if strings.Contains(message, token) {
			return true
		}
	}
	if c == nil || c.Request == nil || c.Request.URL == nil {
		return false
	}
	path := c.Request.URL.Path
	for _, prefix := range []string{
		"/v1/files/",
		"/v1/batches/",
		"/v1/threads/",
		"/v1/assistants/",
		"/v1/vector_stores/",
		"/v1/fine_tuning/",
	} {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return c.Request.Method != http.MethodPost && strings.HasPrefix(path, "/v1/responses/")
}

func FinishChannelCircuit(c *gin.Context, err *types.NewAPIError, success bool) {
	if c == nil {
		return
	}
	value, exists := c.Get(circuitAttemptContextKey)
	if !exists {
		return
	}
	attempt := value.(*channelCircuitAttempt)
	attempt.mu.Lock()
	if attempt.done {
		attempt.mu.Unlock()
		return
	}
	attempt.done = true
	close(attempt.stop)
	command := attempt.command
	command.Op = "complete"
	command.Outcomes = make([]int, 4)
	command.Count = make([]bool, 4)
	command.RetryAfter = attempt.retryAfter
	if model.CurrentRequestPolicy().DynamicChannelProtectionEnabled && attempt.channel.GetAutoBan() {
		if success {
			for i := range command.Outcomes {
				command.Outcomes[i] = 1
			}
		} else {
			outcome, scope := classifyChannelCircuitFailure(c, err, attempt.upstreamStatus)
			command.Outcomes[scope] = outcome
		}
	}
	for i, key := range attempt.keys {
		seenKey := "dynamic_channel_recorded:" + key
		if command.Outcomes[i] != 0 && !c.GetBool(seenKey) {
			command.Count[i] = true
			c.Set(seenKey, true)
		}
	}
	result := executeChannelCircuits(attempt.keys, command)
	if !success {
		for _, outcome := range command.Outcomes {
			if outcome > 0 {
				if _, pinned, _ := GetChannelConstraints(c).ResolvedPin(); !pinned {
					GetChannelConstraints(c).AddFilter(dto.ChannelFilter{Kind: dto.FilterDynamicProtection, ExcludedChannelIDs: []int{attempt.channel.Id}})
				}
				break
			}
		}
	}
	attempt.mu.Unlock()
	for _, event := range result.Events {
		RequestPolicy(c).AddEvent(PolicyEvent{ChannelID: attempt.channel.Id, Health: "circuit_" + event.Phase, Decision: PolicyDecision{Action: "health", Reason: "dynamic_channel_" + event.Phase, Source: "dynamic_protection"}})
		channelName, channelID, modelName, keyIndex := attempt.channel.Name, attempt.channel.Id, attempt.model, attempt.keyIndex
		scope := []string{"channel", "key", "model", "key_model"}[event.Index]
		channelCircuitBackground.Go(func() { notifyDynamicChannelCircuit(channelID, channelName, modelName, keyIndex, scope, event) })
	}
}

func AbandonChannelCircuit(c *gin.Context) { FinishChannelCircuit(c, nil, false) }

func notifyDynamicChannelCircuit(id int, name, modelName string, keyIndex int, scope string, event circuitEvent) {
	if model.DB == nil {
		return
	}
	notifyType := fmt.Sprintf("dynamic_channel_%d_%s_%s_%d_%s", id, scope, modelName, keyIndex, event.Phase)
	notifyAdmins(notifyType, func(_ int, _ kitdto.UserSetting) bool { return true }, func(lang string) (string, string) {
		action := "opened"
		if event.Phase == "recovering" {
			action = "recovering"
		}
		params := map[string]any{"Name": html.EscapeString(name), "Id": id, "Model": html.EscapeString(modelName), "Key": keyIndex + 1, "Scope": i18n.Translate(lang, "channel.circuit.scope."+scope), "Seconds": max((event.Until-time.Now().UnixMilli())/1000, 0)}
		return i18n.Translate(lang, "channel.circuit."+action+".subject", params), i18n.Translate(lang, "channel.circuit."+action+".content", params)
	}, true)
}

func DynamicChannelRetryDecision(c *gin.Context, err *types.NewAPIError) (PolicyDecision, bool) {
	if c == nil || !model.CurrentRequestPolicy().DynamicChannelProtectionEnabled || !c.GetBool("auto_ban") {
		return PolicyDecision{}, false
	}
	stop := PolicyDecision{Action: "stop", Reason: "unsafe_or_exhausted_dynamic_retry", Source: "dynamic_protection"}
	started := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if !started.IsZero() && time.Since(started) > PreOutputStreamRetryBudget {
		return stop, true
	}
	if RequestPolicy(c).Attempts >= 2 || c.Writer != nil && c.Writer.Written() {
		return stop, true
	}
	if c.Request == nil {
		return stop, true
	}
	if c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead {
		return PolicyDecision{}, false
	}
	if err == nil {
		return stop, true
	}
	var op *net.OpError
	var dnsErr *net.DNSError
	if (errors.As(err, &op) && op.Op == "dial") || errors.As(err, &dnsErr) {
		return PolicyDecision{}, false
	}
	if err.GetErrorCode() == types.ErrorCodeDoRequestFailed {
		return stop, true
	}
	switch err.GetErrorCode() {
	case types.ErrorCodeEmptyResponse, types.ErrorCodeReadResponseBodyFailed, types.ErrorCodeBadResponse:
		return PolicyDecision{}, false
	}
	status := err.StatusCode
	if value, ok := c.Get(circuitAttemptContextKey); ok {
		attempt := value.(*channelCircuitAttempt)
		attempt.mu.Lock()
		if attempt.upstreamStatus != 0 && (attempt.upstreamStatus < 200 || attempt.upstreamStatus >= 300) {
			status = attempt.upstreamStatus
		}
		attempt.mu.Unlock()
	}
	if status == 401 || status == 403 || status == 404 || status == 429 ||
		status == 500 || status == 502 || status == 503 || status == 504 ||
		(status >= 520 && status <= 530) {
		return PolicyDecision{}, false
	}
	return stop, true
}
