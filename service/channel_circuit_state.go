package service

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/go-redis/redis/v8"
)

// State is deliberately separate from Channel.Status: opening a model or key
// circuit must never disable unrelated traffic or override a manual disable.
type circuitBucket struct {
	Total  int `json:"total"`
	Failed int `json:"failed"`
}
type circuitState struct {
	Phase     string                  `json:"phase"`
	Until     int64                   `json:"until"`
	Level     int                     `json:"level"`
	Streak    int                     `json:"streak"`
	Probe     string                  `json:"probe"`
	Lease     int64                   `json:"lease"`
	Successes int                     `json:"successes"`
	Warm      int64                   `json:"warm"`
	Notified  int64                   `json:"notified"`
	Updated   int64                   `json:"updated"`
	Active    map[string]int64        `json:"active"`
	Buckets   map[int64]circuitBucket `json:"buckets"`
}
type circuitLimits struct {
	Window     int64 `json:"window"`
	Threshold  int   `json:"threshold"`
	MinSamples int   `json:"min_samples"`
	Rate       int   `json:"rate"`
	Base       int64 `json:"base"`
	Max        int64 `json:"max"`
}
type circuitCommand struct {
	Op         string        `json:"op"`
	Token      string        `json:"token"`
	Outcomes   []int         `json:"outcomes"` // 0 neutral, 1 success, 2 availability, 3 rate limit, 4 credential/model failure
	Count      []bool        `json:"count"`
	Samples    []int         `json:"samples"`
	RetryAfter int64         `json:"retry_after"`
	Jitter     int           `json:"jitter"`
	Limits     circuitLimits `json:"limits"`
	Now        int64         `json:"now"` // zero uses the backend clock; explicit time is for deterministic tests
}
type circuitEvent struct {
	Index int    `json:"index"`
	Phase string `json:"phase"`
	Until int64  `json:"until"`
}
type circuitResult struct {
	Allowed bool            `json:"allowed"`
	Blocked int             `json:"blocked"`
	Probe   bool            `json:"probe"`
	Events  []circuitEvent  `json:"events"`
	States  []*circuitState `json:"states,omitempty"`
}
type circuitMemory struct {
	mu     sync.Mutex
	states map[string]*circuitState
	sweep  int64
}

var channelCircuitRedisScript = redis.NewScript(channelCircuitScript)
var channelCircuits circuitMemory
var circuitRedisUnavailableUntil atomic.Int64

