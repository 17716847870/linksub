package service

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

type ChannelCircuitScopeStatus struct {
	Scope         string   `json:"scope"`
	Phase         string   `json:"phase"`
	Models        []string `json:"models,omitempty"`
	ModelHash     string   `json:"model_hash,omitempty"`
	KeyIndices    []int    `json:"key_indices,omitempty"`
	KeyHash       string   `json:"key_hash,omitempty"`
	Level         int      `json:"level"`
	Streak        int      `json:"streak"`
	Successes     int      `json:"successes"`
	UntilMs       int64    `json:"until_ms"`
	RemainingMs   int64    `json:"remaining_ms"`
	WarmupPercent int      `json:"warmup_percent,omitempty"`
	WindowTotal   int      `json:"window_total"`
	WindowFailed  int      `json:"window_failed"`
	UpdatedMs     int64    `json:"updated_ms"`
}

type ChannelCircuitChannelStatus struct {
	ID               int                         `json:"id"`
	Name             string                      `json:"name"`
	Type             int                         `json:"type"`
	Status           int                         `json:"status"`
	AutoBan          bool                        `json:"auto_ban"`
	ProtectionActive bool                        `json:"protection_active"`
	Priority         int64                       `json:"priority"`
	Weight           int                         `json:"weight"`
	Groups           []string                    `json:"groups"`
	Tag              string                      `json:"tag,omitempty"`
	MultiKey         bool                        `json:"multi_key"`
	MultiKeySize     int                         `json:"multi_key_size"`
	ModelCount       int                         `json:"model_count"`
	HealthState      string                      `json:"health_state"`
	OpenScopeCount   int                         `json:"open_scope_count"`
	ProbeReadyCount  int                         `json:"probe_ready_count"`
	RecoveringCount  int                         `json:"recovering_count"`
	WindowTotal      int                         `json:"window_total"`
	WindowFailed     int                         `json:"window_failed"`
	MaxStreak        int                         `json:"max_streak"`
	MaxLevel         int                         `json:"max_level"`
	NextRetryAtMs    int64                       `json:"next_retry_at_ms"`
	NextRetryInMs    int64                       `json:"next_retry_in_ms"`
	ActiveScopes     []ChannelCircuitScopeStatus `json:"active_scopes"`
}

type ChannelCircuitGroupSummary struct {
	Group            string                        `json:"group"`
	GroupRatio       *float64                      `json:"group_ratio,omitempty"`
	TotalCount       int                           `json:"total_count"`
	ProtectedCount   int                           `json:"protected_count"`
	HealthyCount     int                           `json:"healthy_count"`
	OpenCount        int                           `json:"open_count"`
	PartialCount     int                           `json:"partial_count"`
	ProbeReadyCount  int                           `json:"probe_ready_count"`
	RecoveringCount  int                           `json:"recovering_count"`
	UnprotectedCount int                           `json:"unprotected_count"`
	DisabledCount    int                           `json:"disabled_count"`
	Channels         []ChannelCircuitChannelStatus `json:"channels"`
}

type ChannelCircuitOverview struct {
	GlobalEnabled       bool                         `json:"global_enabled"`
	StorageBackend      string                       `json:"storage_backend"`
	GeneratedAtMs       int64                        `json:"generated_at_ms"`
	FailureWindowSec    int                          `json:"failure_window_seconds"`
	FailureThreshold    int                          `json:"failure_threshold"`
	FailureMinSamples   int                          `json:"failure_min_samples"`
	FailureRatePercent  int                          `json:"failure_rate_percent"`
	BaseCooldownSec     int                          `json:"base_cooldown_seconds"`
	MaxCooldownSec      int                          `json:"max_cooldown_seconds"`
	TotalGroups         int                          `json:"total_groups"`
	TotalChannels       int                          `json:"total_channels"`
	ProtectedChannels   int                          `json:"protected_channels"`
	HealthyChannels     int                          `json:"healthy_channels"`
	ImpactedChannels    int                          `json:"impacted_channels"`
	RecoveringChannels  int                          `json:"recovering_channels"`
	UnprotectedChannels int                          `json:"unprotected_channels"`
	DisabledChannels    int                          `json:"disabled_channels"`
	Groups              []ChannelCircuitGroupSummary `json:"groups"`
}

