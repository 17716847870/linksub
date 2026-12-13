package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
)

const (
	loginGuardRedisNamespace   = "loginGuard:v1"
	loginGuardMaxMemoryEntries = 10000

	// Check remaining lock TTL across all keys without mutating or extending active locks.
	loginGuardRedisCheckScript = `
local max_ttl = 0
for i = 1, #KEYS do
  local ttl = redis.call('PTTL', KEYS[i])
  if ttl > max_ttl then
    max_ttl = ttl
  end
end
return max_ttl
`

	// Check remaining lock TTL per key in one round trip for batch admin views.
	loginGuardRedisBatchCheckScript = `
local results = {}
for i = 1, #KEYS do
  results[i] = redis.call('PTTL', KEYS[i])
end
return results
`

	// Atomically record a login failure for one key (KEYS[1]=fail, KEYS[2]=lock).
	// If already locked, return the remaining TTL without extending the lockout window.
	loginGuardRedisRecordFailureScript = `
local max_attempts = tonumber(ARGV[1])
local window_seconds = tonumber(ARGV[2])
local lock_seconds = tonumber(ARGV[3])

local lock_ttl = redis.call('PTTL', KEYS[2])
if lock_ttl > 0 then
  return {max_attempts, 1, 0, lock_ttl}
end

local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], window_seconds)
else
  local fail_ttl = redis.call('TTL', KEYS[1])
  if fail_ttl < 0 then
    redis.call('EXPIRE', KEYS[1], window_seconds)
  end
end

if count >= max_attempts then
  redis.call('SET', KEYS[2], '1', 'EX', lock_seconds)
  redis.call('DEL', KEYS[1])
  return {count, 1, 1, lock_seconds * 1000}
end

return {count, 0, 0, 0}
`
)

// LoginGuardStatus reports the server-side account lockout state after a check
// or failed login attempt.
type LoginGuardStatus struct {
	Locked      bool
	NewlyLocked bool
	Attempts    int
	RetryAfter  time.Duration
}

type loginGuardEntry struct {
	failures    int
	windowEnd   time.Time
	lockedUntil time.Time
	lastTouch   time.Time
}

type memoryLoginGuardStore struct {
	mu      sync.Mutex
	entries map[string]*loginGuardEntry
}

var (
	memoryLoginGuard  = &memoryLoginGuardStore{entries: make(map[string]*loginGuardEntry)}
	loginGuardClockMu sync.RWMutex
	loginGuardNowFn   = time.Now
)

func loginGuardNow() time.Time {
	loginGuardClockMu.RLock()
	fn := loginGuardNowFn
	loginGuardClockMu.RUnlock()
	return fn()
}

// SetLoginGuardClock overrides the clock used by the in-memory login guard and
// returns a restore function. Intended for deterministic tests.
func SetLoginGuardClock(now func() time.Time) func() {
	loginGuardClockMu.Lock()
	previous := loginGuardNowFn
	if now == nil {
		loginGuardNowFn = time.Now
	} else {
		loginGuardNowFn = now
	}
	loginGuardClockMu.Unlock()
	return func() {
		loginGuardClockMu.Lock()
		loginGuardNowFn = previous
		loginGuardClockMu.Unlock()
	}
}

// ResetLoginGuard clears all in-memory login lockout state. Intended for test isolation.
func ResetLoginGuard() {
	memoryLoginGuard.mu.Lock()
	memoryLoginGuard.entries = make(map[string]*loginGuardEntry)
	memoryLoginGuard.mu.Unlock()
}

// LoginIdentifierFingerprint returns a lowercase SHA-256 hex digest of a trimmed,
// case-folded login identifier so raw unknown usernames never enter keys or audit logs.
func LoginIdentifierFingerprint(identifier string) string {
	normalized := strings.ToLower(strings.TrimSpace(identifier))
	if normalized == "" {
		return ""
	}
	digest := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(digest[:])
}

// LoginIdentifierKey returns the hashed lockout key for a submitted login identifier.
func LoginIdentifierKey(identifier string) string {
	fp := LoginIdentifierFingerprint(identifier)
	if fp == "" {
		return ""
	}
	return "id:" + fp
}

// LoginUserKey returns the canonical lockout key for a matched user ID so
// alternating between username and email shares one failure budget.
func LoginUserKey(userID int) string {
	if userID <= 0 {
		return ""
	}
	return "uid:" + strconv.Itoa(userID)
}

