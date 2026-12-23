package service

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

var ErrUserGroupPinnedUnavailable = errors.New("user group pinned channel unavailable")

func GetChannelConstraints(c *gin.Context) *dto.ChannelConstraints {
	if c == nil {
		return &dto.ChannelConstraints{}
	}
	if existing, ok := common.GetContextKeyType[*dto.ChannelConstraints](c, constant.ContextKeyChannelConstraints); ok && existing != nil {
		return existing
	}
	constraints := &dto.ChannelConstraints{}
	common.SetContextKey(c, constant.ContextKeyChannelConstraints, constraints)
	return constraints
}

func AppendTaskPluginIdentityFilter(c *gin.Context, pluginKey string) {
	if c == nil {
		return
	}
	channelTypes, pluginKeys := pinnedTaskPluginIdentities(c, pluginKey)
	GetChannelConstraints(c).AddFilter(dto.ChannelFilter{
		Kind:                   dto.FilterTaskPluginIdentity,
		TaskPluginKey:          pluginKey,
		TaskPluginChannelTypes: channelTypes,
		TaskPluginKeys:         pluginKeys,
	})
}

type RetryParam struct {
	Ctx          *gin.Context
	TokenGroup   string
	ModelName    string
	RequestPath  string
	Retry        *int
	resetNextTry bool
}

func (p *RetryParam) GetRetry() int {
	if p.Retry == nil {
		return 0
	}
	return *p.Retry
}

func (p *RetryParam) SetRetry(retry int) {
	p.Retry = &retry
}

func (p *RetryParam) IncreaseRetry() {
	if p.resetNextTry {
		p.resetNextTry = false
		return
	}
	if p.Retry == nil {
		p.Retry = new(int)
	}
	*p.Retry++
}

func (p *RetryParam) ResetRetryNextTry() {
	p.resetNextTry = true
}