// InspectChannelCircuits builds a live, group-oriented status view of dynamic
// channel protection across all channels without exposing secret credentials.
func InspectChannelCircuits(channels []*model.Channel) *ChannelCircuitOverview {
	now := time.Now().UnixMilli()
	policy := model.CurrentRequestPolicy()
	limits := currentChannelCircuitLimits()

	prefixes := make(map[string]int, len(channels))
	prefixByChannelID := make(map[int]string, len(channels))
	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 {
			continue
		}
		prefix := channelCircuitPrefix(ch, limits)
		prefixes[prefix] = ch.Id
		prefixByChannelID[ch.Id] = prefix
	}

	rawStates, backend := snapshotChannelCircuitStates(prefixes)
	statesByChannel := make(map[int]map[string]*circuitState)
	for key, state := range rawStates {
		prefix, suffix, ok := splitCircuitKeyPrefix(key)
		if !ok {
			continue
		}
		chID, ok := prefixes[prefix]
		if !ok {
			continue
		}
		if statesByChannel[chID] == nil {
			statesByChannel[chID] = make(map[string]*circuitState)
		}
		statesByChannel[chID][suffix] = state
	}

	overview := &ChannelCircuitOverview{
		GlobalEnabled:      policy.DynamicChannelProtectionEnabled,
		StorageBackend:     backend,
		GeneratedAtMs:      now,
		FailureWindowSec:   policy.ChannelFailureWindowSeconds,
		FailureThreshold:   policy.ChannelFailureThreshold,
		FailureMinSamples:  policy.ChannelFailureMinSamples,
		FailureRatePercent: policy.ChannelFailureRatePercent,
		BaseCooldownSec:    policy.ChannelCircuitBaseCooldownSeconds,
		MaxCooldownSec:     policy.ChannelCircuitMaxCooldownSeconds,
		Groups:             []ChannelCircuitGroupSummary{},
	}

	groupRatios := ratio_setting.GetGroupRatioCopy()
	groupMap := make(map[string]*ChannelCircuitGroupSummary)

	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 {
			continue
		}
		status := buildChannelCircuitStatus(ch, policy.DynamicChannelProtectionEnabled, limits, now, statesByChannel[ch.Id])
		overview.TotalChannels++
		if status.ProtectionActive {
			overview.ProtectedChannels++
		}
		switch status.HealthState {
		case "healthy":
			overview.HealthyChannels++
		case "open", "partial_open", "probe_ready":
			overview.ImpactedChannels++
		case "recovering":
			overview.RecoveringChannels++
		case "unprotected":
			overview.UnprotectedChannels++
		case "disabled":
			overview.DisabledChannels++
		}

		for _, groupName := range status.Groups {
			summary := groupMap[groupName]
			if summary == nil {
				summary = &ChannelCircuitGroupSummary{
					Group:    groupName,
					Channels: []ChannelCircuitChannelStatus{},
				}
				if ratio, ok := groupRatios[groupName]; ok {
					r := ratio
					summary.GroupRatio = &r
				}
				groupMap[groupName] = summary
			}
			summary.TotalCount++
			if status.ProtectionActive {
				summary.ProtectedCount++
			}
			switch status.HealthState {
			case "healthy":
				summary.HealthyCount++
			case "open":
				summary.OpenCount++
			case "partial_open":
				summary.PartialCount++
			case "probe_ready":
				summary.ProbeReadyCount++
			case "recovering":
				summary.RecoveringCount++
			case "unprotected":
				summary.UnprotectedCount++
			case "disabled":
				summary.DisabledCount++
			}
			summary.Channels = append(summary.Channels, status)
		}
	}

	groups := make([]ChannelCircuitGroupSummary, 0, len(groupMap))
	for _, summary := range groupMap {
		slices.SortFunc(summary.Channels, func(a, b ChannelCircuitChannelStatus) int {
			if c := cmp.Compare(circuitHealthRank(a.HealthState), circuitHealthRank(b.HealthState)); c != 0 {
				return c
			}
			if c := cmp.Compare(b.Priority, a.Priority); c != 0 {
				return c
			}
			return cmp.Compare(a.ID, b.ID)
		})
		groups = append(groups, *summary)
	}
	slices.SortFunc(groups, func(a, b ChannelCircuitGroupSummary) int {
		aImpacted := a.OpenCount + a.PartialCount + a.ProbeReadyCount
		bImpacted := b.OpenCount + b.PartialCount + b.ProbeReadyCount
		if (aImpacted > 0) != (bImpacted > 0) {
			if aImpacted > 0 {
				return -1
			}
			return 1
		}
		if c := cmp.Compare(bImpacted, aImpacted); c != 0 {
			return c
		}
		if c := cmp.Compare(b.RecoveringCount, a.RecoveringCount); c != 0 {
			return c
		}
		if (a.ProtectedCount > 0) != (b.ProtectedCount > 0) {
			if a.ProtectedCount > 0 {
				return -1
			}
			return 1
		}
		return cmp.Compare(strings.ToLower(a.Group), strings.ToLower(b.Group))
	})

	overview.Groups = groups
	overview.TotalGroups = len(groups)
	return overview
}