// UserLoginGuardKeys returns all lockout keys associated with a user account
// (canonical user ID plus username and email identifier keys).
func UserLoginGuardKeys(userID int, username, email string) []string {
	return normalizeLoginGuardKeys([]string{
		LoginUserKey(userID),
		LoginIdentifierKey(username),
		LoginIdentifierKey(email),
	})
}

// LoginLockoutDurationMinutes returns the configured lockout duration rounded
// up to whole minutes (at least 1) for user-facing lockout notices.
func LoginLockoutDurationMinutes() int {
	_, _, lockDuration := loginGuardPolicy()
	lockSeconds := int(lockDuration / time.Second)
	return max(1, (lockSeconds+59)/60)
}

func loginGuardPolicy() (int, time.Duration, time.Duration) {
	maxAttempts := common.LoginLockoutMaxAttempts
	if maxAttempts <= 0 {
		maxAttempts = 5
	}
	windowSeconds := common.LoginLockoutWindowSeconds
	if windowSeconds <= 0 {
		windowSeconds = 15 * 60
	}
	lockSeconds := common.LoginLockoutDurationSeconds
	if lockSeconds <= 0 {
		lockSeconds = 15 * 60
	}
	return maxAttempts, time.Duration(windowSeconds) * time.Second, time.Duration(lockSeconds) * time.Second
}