// CacheGetRandomSatisfiedChannel tries to get a random channel that satisfies the requirements.
// 尝试获取一个满足要求的随机渠道。
//
// For "auto" tokenGroup with cross-group Retry enabled:
// 对于启用了跨分组重试的 "auto" tokenGroup：
//
//   - Each group will exhaust all its priorities before moving to the next group.
//     每个分组会用完所有优先级后才会切换到下一个分组。
//
//   - Uses ContextKeyAutoGroupIndex to track current group index.
//     使用 ContextKeyAutoGroupIndex 跟踪当前分组索引。
//
//   - Uses ContextKeyAutoGroupRetryIndex to track the global Retry count when current group started.
//     使用 ContextKeyAutoGroupRetryIndex 跟踪当前分组开始时的全局重试次数。
//
//   - priorityRetry = Retry - startRetryIndex, represents the priority level within current group.
//     priorityRetry = Retry - startRetryIndex，表示当前分组内的优先级级别。
//
//   - When GetRandomSatisfiedChannel returns nil (priorities exhausted), moves to next group.
//     当 GetRandomSatisfiedChannel 返回 nil（优先级用完）时，切换到下一个分组。
//
// Example flow (2 groups, each with 2 priorities, RetryTimes=3):
// 示例流程（2个分组，每个有2个优先级，RetryTimes=3）：
//
//	Retry=0: GroupA, priority0 (startRetryIndex=0, priorityRetry=0)
//	         分组A, 优先级0
//
//	Retry=1: GroupA, priority1 (startRetryIndex=0, priorityRetry=1)
//	         分组A, 优先级1
//
//	Retry=2: GroupA exhausted → GroupB, priority0 (startRetryIndex=2, priorityRetry=0)
//	         分组A用完 → 分组B, 优先级0
//
//	Retry=3: GroupB, priority1 (startRetryIndex=2, priorityRetry=1)
//	         分组B, 优先级1
func CacheGetRandomSatisfiedChannel(param *RetryParam) (*model.Channel, string, error) {
	constraints := GetChannelConstraints(param.Ctx)
	original := constraints.Filters
	defer func() { constraints.Filters = original }()

	// Snapshot mutable auto-group and retry cursor state so rejected candidates
	// (circuit-open skips) or fallback passes (session cooldown / soft-exclusion
	// fallback) never advance past healthy channels in the current group.
	isAutoGroup := param.TokenGroup == "auto"
	var (
		autoGroupVal, autoGroupIndexVal, autoGroupRetryIndexVal, affinityOffsetVal          any
		autoGroupExists, autoGroupIndexExists, autoGroupRetryIndexExists, affinityOffExists bool
		origHasRetry                                                                        bool
		origRetry                                                                           int
		origResetNextTry                                                                    bool
	)
	if isAutoGroup {
		autoGroupVal, autoGroupExists = common.GetContextKey(param.Ctx, constant.ContextKeyAutoGroup)
		autoGroupIndexVal, autoGroupIndexExists = common.GetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex)
		autoGroupRetryIndexVal, autoGroupRetryIndexExists = common.GetContextKey(param.Ctx, constant.ContextKeyAutoGroupRetryIndex)
		if param.Ctx != nil {
			affinityOffsetVal, affinityOffExists = param.Ctx.Get(ginKeyChannelAffinityRetryOffset)
		}
		origHasRetry = param.Retry != nil
		origRetry = param.GetRetry()
		origResetNextTry = param.resetNextTry
	}
	restoreSelectionState := func() {
		if !isAutoGroup {
			return
		}
		if param.Ctx != nil {
			restoreKey := func(key string, val any, exists bool) {
				if exists {
					param.Ctx.Set(key, val)
				} else if param.Ctx.Keys != nil {
					delete(param.Ctx.Keys, key)
				}
			}
			restoreKey(string(constant.ContextKeyAutoGroup), autoGroupVal, autoGroupExists)
			restoreKey(string(constant.ContextKeyAutoGroupIndex), autoGroupIndexVal, autoGroupIndexExists)
			restoreKey(string(constant.ContextKeyAutoGroupRetryIndex), autoGroupRetryIndexVal, autoGroupRetryIndexExists)
			restoreKey(ginKeyChannelAffinityRetryOffset, affinityOffsetVal, affinityOffExists)
		}
		if origHasRetry {
			param.SetRetry(origRetry)
		} else {
			param.Retry = nil
		}
		param.resetNextTry = origResetNextTry
	}

	needRestore := false
	selectWithFilters := func(baseFilters []dto.ChannelFilter, baseExcluded []int) (*model.Channel, string, error) {
		excluded := slices.Clone(baseExcluded)
		circuitBlocked := false
		for range 1000 {
			if needRestore {
				restoreSelectionState()
			}
			needRestore = isAutoGroup
			constraints.Filters = slices.Clone(baseFilters)
			if len(excluded) > 0 {
				constraints.Filters = append(constraints.Filters, dto.ChannelFilter{Kind: dto.FilterDynamicProtection, ExcludedChannelIDs: excluded})
			}
			channel, group, err := selectRandomChannelCandidate(param)
			if err != nil || channel == nil {
				if err == nil && circuitBlocked {
					err = ErrDynamicChannelsUnavailable
				}
				return channel, group, err
			}
			if PrepareChannelCircuit(param.Ctx, channel, param.ModelName) {
				return channel, group, nil
			}
			if constraints.SuppressesRetry() {
				return nil, group, ErrDynamicChannelsUnavailable
			}
			circuitBlocked = true
			excluded = append(excluded, channel.Id)
		}
		return nil, param.TokenGroup, nil
	}

	if !constraints.SuppressesRetry() {
		if cooldownExcluded := GetChannelAffinityCooldownExcluded(param.Ctx); len(cooldownExcluded) > 0 {
			channel, group, err := selectWithFilters(original, cooldownExcluded)
			if err == nil && channel != nil {
				return channel, group, nil
			}
			// Every eligible channel is in session cooldown or blocked; fall back
			// without the session-only cooldown filter so we never fail with a
			// spurious 503 when an otherwise usable channel exists.
		}
	}
	channel, group, err := selectWithFilters(original, nil)
	if err == nil && channel == nil && !constraints.SuppressesRetry() &&
		slices.ContainsFunc(original, func(f dto.ChannelFilter) bool { return f.Kind == dto.FilterDynamicProtection }) {
		// All eligible channels were soft-excluded after an earlier attempt in
		// this request (e.g. single-channel group). Retry without the soft
		// exclusion while still enforcing PrepareChannelCircuit on every candidate.
		hardFilters := make([]dto.ChannelFilter, 0, len(original))
		for _, f := range original {
			if f.Kind != dto.FilterDynamicProtection {
				hardFilters = append(hardFilters, f)
			}
		}
		return selectWithFilters(hardFilters, nil)
	}
	return channel, group, err
}