func (store *circuitMemory) execute(keys []string, cmd circuitCommand) circuitResult {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := cmd.Now
	if now == 0 {
		now = time.Now().UnixMilli()
	}
	if store.states == nil {
		store.states = make(map[string]*circuitState)
	}
	if now >= store.sweep {
		for key, state := range store.states {
			if now-state.Updated > 172800000 {
				delete(store.states, key)
			}
		}
		store.sweep = now + 3600000
	}
	states := make([]*circuitState, len(keys))
	for i, key := range keys {
		state := store.states[key]
		if state == nil {
			state = &circuitState{Phase: "closed", Buckets: map[int64]circuitBucket{}}
		}
		snapshot := *state
		if snapshot.Active == nil {
			snapshot.Active = map[string]int64{}
		}
		states[i] = &snapshot
	}
	result := circuitResult{Allowed: true, Blocked: -1, Events: []circuitEvent{}}
	if cmd.Op == "view" {
		for _, state := range states {
			snapshot := *state
			snapshot.Buckets = maps.Clone(state.Buckets)
			snapshot.Active = maps.Clone(state.Active)
			result.States = append(result.States, &snapshot)
		}
		return result
	}
	if cmd.Op == "acquire" {
		for i, state := range states {
			if state.Phase == "warmup" && now-state.Warm >= 60000 {
				*state = circuitState{Phase: "closed", Buckets: map[int64]circuitBucket{}}
			}
			switch state.Phase {
			case "open", "half_open":
				if now < state.Until || state.Probe != "" && state.Lease > now {
					result.Allowed = false
					if result.Blocked == -1 || i == 0 || i == 2 {
						result.Blocked = i
					}
				}
			case "warmup":
				for token, lease := range state.Active {
					if lease <= now {
						delete(state.Active, token)
					}
				}
				capacity := 1
				if now-state.Warm >= 30000 {
					capacity = 2
				}
				if len(state.Active) >= capacity {
					result.Allowed = false
					if result.Blocked == -1 || i == 0 || i == 2 {
						result.Blocked = i
					}
				}
				percent := 10
				if now-state.Warm >= 30000 {
					percent = 50
				}
				if cmd.Samples[i] >= percent {
					result.Allowed = false
					if result.Blocked == -1 || i == 0 || i == 2 {
						result.Blocked = i
					}
				}
			}
		}
		if !result.Allowed {
			return result
		}
		for _, state := range states {
			if state.Phase == "open" || state.Phase == "half_open" {
				state.Phase = "half_open"
				state.Probe = cmd.Token
				state.Lease = now + 60000
				result.Probe = true
			}
			if state.Phase == "warmup" {
				state.Active[cmd.Token] = now + 60000
				result.Probe = true
			}
		}
	} else {
		anyFailure := cmd.Op == "complete" && slices.ContainsFunc(cmd.Outcomes, func(o int) bool { return o >= 2 })
		for i, state := range states {
			owns := state.Phase == "half_open" && state.Probe == cmd.Token
			if cmd.Op == "renew" {
				if owns {
					state.Lease = now + 60000
				}
				if _, exists := state.Active[cmd.Token]; exists {
					state.Active[cmd.Token] = now + 60000
				}
				continue
			}
			delete(state.Active, cmd.Token)
			outcome := 0
			if cmd.Op == "complete" {
				outcome = cmd.Outcomes[i]
			}
			if owns {
				state.Probe = ""
				state.Lease = 0
			}
			if owns && outcome == 0 && anyFailure {
				outcome = 2
			}
			if outcome == 0 {
				if owns {
					state.Until = now + 1000
				}
				continue
			}
			if state.Phase == "open" || state.Phase == "half_open" && !owns {
				continue
			}
			if outcome == 1 && owns {
				state.Successes++
				if state.Successes >= 2 {
					state.Phase = "warmup"
					state.Warm = now
					state.Streak = 0
					state.Buckets = map[int64]circuitBucket{}
					state.Notified = 0
					result.Events = append(result.Events, circuitEvent{Index: i, Phase: "recovering"})
				} else {
					state.Until = now + 5000
				}
				continue
			}
			trip := false
			if cmd.Count[i] && (state.Phase == "closed" || state.Phase == "warmup") {
				width := max(int64(1000), (cmd.Limits.Window+59)/60)
				bucket := now / width
				cutoff := now - cmd.Limits.Window
				total, failed := 0, 0
				for tick, value := range state.Buckets {
					if tick*width <= cutoff {
						delete(state.Buckets, tick)
					} else {
						total += value.Total
						failed += value.Failed
					}
				}
				if total == 0 {
					state.Streak = 0
				}
				value := state.Buckets[bucket]
				value.Total++
				total++
				if outcome != 1 {
					value.Failed++
					failed++
					state.Streak++
				} else {
					state.Streak = 0
				}
				state.Buckets[bucket] = value
				trip = state.Streak >= cmd.Limits.Threshold || failed >= cmd.Limits.Threshold && total >= cmd.Limits.MinSamples && failed*100 >= total*cmd.Limits.Rate
			}
			if outcome != 1 && (owns || state.Phase == "warmup" || outcome >= 3 || trip) {
				state.Level = min(state.Level+1, 16)
				delay := cmd.Limits.Base
				for n := 1; n < state.Level; n++ {
					delay = min(delay*2, cmd.Limits.Max)
				}
				delay = min(cmd.Limits.Max, delay*int64(80+cmd.Jitter)/100)
				if outcome == 4 {
					delay = max(delay, cmd.Limits.Max)
				}
				if outcome == 3 {
					delay = min(cmd.Limits.Max, max(delay, cmd.RetryAfter))
				}
				state.Active = map[string]int64{}
				state.Phase = "open"
				state.Until = now + max(delay, 1000)
				state.Successes = 0
				state.Streak = 0
				state.Buckets = map[int64]circuitBucket{}
				if state.Notified == 0 || now-state.Notified >= 1800000 {
					state.Notified = now
					result.Events = append(result.Events, circuitEvent{Index: i, Phase: "open", Until: state.Until})
				}
			}
		}
	}
	for i, key := range keys {
		states[i].Updated = now
		store.states[key] = states[i]
	}
	return result
}

func executeChannelCircuits(keys []string, cmd circuitCommand) circuitResult {
	if common.RedisEnabled && common.RDB != nil && time.Now().UnixMilli() >= circuitRedisUnavailableUntil.Load() {
		encoded, err := common.Marshal(cmd)
		if err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			raw, redisErr := channelCircuitRedisScript.Run(ctx, common.RDB, keys, string(encoded)).Text()
			cancel()
			if redisErr == nil {
				var result circuitResult
				if err = common.Unmarshal([]byte(raw), &result); err == nil {
					return result
				}
			} else {
				err = redisErr
			}
		}
		circuitRedisUnavailableUntil.Store(time.Now().Add(5 * time.Second).UnixMilli())
		if !errors.Is(err, context.Canceled) {
			common.SysError(common.LogText("dynamic channel protection Redis unavailable; using process-local state"))
		}
	}
	return channelCircuits.execute(keys, cmd)
}

func (store *circuitMemory) clearChannel(channelID int) {
	if channelID <= 0 {
		return
	}
	prefix := fmt.Sprintf("channel_circuit:v1:{%d}:", channelID)
	store.mu.Lock()
	defer store.mu.Unlock()
	for key := range store.states {
		if strings.HasPrefix(key, prefix) {
			delete(store.states, key)
		}
	}
}