func normalizeLoginGuardKeys(keys []string) []string {
	if len(keys) == 0 {
		return nil
	}
	unique := make([]string, 0, len(keys))
	seen := make(map[string]struct{}, len(keys))
	for _, key := range keys {
		if key == "" {
			continue
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		unique = append(unique, key)
	}
	return unique
}

// CheckLoginAllowed checks whether any of the provided account lockout keys is
// currently locked, without extending active lockouts.
func CheckLoginAllowed(ctx context.Context, keys ...string) LoginGuardStatus {
	normalized := normalizeLoginGuardKeys(keys)
	if len(normalized) == 0 {
		return LoginGuardStatus{}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if common.RedisEnabled && common.RDB != nil {
		status, err := checkLoginGuardRedis(ctx, normalized)
		if err == nil {
			return status
		}
		logger.LogError(ctx, common.LogText("login lockout Redis check failed, falling back to memory store: %v", err))
	}
	return memoryLoginGuard.check(normalized)
}

// CheckLoginAllowedBatch checks lockout state for multiple key sets in one
// Redis round trip (or one memory lock acquisition) without mutating TTLs.
func CheckLoginAllowedBatch(ctx context.Context, keySets [][]string) []LoginGuardStatus {
	results := make([]LoginGuardStatus, len(keySets))
	if len(keySets) == 0 {
		return results
	}
	normalizedSets := make([][]string, len(keySets))
	uniqueKeys := make([]string, 0, len(keySets)*2)
	keyIndex := make(map[string]int, len(keySets)*2)
	for i, keys := range keySets {
		normalized := normalizeLoginGuardKeys(keys)
		normalizedSets[i] = normalized
		for _, key := range normalized {
			if _, ok := keyIndex[key]; !ok {
				keyIndex[key] = len(uniqueKeys)
				uniqueKeys = append(uniqueKeys, key)
			}
		}
	}
	if len(uniqueKeys) == 0 {
		return results
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if common.RedisEnabled && common.RDB != nil {
		ttls, err := checkLoginGuardRedisBatch(ctx, uniqueKeys)
		if err == nil {
			for i, keys := range normalizedSets {
				var maxTTLMs int64
				for _, key := range keys {
					if ttlMs := ttls[keyIndex[key]]; ttlMs > maxTTLMs {
						maxTTLMs = ttlMs
					}
				}
				if maxTTLMs > 0 {
					results[i] = LoginGuardStatus{
						Locked:     true,
						RetryAfter: time.Duration(maxTTLMs) * time.Millisecond,
					}
				}
			}
			return results
		}
		logger.LogError(ctx, common.LogText("login lockout Redis batch check failed, falling back to memory store: %v", err))
	}
	return memoryLoginGuard.checkBatch(normalizedSets)
}

// RecordLoginFailure increments failure counters for all provided lockout keys
// and locks them when the configured attempt threshold is reached.
func RecordLoginFailure(ctx context.Context, keys ...string) LoginGuardStatus {
	normalized := normalizeLoginGuardKeys(keys)
	if len(normalized) == 0 {
		return LoginGuardStatus{}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	maxAttempts, window, lockDuration := loginGuardPolicy()
	if common.RedisEnabled && common.RDB != nil {
		status, err := recordLoginFailureRedis(ctx, normalized, maxAttempts, window, lockDuration)
		if err == nil {
			return status
		}
		logger.LogError(ctx, common.LogText("login lockout Redis update failed, falling back to memory store: %v", err))
	}
	return memoryLoginGuard.recordFailure(normalized, maxAttempts, window, lockDuration)
}

// ClearLoginFailures removes failure counters and lockouts for all provided keys
// after successful authentication.
func ClearLoginFailures(ctx context.Context, keys ...string) {
	normalized := normalizeLoginGuardKeys(keys)
	if len(normalized) == 0 {
		return
	}
	memoryLoginGuard.clear(normalized)
	if common.RedisEnabled && common.RDB != nil {
		if ctx == nil {
			ctx = context.Background()
		}
		redisKeys := make([]string, 0, len(normalized)*2)
		for _, key := range normalized {
			redisKeys = append(redisKeys, loginGuardRedisFailKey(key), loginGuardRedisLockKey(key))
		}
		if err := common.RDB.Del(ctx, redisKeys...).Err(); err != nil {
			logger.LogError(ctx, common.LogText("login lockout Redis clear failed: %v", err))
		}
	}
}

func (s *memoryLoginGuardStore) check(keys []string) LoginGuardStatus {
	now := loginGuardNow()
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.checkLocked(now, keys)
}

func (s *memoryLoginGuardStore) checkBatch(keySets [][]string) []LoginGuardStatus {
	now := loginGuardNow()
	s.mu.Lock()
	defer s.mu.Unlock()
	results := make([]LoginGuardStatus, len(keySets))
	for i, keys := range keySets {
		results[i] = s.checkLocked(now, keys)
	}
	return results
}

func (s *memoryLoginGuardStore) checkLocked(now time.Time, keys []string) LoginGuardStatus {
	var status LoginGuardStatus
	for _, key := range keys {
		entry, ok := s.entries[key]
		if !ok {
			continue
		}
		if !entry.lockedUntil.IsZero() && now.Before(entry.lockedUntil) {
			status.Locked = true
			status.Attempts = max(status.Attempts, entry.failures)
			status.RetryAfter = max(status.RetryAfter, entry.lockedUntil.Sub(now))
			continue
		}
		if !entry.lockedUntil.IsZero() && (entry.windowEnd.IsZero() || !now.Before(entry.windowEnd)) {
			delete(s.entries, key)
		}
	}
	return status
}

func (s *memoryLoginGuardStore) recordFailure(keys []string, maxAttempts int, window, lockDuration time.Duration) LoginGuardStatus {
	now := loginGuardNow()
	s.mu.Lock()
	defer s.mu.Unlock()

	var status LoginGuardStatus
	for _, key := range keys {
		entry, ok := s.entries[key]
		if !ok {
			s.evictIfFullLocked(now)
			entry = &loginGuardEntry{}
			s.entries[key] = entry
		}
		if !entry.lockedUntil.IsZero() && now.Before(entry.lockedUntil) {
			status.Locked = true
			status.Attempts = max(status.Attempts, max(entry.failures, maxAttempts))
			status.RetryAfter = max(status.RetryAfter, entry.lockedUntil.Sub(now))
			continue
		}
		if !entry.lockedUntil.IsZero() {
			entry.lockedUntil = time.Time{}
			entry.failures = 0
			entry.windowEnd = time.Time{}
		}
		if entry.windowEnd.IsZero() || !now.Before(entry.windowEnd) {
			entry.failures = 0
			entry.windowEnd = now.Add(window)
		}
		entry.failures++
		entry.lastTouch = now
		status.Attempts = max(status.Attempts, entry.failures)
		if entry.failures >= maxAttempts {
			entry.lockedUntil = now.Add(lockDuration)
			status.Locked = true
			status.NewlyLocked = true
			status.RetryAfter = max(status.RetryAfter, lockDuration)
		}
	}
	return status
}

func (s *memoryLoginGuardStore) clear(keys []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range keys {
		delete(s.entries, key)
	}
}

func (s *memoryLoginGuardStore) evictIfFullLocked(now time.Time) {
	if len(s.entries) < loginGuardMaxMemoryEntries {
		return
	}
	for key, entry := range s.entries {
		lockExpired := entry.lockedUntil.IsZero() || !now.Before(entry.lockedUntil)
		windowExpired := entry.windowEnd.IsZero() || !now.Before(entry.windowEnd)
		if lockExpired && windowExpired {
			delete(s.entries, key)
		}
	}
	if len(s.entries) < loginGuardMaxMemoryEntries {
		return
	}
	var oldestKey string
	var oldestTime time.Time
	for key, entry := range s.entries {
		if oldestKey == "" || entry.lastTouch.Before(oldestTime) {
			oldestKey = key
			oldestTime = entry.lastTouch
		}
	}
	if oldestKey != "" {
		delete(s.entries, oldestKey)
	}
}

func loginGuardRedisFailKey(key string) string {
	return loginGuardRedisNamespace + ":fail:" + key
}

func loginGuardRedisLockKey(key string) string {
	return loginGuardRedisNamespace + ":lock:" + key
}

func loginGuardRedisInt(value any) (int64, error) {
	switch typed := value.(type) {
	case int64:
		return typed, nil
	case string:
		return strconv.ParseInt(typed, 10, 64)
	case []byte:
		return strconv.ParseInt(string(typed), 10, 64)
	default:
		return 0, fmt.Errorf("unexpected Redis integer reply type %T", value)
	}
}

func checkLoginGuardRedis(ctx context.Context, keys []string) (LoginGuardStatus, error) {
	if common.RDB == nil {
		return LoginGuardStatus{}, errors.New("Redis client is not initialized")
	}
	lockKeys := make([]string, len(keys))
	for i, key := range keys {
		lockKeys[i] = loginGuardRedisLockKey(key)
	}
	raw, err := common.RDB.Eval(ctx, loginGuardRedisCheckScript, lockKeys).Result()
	if err != nil {
		return LoginGuardStatus{}, err
	}
	ttlMs, err := loginGuardRedisInt(raw)
	if err != nil {
		return LoginGuardStatus{}, err
	}
	if ttlMs <= 0 {
		return LoginGuardStatus{}, nil
	}
	return LoginGuardStatus{
		Locked:     true,
		RetryAfter: time.Duration(ttlMs) * time.Millisecond,
	}, nil
}

func checkLoginGuardRedisBatch(ctx context.Context, keys []string) ([]int64, error) {
	if common.RDB == nil {
		return nil, errors.New("Redis client is not initialized")
	}
	lockKeys := make([]string, len(keys))
	for i, key := range keys {
		lockKeys[i] = loginGuardRedisLockKey(key)
	}
	values, err := common.RDB.Eval(ctx, loginGuardRedisBatchCheckScript, lockKeys).Slice()
	if err != nil {
		return nil, err
	}
	if len(values) != len(keys) {
		return nil, fmt.Errorf("unexpected Redis login guard batch reply length %d (want %d)", len(values), len(keys))
	}
	ttls := make([]int64, len(keys))
	for i, raw := range values {
		ttlMs, err := loginGuardRedisInt(raw)
		if err != nil {
			return nil, err
		}
		ttls[i] = ttlMs
	}
	return ttls, nil
}

func recordLoginFailureRedis(ctx context.Context, keys []string, maxAttempts int, window, lockDuration time.Duration) (LoginGuardStatus, error) {
	if common.RDB == nil {
		return LoginGuardStatus{}, errors.New("Redis client is not initialized")
	}
	windowSeconds := max(int64(window/time.Second), 1)
	lockSeconds := max(int64(lockDuration/time.Second), 1)

	var combined LoginGuardStatus
	for _, key := range keys {
		values, err := common.RDB.Eval(
			ctx,
			loginGuardRedisRecordFailureScript,
			[]string{loginGuardRedisFailKey(key), loginGuardRedisLockKey(key)},
			maxAttempts,
			windowSeconds,
			lockSeconds,
		).Slice()
		if err != nil {
			return LoginGuardStatus{}, err
		}
		if len(values) != 4 {
			return LoginGuardStatus{}, fmt.Errorf("unexpected Redis login guard reply length %d", len(values))
		}
		attempts, err := loginGuardRedisInt(values[0])
		if err != nil {
			return LoginGuardStatus{}, err
		}
		lockedVal, err := loginGuardRedisInt(values[1])
		if err != nil {
			return LoginGuardStatus{}, err
		}
		newlyLockedVal, err := loginGuardRedisInt(values[2])
		if err != nil {
			return LoginGuardStatus{}, err
		}
		ttlMs, err := loginGuardRedisInt(values[3])
		if err != nil {
			return LoginGuardStatus{}, err
		}
		combined.Attempts = max(combined.Attempts, int(attempts))
		if lockedVal == 1 {
			combined.Locked = true
		}
		if newlyLockedVal == 1 {
			combined.NewlyLocked = true
		}
		if ttlMs > 0 {
			combined.RetryAfter = max(combined.RetryAfter, time.Duration(ttlMs)*time.Millisecond)
		}
	}
	return combined, nil
}