func buildChannelCircuitStatus(
	ch *model.Channel,
	globalEnabled bool,
	limits circuitLimits,
	now int64,
	scopeStates map[string]*circuitState,
) ChannelCircuitChannelStatus {
	groups := normalizedChannelGroups(ch)
	models := normalizedChannelModels(ch)
	autoBan := ch.GetAutoBan()
	protectionActive := globalEnabled && autoBan && ch.Status == common.ChannelStatusEnabled

	status := ChannelCircuitChannelStatus{
		ID:               ch.Id,
		Name:             ch.Name,
		Type:             ch.Type,
		Status:           ch.Status,
		AutoBan:          autoBan,
		ProtectionActive: protectionActive,
		Priority:         ch.GetPriority(),
		Weight:           ch.GetWeight(),
		Groups:           groups,
		Tag:              strings.TrimSpace(ch.GetTag()),
		MultiKey:         ch.ChannelInfo.IsMultiKey,
		MultiKeySize:     ch.ChannelInfo.MultiKeySize,
		ModelCount:       len(models),
		ActiveScopes:     []ChannelCircuitScopeStatus{},
	}

	if len(scopeStates) > 0 {
		modelByHash := buildChannelModelHashMap(ch, models)
		keyByHash, enabledKeyHashes := buildChannelKeyHashMap(ch)
		channelWideOpen := false
		var channelOpenUntil, minKeyOpenUntil, minAnyOpenUntil int64
		openKeyHashes := make(map[string]bool)
		channelSuccesses := 0
		sumWindowFailed := 0
		maxScopeTotal := 0

		for suffix, state := range scopeStates {
			if state == nil {
				continue
			}
			scope, keyHash, modelHash, ok := parseCircuitScopeSuffix(suffix)
			if !ok {
				continue
			}
			entry := evaluateCircuitScopeStatus(scope, keyHash, modelHash, state, now, limits, modelByHash, keyByHash)
			if scope == "channel" {
				channelSuccesses = max(entry.WindowTotal-entry.WindowFailed, 0)
			}
			sumWindowFailed += entry.WindowFailed
			maxScopeTotal = max(maxScopeTotal, entry.WindowTotal)
			if entry.Streak > status.MaxStreak {
				status.MaxStreak = entry.Streak
			}
			if entry.Level > status.MaxLevel {
				status.MaxLevel = entry.Level
			}
			if entry.Phase == "closed" {
				continue
			}

			status.ActiveScopes = append(status.ActiveScopes, entry)
			switch entry.Phase {
			case "open":
				status.OpenScopeCount++
				if entry.UntilMs > now && (minAnyOpenUntil == 0 || entry.UntilMs < minAnyOpenUntil) {
					minAnyOpenUntil = entry.UntilMs
				}
				if scope == "channel" {
					channelWideOpen = true
					if entry.UntilMs > now {
						channelOpenUntil = entry.UntilMs
					}
				} else if scope == "key" && keyHash != "" {
					openKeyHashes[keyHash] = true
					if entry.UntilMs > now && (minKeyOpenUntil == 0 || entry.UntilMs < minKeyOpenUntil) {
						minKeyOpenUntil = entry.UntilMs
					}
				}
			case "probe_ready":
				status.ProbeReadyCount++
			case "probing", "half_open", "warmup":
				status.RecoveringCount++
			}
		}

		status.WindowFailed = sumWindowFailed
		status.WindowTotal = max(channelSuccesses+sumWindowFailed, maxScopeTotal)

		if !channelWideOpen && len(enabledKeyHashes) > 0 && len(openKeyHashes) >= len(enabledKeyHashes) {
			allKeysOpen := true
			for hash := range enabledKeyHashes {
				if !openKeyHashes[hash] {
					allKeysOpen = false
					break
				}
			}
			if allKeysOpen {
				channelWideOpen = true
			}
		}

		if protectionActive {
			var nextRetryAt int64
			switch {
			case channelWideOpen && channelOpenUntil > now:
				nextRetryAt = channelOpenUntil
			case channelWideOpen && minKeyOpenUntil > now:
				nextRetryAt = minKeyOpenUntil
			case minAnyOpenUntil > now:
				nextRetryAt = minAnyOpenUntil
			}
			if nextRetryAt > now {
				status.NextRetryAtMs = nextRetryAt
				status.NextRetryInMs = nextRetryAt - now
			}
		}

		slices.SortFunc(status.ActiveScopes, func(a, b ChannelCircuitScopeStatus) int {
			if c := cmp.Compare(circuitPhaseRank(a.Phase), circuitPhaseRank(b.Phase)); c != 0 {
				return c
			}
			if c := cmp.Compare(circuitScopeRank(a.Scope), circuitScopeRank(b.Scope)); c != 0 {
				return c
			}
			if c := cmp.Compare(b.RemainingMs, a.RemainingMs); c != 0 {
				return c
			}
			return cmp.Compare(a.ModelHash+a.KeyHash, b.ModelHash+b.KeyHash)
		})

		status.HealthState = resolveChannelHealthState(ch.Status, protectionActive, channelWideOpen, status.OpenScopeCount, status.RecoveringCount, status.ProbeReadyCount)
	} else {
		status.HealthState = resolveChannelHealthState(ch.Status, protectionActive, false, 0, 0, 0)
	}

	return status
}

