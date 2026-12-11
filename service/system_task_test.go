package service

import (
	"context"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// withSystemTaskRegistry swaps the package registry for the given handlers for
// the duration of a test and restores the original registry afterward.
func withSystemTaskRegistry(t *testing.T, handlers ...SystemTaskHandler) {
	t.Helper()
	systemTaskHandlersMu.Lock()
	saved := systemTaskHandlers
	systemTaskHandlers = map[string]SystemTaskHandler{}
	for _, h := range handlers {
		systemTaskHandlers[h.Type()] = h
	}
	systemTaskHandlersMu.Unlock()
	t.Cleanup(func() {
		systemTaskHandlersMu.Lock()
		systemTaskHandlers = saved
		systemTaskHandlersMu.Unlock()
	})
}

type stubScheduledHandler struct {
	taskType string
	enabled  bool
	interval time.Duration
	onRun    func(ctx context.Context, task *model.SystemTask, runnerID string)
}

type stubSystemTaskRunResult struct {
	taskID   string
	taskType string
	err      error
}

func (h *stubScheduledHandler) Type() string { return h.taskType }

func (h *stubScheduledHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	if h.onRun != nil {
		h.onRun(ctx, task, runnerID)
	}
}

func (h *stubScheduledHandler) Enabled() bool           { return h.enabled }
func (h *stubScheduledHandler) Interval() time.Duration { return h.interval }
func (h *stubScheduledHandler) NewPayload() any         { return nil }

func countSystemTasks(t *testing.T, taskType string) int64 {
	t.Helper()
	var count int64
	require.NoError(t, model.DB.Model(&model.SystemTask{}).Where("type = ?", taskType).Count(&count).Error)
	return count
}

func TestSystemTaskSchedulerCreatesWhenDueAndDedups(t *testing.T) {
	truncate(t)

	handler := &stubScheduledHandler{taskType: "test_scheduled", enabled: true, interval: time.Minute}
	withSystemTaskRegistry(t, handler)

	runSystemTaskScheduler()
	require.Equal(t, int64(1), countSystemTasks(t, handler.taskType))

	// An active (pending) row already exists, so a second pass must not create
	// another row.
	runSystemTaskScheduler()
	require.Equal(t, int64(1), countSystemTasks(t, handler.taskType))

	// Finish the run; with a fresh updated_at the next run is not due yet.
	latest, err := model.GetLatestSystemTask(handler.taskType)
	require.NoError(t, err)
	require.NotNil(t, latest)
	_, claimed, err := model.ClaimSystemTask(latest.ID, handler.taskType, "runner-a", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)
	require.NoError(t, model.FinishSystemTask(latest.TaskID, "runner-a", model.SystemTaskStatusSucceeded, nil, ""))

	runSystemTaskScheduler()
	require.Equal(t, int64(1), countSystemTasks(t, handler.taskType))

	// Backdate the finished row beyond the interval -> the job becomes due again.
	require.NoError(t, model.DB.Model(&model.SystemTask{}).
		Where("task_id = ?", latest.TaskID).
		Update("updated_at", common.GetTimestamp()-120).Error)

	runSystemTaskScheduler()
	require.Equal(t, int64(2), countSystemTasks(t, handler.taskType))
}

func TestSystemTaskSchedulerSkipsDisabled(t *testing.T) {
	truncate(t)

	handler := &stubScheduledHandler{taskType: "test_disabled", enabled: false, interval: time.Minute}
	withSystemTaskRegistry(t, handler)

	runSystemTaskScheduler()
	assert.Equal(t, int64(0), countSystemTasks(t, handler.taskType))
}

func TestSystemTaskClaimPassDispatchesByType(t *testing.T) {
	truncate(t)

	ran := make(chan stubSystemTaskRunResult, 1)
	handler := &stubScheduledHandler{
		taskType: "test_dispatch",
		enabled:  true,
		interval: time.Minute,
		onRun: func(_ context.Context, task *model.SystemTask, runnerID string) {
			ran <- stubSystemTaskRunResult{
				taskType: task.Type,
				err:      model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusSucceeded, nil, ""),
			}
		},
	}
	withSystemTaskRegistry(t, handler)

	_, err := model.CreateSystemTask(handler.taskType, nil, nil)
	require.NoError(t, err)

	runSystemTaskClaimPass("runner-dispatch")

	select {
	case got := <-ran:
		require.NoError(t, got.err)
		assert.Equal(t, handler.taskType, got.taskType)
	case <-time.After(2 * time.Second):
		t.Fatal("claimed task was not dispatched to its handler")
	}

	require.Eventually(t, func() bool {
		latest, err := model.GetLatestSystemTask(handler.taskType)
		return err == nil && latest != nil && latest.Status == model.SystemTaskStatusSucceeded
	}, 2*time.Second, 20*time.Millisecond)
}

