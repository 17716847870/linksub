package controller

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupIQCheckTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := fmt.Sprintf("file:iq_check_ctrl_%s?mode=memory&cache=shared", common.GetRandomString(8))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)

	oldDB := model.DB
	oldDBType := common.MainDatabaseType()
	oldRedis := common.RedisEnabled
	oldMemoryCache := common.MemoryCacheEnabled
	oldRetryTimes := common.RetryTimes
	oldRetryDelay := iqCheckRetryRoundDelay
	model.DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	common.RetryTimes = 0
	iqCheckRetryRoundDelay = 0
	model.InitDialectColumns()
	invalidateIQCheckConfigCache()
	t.Cleanup(func() {
		model.DB = oldDB
		common.SetMainDatabaseType(oldDBType)
		common.RedisEnabled = oldRedis
		common.MemoryCacheEnabled = oldMemoryCache
		common.RetryTimes = oldRetryTimes
		iqCheckRetryRoundDelay = oldRetryDelay
		model.InitDialectColumns()
		invalidateIQCheckConfigCache()
	})

	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.Channel{},
		&model.Ability{},
		&model.SystemTask{},
		&model.SystemTaskLock{},
		&model.IQCheckConfigRecord{},
		&model.IQCheckResult{},
	))
	require.NoError(t, db.Create(&model.User{
		Id:          1,
		Username:    "root",
		DisplayName: "Root",
		Password:    "hashed-placeholder",
		Role:        common.RoleRootUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
	}).Error)
	return db
}

func TestExtractIQCheckText(t *testing.T) {
	tests := []struct {
		name     string
		body     string
		isStream bool
		want     string
	}{
		{
			name: "openai chat string content",
			body: `{"choices":[{"message":{"content":"<div>hello</div>"}}]}`,
			want: "<div>hello</div>",
		},
		{
			name: "openai chat array parts",
			body: `{"choices":[{"message":{"content":[{"type":"text","text":"<html>"},{"type":"text","text":"</html>"}]}}]}`,
			want: "<html></html>",
		},
		{
			name: "openai responses output_text",
			body: `{"output":[{"content":[{"type":"output_text","text":"<svg></svg>"}]}]}`,
			want: "<svg></svg>",
		},
		{
			name:     "openai responses sse deltas",
			body:     "data: {\"type\":\"response.output_text.delta\",\"delta\":\"<html>\"}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"<body>hi</body></html>\"}\n\ndata: [DONE]\n",
			isStream: true,
			want:     "<html><body>hi</body></html>",
		},
		{
			name: "claude messages",
			body: `{"content":[{"type":"thinking","thinking":"plan"},{"type":"text","text":"<!DOCTYPE html><html></html>"}]}`,
			want: "<!DOCTYPE html><html></html>",
		},
		{
			name: "gemini skips thought parts",
			body: `{"candidates":[{"content":{"parts":[{"thought":true,"text":"secret"},{"text":"<svg></svg>"}]}}]}`,
			want: "<svg></svg>",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, extractIQCheckText([]byte(tc.body), tc.isStream))
		})
	}
}

func TestExtractIQCheckHTML(t *testing.T) {
	tests := []struct {
		name     string
		input    string
		wantOK   bool
		contains string
	}{
		{
			name:     "fenced html block",
			input:    "Here is the drawing:\n```html\n<!DOCTYPE html><html><body><h1>Clock</h1></body></html>\n```",
			wantOK:   true,
			contains: "<h1>Clock</h1>",
		},
		{
			name:     "fenced svg block wrapped in html",
			input:    "```svg\n<svg viewBox=\"0 0 100 100\"><circle cx=\"50\" cy=\"50\" r=\"40\"/></svg>\n```",
			wantOK:   true,
			contains: "<!DOCTYPE html>",
		},
		{
			name:     "raw doctype html without fences",
			input:    "Sure! <!DOCTYPE html><html><body><canvas id=\"c\"></canvas></body></html> Enjoy!",
			wantOK:   true,
			contains: "<canvas id=\"c\"></canvas>",
		},
		{
			name:     "partial fragment wrapped in document",
			input:    "Result:\n<style>body{background:#000}</style><div class=\"box\">OK</div>",
			wantOK:   true,
			contains: "<body>\n<style>body{background:#000}</style><div class=\"box\">OK</div>",
		},
		{
			name:   "plain text without html rejected",
			input:  "I cannot draw that right now because of policy.",
			wantOK: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := extractIQCheckHTML(tc.input)
			assert.Equal(t, tc.wantOK, ok)
			if tc.wantOK {
				assert.Contains(t, got, tc.contains)
			}
		})
	}
}