func resolveChannelHealthState(channelStatus int, protectionActive, channelWideOpen bool, openCount, recoveringCount, probeReadyCount int) string {
	if channelStatus != common.ChannelStatusEnabled {
		return "disabled"
	}
	if !protectionActive {
		return "unprotected"
	}
	if channelWideOpen {
		return "open"
	}
	if openCount > 0 {
		return "partial_open"
	}
	if recoveringCount > 0 {
		return "recovering"
	}
	if probeReadyCount > 0 {
		return "probe_ready"
	}
	return "healthy"
}

func evaluateCircuitScopeStatus(
	scope, keyHash, modelHash string,
	state *circuitState,
	now int64,
	limits circuitLimits,
	modelByHash map[string][]string,
	keyByHash map[string][]int,
) ChannelCircuitScopeStatus {
	width := max(int64(1000), (limits.Window+59)/60)
	cutoff := now - limits.Window
	windowTotal, windowFailed := 0, 0
	for tick, bucket := range state.Buckets {
		if tick*width > cutoff {
			windowTotal += bucket.Total
			windowFailed += bucket.Failed
		}
	}

	phase := state.Phase
	if phase == "" {
		phase = "closed"
	}
	level := state.Level
	streak := state.Streak
	if phase == "closed" && windowTotal == 0 {
		streak = 0
	}
	successes := state.Successes
	untilMs := state.Until
	var remainingMs int64
	warmupPercent := 0

	switch phase {
	case "warmup":
		elapsed := now - state.Warm
		if elapsed >= 60000 {
			phase = "closed"
			level = 0
			streak = 0
			successes = 0
			untilMs = 0
		} else {
			remainingMs = max(60000-elapsed, 0)
			if elapsed >= 30000 {
				warmupPercent = 50
			} else {
				warmupPercent = 10
			}
		}
	case "open":
		if state.Until > now {
			remainingMs = state.Until - now
		} else {
			phase = "probe_ready"
			remainingMs = 0
		}
	case "half_open":
		if state.Probe != "" && state.Lease > now {
			phase = "probing"
			remainingMs = state.Lease - now
		} else if state.Until > now {
			remainingMs = state.Until - now
		}
	}

	tripRecent := phase == "open" || (state.Updated > 0 && now-state.Updated <= limits.Window)
	if tripRecent && (phase == "open" || phase == "probe_ready" || phase == "probing" || phase == "half_open") && windowTotal == 0 && state.TripTotal > 0 {
		windowTotal = state.TripTotal
		windowFailed = state.TripFailed
		if streak == 0 {
			streak = state.TripStreak
		}
	}

	entry := ChannelCircuitScopeStatus{
		Scope:         scope,
		Phase:         phase,
		ModelHash:     modelHash,
		KeyHash:       keyHash,
		Level:         level,
		Streak:        streak,
		Successes:     successes,
		UntilMs:       untilMs,
		RemainingMs:   remainingMs,
		WarmupPercent: warmupPercent,
		WindowTotal:   windowTotal,
		WindowFailed:  windowFailed,
		UpdatedMs:     state.Updated,
	}
	if modelHash != "" {
		entry.Models = modelByHash[modelHash]
	}
	if keyHash != "" {
		entry.KeyIndices = keyByHash[keyHash]
	}
	return entry
}