func selectRandomChannelCandidate(param *RetryParam) (*model.Channel, string, error) {
	var channel *model.Channel
	var err error
	selectGroup := param.TokenGroup
	userGroup := common.GetContextKeyString(param.Ctx, constant.ContextKeyUserGroup)
	filters := GetChannelConstraints(param.Ctx).Filters
	affinityRetryOffset := param.Ctx.GetInt(ginKeyChannelAffinityRetryOffset)

	if param.TokenGroup == "auto" {
		autoGroups := GetRequestAutoGroups(param.Ctx, userGroup)
		if len(autoGroups) == 0 {
			return nil, selectGroup, errors.New("auto groups is not enabled")
		}

		// startGroupIndex: the group index to start searching from
		// startGroupIndex: 开始搜索的分组索引
		startGroupIndex := 0
		crossGroupRetry := common.GetContextKeyBool(param.Ctx, constant.ContextKeyTokenCrossGroupRetry)

		if lastGroupIndex, exists := common.GetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex); exists {
			if idx, ok := lastGroupIndex.(int); ok {
				startGroupIndex = idx
			}
		}

		userBindings := model.GetUserGroupChannels(param.Ctx.GetInt("id"))
		for i := startGroupIndex; i < len(autoGroups); i++ {
			autoGroup := autoGroups[i]
			declared := resolveUserGroupDeclaredChannels(userBindings[autoGroup], autoGroup, param.ModelName)
			if len(declared) == 1 {
				bound := declared[0]
				GetChannelConstraints(param.Ctx).AddPin(dto.ChannelPin{
					ChannelId: bound.channel.Id,
					Source:    dto.PinSourceUserGroup,
					Rank:      dto.PinRankUserGroup,
					RetryMode: dto.PinRetrySingleAttempt,
				})
				if bound.channel.Status != common.ChannelStatusEnabled {
					return nil, autoGroup, ErrUserGroupPinnedUnavailable
				}
				if ok, _ := model.ChannelSatisfiesFilters(bound.channel, param.ModelName, filters); !ok {
					return nil, autoGroup, ErrUserGroupPinnedUnavailable
				}
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, autoGroup)
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i)
				return bound.channel, autoGroup, nil
			}
			if len(declared) >= 2 {
				selected, selErr := selectWeightedUserGroupChannel(param.Ctx, declared, param.ModelName, filters)
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, autoGroup)
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i)
				if selErr != nil {
					return nil, autoGroup, selErr
				}
				return selected, autoGroup, nil
			}
			// Calculate priorityRetry for current group
			// 计算当前分组的 priorityRetry
			groupRetry := param.GetRetry()
			// A new group starts from its highest priority without the affinity offset.
			if i > startGroupIndex {
				groupRetry = 0
			}
			priorityRetry := max(groupRetry-affinityRetryOffset, 0)
			logger.LogDebug(param.Ctx, "Auto selecting group: %s, priorityRetry: %d", autoGroup, priorityRetry)

			channel, _ = model.GetRandomSatisfiedChannel(
				autoGroup,
				param.ModelName,
				priorityRetry,
				filters,
			)
			if channel == nil {
				// Current group has no available channel for this model, try next group
				// 当前分组没有该模型的可用渠道，尝试下一个分组
				logger.LogDebug(param.Ctx, "No available channel in group %s for model %s at priorityRetry %d, trying next group", autoGroup, param.ModelName, priorityRetry)
				// 重置状态以尝试下一个分组
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i+1)
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupRetryIndex, 0)
				// Reset retry counter so outer loop can continue for next group
				// 重置重试计数器，以便外层循环可以为下一个分组继续
				param.SetRetry(0)
				affinityRetryOffset = 0
				param.Ctx.Set(ginKeyChannelAffinityRetryOffset, 0)
				continue
			}
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, autoGroup)
			selectGroup = autoGroup
			logger.LogDebug(param.Ctx, "Auto selected group: %s", autoGroup)

			// Prepare state for next retry
			// 为下一次重试准备状态
			if crossGroupRetry && groupRetry >= common.RetryTimes {
				// Current group has exhausted all retries, prepare to switch to next group
				// This request still uses current group, but next retry will use next group
				// 当前分组已用完所有重试次数，准备切换到下一个分组
				// 本次请求仍使用当前分组，但下次重试将使用下一个分组
				logger.LogDebug(param.Ctx, "Current group %s retries exhausted (groupRetry=%d >= RetryTimes=%d), preparing switch to next group for next retry", autoGroup, groupRetry, common.RetryTimes)
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i+1)
				// Reset retry counter so outer loop can continue for next group
				// 重置重试计数器，以便外层循环可以为下一个分组继续
				param.SetRetry(0)
				param.ResetRetryNextTry()
				param.Ctx.Set(ginKeyChannelAffinityRetryOffset, 0)
			} else {
				// Stay in current group, save current state
				// 保持在当前分组，保存当前状态
				common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i)
			}
			break
		}
	} else {
		userBindings := model.GetUserGroupChannels(param.Ctx.GetInt("id"))
		declared := resolveUserGroupDeclaredChannels(userBindings[param.TokenGroup], param.TokenGroup, param.ModelName)
		if len(declared) >= 2 {
			channel, err = selectWeightedUserGroupChannel(param.Ctx, declared, param.ModelName, filters)
			if err != nil {
				return nil, param.TokenGroup, err
			}
			return channel, selectGroup, nil
		}
		channel, err = model.GetRandomSatisfiedChannel(
			param.TokenGroup,
			param.ModelName,
			max(param.GetRetry()-affinityRetryOffset, 0),
			filters,
		)
		if err != nil {
			return nil, param.TokenGroup, err
		}
	}
	return channel, selectGroup, nil
}