func TestSystemTaskClaimPassDispatchesEarliestPendingByType(t *testing.T) {
	truncate(t)

	ran := make(chan stubSystemTaskRunResult, 2)
	handlerA := &stubScheduledHandler{
		taskType: "test_dispatch_a",
		enabled:  true,
		interval: time.Minute,
		onRun: func(_ context.Context, task *model.SystemTask, runnerID string) {
			ran <- stubSystemTaskRunResult{
				taskID: task.TaskID,
				err:    model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusSucceeded, nil, ""),
			}
		},
	}
	handlerB := &stubScheduledHandler{
		taskType: "test_dispatch_b",
		enabled:  true,
		interval: time.Minute,
		onRun: func(_ context.Context, task *model.SystemTask, runnerID string) {
			ran <- stubSystemTaskRunResult{
				taskID: task.TaskID,
				err:    model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusSucceeded, nil, ""),
			}
		},
	}
	withSystemTaskRegistry(t, handlerA, handlerB)

	firstA, err := model.CreateSystemTask(handlerA.taskType, nil, nil)
	require.NoError(t, err)
	secondTaskID, err := model.GenerateSystemTaskID()
	require.NoError(t, err)
	secondA := &model.SystemTask{
		TaskID: secondTaskID,
		Type:   handlerA.taskType,
		Status: model.SystemTaskStatusPending,
	}
	require.NoError(t, model.DB.Create(secondA).Error)
	firstB, err := model.CreateSystemTask(handlerB.taskType, nil, nil)
	require.NoError(t, err)

	runSystemTaskClaimPass("runner-dispatch")

	got := map[string]bool{}
	for range 2 {
		select {
		case result := <-ran:
			require.NoError(t, result.err)
			got[result.taskID] = true
		case <-time.After(2 * time.Second):
			t.Fatal("claimed tasks were not dispatched to their handlers")
		}
	}

	assert.True(t, got[firstA.TaskID])
	assert.True(t, got[firstB.TaskID])
	assert.False(t, got[secondA.TaskID])

	require.Eventually(t, func() bool {
		reloaded, err := model.GetSystemTaskByTaskID(secondA.TaskID)
		return err == nil && reloaded != nil && reloaded.Status == model.SystemTaskStatusPending
	}, 2*time.Second, 20*time.Millisecond)
}

func TestEnqueueSystemTaskReportsCreatedAndExistingActive(t *testing.T) {
	truncate(t)

	first, created, err := EnqueueSystemTask("test_enqueue", map[string]bool{"manual": true})
	require.NoError(t, err)
	require.True(t, created)
	require.NotNil(t, first)

	existing, created, err := EnqueueSystemTask("test_enqueue", nil)
	require.NoError(t, err)
	require.False(t, created)
	require.NotNil(t, existing)
	assert.Equal(t, first.TaskID, existing.TaskID)

	_, claimed, err := model.ClaimSystemTask(first.ID, first.Type, "runner-a", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)
	require.NoError(t, model.FinishSystemTask(first.TaskID, "runner-a", model.SystemTaskStatusSucceeded, nil, ""))

	second, created, err := EnqueueSystemTask("test_enqueue", nil)
	require.NoError(t, err)
	require.True(t, created)
	require.NotNil(t, second)
	assert.NotEqual(t, first.TaskID, second.TaskID)
}