func TestRunIQCheckTaskRoutesByGroupPriorityAndCleansExpired(t *testing.T) {
	db := setupIQCheckTestDB(t)

	highPrio := int64(20)
	lowPrio := int64(5)
	testModel := "gpt-4o"

	chVIPHigh := &model.Channel{
		Name:      "VIP High Priority",
		Type:      constant.ChannelTypeOpenAI,
		Key:       "sk-vip-high",
		Status:    common.ChannelStatusEnabled,
		Priority:  &highPrio,
		Models:    "gpt-4o",
		TestModel: &testModel,
		Group:     "vip",
	}
	chVIPLow := &model.Channel{
		Name:      "VIP Low Priority",
		Type:      constant.ChannelTypeOpenAI,
		Key:       "sk-vip-low",
		Status:    common.ChannelStatusEnabled,
		Priority:  &lowPrio,
		Models:    "gpt-4o",
		TestModel: &testModel,
		Group:     "vip",
	}
	chDefault := &model.Channel{
		Name:     "Default Channel",
		Type:     constant.ChannelTypeOpenAI,
		Key:      "sk-default",
		Status:   common.ChannelStatusEnabled,
		Priority: &highPrio,
		Models:   "gpt-4o-mini",
		Group:    "default",
	}
	require.NoError(t, db.Create(chVIPHigh).Error)
	require.NoError(t, db.Create(chVIPLow).Error)
	require.NoError(t, db.Create(chDefault).Error)

	require.NoError(t, db.Create(&model.Ability{
		Group:     "vip",
		Model:     "gpt-4o",
		ChannelId: chVIPHigh.Id,
		Enabled:   true,
		Priority:  &highPrio,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     "vip",
		Model:     "gpt-4o",
		ChannelId: chVIPLow.Id,
		Enabled:   true,
		Priority:  &lowPrio,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     "default",
		Model:     "gpt-4o-mini",
		ChannelId: chDefault.Id,
		Enabled:   true,
		Priority:  &highPrio,
	}).Error)

	_, err := model.SaveIQCheckConfig(&model.IQCheckConfig{
		Enabled:         true,
		IntervalMinutes: 60,
		Prompt:          "Draw a clock in HTML",
		Targets: []model.IQCheckTarget{
			{Group: "vip", Model: "", ReasoningEffort: "xhigh"},
			{Group: "default", Model: "gpt-4o-mini", ReasoningEffort: "low"},
		},
	})
	require.NoError(t, err)

	// Seed an expired result (> 2 days old) to verify post-run cleanup deletes it.
	require.NoError(t, model.CreateIQCheckResult(&model.IQCheckResult{
		RunID:       "iqrun_old",
		GroupName:   "vip",
		ChannelID:   chVIPHigh.Id,
		ChannelName: chVIPHigh.Name,
		Model:       "gpt-4o",
		Prompt:      "old",
		Status:      model.IQCheckStatusSucceeded,
		HTMLContent: "<!DOCTYPE html><html><body>old</body></html>",
		CreatedAt:   common.GetTimestamp() - model.IQCheckRetentionSeconds - 300,
	}))

	// High-priority VIP channel fails -> must immediately fall back to low-priority VIP channel even when RetryTimes=0.
	// Single-channel default group fails once -> must immediately retry in round 2 and succeed so every group succeeds!
	var vipAttemptOrder []int
	var defaultAttempts int
	origInvoker := iqCheckInvokeChannel
	iqCheckInvokeChannel = func(_ context.Context, ch *model.Channel, _ int, groupName, modelName, effort, _ string) (string, error) {
		if groupName == "vip" {
			assert.Equal(t, "gpt-4o", modelName)
			assert.Equal(t, "xhigh", effort)
			vipAttemptOrder = append(vipAttemptOrder, ch.Id)
			if ch.Id == chVIPHigh.Id {
				return "", errors.New("high priority channel failed")
			}
			return "<!DOCTYPE html><html><body><p>VIP Fallback OK</p></body></html>", nil
		}
		assert.Equal(t, "default", groupName)
		assert.Equal(t, "gpt-4o-mini", modelName)
		assert.Equal(t, "low", effort)
		defaultAttempts++
		if defaultAttempts == 1 {
			return "", errors.New("transient upstream timeout")
		}
		return "<!DOCTYPE html><html><body><p>Default Retry OK</p></body></html>", nil
	}
	t.Cleanup(func() { iqCheckInvokeChannel = origInvoker })

	var lastProcessed, lastTotal int
	summary, err := runIQCheckTask(context.Background(), iqCheckTaskPayload{Manual: true}, func(processed, total int) {
		lastProcessed = processed
		lastTotal = total
	})
	require.NoError(t, err)
	assert.Equal(t, []int{chVIPHigh.Id, chVIPLow.Id}, vipAttemptOrder)
	assert.Equal(t, 2, defaultAttempts)
	assert.Equal(t, 2, summary.Tested)
	assert.Equal(t, 2, summary.Succeeded)
	assert.Equal(t, 0, summary.Failed)
	assert.Equal(t, int64(1), summary.Cleaned)
	assert.Equal(t, 2, lastProcessed)
	assert.Equal(t, 2, lastTotal)

	list, err := model.ListIQCheckResults(model.IQCheckResultQuery{Hours: 48, IncludeFailed: false, Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.Equal(t, int64(2), list.Total)
}

func TestExecuteSingleIQCheckTargetStopsAfterMaxRetryRounds(t *testing.T) {
	db := setupIQCheckTestDB(t)
	prio := int64(10)
	ch := &model.Channel{
		Name:     "Always Failing",
		Type:     constant.ChannelTypeOpenAI,
		Key:      "sk-fail",
		Status:   common.ChannelStatusEnabled,
		Priority: &prio,
		Models:   "gpt-4o",
		Group:    "broken",
	}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     "broken",
		Model:     "gpt-4o",
		ChannelId: ch.Id,
		Enabled:   true,
		Priority:  &prio,
	}).Error)

	attempts := 0
	origInvoker := iqCheckInvokeChannel
	iqCheckInvokeChannel = func(_ context.Context, _ *model.Channel, _ int, _, _, _, _ string) (string, error) {
		attempts++
		return "", errors.New("persistent 502")
	}
	t.Cleanup(func() { iqCheckInvokeChannel = origInvoker })

	ok := executeSingleIQCheckTarget(context.Background(), "iqrun_fail", 1, "draw html", model.IQCheckTarget{
		Group: "broken",
		Model: "gpt-4o",
	})
	assert.False(t, ok)
	assert.Equal(t, iqCheckMaxRetryRounds, attempts)

	list, err := model.ListIQCheckResults(model.IQCheckResultQuery{Hours: 24, IncludeFailed: true, Page: 1, PageSize: 10})
	require.NoError(t, err)
	assert.Equal(t, int64(1), list.Total)
	assert.Equal(t, model.IQCheckStatusFailed, list.Items[0].Status)
}

