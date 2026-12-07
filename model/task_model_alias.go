package model

import (
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
)

// TaskAliasTarget is one mapping-derived alias after cross-channel aggregation.
// Declared is empty when the same plugin resolves the alias to more than one
// declared tail (display-only; pin is disabled).
type TaskAliasTarget struct {
	Alias     string
	Declared  string
	PluginKey string
}

type taskChannelPluginBinding struct {
	model      string
	pluginKeys []string
}

type taskAliasView struct {
	generation           uint64
	expiresAt            time.Time
	byFold               map[string]TaskAliasTarget
	channelPluginsByFold map[string]taskChannelPluginBinding
}

const taskAliasViewTTL = 60 * time.Second

var (
	taskAliasViewPtr   atomic.Pointer[taskAliasView]
	taskAliasRebuildMu sync.Mutex
)

// ResolveTaskModelAlias returns the mapping-derived alias target for name
// (exact or ASCII-folded). g is the caller's routing generation: a Number
// mismatch or TTL expiry rebuilds the view against that generation.
func ResolveTaskModelAlias(g *jsplugin.RoutingGeneration, name string) (TaskAliasTarget, bool) {
	if g == nil || name == "" {
		return TaskAliasTarget{}, false
	}
	view := loadFreshTaskAliasView(g)
	if view == nil {
		return TaskAliasTarget{}, false
	}
	target, ok := view.byFold[jsplugin.ASCIIFold(name)]
	return target, ok
}

// ResolveTaskChannelPlugins returns the canonical channel model spelling and
// registered plugins bound to name via enabled Task Plugin channels (excluding
// plugins that already statically declare name).
func ResolveTaskChannelPlugins(g *jsplugin.RoutingGeneration, name string) (string, []*jsplugin.LoadedPlugin) {
	if g == nil || name == "" {
		return "", nil
	}
	view := loadFreshTaskAliasView(g)
	if view == nil {
		return "", nil
	}
	binding, ok := view.channelPluginsByFold[jsplugin.ASCIIFold(name)]
	if !ok {
		return "", nil
	}
	plugins := make([]*jsplugin.LoadedPlugin, 0, len(binding.pluginKeys))
	for _, key := range binding.pluginKeys {
		if plugin, exists := g.Get(key); exists && plugin != nil {
			plugins = append(plugins, plugin)
		}
	}
	if len(plugins) == 0 {
		return "", nil
	}
	return binding.model, plugins
}

// TaskPluginsForModel returns every plugin that serves name — statically
// declared plugins plus plugins bound via enabled Task Plugin channels — in
// ascending key order without duplicates.
func TaskPluginsForModel(g *jsplugin.RoutingGeneration, name string) []*jsplugin.LoadedPlugin {
	if g == nil || name == "" {
		return nil
	}
	declared := g.PluginsByModel(name)
	_, bound := ResolveTaskChannelPlugins(g, name)
	if len(bound) == 0 {
		return declared
	}
	if len(declared) == 0 {
		return bound
	}
	seen := make(map[string]*jsplugin.LoadedPlugin, len(declared)+len(bound))
	for _, plugin := range declared {
		seen[plugin.Meta.Key] = plugin
	}
	for _, plugin := range bound {
		seen[plugin.Meta.Key] = plugin
	}
	keys := slices.Sorted(maps.Keys(seen))
	merged := make([]*jsplugin.LoadedPlugin, 0, len(keys))
	for _, key := range keys {
		merged = append(merged, seen[key])
	}
	return merged
}

// ResolveTaskPluginModel matches a client model name against a plugin's
// declared models as the host protocols do: a case variant is served under
// the declared spelling, a channel alias under the alias. declared is the
// model of models the name stands for. A nil g matches exact names only.
func ResolveTaskPluginModel(g *jsplugin.RoutingGeneration, name string, models []string) (served, declared string, ok bool) {
	if slices.Contains(models, name) {
		return name, name, true
	}
	if canonical, found := g.CanonicalModel(name); found {
		if !slices.Contains(models, canonical) {
			return "", "", false
		}
		return canonical, canonical, true
	}
	target, found := ResolveTaskModelAlias(g, name)
	if !found || target.Declared == "" || !slices.Contains(models, target.Declared) {
		return "", "", false
	}
	return target.Alias, target.Declared, true
}

func loadFreshTaskAliasView(g *jsplugin.RoutingGeneration) *taskAliasView {
	view := taskAliasViewPtr.Load()
	if taskAliasViewFresh(view, g.Number) {
		return view
	}
	taskAliasRebuildMu.Lock()
	defer taskAliasRebuildMu.Unlock()
	view = taskAliasViewPtr.Load()
	if taskAliasViewFresh(view, g.Number) {
		return view
	}
	rebuilt := buildTaskAliasView(g)
	taskAliasViewPtr.Store(rebuilt)
	return rebuilt
}

func taskAliasViewFresh(view *taskAliasView, generation uint64) bool {
	return view != nil && view.generation == generation && time.Now().Before(view.expiresAt)
}

func rebuildTaskAliasView() {
	taskAliasRebuildMu.Lock()
	defer taskAliasRebuildMu.Unlock()
	taskAliasViewPtr.Store(buildTaskAliasView(jsplugin.DefaultRegistry.Generation()))
}

type taskAliasDraft struct {
	spellings []string
	byPlugin  map[string]map[string]struct{}
}

type taskChannelPluginDraft struct {
	spellings []string
	plugins   map[string]struct{}
}