func TestLogCleanupScheduledHandlerLifecycle(t *testing.T) {
	truncate(t)

	logCfg := operation_setting.GetLogSetting()
	savedAutoClean := logCfg.AutoCleanEnabled
	savedRetention := logCfg.RetentionDays
	savedBatchInterval := logCleanupBatchInterval
	savedStateInterval := logCleanupStateWriteInterval
	t.Cleanup(func() {
		logCfg.AutoCleanEnabled = savedAutoClean
		logCfg.RetentionDays = savedRetention
		logCleanupBatchInterval = savedBatchInterval
		logCleanupStateWriteInterval = savedStateInterval
	})

	logCleanupBatchInterval = 0
	logCleanupStateWriteInterval = 0
	withSystemTaskRegistry(t, logCleanupHandler{})

	logCfg.AutoCleanEnabled = false
	logCfg.RetentionDays = 7
	runSystemTaskScheduler()
	assert.Equal(t, int64(0), countSystemTasks(t, model.SystemTaskTypeLogCleanup))

	now := common.GetTimestamp()
	const daySeconds = int64(24 * 60 * 60)
	require.NoError(t, model.LOG_DB.Create(&[]model.Log{
		{UserId: 1, CreatedAt: now - 10*daySeconds, Type: model.LogTypeConsume, Content: "old-10d"},
		{UserId: 1, CreatedAt: now - 8*daySeconds, Type: model.LogTypeConsume, Content: "old-8d"},
		{UserId: 1, CreatedAt: now - 7*daySeconds - 60, Type: model.LogTypeConsume, Content: "old-7d-1m"},
		{UserId: 1, CreatedAt: now - 6*daySeconds, Type: model.LogTypeConsume, Content: "keep-6d"},
		{UserId: 1, CreatedAt: now - 60, Type: model.LogTypeConsume, Content: "keep-recent"},
	}).Error)

	logCfg.AutoCleanEnabled = true
	runSystemTaskScheduler()
	require.Equal(t, int64(1), countSystemTasks(t, model.SystemTaskTypeLogCleanup))

	// A second scheduler pass must not enqueue a duplicate active task.
	runSystemTaskScheduler()
	require.Equal(t, int64(1), countSystemTasks(t, model.SystemTaskTypeLogCleanup))

	task, err := model.GetLatestSystemTask(model.SystemTaskTypeLogCleanup)
	require.NoError(t, err)
	require.NotNil(t, task)

	var payload LogCleanupPayload
	require.NoError(t, task.DecodePayload(&payload))
	expectedCutoff := now - 7*daySeconds
	assert.InDelta(t, expectedCutoff, payload.TargetTimestamp, 5)
	assert.Equal(t, logCleanupBatchSize, payload.BatchSize)

	// Shrink batch size to exercise multi-batch deletion cleanly.
	payload.BatchSize = 2
	payloadBytes, err := common.Marshal(payload)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.SystemTask{}).Where("id = ?", task.ID).Update("payload", string(payloadBytes)).Error)

	claimedTask, claimed, err := model.ClaimSystemTask(task.ID, model.SystemTaskTypeLogCleanup, "runner-cleanup", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)

	runLogCleanupTask(context.Background(), claimedTask, "runner-cleanup")

	finished, err := model.GetSystemTaskByTaskID(task.TaskID)
	require.NoError(t, err)
	require.NotNil(t, finished)
	assert.Equal(t, model.SystemTaskStatusSucceeded, finished.Status)

	var result LogCleanupResult
	require.NoError(t, common.UnmarshalJsonStr(finished.Result, &result))
	assert.Equal(t, int64(3), result.DeletedCount)

	var remaining []model.Log
	require.NoError(t, model.LOG_DB.Order("created_at ASC").Find(&remaining).Error)
	require.Len(t, remaining, 2)
	assert.Equal(t, []string{"keep-6d", "keep-recent"}, []string{remaining[0].Content, remaining[1].Content})
}

func TestLogCleanupStopsOnCanceledContext(t *testing.T) {
	truncate(t)

	now := common.GetTimestamp()
	require.NoError(t, model.LOG_DB.Create(&model.Log{
		UserId:    1,
		CreatedAt: now - 86400*10,
		Type:      model.LogTypeConsume,
		Content:   "old-row",
	}).Error)

	task, err := model.CreateSystemTask(model.SystemTaskTypeLogCleanup, LogCleanupPayload{
		TargetTimestamp: now - 86400*7,
		BatchSize:       1,
	}, LogCleanupState{})
	require.NoError(t, err)

	claimedTask, claimed, err := model.ClaimSystemTask(task.ID, model.SystemTaskTypeLogCleanup, "runner-cancel", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	runLogCleanupTask(ctx, claimedTask, "runner-cancel")

	// When canceled due to lease loss, cleanup must stop immediately without deleting rows.
	var remaining int64
	require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&remaining).Error)
	assert.Equal(t, int64(1), remaining)
}

func TestValidateLogRetentionDays(t *testing.T) {
	cases := []struct {
		value   string
		wantErr bool
	}{
		{value: "1", wantErr: false},
		{value: "7", wantErr: false},
		{value: "30", wantErr: false},
		{value: "0", wantErr: true},
		{value: "-7", wantErr: true},
		{value: "abc", wantErr: true},
		{value: "", wantErr: true},
	}
	for _, tc := range cases {
		err := operation_setting.ValidateLogRetentionDays(tc.value)
		if tc.wantErr {
			assert.Error(t, err, "value=%q", tc.value)
		} else {
			assert.NoError(t, err, "value=%q", tc.value)
		}
	}
}