func parseCircuitScopeSuffix(suffix string) (scope, keyHash, modelHash string, ok bool) {
	if suffix == "channel" {
		return "channel", "", "", true
	}
	if rest, found := strings.CutPrefix(suffix, "key:"); found && rest != "" {
		return "key", rest, "", true
	}
	if rest, found := strings.CutPrefix(suffix, "model:"); found && rest != "" {
		return "model", "", rest, true
	}
	if rest, found := strings.CutPrefix(suffix, "key_model:"); found {
		kHash, mHash, hasSep := strings.Cut(rest, ":")
		if hasSep && kHash != "" && mHash != "" {
			return "key_model", kHash, mHash, true
		}
	}
	return "", "", "", false
}

func buildChannelModelHashMap(ch *model.Channel, models []string) map[string][]string {
	result := make(map[string][]string, len(models))
	seen := make(map[string]map[string]struct{}, len(models))
	addModel := func(name string) {
		trimmed := strings.TrimSpace(name)
		if trimmed == "" {
			return
		}
		hash := channelCircuitModelHash(ch, trimmed)
		if seen[hash] == nil {
			seen[hash] = make(map[string]struct{})
		}
		if _, exists := seen[hash][trimmed]; exists {
			return
		}
		seen[hash][trimmed] = struct{}{}
		result[hash] = append(result[hash], trimmed)
	}
	for _, m := range models {
		addModel(m)
	}
	var mapping map[string]string
	if common.UnmarshalJsonStr(ch.GetModelMapping(), &mapping) == nil {
		for reqModel, mappedModel := range mapping {
			addModel(reqModel)
			addModel(mappedModel)
		}
	}
	for hash := range result {
		slices.Sort(result[hash])
	}
	return result
}

func buildChannelKeyHashMap(ch *model.Channel) (map[string][]int, map[string]struct{}) {
	var keys []string
	if ch.ChannelInfo.IsMultiKey {
		keys = ch.GetKeys()
	} else if ch.Key != "" {
		keys = []string{ch.Key}
	}
	keyByHash := make(map[string][]int, len(keys))
	enabledHashes := make(map[string]struct{}, len(keys))
	for i, key := range keys {
		sum := sha256.Sum256([]byte(key))
		hash := hex.EncodeToString(sum[:12])
		keyByHash[hash] = append(keyByHash[hash], i+1)
		if !ch.ChannelInfo.IsMultiKey {
			enabledHashes[hash] = struct{}{}
			continue
		}
		if st, exists := ch.ChannelInfo.MultiKeyStatusList[i]; !exists || st == common.ChannelStatusEnabled {
			enabledHashes[hash] = struct{}{}
		}
	}
	return keyByHash, enabledHashes
}

func normalizedChannelGroups(ch *model.Channel) []string {
	raw := ch.GetGroups()
	groups := make([]string, 0, max(len(raw), 1))
	for _, g := range raw {
		trimmed := strings.TrimSpace(g)
		if trimmed == "" || slices.Contains(groups, trimmed) {
			continue
		}
		groups = append(groups, trimmed)
	}
	if len(groups) == 0 {
		return []string{"default"}
	}
	return groups
}

func normalizedChannelModels(ch *model.Channel) []string {
	raw := ch.GetModels()
	models := make([]string, 0, len(raw))
	for _, m := range raw {
		trimmed := strings.TrimSpace(m)
		if trimmed == "" || slices.Contains(models, trimmed) {
			continue
		}
		models = append(models, trimmed)
	}
	return models
}

func circuitHealthRank(state string) int {
	switch state {
	case "open":
		return 0
	case "partial_open":
		return 1
	case "probe_ready":
		return 2
	case "recovering":
		return 3
	case "healthy":
		return 4
	case "unprotected":
		return 5
	case "disabled":
		return 6
	default:
		return 7
	}
}

func circuitPhaseRank(phase string) int {
	switch phase {
	case "open":
		return 0
	case "probe_ready":
		return 1
	case "probing":
		return 2
	case "half_open":
		return 3
	case "warmup":
		return 4
	default:
		return 5
	}
}

func circuitScopeRank(scope string) int {
	switch scope {
	case "channel":
		return 0
	case "key":
		return 1
	case "model":
		return 2
	case "key_model":
		return 3
	default:
		return 4
	}
}
