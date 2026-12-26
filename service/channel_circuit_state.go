package service

import (
	"context"
	"errors"
	"fmt"
	"maps"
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
	Phase      string                  `json:"phase"`
	Until      int64                   `json:"until"`
	Level      int                     `json:"level"`
	Streak     int                     `json:"streak"`
	Probe      string                  `json:"probe"`
	Lease      int64                   `json:"lease"`
	Successes  int                     `json:"successes"`
	Warm       int64                   `json:"warm"`
	Notified   int64                   `json:"notified"`
	Updated    int64                   `json:"updated"`
	TripTotal  int                     `json:"trip_total,omitempty"`
	TripFailed int                     `json:"trip_failed,omitempty"`
	TripStreak int                     `json:"trip_streak,omitempty"`
	Active     map[string]int64        `json:"active"`
	Buckets    map[int64]circuitBucket `json:"buckets"`
}

func circuitScopeCoveredByFailure(index int, outcomes []int) bool {
	if len(outcomes) == 0 {
		return false
	}
	if outcomes[0] >= 2 {
		return true
	}
	if index == 3 && (len(outcomes) > 1 && outcomes[1] >= 2 || len(outcomes) > 2 && outcomes[2] >= 2) {
		return true
	}
	return index < len(outcomes) && outcomes[index] >= 2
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
			if state.Phase == "warmup" && now-state.Warm >= 60000 {
				*state = circuitState{Phase: "closed", Buckets: map[int64]circuitBucket{}, Active: map[string]int64{}}
			}
			outcome := 0
			if cmd.Op == "complete" {
				outcome = cmd.Outcomes[i]
			}
			if owns {
				state.Probe = ""
				state.Lease = 0
			}
			if owns && outcome == 0 && cmd.Op == "complete" && circuitScopeCoveredByFailure(i, cmd.Outcomes) {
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
					state.Successes = 0
					state.Streak = 0
					state.TripTotal = 0
					state.TripFailed = 0
					state.TripStreak = 0
					state.Buckets = map[int64]circuitBucket{}
					state.Notified = 0
					result.Events = append(result.Events, circuitEvent{Index: i, Phase: "recovering"})
				} else {
					state.Until = now + 5000
				}
				continue
			}
			trip := false
			total, failed := 0, 0
			if cmd.Count[i] && (state.Phase == "closed" || state.Phase == "warmup") {
				width := max(int64(1000), (cmd.Limits.Window+59)/60)
				bucket := now / width
				cutoff := now - cmd.Limits.Window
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
				streakThreshold := max(cmd.Limits.Threshold, min(total/50, cmd.Limits.Threshold*5))
				trip = state.Streak >= streakThreshold || failed >= cmd.Limits.Threshold && total >= cmd.Limits.MinSamples && failed*100 >= total*cmd.Limits.Rate
			}
			if outcome != 1 && (owns || state.Phase == "warmup" || outcome >= 3 || trip) {
				if total == 0 {
					total, failed = 1, 1
				}
				state.TripTotal = total
				state.TripFailed = failed
				state.TripStreak = max(state.Streak, 1)
				state.Level = min(state.Level+1, 16)
				delay := cmd.Limits.Base
				for n := 1; n < state.Level; n++ {
					delay = min(delay*2, cmd.Limits.Max)
				}
				delay = min(cmd.Limits.Max, delay*int64(80+cmd.Jitter)/100)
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
func ClearChannelCircuit(channelID int) error {
	channelCircuits.clearChannel(channelID)
	return clearChannelCircuitRedis(channelID)
}

func clearChannelCircuitRedis(channelID int) error {
	if channelID <= 0 || !common.RedisEnabled || common.RDB == nil {
		return nil
	}
	pattern := fmt.Sprintf("channel_circuit:v1:{%d}:*", channelID)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var cursor uint64
	for {
		keys, nextCursor, err := common.RDB.Scan(ctx, cursor, pattern, 500).Result()
		if err != nil {
			if !errors.Is(err, context.Canceled) {
				common.SysError(common.LogText("dynamic channel protection Redis clear failed: %v", err))
			}
			return err
		}
		if len(keys) > 0 {
			if err := common.RDB.Del(ctx, keys...).Err(); err != nil {
				if !errors.Is(err, context.Canceled) {
					common.SysError(common.LogText("dynamic channel protection Redis delete failed: %v", err))
				}
				return err
			}
		}
		if nextCursor == 0 {
			return nil
		}
		cursor = nextCursor
	}
}

func splitCircuitKeyPrefix(key string) (prefix, suffix string, ok bool) {
	// Prefix format: channel_circuit:v1:{id}:{24-hex-fingerprint}:
	rest, found := strings.CutPrefix(key, "channel_circuit:v1:")
	if !found {
		return "", "", false
	}
	firstColon := strings.IndexByte(rest, ':')
	if firstColon <= 0 {
		return "", "", false
	}
	secondColon := strings.IndexByte(rest[firstColon+1:], ':')
	if secondColon <= 0 {
		return "", "", false
	}
	prefixEnd := len("channel_circuit:v1:") + firstColon + 1 + secondColon + 1
	return key[:prefixEnd], key[prefixEnd:], true
}

func (store *circuitMemory) snapshotByPrefix(prefixes map[string]int) map[string]*circuitState {
	store.mu.Lock()
	defer store.mu.Unlock()
	result := make(map[string]*circuitState)
	for key, state := range store.states {
		if state == nil {
			continue
		}
		prefix, _, ok := splitCircuitKeyPrefix(key)
		if !ok {
			continue
		}
		if _, matched := prefixes[prefix]; !matched {
			continue
		}
		snapshot := *state
		snapshot.Buckets = maps.Clone(state.Buckets)
		snapshot.Active = maps.Clone(state.Active)
		result[key] = &snapshot
	}
	return result
}

func snapshotChannelCircuitStates(prefixes map[string]int) (map[string]*circuitState, string) {
	if len(prefixes) == 0 {
		if common.RedisEnabled && common.RDB != nil && time.Now().UnixMilli() >= circuitRedisUnavailableUntil.Load() {
			return map[string]*circuitState{}, "redis"
		}
		return map[string]*circuitState{}, "memory"
	}
	if common.RedisEnabled && common.RDB != nil && time.Now().UnixMilli() >= circuitRedisUnavailableUntil.Load() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		keysByPrefix := make(map[string][]string)
		seen := make(map[string]struct{})
		var cursor uint64
		scanFailed := false
		for {
			keys, nextCursor, err := common.RDB.Scan(ctx, cursor, "channel_circuit:v1:*", 1000).Result()
			if err != nil {
				scanFailed = true
				if !errors.Is(err, context.Canceled) {
					common.SysError(common.LogText("dynamic channel protection Redis inspect failed: %v", err))
				}
				break
			}
			for _, key := range keys {
				if _, dup := seen[key]; dup {
					continue
				}
				prefix, _, ok := splitCircuitKeyPrefix(key)
				if !ok {
					continue
				}
				if _, matched := prefixes[prefix]; !matched {
					continue
				}
				seen[key] = struct{}{}
				keysByPrefix[prefix] = append(keysByPrefix[prefix], key)
			}
			if nextCursor == 0 {
				break
			}
			cursor = nextCursor
		}
		if !scanFailed {
			if len(seen) == 0 {
				return map[string]*circuitState{}, "redis"
			}
			type mgetBatch struct {
				keys []string
				cmd  *redis.SliceCmd
			}
			// Group MGET batches by channel prefix so each MGET stays within a single
			// Redis Cluster hash slot ({channelID}) while sharing one pipeline round-trip.
			pipe := common.RDB.Pipeline()
			batches := make([]mgetBatch, 0, len(keysByPrefix))
			const chunkSize = 200
			for _, prefixKeys := range keysByPrefix {
				for start := 0; start < len(prefixKeys); start += chunkSize {
					end := min(start+chunkSize, len(prefixKeys))
					chunk := prefixKeys[start:end]
					batches = append(batches, mgetBatch{
						keys: chunk,
						cmd:  pipe.MGet(ctx, chunk...),
					})
				}
			}
			if _, err := pipe.Exec(ctx); err != nil {
				if !errors.Is(err, context.Canceled) {
					common.SysError(common.LogText("dynamic channel protection Redis MGET failed: %v", err))
				}
			} else {
				states := make(map[string]*circuitState, len(seen))
				mgetFailed := false
				for _, batch := range batches {
					values, err := batch.cmd.Result()
					if err != nil {
						mgetFailed = true
						if !errors.Is(err, context.Canceled) {
							common.SysError(common.LogText("dynamic channel protection Redis MGET batch failed: %v", err))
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
						states[batch.keys[i]] = &parsed
					}
				}
				if !mgetFailed {
					return states, "redis"
				}
			}
		}
	}
	return channelCircuits.snapshotByPrefix(prefixes), "memory"
}
