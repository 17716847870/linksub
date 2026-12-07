package plugins_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	builtinplugins "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/relay/channel"
	taskplugin "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newOpenAIVideoPlugin(t *testing.T) *jsplugin.LoadedPlugin {
	t.Helper()
	source, err := builtinplugins.Source("openai-video")
	require.NoError(t, err)
	plugin, err := jsplugin.NewRegistry().RegisterFactory(source, jsplugin.Options{Key: "openai-video"})
	require.NoError(t, err)
	return plugin
}

func callOpenAIVideo(t *testing.T, plugin *jsplugin.LoadedPlugin, path []string, args ...any) (map[string]any, error) {
	t.Helper()
	var value any
	var err error
	if len(path) == 1 {
		value, err = plugin.Engine.Call(t.Context(), path[0], args...)
	} else {
		value, err = plugin.Engine.CallPath(t.Context(), path[0], path[1:], args...)
	}
	if err != nil || value == nil {
		return nil, err
	}
	encoded, marshalErr := common.Marshal(value)
	require.NoError(t, marshalErr)
	var object map[string]any
	require.NoError(t, common.Unmarshal(encoded, &object))
	return object, nil
}

func TestOpenAIVideoResponsesProtocol(t *testing.T) {
	testVideoResponsesProtocol(t, videoResponsesTestCase{
		pluginKey: "openai-video",
		model:     "muse-video",
		requestBody: map[string]any{
			"model":   "muse-video",
			"input":   "waves at sunset",
			"seconds": 5,
			"size":    "720x1280",
		},
		wantAction: "text_to_video",
		wantRequest: map[string]any{
			"model":        "muse-video",
			"prompt":       "waves at sunset",
			"duration":     float64(5),
			"aspect_ratio": "9:16",
		},
		wantUsageKeys:  []string{"seconds", "video_count"},
		wantVendorName: "openai-video",
	})
}