func pinnedTaskPluginIdentities(c *gin.Context, expected string) ([]int, []string) {
	if c == nil || expected == "" {
		return nil, nil
	}
	// A shared host endpoint and a native route several plugins declare both
	// admit a channel of any candidate.
	var generation *jsplugin.RoutingGeneration
	var candidates []*jsplugin.LoadedPlugin
	if value, exists := c.Get(jsplugin.ContextKeyPinnedEndpoint); exists {
		if pinned, ok := value.(jsplugin.PinnedEndpoint); ok && len(pinned.Candidates) > 1 {
			generation = pinned.Generation
			for _, candidate := range pinned.Candidates {
				candidates = append(candidates, candidate.Plugin)
			}
		}
	} else if value, exists := c.Get(jsplugin.ContextKeyPinnedRoute); exists {
		if pinned, ok := value.(jsplugin.PinnedRoute); ok && len(pinned.Candidates) > 1 {
			generation = pinned.Generation
			for _, candidate := range pinned.Candidates {
				candidates = append(candidates, candidate.Plugin)
			}
		}
	}
	if generation != nil {
		expectedFound := false
		channelTypes := make([]int, 0, len(candidates))
		pluginKeys := make([]string, 0, len(candidates))
		seen := make(map[int]struct{}, len(candidates))
		for _, candidate := range candidates {
			if candidate == nil {
				continue
			}
			if candidate.Meta.Key == expected {
				expectedFound = true
			}
			pluginKeys = append(pluginKeys, candidate.Meta.Key)
			for _, channelType := range candidate.Meta.ChannelTypes {
				if channelType == 0 || channelType == constant.ChannelTypeTaskPlugin {
					continue
				}
				if _, duplicate := seen[channelType]; duplicate {
					continue
				}
				if plugin, indexed := generation.GetByChannelType(channelType); indexed && plugin == candidate {
					seen[channelType] = struct{}{}
					channelTypes = append(channelTypes, channelType)
				}
			}
		}
		if expectedFound {
			return channelTypes, pluginKeys
		}
	}
	value, exists := c.Get(jsplugin.ContextKeyPinnedPlugin)
	pinned, ok := value.(jsplugin.PinnedPlugin)
	if !exists || !ok || pinned.Generation == nil || pinned.Plugin == nil || pinned.Plugin.Meta.Key != expected {
		return nil, nil
	}
	channelTypes := make([]int, 0, len(pinned.Plugin.Meta.ChannelTypes))
	for _, channelType := range pinned.Plugin.Meta.ChannelTypes {
		if channelType == 0 || channelType == constant.ChannelTypeTaskPlugin {
			continue
		}
		channelTypes = append(channelTypes, channelType)
	}
	return channelTypes, []string{expected}
}

// ChannelSelectError explains why SelectChannelForRequest found no channel.
// Callers render it for their transport: the HTTP distributor localizes
// MessageID with its own helpers and the Responses WebSocket relay wraps it in
// a NewAPIError. Message is set instead of MessageID when the text is a fixed
// error code that clients match on.
type ChannelSelectError struct {
	StatusCode int
	Code       types.ErrorCode
	MessageID  string
	Params     map[string]any
	Message    string
	// FilterKind and Channel identify a candidate rejected by request filters.
	FilterKind dto.ChannelFilterKind
	Channel    *model.Channel
	// NoAvailableChannel marks the "no channel for this group and model"
	// outcome so the distributor can name the claiming task plugin.
	NoAvailableChannel bool
}

