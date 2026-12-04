package billingexpr

import (
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/expr-lang/expr"
	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/vm"
)

var (
	groupRatioCacheMu sync.RWMutex
	groupRatioCache   = make(map[string]*vm.Program, 64)
)

// groupRatioCompileEnvV1 restricts group ratio expressions to time and math
// helpers so they remain independent of token counts and untrusted client input.
var groupRatioCompileEnvV1 = map[string]any{
	"hour":    func(string) int { return 0 },
	"minute":  func(string) int { return 0 },
	"weekday": func(string) int { return 0 },
	"month":   func(string) int { return 0 },
	"day":     func(string) int { return 0 },
	"max":     math.Max,
	"min":     math.Min,
	"abs":     math.Abs,
	"ceil":    math.Ceil,
	"floor":   math.Floor,
}

func getGroupRatioCompileEnv(version int) map[string]any {
	switch version {
	default:
		return groupRatioCompileEnvV1
	}
}

// CompileGroupRatioExprFromCache compiles a group ratio expression string with
// caching. Only time functions and math helpers are permitted.
func CompileGroupRatioExprFromCache(exprStr string) (*vm.Program, error) {
	trimmed := strings.TrimSpace(exprStr)
	if trimmed == "" {
		return nil, fmt.Errorf("group ratio expression is required")
	}
	hash := ExprHashString(trimmed)

	groupRatioCacheMu.RLock()
	if prog, ok := groupRatioCache[hash]; ok {
		groupRatioCacheMu.RUnlock()
		return prog, nil
	}
	groupRatioCacheMu.RUnlock()

	version, body := ParseExprVersion(trimmed)
	prog, err := expr.Compile(body, expr.Env(getGroupRatioCompileEnv(version)), expr.DisableAllBuiltins(), expr.AsFloat64())
	if err != nil {
		return nil, fmt.Errorf("group ratio expr compile error: %w", err)
	}
	if hasRestrictedGroupRatioIdent(prog.Node()) {
		return nil, fmt.Errorf("group ratio expr compile error: unsupported identifier")
	}

	groupRatioCacheMu.Lock()
	if len(groupRatioCache) >= maxCacheSize {
		groupRatioCache = make(map[string]*vm.Program, 64)
	}
	groupRatioCache[hash] = prog
	groupRatioCacheMu.Unlock()

	return prog, nil
}

func hasRestrictedGroupRatioIdent(node ast.Node) bool {
	return ast.Find(node, func(n ast.Node) bool {
		id, ok := n.(*ast.IdentifierNode)
		if !ok {
			return false
		}
		_, allowed := groupRatioCompileEnvV1[id.Value]
		return !allowed
	}) != nil
}

// RunGroupRatioExpr evaluates a model-group ratio expression at the current time.
func RunGroupRatioExpr(exprStr string) (float64, error) {
	return RunGroupRatioExprAt(exprStr, time.Now())
}

// RunGroupRatioExprAt evaluates a model-group ratio expression at a specific instant.
func RunGroupRatioExprAt(exprStr string, now time.Time) (float64, error) {
	prog, err := CompileGroupRatioExprFromCache(exprStr)
	if err != nil {
		return 0, err
	}
	if now.IsZero() {
		now = time.Now()
	}

	env := map[string]any{
		"hour":    func(tz string) int { return timeAtInZone(now, tz).Hour() },
		"minute":  func(tz string) int { return timeAtInZone(now, tz).Minute() },
		"weekday": func(tz string) int { return int(timeAtInZone(now, tz).Weekday()) },
		"month":   func(tz string) int { return int(timeAtInZone(now, tz).Month()) },
		"day":     func(tz string) int { return timeAtInZone(now, tz).Day() },
		"max":     math.Max,
		"min":     math.Min,
		"abs":     math.Abs,
		"ceil":    math.Ceil,
		"floor":   math.Floor,
	}

	out, err := expr.Run(prog, env)
	if err != nil {
		return 0, fmt.Errorf("group ratio expr run error: %w", err)
	}
	ratio, ok := out.(float64)
	if !ok {
		return 0, fmt.Errorf("group ratio expr result is %T, want float64", out)
	}
	if math.IsNaN(ratio) || math.IsInf(ratio, 0) || ratio < 0 {
		return 0, fmt.Errorf("group ratio expr result must be finite and non-negative, got %v", ratio)
	}
	return ratio, nil
}

func timeAtInZone(now time.Time, tz string) time.Time {
	tz = strings.TrimSpace(tz)
	if tz == "" {
		return now.UTC()
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return now.UTC()
	}
	return now.In(loc)
}

func invalidateGroupRatioCache() {
	groupRatioCacheMu.Lock()
	groupRatioCache = make(map[string]*vm.Program, 64)
	groupRatioCacheMu.Unlock()
}