func TestOpenAIVideoLifecycleAndContracts(t *testing.T) {
	plugin := newOpenAIVideoPlugin(t)
	schema, _ := plugin.Meta.UsageForModel("muse-video")
	require.NoError(t, billing_setting.SmokeTestTaskExpr(`tier("base", u("video_count") * 0.1)`, schema))
	require.NoError(t, billing_setting.SmokeTestTaskExpr(`tier("base", u("seconds") * 0.02)`, schema))
	require.NoError(t, billing_setting.SmokeTestTaskExpr(`tier("base", u("seconds") * 0.02 + u("video_count") * 0.05)`, schema))

	t.Run("decodes JSON and multipart video submissions for declared and custom models", func(t *testing.T) {
		jsonIntent, err := callOpenAIVideo(t, plugin, []string{"protocols", "openai_video", "decodeRequest"}, map[string]any{
			"model": "custom-video-x",
			"body": map[string]any{"kind": "json", "value": map[string]any{
				"model":        "custom-video-x",
				"prompt":       "a serene ocean wave",
				"duration":     5,
				"aspect_ratio": "9:16",
				"ignored_key":  "dropped",
			}},
		})
		require.NoError(t, err)
		assert.Equal(t, "submit", jsonIntent["kind"])
		assert.Equal(t, "custom-video-x", jsonIntent["model"])
		assert.Equal(t, "text_to_video", jsonIntent["action"])
		assert.Equal(t, map[string]any{
			"model":        "custom-video-x",
			"prompt":       "a serene ocean wave",
			"duration":     float64(5),
			"aspect_ratio": "9:16",
		}, jsonIntent["requestBody"])

		multipartIntent, err := callOpenAIVideo(t, plugin, []string{"protocols", "openai_video", "decodeRequest"}, map[string]any{
			"model": "muse-video",
			"body": map[string]any{
				"kind": "multipart",
				"fields": map[string]any{
					"model":   []any{"muse-video"},
					"prompt":  []any{"animate this frame"},
					"seconds": []any{"6"},
					"size":    []any{"1280x720"},
				},
				"files": []any{
					map[string]any{"ref": "request_file:input_reference", "field": "input_reference", "filename": "frame.png", "mimeType": "image/png", "size": 128},
				},
			},
		})
		require.NoError(t, err)
		assert.Equal(t, "image_to_video", multipartIntent["action"])

		descriptor, err := callOpenAIVideo(t, plugin, []string{"buildSubmitRequest"}, map[string]any{
			"baseUrl":       "https://upstream.example/",
			"apiKey":        "sk-test",
			"model":         "muse-video",
			"upstreamModel": "muse-video",
			"action":        multipartIntent["action"],
			"requestBody":   multipartIntent["requestBody"],
		})
		require.NoError(t, err)
		assert.Equal(t, "https://upstream.example/v1/videos", descriptor["url"])
		assert.Equal(t, "POST", descriptor["method"])
		assert.Nil(t, descriptor["bodyType"])
		assert.Equal(t, map[string]any{
			"model":        "muse-video",
			"prompt":       "animate this frame",
			"duration":     float64(6),
			"aspect_ratio": "16:9",
			"image":        map[string]any{"__fileRef": "request_file:input_reference", "encoding": "dataUrl"},
		}, descriptor["body"])
	})

	t.Run("rejects invalid and out-of-bounds billing inputs", func(t *testing.T) {
		cases := []struct {
			name    string
			body    map[string]any
			wantErr string
		}{
			{"missing prompt", map[string]any{"model": "muse-video"}, "prompt is required"},
			{"duration below min", map[string]any{"model": "muse-video", "prompt": "x", "duration": 0}, "duration must be an integer between 1 and 60"},
			{"duration above max", map[string]any{"model": "muse-video", "prompt": "x", "duration": 61}, "duration must be an integer between 1 and 60"},
			{"fractional duration", map[string]any{"model": "muse-video", "prompt": "x", "seconds": 5.5}, "seconds must be an integer between 1 and 60"},
			{"invalid aspect ratio", map[string]any{"model": "muse-video", "prompt": "x", "aspect_ratio": "99:1"}, "aspect_ratio must be one of"},
			{"invalid size", map[string]any{"model": "muse-video", "prompt": "x", "size": "huge"}, "size must be WIDTHxHEIGHT"},
			{"invalid resolution", map[string]any{"model": "muse-video", "prompt": "x", "resolution": "8k"}, "resolution must be one of"},
			{"batch n rejected", map[string]any{"model": "muse-video", "prompt": "x", "n": 2}, "n must be an integer between 1 and 1"},
			{"file_id rejected", map[string]any{"model": "muse-video", "prompt": "x", "image": map[string]any{"file_id": "file-1"}}, "file_id is not supported"},
			{"reference video rejected", map[string]any{"model": "muse-video", "prompt": "x", "video_url": "data:video/mp4;base64,AAAA"}, "reference video is not supported"},
			{"reference audio rejected", map[string]any{"model": "muse-video", "prompt": "x", "audio_url": "data:audio/mp3;base64,AAAA"}, "reference audio is not supported"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				_, err := callOpenAIVideo(t, plugin, []string{"protocols", "openai_video", "decodeRequest"}, map[string]any{
					"model": "muse-video",
					"body":  map[string]any{"kind": "json", "value": tc.body},
				})
				require.ErrorContains(t, err, tc.wantErr)
			})
		}
	})

	t.Run("extracts usage facts for expressions and returns null for legacy per-call ratios", func(t *testing.T) {
		facts, err := callOpenAIVideo(t, plugin, []string{"extractUsage"}, map[string]any{
			"model":         "muse-video",
			"upstreamModel": "muse-video",
			"requestBody":   map[string]any{"model": "muse-video", "prompt": "sunset"},
		})
		require.NoError(t, err)
		assert.Equal(t, map[string]any{"seconds": float64(6), "video_count": float64(1)}, facts)

		legacy, err := callOpenAIVideo(t, plugin, []string{"extractUsage"}, map[string]any{
			"model":         "muse-video",
			"upstreamModel": "muse-video",
			"usagePurpose":  "billing_ratios",
			"requestBody":   map[string]any{"model": "muse-video", "prompt": "sunset", "duration": 10},
		})
		require.NoError(t, err)
		assert.Nil(t, legacy)

		completed, err := callOpenAIVideo(t, plugin, []string{"extractUsageOnComplete"},
			map[string]any{"model": "muse-video"},
			map[string]any{"status": "SUCCESS"},
			map[string]any{"status": "completed", "video": map[string]any{"url": "/v1/videos/video-task_1/content", "duration": 5}},
		)
		require.NoError(t, err)
		assert.Equal(t, map[string]any{"seconds": float64(5)}, completed)
	})

	t.Run("parses submit response and polling statuses", func(t *testing.T) {
		submitted, err := callOpenAIVideo(t, plugin, []string{"parseSubmitResponse"}, map[string]any{}, map[string]any{
			"statusCode": 200,
			"body":       map[string]any{"id": "video-task_123", "progress": 10, "status": "queued"},
		})
		require.NoError(t, err)
		assert.Equal(t, "video-task_123", submitted["taskId"])

		for _, tc := range []struct {
			body         map[string]any
			wantStatus   string
			wantProgress any
			wantReason   string
		}{
			{map[string]any{"id": "video-task_123", "progress": 10, "status": "queued"}, "QUEUED", "10%", ""},
			{map[string]any{"id": "video-task_123", "progress": 40, "status": "processing"}, "IN_PROGRESS", "40%", ""},
			{map[string]any{"id": "video-task_123", "progress": 100, "status": "completed", "video": map[string]any{"url": "/v1/videos/video-task_123/content"}}, "SUCCESS", "100%", ""},
			{map[string]any{"id": "video-task_123", "status": "failed", "error": map[string]any{"message": "content blocked"}}, "FAILURE", nil, "content blocked"},
			{map[string]any{"id": "video-task_123", "status": "mystery"}, "UNKNOWN", nil, "unrecognized status: mystery"},
		} {
			parsed, err := callOpenAIVideo(t, plugin, []string{"parseTaskResult"}, map[string]any{}, tc.body, map[string]any{"status": 200})
			require.NoError(t, err)
			assert.Equal(t, tc.wantStatus, parsed["status"])
			assert.Equal(t, tc.wantProgress, parsed["progress"])
			if tc.wantReason != "" {
				assert.Equal(t, tc.wantReason, parsed["reason"])
			}
		}
	})

	t.Run("builds content requests with GET method and safe auth boundaries", func(t *testing.T) {
		relative, err := callOpenAIVideo(t, plugin, []string{"buildContentRequest"}, map[string]any{
			"baseUrl":        "https://upstream.example/",
			"apiKey":         "sk-secret",
			"artifactKey":    "video",
			"upstreamTaskId": "video-task_123",
			"data":           map[string]any{"video": map[string]any{"url": "/v1/videos/video-task_123/content"}},
			"clientRequest":  map[string]any{"method": "HEAD", "headers": map[string]any{}},
		})
		require.NoError(t, err)
		assert.Equal(t, "https://upstream.example/v1/videos/video-task_123/content", relative["url"])
		assert.Equal(t, "GET", relative["method"])
		assert.Equal(t, map[string]any{"Authorization": "Bearer sk-secret"}, relative["headers"])

		external, err := callOpenAIVideo(t, plugin, []string{"buildContentRequest"}, map[string]any{
			"baseUrl":        "https://upstream.example",
			"apiKey":         "sk-secret",
			"artifactKey":    "video",
			"upstreamTaskId": "video-task_123",
			"data":           map[string]any{"video": map[string]any{"url": "https://cdn.other.example/video.mp4"}},
			"clientRequest":  map[string]any{"method": "GET", "headers": map[string]any{}},
		})
		require.NoError(t, err)
		assert.Equal(t, "https://cdn.other.example/video.mp4", external["url"])
		assert.Equal(t, "GET", external["method"])
		assert.Equal(t, true, external["credentialless"])
		assert.Nil(t, external["headers"])
	})

	t.Run("rewrites rendered video url to public gateway task id", func(t *testing.T) {
		rendered, err := callOpenAIVideo(t, plugin, []string{"protocols", "openai_video", "render"}, map[string]any{}, map[string]any{
			"task_id": "task_public_99",
			"status":  "SUCCESS",
			"data": map[string]any{
				"id":       "video-task_private_secret",
				"progress": 100,
				"status":   "completed",
				"video":    map[string]any{"url": "/v1/videos/video-task_private_secret/content"},
			},
		})
		require.NoError(t, err)
		assert.Equal(t, map[string]any{"url": "/v1/videos/task_public_99/content"}, rendered["video"])
	})

	t.Run("executes full submit, poll, and content flow through Go TaskAdaptor", func(t *testing.T) {
		var receivedSubmit map[string]any
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer sk-upstream" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			switch {
			case r.Method == http.MethodPost && r.URL.Path == "/v1/videos":
				require.Equal(t, "application/json", r.Header.Get("Content-Type"))
				raw, readErr := io.ReadAll(r.Body)
				require.NoError(t, readErr)
				require.NoError(t, common.Unmarshal(raw, &receivedSubmit))
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"id":"video-task_e2e","progress":10,"status":"queued"}`))
			case r.Method == http.MethodGet && r.URL.Path == "/v1/videos/video-task_e2e":
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"id":"video-task_e2e","progress":100,"status":"completed","video":{"url":"/v1/videos/video-task_e2e/content"}}`))
			case r.Method == http.MethodGet && r.URL.Path == "/v1/videos/video-task_e2e/content":
				w.Header().Set("Content-Type", "video/mp4")
				_, _ = w.Write([]byte("mp4-bytes"))
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		defer upstream.Close()

		info := &relaycommon.RelayInfo{
			ChannelMeta:     &relaycommon.ChannelMeta{ChannelBaseUrl: upstream.URL, ApiKey: "sk-upstream", UpstreamModelName: "custom-video-x"},
			OriginModelName: "custom-video-x",
			TaskRelayInfo:   &relaycommon.TaskRelayInfo{PublicTaskID: "task_pub_e2e"},
		}
		adaptor := taskplugin.New(plugin)
		adaptor.Init(info)

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", bytes.NewBufferString(`{"model":"custom-video-x","prompt":"waves","duration":5,"aspect_ratio":"9:16"}`))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("task_request", map[string]any{"model": "custom-video-x", "prompt": "waves", "duration": 5, "aspect_ratio": "9:16"})

		require.Nil(t, adaptor.ValidateRequestAndSetAction(c, info))
		body, err := adaptor.BuildRequestBody(c, info)
		require.NoError(t, err)
		resp, err := adaptor.DoRequest(c, info, body)
		require.NoError(t, err)
		defer resp.Body.Close()

		parsed, taskErr := adaptor.ParseResponse(c, resp, info)
		require.Nil(t, taskErr)
		assert.Equal(t, "video-task_e2e", parsed.UpstreamTaskID)
		assert.Equal(t, map[string]any{"model": "custom-video-x", "prompt": "waves", "duration": float64(5), "aspect_ratio": "9:16"}, receivedSubmit)

		taskRow := &model.Task{
			TaskID:      "task_pub_e2e",
			Status:      model.TaskStatusSubmitted,
			Properties:  model.Properties{OriginModelName: "custom-video-x", UpstreamModelName: "custom-video-x"},
			PrivateData: model.TaskPrivateData{UpstreamTaskID: parsed.UpstreamTaskID},
		}
		pollResp, err := adaptor.FetchTask(upstream.URL, "sk-upstream", taskRow, "")
		require.NoError(t, err)
		defer pollResp.Body.Close()
		pollBody, err := io.ReadAll(pollResp.Body)
		require.NoError(t, err)

		result, err := adaptor.ParseTaskResult(taskRow, pollResp, pollBody)
		require.NoError(t, err)
		assert.Equal(t, string(model.TaskStatusSuccess), result.Status)
		assert.Equal(t, "100%", result.Progress)

		taskRow.Status = model.TaskStatusSuccess
		taskRow.Data = json.RawMessage(pollBody)
		artifacts, err := adaptor.ListArtifacts(taskRow)
		require.NoError(t, err)
		require.Len(t, artifacts, 1)
		assert.Equal(t, "video", artifacts[0].Key)

		contentReq, err := adaptor.BuildContentRequest(t.Context(), taskRow, "video", channel.TaskArtifactClientRequest{Method: http.MethodHead})
		require.NoError(t, err)
		assert.Equal(t, upstream.URL+"/v1/videos/video-task_e2e/content", contentReq.URL)
		assert.Equal(t, http.MethodGet, contentReq.Method)
		assert.Equal(t, "Bearer sk-upstream", contentReq.Headers["Authorization"])
	})
}