func TestIQCheckHTTPHandlersPermissionsAndValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupIQCheckTestDB(t)

	chOpenAI := &model.Channel{
		Name:   "OpenAI Channel",
		Type:   constant.ChannelTypeOpenAI,
		Key:    "sk-secret-key",
		Status: common.ChannelStatusEnabled,
		Models: "gpt-4o",
		Group:  "vip",
	}
	chMidjourney := &model.Channel{
		Name:   "MJ Channel",
		Type:   constant.ChannelTypeMidjourney,
		Key:    "mj-key",
		Status: common.ChannelStatusEnabled,
		Models: "midjourney",
		Group:  "mj-only",
	}
	require.NoError(t, db.Create(chOpenAI).Error)
	require.NoError(t, db.Create(chMidjourney).Error)

	// 1. Reject invalid interval, missing group, empty channel group, and invalid reasoning effort.
	for _, tc := range []struct {
		name string
		body string
	}{
		{name: "interval too small", body: `{"enabled":false,"interval_minutes":5,"prompt":"hi","targets":[]}`},
		{name: "enabled without prompt", body: `{"enabled":true,"interval_minutes":60,"prompt":" ","targets":[{"group":"vip"}]}`},
		{name: "enabled without targets", body: `{"enabled":true,"interval_minutes":60,"prompt":"draw html","targets":[]}`},
		{name: "group without supported channels", body: `{"enabled":true,"interval_minutes":60,"prompt":"draw html","targets":[{"group":"mj-only"}]}`},
		{name: "missing group", body: `{"enabled":true,"interval_minutes":60,"prompt":"draw html","targets":[{"group":"nonexistent-group"}]}`},
		{name: "invalid reasoning effort", body: `{"enabled":true,"interval_minutes":60,"prompt":"draw html","targets":[{"group":"vip","reasoning_effort":"ultra"}]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPut, "/api/iq_check/config", bytes.NewBufferString(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")
			UpdateIQCheckConfig(c)
			assert.Equal(t, http.StatusBadRequest, w.Code)
		})
	}

	// 2. Valid config save succeeds.
	validBody := `{"enabled":true,"interval_minutes":120,"prompt":"Draw a sunset HTML","targets":[{"group":"vip","model":"gpt-4o","reasoning_effort":"high"}]}`
	wSave := httptest.NewRecorder()
	cSave, _ := gin.CreateTestContext(wSave)
	cSave.Request = httptest.NewRequest(http.MethodPut, "/api/iq_check/config", bytes.NewBufferString(validBody))
	cSave.Request.Header.Set("Content-Type", "application/json")
	UpdateIQCheckConfig(cSave)
	require.Equal(t, http.StatusOK, wSave.Code)

	// 3. Seed succeeded + failed results and verify non-admin cannot inspect failures or error_message, and never receives channel info.
	now := common.GetTimestamp()
	okResult := &model.IQCheckResult{
		RunID:           "iqrun_1",
		GroupName:       "vip",
		ChannelID:       chOpenAI.Id,
		ChannelName:     chOpenAI.Name,
		Model:           "gpt-4o",
		ReasoningEffort: "high",
		Prompt:          "Draw a sunset HTML",
		Status:          model.IQCheckStatusSucceeded,
		HTMLContent:     "<!DOCTYPE html><html><body>sunset</body></html>",
		DurationMs:      1200,
		CreatedAt:       now - 10,
	}
	failResult := &model.IQCheckResult{
		RunID:        "iqrun_1",
		GroupName:    "vip",
		ChannelID:    chOpenAI.Id,
		ChannelName:  chOpenAI.Name,
		Model:        "gpt-4o",
		Prompt:       "Draw a sunset HTML",
		Status:       model.IQCheckStatusFailed,
		HTMLContent:  "",
		ErrorMessage: "internal upstream error detail",
		DurationMs:   500,
		CreatedAt:    now - 5,
	}
	require.NoError(t, model.CreateIQCheckResult(okResult))
	require.NoError(t, model.CreateIQCheckResult(failResult))

	wUser := httptest.NewRecorder()
	cUser, _ := gin.CreateTestContext(wUser)
	cUser.Set("role", common.RoleCommonUser)
	cUser.Request = httptest.NewRequest(http.MethodGet, "/api/iq_check/results?include_failed=true", nil)
	GetIQCheckResults(cUser)
	require.Equal(t, http.StatusOK, wUser.Code)
	assert.NotContains(t, wUser.Body.String(), "OpenAI Channel")
	var userResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []iqCheckResultItemView `json:"items"`
			Total int64                   `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(wUser.Body.Bytes(), &userResp))
	require.True(t, userResp.Success)
	assert.Equal(t, int64(1), userResp.Data.Total)
	require.Len(t, userResp.Data.Items, 1)
	assert.Equal(t, okResult.ID, userResp.Data.Items[0].ID)
	assert.Equal(t, "vip", userResp.Data.Items[0].GroupName)
	assert.Empty(t, userResp.Data.Items[0].ErrorMessage)

	wAdmin := httptest.NewRecorder()
	cAdmin, _ := gin.CreateTestContext(wAdmin)
	cAdmin.Set("role", common.RoleAdminUser)
	cAdmin.Request = httptest.NewRequest(http.MethodGet, "/api/iq_check/results?include_failed=true", nil)
	GetIQCheckResults(cAdmin)
	require.Equal(t, http.StatusOK, wAdmin.Code)
	var adminResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []iqCheckResultItemView `json:"items"`
			Total int64                   `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(wAdmin.Body.Bytes(), &adminResp))
	assert.Equal(t, int64(2), adminResp.Data.Total)
	assert.Equal(t, "internal upstream error detail", adminResp.Data.Items[0].ErrorMessage)

	// 4. TriggerIQCheckRun enqueues once, then rejects concurrent manual trigger with 409 Conflict.
	wRun1 := httptest.NewRecorder()
	cRun1, _ := gin.CreateTestContext(wRun1)
	cRun1.Request = httptest.NewRequest(http.MethodPost, "/api/iq_check/run", nil)
	TriggerIQCheckRun(cRun1)
	require.Equal(t, http.StatusOK, wRun1.Code)

	wRun2 := httptest.NewRecorder()
	cRun2, _ := gin.CreateTestContext(wRun2)
	cRun2.Request = httptest.NewRequest(http.MethodPost, "/api/iq_check/run", nil)
	TriggerIQCheckRun(cRun2)
	assert.Equal(t, http.StatusConflict, wRun2.Code)

	// 5. DeleteIQCheckResult removes the record and returns 404 on second delete.
	wDel1 := httptest.NewRecorder()
	cDel1, _ := gin.CreateTestContext(wDel1)
	cDel1.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", failResult.ID)}}
	cDel1.Request = httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/iq_check/results/%d", failResult.ID), nil)
	DeleteIQCheckResult(cDel1)
	require.Equal(t, http.StatusOK, wDel1.Code)

	wDel2 := httptest.NewRecorder()
	cDel2, _ := gin.CreateTestContext(wDel2)
	cDel2.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", failResult.ID)}}
	cDel2.Request = httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/iq_check/results/%d", failResult.ID), nil)
	DeleteIQCheckResult(cDel2)
	assert.Equal(t, http.StatusNotFound, wDel2.Code)
}

func TestInvokeChannelForIQCheckEndToEndMockUpstream(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupIQCheckTestDB(t)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/chat/completions", r.URL.Path)
		var sent struct {
			ReasoningEffort string `json:"reasoning_effort"`
		}
		require.NoError(t, common.DecodeJson(r.Body, &sent))
		assert.Equal(t, "xhigh", sent.ReasoningEffort)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"chatcmpl-1","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"Here you go:\n` + "```html\\n<!DOCTYPE html><html><body><h1>IQ Test</h1></body></html>\\n```" + `"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}`))
	}))
	defer upstream.Close()

	baseURL := upstream.URL
	channel := &model.Channel{
		Id:      101,
		Name:    "Mock OpenAI",
		Type:    constant.ChannelTypeOpenAI,
		Key:     "sk-mock-key",
		BaseURL: &baseURL,
		Status:  common.ChannelStatusEnabled,
		Models:  "gpt-4o",
		Group:   "vip",
	}

	htmlDoc, err := invokeChannelForIQCheck(context.Background(), channel, 1, "vip", "gpt-4o", "xhigh", "Draw an HTML page")
	require.NoError(t, err)
	assert.Equal(t, "<!DOCTYPE html><html><body><h1>IQ Test</h1></body></html>", htmlDoc)
}