func buildTaskAliasView(generation *jsplugin.RoutingGeneration) *taskAliasView {
	genNum := uint64(0)
	if generation != nil {
		genNum = generation.Number
	}
	view := &taskAliasView{
		generation:           genNum,
		expiresAt:            time.Now().Add(taskAliasViewTTL),
		byFold:               make(map[string]TaskAliasTarget),
		channelPluginsByFold: make(map[string]taskChannelPluginBinding),
	}
	if DB == nil {
		return view
	}

	var channels []Channel
	err := DB.Select("id", "type", "models", "model_mapping", "setting").
		Where("status = ?", common.ChannelStatusEnabled).
		Find(&channels).Error
	if err != nil {
		common.SysError(common.LogText("rebuild task alias view: %s", err.Error()))
		return view
	}

	drafts := make(map[string]*taskAliasDraft)
	channelBoundDrafts := make(map[string]*taskChannelPluginDraft)
	for i := range channels {
		channel := &channels[i]
		channelModels := channel.GetModels()
		mappedAliases := make(map[string]struct{})
		mappingJSON := channel.GetModelMapping()
		if mappingJSON != "" && mappingJSON != "{}" {
			modelMap := make(map[string]string)
			if err := common.UnmarshalJsonStr(mappingJSON, &modelMap); err != nil {
				common.SysError(common.LogText("task alias view: channel %d model_mapping: %s", channel.Id, err.Error()))
			} else {
				inModels := make(map[string]struct{}, len(channelModels))
				for _, modelName := range channelModels {
					inModels[modelName] = struct{}{}
				}
				for alias, mapped := range modelMap {
					if mapped == "" {
						continue
					}
					if _, exposed := inModels[alias]; !exposed {
						continue
					}
					if _, declared := generation.CanonicalModel(alias); declared {
						continue
					}
					tail, cyclic := followChannelModelMapping(modelMap, alias)
					if cyclic {
						common.SysError(common.LogText("task alias mapping cycle dropped: channel=%d key=%q", channel.Id, alias))
						continue
					}
					declared, ok := generation.CanonicalModel(tail)
					if !ok {
						continue
					}
					plugin, ok := generation.GetByModel(declared)
					if !ok {
						continue
					}
					mappedAliases[alias] = struct{}{}
					fold := jsplugin.ASCIIFold(alias)
					draft := drafts[fold]
					if draft == nil {
						draft = &taskAliasDraft{byPlugin: make(map[string]map[string]struct{})}
						drafts[fold] = draft
					}
					draft.spellings = append(draft.spellings, alias)
					declareds := draft.byPlugin[plugin.Meta.Key]
					if declareds == nil {
						declareds = make(map[string]struct{})
						draft.byPlugin[plugin.Meta.Key] = declareds
					}
					declareds[declared] = struct{}{}
				}
			}
		}

		if channel.Type != constant.ChannelTypeTaskPlugin || generation == nil {
			continue
		}
		pluginKey := strings.TrimSpace(channel.GetSetting().TaskPluginKey)
		plugin, exists := generation.Get(pluginKey)
		if !exists || plugin == nil {
			continue
		}
		for _, rawModel := range channelModels {
			modelName := strings.TrimSpace(rawModel)
			if modelName == "" {
				continue
			}
			if _, aliased := mappedAliases[modelName]; aliased {
				continue
			}
			if slices.Contains(plugin.Meta.Models, modelName) {
				continue
			}
			if declared, ok := generation.CanonicalModel(modelName); ok && slices.Contains(plugin.Meta.Models, declared) {
				continue
			}
			fold := jsplugin.ASCIIFold(modelName)
			draft := channelBoundDrafts[fold]
			if draft == nil {
				draft = &taskChannelPluginDraft{plugins: make(map[string]struct{})}
				channelBoundDrafts[fold] = draft
			}
			draft.spellings = append(draft.spellings, modelName)
			draft.plugins[plugin.Meta.Key] = struct{}{}
		}
	}

	for _, draft := range drafts {
		alias := draft.spellings[0]
		for _, spelling := range draft.spellings[1:] {
			if spelling < alias {
				alias = spelling
			}
		}
		if len(draft.byPlugin) != 1 {
			pluginKeys := make([]string, 0, len(draft.byPlugin))
			for key := range draft.byPlugin {
				pluginKeys = append(pluginKeys, key)
			}
			common.SysLog(common.LogText("task model alias %q dropped: maps to multiple plugins %v", alias, pluginKeys))
			continue
		}
		var pluginKey, declared string
		for key, declareds := range draft.byPlugin {
			pluginKey = key
			if len(declareds) == 1 {
				for name := range declareds {
					declared = name
				}
			}
		}
		view.byFold[jsplugin.ASCIIFold(alias)] = TaskAliasTarget{
			Alias:     alias,
			Declared:  declared,
			PluginKey: pluginKey,
		}
	}

	for fold, draft := range channelBoundDrafts {
		modelName := draft.spellings[0]
		for _, spelling := range draft.spellings[1:] {
			if spelling < modelName {
				modelName = spelling
			}
		}
		view.channelPluginsByFold[fold] = taskChannelPluginBinding{
			model:      modelName,
			pluginKeys: slices.Sorted(maps.Keys(draft.plugins)),
		}
	}
	return view
}

// followChannelModelMapping walks one channel's mapping the same way
// ModelMappedHelper does: visited-set cycle detection, self-map stops at
// the current hop, a non-self cycle is reported to the caller.
func followChannelModelMapping(modelMap map[string]string, start string) (string, bool) {
	current := start
	visited := map[string]bool{current: true}
	for {
		mapped, exists := modelMap[current]
		if !exists || mapped == "" {
			return current, false
		}
		if visited[mapped] {
			if mapped == current {
				return current, false
			}
			return "", true
		}
		visited[mapped] = true
		current = mapped
	}
}