// SelectChannelForRequest resolves the channel for one attempt with the rules
// shared by the HTTP distributor and the Responses WebSocket relay: a pinned
// channel wins, then session affinity (first attempt only), then a random
// eligible channel; every candidate must satisfy the request's channel
// filters. The group the channel was chosen from is returned for auto-group
// callers. The caller still applies SetupContextForSelectedChannel.
func SelectChannelForRequest(c *gin.Context, modelName string, retry *RetryParam) (*model.Channel, string, *ChannelSelectError) {
	constraints := GetChannelConstraints(c)
	constraints.RemovePinsBySource(dto.PinSourceUserGroup)
	constraints.RemoveFiltersByKind(dto.FilterUserGroupAllowlist)
	pinSelectGroup := ""
	var userGroupPool []weightedBoundChannel
	if _, found, _ := constraints.ResolvedPin(); !found && retry != nil {
		pinSelectGroup, userGroupPool = applyUserGroupChannelConstraint(c, modelName, retry.TokenGroup, constraints)
	}
	if pin, found, overridden := constraints.ResolvedPin(); found {
		for _, lost := range overridden {
			logger.LogWarn(c, common.LogText(
				"channel pin overridden: winning_source=%s winning_channel_id=%d overridden_source=%s overridden_channel_id=%d",
				pin.Source, pin.ChannelId, lost.Source, lost.ChannelId,
			))
		}
		channel, err := model.CacheGetChannel(pin.ChannelId)
		if err != nil {
			if pin.Source == dto.PinSourceUserGroup {
				return nil, pinSelectGroup, hiddenUserGroupPinUnavailable(c, pinSelectGroup, modelName)
			}
			return nil, pinSelectGroup, pinnedChannelUnavailable(pin, http.StatusBadRequest, i18n.MsgDistributorInvalidChannelId)
		}
		if channel.Status != common.ChannelStatusEnabled {
			if pin.Source == dto.PinSourceUserGroup {
				return nil, pinSelectGroup, hiddenUserGroupPinUnavailable(c, pinSelectGroup, modelName)
			}
			return nil, pinSelectGroup, pinnedChannelUnavailable(pin, http.StatusForbidden, i18n.MsgDistributorChannelDisabled)
		}
		if ok, kind := model.ChannelSatisfiesFilters(channel, modelName, constraints.Filters); !ok {
			if pin.Source == dto.PinSourceUserGroup {
				return nil, pinSelectGroup, hiddenUserGroupPinUnavailable(c, pinSelectGroup, modelName)
			}
			return nil, pinSelectGroup, &ChannelSelectError{
				StatusCode: http.StatusBadRequest, Code: types.ErrorCode(kind), MessageID: i18n.MsgDistributorNoAvailableChannel,
				Params:     map[string]any{"Group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup), "Model": modelName},
				FilterKind: kind, Channel: channel,
			}
		}
		if !PrepareChannelCircuit(c, channel, modelName) {
			return nil, pinSelectGroup, &ChannelSelectError{StatusCode: http.StatusServiceUnavailable, MessageID: "channel.circuit.unavailable", Code: "channel_circuit_open"}
		}
		return channel, pinSelectGroup, nil
	}

	usingGroup := retry.TokenGroup
	var channel *model.Channel
	var selectGroup string
	if retry.GetRetry() == 0 {
		if preferredChannelID, found := GetPreferredChannelByAffinity(c, modelName, usingGroup); found {
			affinityUsable := false
			if RequestPolicy(c).SessionMode != "strict" && IsChannelInAffinityCooldown(c, preferredChannelID) {
				RequestPolicy(c).AddEvent(PolicyEvent{
					ChannelID: preferredChannelID,
					Decision:  PolicyDecision{Action: "skip", Reason: "affinity_skipped_cooldown", Source: "session_rule"},
				})
			} else {
				preferred, err := model.CacheGetChannel(preferredChannelID)
				affinitySatisfied := false
				if err == nil && preferred != nil && preferred.Status == common.ChannelStatusEnabled {
					affinitySatisfied, _ = model.ChannelSatisfiesFilters(preferred, modelName, constraints.Filters)
				}
				if affinitySatisfied {
					if usingGroup == "auto" {
						userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
						for _, g := range GetRequestAutoGroups(c, userGroup) {
							if model.IsChannelEnabledForGroupModel(g, modelName, preferred.Id) && PrepareChannelCircuit(c, preferred, modelName) {
								selectGroup = g
								common.SetContextKey(c, constant.ContextKeyAutoGroup, g)
								channel = preferred
								affinityUsable = true
								MarkChannelAffinityUsed(c, g, preferred.Id)
								break
							}
						}
					} else if model.IsChannelEnabledForGroupModel(usingGroup, modelName, preferred.Id) && PrepareChannelCircuit(c, preferred, modelName) {
						channel = preferred
						selectGroup = usingGroup
						affinityUsable = true
						MarkChannelAffinityUsed(c, usingGroup, preferred.Id)
					}
				}
			}
			if affinityUsable && len(userGroupPool) >= 2 && channel != nil {
				AcquireUserGroupChannelSlot(c, channel.Id)
			}
			if !affinityUsable && !ShouldKeepChannelAffinityOnChannelDisabled() {
				ClearCurrentChannelAffinityCache(c)
			}
			if !affinityUsable && RequestPolicy(c).SessionMode == "strict" {
				return nil, "", &ChannelSelectError{StatusCode: http.StatusServiceUnavailable, Message: "strict_session_binding_unavailable"}
			}
		}
	}

	if channel == nil {
		if len(userGroupPool) >= 2 {
			selected, err := selectWeightedUserGroupChannel(c, userGroupPool, modelName, constraints.Filters)
			if errors.Is(err, ErrDynamicChannelsUnavailable) {
				return nil, pinSelectGroup, &ChannelSelectError{StatusCode: http.StatusServiceUnavailable, MessageID: "channel.circuit.unavailable", Code: "channel_circuit_open"}
			}
			if errors.Is(err, ErrUserGroupPinnedUnavailable) || err != nil || selected == nil {
				return nil, pinSelectGroup, hiddenUserGroupPinUnavailable(c, pinSelectGroup, modelName)
			}
			return selected, pinSelectGroup, nil
		}
		var err error
		channel, selectGroup, err = CacheGetRandomSatisfiedChannel(retry)
		if err != nil {
			if errors.Is(err, ErrDynamicChannelsUnavailable) {
				return nil, selectGroup, &ChannelSelectError{StatusCode: http.StatusServiceUnavailable, MessageID: "channel.circuit.unavailable", Code: "channel_circuit_open"}
			}
			if errors.Is(err, ErrUserGroupPinnedUnavailable) {
				return nil, selectGroup, hiddenUserGroupPinUnavailable(c, selectGroup, modelName)
			}
			showGroup := usingGroup
			if usingGroup == "auto" {
				showGroup = fmt.Sprintf("auto(%s)", selectGroup)
			}
			return nil, selectGroup, &ChannelSelectError{
				StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorGetChannelFailed,
				Params: map[string]any{"Group": showGroup, "Model": modelName, "Error": err.Error()},
			}
		}
		if channel == nil {
			return nil, selectGroup, &ChannelSelectError{
				StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorNoAvailableChannel,
				Params: map[string]any{"Group": usingGroup, "Model": modelName}, NoAvailableChannel: true,
			}
		}
	}
	if ok, kind := model.ChannelSatisfiesFilters(channel, modelName, constraints.Filters); !ok {
		return nil, selectGroup, &ChannelSelectError{
			StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorNoAvailableChannel,
			Params:     map[string]any{"Group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup), "Model": modelName},
			FilterKind: kind, Channel: channel, NoAvailableChannel: true,
		}
	}
	return channel, selectGroup, nil
}

type weightedBoundChannel struct {
	channel *model.Channel
	weight  int
}

const userGroupChannelSlotContextKey = "user_group_channel_slot_id"

var userGroupChannelInflight sync.Map // map[int]*atomic.Int64

func userGroupInflightCounter(channelID int) *atomic.Int64 {
	if existing, ok := userGroupChannelInflight.Load(channelID); ok {
		return existing.(*atomic.Int64)
	}
	counter := &atomic.Int64{}
	actual, _ := userGroupChannelInflight.LoadOrStore(channelID, counter)
	return actual.(*atomic.Int64)
}

func AcquireUserGroupChannelSlot(c *gin.Context, channelID int) {
	if c == nil || channelID <= 0 {
		return
	}
	ReleaseUserGroupChannelSlot(c)
	userGroupInflightCounter(channelID).Add(1)
	c.Set(userGroupChannelSlotContextKey, channelID)
}

func ReleaseUserGroupChannelSlot(c *gin.Context) {
	if c == nil {
		return
	}
	value, exists := c.Get(userGroupChannelSlotContextKey)
	if !exists {
		return
	}
	channelID, ok := value.(int)
	delete(c.Keys, userGroupChannelSlotContextKey)
	if !ok || channelID <= 0 {
		return
	}
	counter := userGroupInflightCounter(channelID)
	for {
		current := counter.Load()
		if current <= 0 || counter.CompareAndSwap(current, current-1) {
			return
		}
	}
}

func resolveUserGroupDeclaredChannels(bindings model.UserGroupChannelBindings, groupName, modelName string) []weightedBoundChannel {
	if len(bindings) == 0 {
		return nil
	}
	declared := make([]weightedBoundChannel, 0, len(bindings))
	for _, binding := range bindings {
		if binding.ChannelId <= 0 {
			continue
		}
		ch, err := model.CacheGetChannel(binding.ChannelId)
		if err != nil || !model.ChannelDeclaresGroupModel(ch, groupName, modelName) {
			continue
		}
		weight := binding.Weight
		if weight <= 0 {
			weight = model.MinUserGroupChannelWeight
		}
		declared = append(declared, weightedBoundChannel{channel: ch, weight: weight})
	}
	return declared
}

func selectWeightedUserGroupChannel(c *gin.Context, declared []weightedBoundChannel, modelName string, filters []dto.ChannelFilter) (*model.Channel, error) {
	eligible := make([]weightedBoundChannel, 0, len(declared))
	excludedByCircuit := false
	for _, candidate := range declared {
		if candidate.channel == nil || candidate.channel.Status != common.ChannelStatusEnabled {
			continue
		}
		if ok, kind := model.ChannelSatisfiesFilters(candidate.channel, modelName, filters); !ok {
			if kind == dto.FilterDynamicProtection {
				excludedByCircuit = true
			}
			continue
		}
		eligible = append(eligible, candidate)
	}
	if len(eligible) == 0 {
		if excludedByCircuit {
			return nil, ErrDynamicChannelsUnavailable
		}
		return nil, ErrUserGroupPinnedUnavailable
	}

	remaining := slices.Clone(eligible)
	circuitBlocked := false
	for len(remaining) > 0 {
		idx := pickWeightedCandidateIndex(remaining)
		chosen := remaining[idx]
		if PrepareChannelCircuit(c, chosen.channel, modelName) {
			AcquireUserGroupChannelSlot(c, chosen.channel.Id)
			return chosen.channel, nil
		}
		circuitBlocked = true
		remaining = slices.Delete(remaining, idx, idx+1)
	}
	if circuitBlocked {
		return nil, ErrDynamicChannelsUnavailable
	}
	return nil, ErrUserGroupPinnedUnavailable
}

// pickWeightedCandidateIndex distributes active concurrency proportionally to
// each channel's weight: when requests are in flight it minimizes
// (inflight + 1) / weight; when idle or tied it breaks ties by weighted random.
func pickWeightedCandidateIndex(candidates []weightedBoundChannel) int {
	if len(candidates) <= 1 {
		return 0
	}
	var totalInflight int64
	inflights := make([]int64, len(candidates))
	for i, candidate := range candidates {
		active := max(userGroupInflightCounter(candidate.channel.Id).Load(), 0)
		inflights[i] = active
		totalInflight += active
	}
	if totalInflight == 0 {
		all := make([]int, len(candidates))
		for i := range candidates {
			all[i] = i
		}
		return pickWeightedRandomIndex(candidates, all)
	}

	best := []int{0}
	bestNum := inflights[0] + 1
	bestDen := int64(candidates[0].weight)
	for i := 1; i < len(candidates); i++ {
		num := inflights[i] + 1
		den := int64(candidates[i].weight)
		lhs := num * bestDen
		rhs := bestNum * den
		if lhs < rhs {
			best = best[:0]
			best = append(best, i)
			bestNum = num
			bestDen = den
		} else if lhs == rhs {
			best = append(best, i)
		}
	}
	if len(best) == 1 {
		return best[0]
	}
	return pickWeightedRandomIndex(candidates, best)
}

func pickWeightedRandomIndex(candidates []weightedBoundChannel, subset []int) int {
	totalWeight := 0
	for _, idx := range subset {
		totalWeight += candidates[idx].weight
	}
	if totalWeight <= 0 {
		return subset[0]
	}
	roll := rand.IntN(totalWeight)
	for _, idx := range subset {
		roll -= candidates[idx].weight
		if roll < 0 {
			return idx
		}
	}
	return subset[0]
}

// applyUserGroupChannelConstraint enforces a user's per-group channel binding.
// One declared channel stays a strict single-attempt pin; two or more declared
// channels form a weighted allowlist pool that supports dynamic protection
// failover exclusively inside the bound channels.
func applyUserGroupChannelConstraint(c *gin.Context, modelName string, usingGroup string, constraints *dto.ChannelConstraints) (string, []weightedBoundChannel) {
	if c == nil || modelName == "" || usingGroup == "" || constraints == nil {
		return "", nil
	}
	userID := c.GetInt("id")
	if userID <= 0 {
		return "", nil
	}
	bindings := model.GetUserGroupChannels(userID)
	if len(bindings) == 0 {
		return "", nil
	}

	applyForGroup := func(groupName string, autoIndex int) (bool, []weightedBoundChannel) {
		declared := resolveUserGroupDeclaredChannels(bindings[groupName], groupName, modelName)
		if len(declared) == 0 {
			return false, nil
		}
		if autoIndex >= 0 {
			common.SetContextKey(c, constant.ContextKeyAutoGroup, groupName)
			common.SetContextKey(c, constant.ContextKeyAutoGroupIndex, autoIndex)
		}
		if len(declared) == 1 {
			constraints.AddPin(dto.ChannelPin{
				ChannelId: declared[0].channel.Id,
				Source:    dto.PinSourceUserGroup,
				Rank:      dto.PinRankUserGroup,
				RetryMode: dto.PinRetrySingleAttempt,
			})
			return true, nil
		}
		allowed := make([]int, len(declared))
		for i, item := range declared {
			allowed[i] = item.channel.Id
		}
		constraints.AddFilter(dto.ChannelFilter{
			Kind:              dto.FilterUserGroupAllowlist,
			AllowedChannelIDs: allowed,
		})
		return true, declared
	}

	if usingGroup == "auto" {
		userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
		autoGroups := GetRequestAutoGroups(c, userGroup)
		for i, autoGroup := range autoGroups {
			if matched, pool := applyForGroup(autoGroup, i); matched {
				return autoGroup, pool
			}
			// If this higher-priority auto group already has normal eligible channels
			// for modelName, do not skip ahead to a lower-priority group's pin.
			if candidate, _ := model.GetRandomSatisfiedChannel(autoGroup, modelName, 0, constraints.Filters); candidate != nil {
				return "", nil
			}
		}
		return "", nil
	}

	if matched, pool := applyForGroup(usingGroup, -1); matched {
		return usingGroup, pool
	}
	return "", nil
}

// hiddenUserGroupPinUnavailable returns the standard group-level 503
// NoAvailableChannel error so end users cannot tell a request was bound to a
// specific channel.
func hiddenUserGroupPinUnavailable(c *gin.Context, fallbackGroup string, modelName string) *ChannelSelectError {
	displayGroup := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	if displayGroup == "" {
		displayGroup = fallbackGroup
	}
	return &ChannelSelectError{
		StatusCode:         http.StatusServiceUnavailable,
		Code:               types.ErrorCodeModelNotFound,
		MessageID:          i18n.MsgDistributorNoAvailableChannel,
		Params:             map[string]any{"Group": displayGroup, "Model": modelName},
		NoAvailableChannel: true,
	}
}

// Origin-task pins report a fixed code so task polling can tell a retired
// channel from a malformed request.
func pinnedChannelUnavailable(pin dto.ChannelPin, statusCode int, messageID string) *ChannelSelectError {
	if pin.Source == dto.PinSourceOriginTask {
		return &ChannelSelectError{StatusCode: http.StatusBadRequest, Code: "origin_task_channel_disabled", Message: "origin_task_channel_disabled"}
	}
	return &ChannelSelectError{StatusCode: statusCode, MessageID: messageID}
}

// AppendUsedChannel records an attempted channel in the request's channel
// trail, which the retry log and the consume log's admin_info both read.
func AppendUsedChannel(c *gin.Context, channelID int) {
	c.Set("use_channel", append(c.GetStringSlice("use_channel"), fmt.Sprintf("%d", channelID)))
}