// ClearChannelCircuit removes both process-local and Redis dynamic circuit state
// for a channel (for example after an administrator explicitly resets protection
// or re-enables the channel).
func ClearChannelCircuit(channelID int) {
	channelCircuits.clearChannel(channelID)
	clearChannelCircuitRedis(channelID)
}

func clearChannelCircuitRedis(channelID int) {
	if channelID <= 0 || !common.RedisEnabled || common.RDB == nil || time.Now().UnixMilli() < circuitRedisUnavailableUntil.Load() {
		return
	}
	pattern := fmt.Sprintf("channel_circuit:v1:{%d}:*", channelID)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	var cursor uint64
	for range 200 {
		keys, nextCursor, err := common.RDB.Scan(ctx, cursor, pattern, 200).Result()
		if err != nil {
			if !errors.Is(err, context.Canceled) {
				common.SysError(common.LogText("dynamic channel protection Redis clear failed: %v", err))
			}
			return
		}
		if len(keys) > 0 {
			if err := common.RDB.Del(ctx, keys...).Err(); err != nil && !errors.Is(err, context.Canceled) {
				common.SysError(common.LogText("dynamic channel protection Redis delete failed: %v", err))
				return
			}
		}
		if nextCursor == 0 {
			return
		}
		cursor = nextCursor
	}
}

func (store *circuitMemory) snapshotByPrefix(prefixes map[string]int) map[string]*circuitState {
	store.mu.Lock()
	defer store.mu.Unlock()
	result := make(map[string]*circuitState)
	for key, state := range store.states {
		if state == nil {
			continue
		}
		if !matchesCircuitKeyPrefix(key, prefixes) {
			continue
		}
		snapshot := *state
		snapshot.Buckets = maps.Clone(state.Buckets)
		snapshot.Active = maps.Clone(state.Active)
		result[key] = &snapshot
	}
	return result
}

func matchesCircuitKeyPrefix(key string, prefixes map[string]int) bool {
	if len(prefixes) == 0 {
		return false
	}
	// Prefix format: channel_circuit:v1:{id}:{24-hex-fingerprint}:
	rest, ok := strings.CutPrefix(key, "channel_circuit:v1:")
	if !ok {
		return false
	}
	firstColon := strings.IndexByte(rest, ':')
	if firstColon <= 0 {
		return false
	}
	secondColon := strings.IndexByte(rest[firstColon+1:], ':')
	if secondColon <= 0 {
		return false
	}
	prefix := key[:len("channel_circuit:v1:")+firstColon+1+secondColon+1]
	_, matched := prefixes[prefix]
	return matched
}

func snapshotChannelCircuitStates(prefixes map[string]int) (map[string]*circuitState, string) {
	if len(prefixes) == 0 {
		if common.RedisEnabled && common.RDB != nil && time.Now().UnixMilli() >= circuitRedisUnavailableUntil.Load() {
			return map[string]*circuitState{}, "redis"
		}
		return map[string]*circuitState{}, "memory"
	}
	if common.RedisEnabled && common.RDB != nil && time.Now().UnixMilli() >= circuitRedisUnavailableUntil.Load() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		var matchedKeys []string
		var cursor uint64
		scanFailed := false
		for range 500 {
			keys, nextCursor, err := common.RDB.Scan(ctx, cursor, "channel_circuit:v1:*", 500).Result()
			if err != nil {
				scanFailed = true
				circuitRedisUnavailableUntil.Store(time.Now().Add(5 * time.Second).UnixMilli())
				if !errors.Is(err, context.Canceled) {
					common.SysError(common.LogText("dynamic channel protection Redis inspect failed: %v", err))
				}
				break
			}
			for _, key := range keys {
				if matchesCircuitKeyPrefix(key, prefixes) {
					matchedKeys = append(matchedKeys, key)
				}
			}
			if nextCursor == 0 {
				break
			}
			cursor = nextCursor
		}
		if !scanFailed {
			states := make(map[string]*circuitState, len(matchedKeys))
			const chunkSize = 200
			mgetFailed := false
			for start := 0; start < len(matchedKeys); start += chunkSize {
				end := min(start+chunkSize, len(matchedKeys))
				chunk := matchedKeys[start:end]
				values, err := common.RDB.MGet(ctx, chunk...).Result()
				if err != nil {
					mgetFailed = true
					circuitRedisUnavailableUntil.Store(time.Now().Add(5 * time.Second).UnixMilli())
					if !errors.Is(err, context.Canceled) {
						common.SysError(common.LogText("dynamic channel protection Redis MGET failed: %v", err))
					}
					break
				}
				for i, raw := range values {
					str, ok := raw.(string)
					if !ok || str == "" {
						continue
					}
					var parsed circuitState
					if err := common.Unmarshal([]byte(str), &parsed); err != nil {
						continue
					}
					states[chunk[i]] = &parsed
				}
			}
			if !mgetFailed {
				return states, "redis"
			}
		}
	}
	return channelCircuits.snapshotByPrefix(prefixes), "memory"
}
