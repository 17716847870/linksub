const ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"];
const RESOLUTIONS = ["480p", "720p", "1080p"];
const DEFAULT_ASPECT_RATIO = "16:9";
const DEFAULT_DURATION = 6;
const MIN_DURATION = 1;
const MAX_DURATION = 60;
const MAX_REFERENCE_IMAGES = 9;

export const meta = {
  apiVersion: 1,
  key: "muse",
  name: "Muse Video",
  icon: "Meta.Color",
  description: {
    en: "Meta Muse video generation (text-to-video and image-to-video)",
    zh: "Meta Muse 视频生成（文生视频、图生视频）",
  },
  version: "1.0.0",
  author: { name: "QuantumNous" },
  models: ["muse-video"],
  fetchMode: "per_task",
  // A New API gateway serves /v1/videos as a host protocol, so no URL changes.
  upstreams: ["vendor", "new_api"],
  usageSchema: {
    // Requested video duration in seconds. Default is 6 seconds.
    seconds: {
      type: "number",
      unit: "second",
      description: { en: "Video generation unit price", zh: "视频生成单价" },
    },
    // Number of generated videos per request.
    video_count: {
      type: "number",
      unit: "count",
      unitLabel: { en: "video", zh: "个", "zh-TW": "個" },
      description: { en: "Video generation unit price", zh: "视频生成单价" },
    },
    // Requested output video aspect ratio.
    aspect_ratio: {
      enum: ASPECT_RATIOS,
      enumLabels: {
        "16:9": { en: "16:9", zh: "16:9" },
        "9:16": { en: "9:16", zh: "9:16" },
        "1:1": { en: "1:1", zh: "1:1" },
        "4:3": { en: "4:3", zh: "4:3" },
        "3:4": { en: "3:4", zh: "3:4" },
        "3:2": { en: "3:2", zh: "3:2" },
        "2:3": { en: "2:3", zh: "2:3" },
      },
      description: { en: "Output video aspect ratio", zh: "输出视频宽高比" },
    },
  },
  usageExamples: [
    { label: "6s · 16:9", facts: { seconds: 6, video_count: 1, aspect_ratio: "16:9" } },
    { label: "5s · 9:16", facts: { seconds: 5, video_count: 1, aspect_ratio: "9:16" } },
    { label: "10s · 16:9", facts: { seconds: 10, video_count: 1, aspect_ratio: "16:9" } },
  ],
  protocols: [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"],
};

function trimmed(value) {
  return String(value || "").trim();
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function baseRoot(ctx) {
  return trimmed(ctx && ctx.baseUrl).replace(/\/+$/, "");
}

function urlOrigin(value) {
  const match = /^(https?):\/\/([^/?#]+)/i.exec(trimmed(value));
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const authority = match[2];
  if (authority.includes("@")) return null;
  let host = authority.toLowerCase();
  if (scheme === "http" && host.endsWith(":80")) host = host.slice(0, -3);
  if (scheme === "https" && host.endsWith(":443")) host = host.slice(0, -4);
  return scheme + "://" + host;
}

function integerField(value, name, minimum, maximum) {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < minimum || number > maximum)
    throw new Error(name + " must be an integer between " + minimum + " and " + maximum);
  return number;
}

function sizeOptions(size) {
  const text = trimmed(size).toLowerCase();
  if (RESOLUTIONS.includes(text)) return { resolution: text };
  const parts = text.replace("*", "x").split("x");
  const width = Number(parts[0]);
  const height = Number(parts[1]);
  if (parts.length !== 2 || !(width > 0) || !(height > 0)) throw new Error("size must be WIDTHxHEIGHT or one of " + RESOLUTIONS.join(", "));
  let aspectRatio = ASPECT_RATIOS[0];
  let nearest = Infinity;
  for (const ratio of ASPECT_RATIOS) {
    const sides = ratio.split(":").map(Number);
    const distance = Math.abs(Math.log(width / height) - Math.log(sides[0] / sides[1]));
    if (distance < nearest) {
      nearest = distance;
      aspectRatio = ratio;
    }
  }
  return { aspect_ratio: aspectRatio };
}

function mediaInput(value, name) {
  const object = plainObject(value);
  if (object) {
    if (object.__fileRef) return object;
    if (object.file_id !== undefined) throw new Error(name + " must be a URL; file_id is not supported");
    const url = object.url !== undefined ? object.url : object.image_url;
    if (plainObject(url) && url.__fileRef) return url;
    if (typeof url === "string" && url.trim()) return url.trim();
    throw new Error(name + " must be a URL");
  }
  if (typeof value === "string" && value.trim()) return value.trim();
  throw new Error(name + " must be a URL");
}

function mediaList(value, name) {
  if (!Array.isArray(value)) throw new Error(name + " must be an array");
  if (value.length > MAX_REFERENCE_IMAGES) throw new Error(name + " supports at most " + MAX_REFERENCE_IMAGES + " images");
  return value.map(function (item, index) {
    return mediaInput(item, name + "[" + index + "]");
  });
}

// Normalizes and validates all request shapes (OpenAI Video JSON/multipart,
// OpenAI Responses, and legacy task requests) into a whitelisted JSON payload.
function videoRequest(req) {
  const raw = plainObject(req) || {};
  if (raw.metadata !== undefined && raw.metadata !== null && !plainObject(raw.metadata)) throw new Error("metadata must be an object");
  const source = Object.assign({}, plainObject(raw.metadata) || {});
  for (const key of Object.keys(raw)) {
    if (key === "metadata") continue;
    if (raw[key] !== undefined && raw[key] !== null && raw[key] !== "") source[key] = raw[key];
  }
  if (source.n !== undefined && integerField(source.n, "n", 1, 1) !== 1) throw new Error("n must be 1");
  if (source.prompt !== undefined && source.prompt !== null && typeof source.prompt !== "string") throw new Error("prompt must be a string");
  const prompt = trimmed(source.prompt);
  if (!prompt) throw new Error("prompt is required");

  const body = { prompt: prompt };
  let duration = DEFAULT_DURATION;
  const hasDuration = source.duration !== undefined && source.duration !== null && source.duration !== "";
  const hasSeconds = source.seconds !== undefined && source.seconds !== null && source.seconds !== "";
  if (hasSeconds) duration = integerField(source.seconds, "seconds", MIN_DURATION, MAX_DURATION);
  if (hasDuration) duration = integerField(source.duration, "duration", MIN_DURATION, MAX_DURATION);
  if (hasDuration || hasSeconds) body.duration = duration;

  const fromSize = source.size !== undefined && source.size !== null && source.size !== "" ? sizeOptions(source.size) : {};
  let aspectRatio = DEFAULT_ASPECT_RATIO;
  if (source.aspect_ratio !== undefined && source.aspect_ratio !== null && source.aspect_ratio !== "") {
    const ratio = trimmed(source.aspect_ratio);
    if (!ASPECT_RATIOS.includes(ratio)) throw new Error("aspect_ratio must be one of " + ASPECT_RATIOS.join(", "));
    aspectRatio = ratio;
    body.aspect_ratio = ratio;
  } else if (fromSize.aspect_ratio) {
    aspectRatio = fromSize.aspect_ratio;
    body.aspect_ratio = fromSize.aspect_ratio;
  }

  const rawResolution = source.resolution !== undefined && source.resolution !== null && source.resolution !== "" ? source.resolution : fromSize.resolution;
  if (rawResolution !== undefined && rawResolution !== null && rawResolution !== "") {
    const resolution = trimmed(rawResolution).toLowerCase();
    if (!RESOLUTIONS.includes(resolution)) throw new Error("resolution must be one of " + RESOLUTIONS.join(", "));
    body.resolution = resolution;
  }

  let hasImage = false;
  if (source.image_urls !== undefined && source.image_urls !== null) {
    const urls = mediaList(source.image_urls, "image_urls");
    if (urls.length) {
      body.image_urls = urls;
      hasImage = true;
    }
  } else if (source.reference_images !== undefined && source.reference_images !== null) {
    const refs = mediaList(source.reference_images, "reference_images");
    if (refs.length) {
      body.reference_images = refs;
      hasImage = true;
    }
  } else if (source.image !== undefined && source.image !== null) {
    body.image = mediaInput(source.image, "image");
    hasImage = true;
  } else if (source.input_reference !== undefined && source.input_reference !== null) {
    body.input_reference = mediaInput(source.input_reference, "input_reference");
    hasImage = true;
  } else if (source.images !== undefined && source.images !== null) {
    const images = mediaList(source.images, "images");
    if (images.length === 1) {
      body.input_reference = images[0];
      hasImage = true;
    } else if (images.length > 1) {
      body.image_urls = images;
      hasImage = true;
    }
  }

  return {
    action: hasImage ? "image_to_video" : "text_to_video",
    duration: duration,
    aspectRatio: aspectRatio,
    body: body,
  };
}

function responsesInput(req) {
  const texts = [];
  const images = [];
  const input = req.input;
  if (typeof input === "string") texts.push(input);
  else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string") {
        texts.push(item);
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
      for (const part of content) {
        if (typeof part === "string") {
          texts.push(part);
          continue;
        }
        if (!part || typeof part !== "object" || Array.isArray(part)) continue;
        if (["input_text", "text"].includes(part.type) && typeof part.text === "string") texts.push(part.text);
        if (["input_image", "image_url"].includes(part.type)) {
          let image = part.image_url;
          if (image && typeof image === "object") image = image.url;
          if (trimmed(image)) images.push(trimmed(image));
        }
      }
    }
  }
  return {
    prompt: texts
      .filter(function (text) {
        return trimmed(text);
      })
      .join("\n"),
    images: images,
  };
}

function responsesVideoText(ctx) {
  const artifact = ctx && ctx.artifacts && ctx.artifacts.video;
  const url = trimmed(artifact && artifact.url);
  if (!url) throw new Error("video artifact is unavailable");
  const escaped = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return '<video controls src="' + escaped + '"></video>';
}

function extractVideoURL(data) {
  const object = plainObject(data);
  if (!object) return "";
  const video = plainObject(object.video);
  if (video && typeof video.url === "string" && video.url.trim()) return video.url.trim();
  if (typeof object.video_url === "string" && object.video_url.trim()) return object.video_url.trim();
  if (typeof object.url === "string" && object.url.trim()) return object.url.trim();
  return "";
}

function failureReason(data) {
  const object = plainObject(data);
  if (!object) return "video generation failed";
  const error = plainObject(object.error);
  if (error && trimmed(error.message)) return trimmed(error.message);
  if (trimmed(object.fail_reason)) return trimmed(object.fail_reason);
  if (trimmed(object.message)) return trimmed(object.message);
  return "video generation failed";
}

export function buildSubmitRequest(ctx) {
  const request = videoRequest(ctx.requestBody || {});
  return {
    url: baseRoot(ctx) + "/v1/videos",
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + ctx.apiKey },
    body: Object.assign({ model: ctx.upstreamModel || ctx.model }, request.body),
    action: request.action,
  };
}

export function parseSubmitResponse(ctx, resp) {
  const body = plainObject(resp && resp.body);
  const taskId = trimmed(body && (body.id || body.task_id || body.request_id));
  if (!taskId) throw new Error("task_id is empty");
  return { taskId: taskId, taskData: body };
}

export function extractUsage(ctx) {
  // Legacy per-call fixed pricing charges once per video; tiered expressions
  // can bill by seconds, video_count, or aspect_ratio.
  if (ctx.usagePurpose === "billing_ratios") return null;
  const request = videoRequest(ctx.requestBody || {});
  return {
    seconds: request.duration,
    video_count: 1,
    aspect_ratio: request.aspectRatio,
  };
}

export function extractUsageOnComplete(_task, _taskResult, body) {
  const data = plainObject(body);
  if (!data) return null;
  const facts = {};
  const video = plainObject(data.video) || {};
  const seconds = Number(data.seconds || data.duration || video.duration || 0);
  if (Number.isFinite(seconds) && seconds > 0) facts.seconds = Math.min(seconds, MAX_DURATION);
  const ratio = trimmed(data.aspect_ratio || video.aspect_ratio);
  if (ASPECT_RATIOS.includes(ratio)) facts.aspect_ratio = ratio;
  return Object.keys(facts).length ? facts : null;
}

export function buildQueryRequest(ctx) {
  return {
    url: baseRoot(ctx) + "/v1/videos/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Accept: "application/json", Authorization: "Bearer " + ctx.apiKey },
  };
}

export function parseTaskResult(ctx, body, response) {
  const data = plainObject(body);
  if (!data && response && response.status === 202) return { status: "IN_PROGRESS" };
  const rawStatus = data && typeof data.status === "string" ? data.status.trim() : "";
  const statuses = {
    queued: "QUEUED",
    pending: "QUEUED",
    submitted: "QUEUED",
    processing: "IN_PROGRESS",
    in_progress: "IN_PROGRESS",
    running: "IN_PROGRESS",
    completed: "SUCCESS",
    succeeded: "SUCCESS",
    done: "SUCCESS",
    failed: "FAILURE",
    cancelled: "FAILURE",
    canceled: "FAILURE",
    expired: "FAILURE",
    error: "FAILURE",
  };
  const mapped = statuses[rawStatus.toLowerCase()];
  const result = { status: mapped || "UNKNOWN" };
  if (!mapped) {
    result.reason = "unrecognized status: " + rawStatus;
    return result;
  }
  const progress = Number(String(data.progress === undefined || data.progress === null ? "" : data.progress).replace("%", ""));
  if (Number.isFinite(progress) && progress > 0 && progress < 100) result.progress = progress + "%";
  if (result.status === "SUCCESS") result.progress = "100%";
  if (result.status === "FAILURE") result.reason = failureReason(data);
  return result;
}

export function listArtifacts(task) {
  return task.status === "SUCCESS" ? [{ key: "video", type: "video", mimeType: "video/mp4" }] : [];
}

export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "video") throw new Error("artifact_not_found");
  const root = baseRoot(ctx);
  const rawUrl = extractVideoURL(ctx.data);
  // Some Muse gateways return 404 for HEAD /v1/videos/:id/content; the host
  // VideoProxy uses GET response headers for client HEAD requests cleanly.
  if (rawUrl && /^\/(?!\/)/.test(rawUrl)) {
    return {
      url: root + rawUrl,
      method: "GET",
      headers: { Authorization: "Bearer " + ctx.apiKey },
    };
  }
  if (/^https?:\/\//i.test(rawUrl)) {
    const baseOrigin = urlOrigin(root);
    const targetOrigin = urlOrigin(rawUrl);
    if (baseOrigin && targetOrigin && baseOrigin === targetOrigin) {
      return {
        url: rawUrl,
        method: "GET",
        headers: { Authorization: "Bearer " + ctx.apiKey },
      };
    }
    return {
      url: rawUrl,
      method: "GET",
      credentialless: true,
    };
  }
  return {
    url: root + "/v1/videos/" + encodeURIComponent(ctx.upstreamTaskId) + "/content",
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export const protocols = {
  openai_responses: {
    decodeRequest: function (ctx) {
      if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
      const req = plainObject(ctx.body.value);
      if (!req) throw new Error("request body must be an object");
      const model = trimmed(req.model);
      if (!model) throw new Error("model is required");
      if (req.input !== undefined && typeof req.input !== "string" && !Array.isArray(req.input)) throw new Error("input must be a string or array");
      if (req.images !== undefined && !Array.isArray(req.images)) throw new Error("images must be an array");
      if (req.metadata !== undefined && !plainObject(req.metadata)) throw new Error("metadata must be an object");
      const input = responsesInput(req);
      const prompt = input.prompt || trimmed(req.prompt);
      if (!prompt) throw new Error("input is required");
      const images = [];
      for (const image of [req.image, req.input_reference].concat(req.images || [], req.image_urls || [], input.images)) {
        const value = plainObject(image) ? trimmed(image.url || image.image_url) : trimmed(image);
        if (value && !images.includes(value)) images.push(value);
      }
      const source = { prompt: prompt };
      if (images.length === 1) source.input_reference = images[0];
      else if (images.length > 1) source.image_urls = images;
      for (const key of ["metadata", "seconds", "duration", "size", "aspect_ratio", "resolution", "n"]) {
        if (req[key] !== undefined) source[key] = req[key];
      }
      const request = videoRequest(source);
      return {
        kind: "submit",
        model: model,
        action: request.action,
        requestBody: Object.assign({ model: model }, request.body),
      };
    },
    renderEvents: function (ctx, task, previousState) {
      const status = String(task.status || "UNKNOWN").toUpperCase();
      const value = Number(String(task.progress || "").replace("%", ""));
      const progress = Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
      const state = { status: status, progress: progress };
      if (status === "SUCCESS") {
        const text = responsesVideoText(ctx);
        const events = previousState && previousState.status === status ? [] : [{ type: "output", data: text }];
        return { events: events, state: state, done: true };
      }
      if (status === "FAILURE")
        return { events: [{ type: "error", code: "task_failed", message: task.fail_reason || "task failed" }], state: state, done: true };
      if (previousState && previousState.status === status && previousState.progress === progress) return { events: [], state: state, done: false };
      const event = { type: "progress", message: status.toLowerCase() };
      if (progress !== null) event.progress = progress;
      return { events: [event], state: state, done: false };
    },
    renderFinal: function (ctx, _task) {
      return {
        output: [
          {
            type: "message",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: responsesVideoText(ctx), annotations: [], logprobs: [] }],
          },
        ],
        metadata: { vendor: "muse" },
      };
    },
  },
  openai_video: {
    decodeRequest: function (ctx) {
      if (!ctx.body || (ctx.body.kind !== "json" && ctx.body.kind !== "multipart")) throw new Error("JSON or multipart body required");
      let req;
      if (ctx.body.kind === "json") {
        req = plainObject(ctx.body.value);
        if (!req) throw new Error("JSON object required");
      } else {
        req = {};
        const fields = ctx.body.fields || {};
        for (const name of Object.keys(fields)) {
          if (fields[name].length > 1) throw new Error(name + " must be provided once");
          req[name] = fields[name][0];
        }
        if (req.metadata !== undefined) {
          let parsed;
          try {
            parsed = JSON.parse(req.metadata);
          } catch (e) {
            throw new Error("metadata must be a JSON object string", { cause: e });
          }
          if (!plainObject(parsed)) throw new Error("metadata must be a JSON object string");
          req.metadata = parsed;
        }
        const files = ctx.body.files || [];
        const uploaded = [];
        for (const file of files) {
          if (!["input_reference", "image", "image_urls", "images"].includes(file.field)) throw new Error("unexpected file field: " + file.field);
          uploaded.push({ __fileRef: file.ref, encoding: "dataUrl" });
        }
        if (uploaded.length === 1) req.input_reference = uploaded[0];
        else if (uploaded.length > 1) req.image_urls = uploaded;
      }
      const request = videoRequest(req);
      return {
        kind: "submit",
        model: ctx.model,
        action: request.action,
        requestBody: Object.assign({ model: ctx.model }, request.body),
      };
    },
    render: function (ctx, task) {
      const data = plainObject(task.data) || {};
      const output = { object: "video" };
      const video = plainObject(data.video) || {};
      const seconds = Number(data.seconds || data.duration || video.duration || 0);
      if (Number.isFinite(seconds) && seconds > 0) output.seconds = String(seconds);
      if (typeof data.size === "string" && data.size.trim()) output.size = data.size.trim();
      const ratio = trimmed(data.aspect_ratio || video.aspect_ratio);
      if (ratio) output.aspect_ratio = ratio;
      const resolution = trimmed(data.resolution || video.resolution);
      if (resolution) output.resolution = resolution;
      if (task.status === "SUCCESS") {
        output.video = { url: "/v1/videos/" + encodeURIComponent(task.task_id) + "/content" };
      }
      if (task.status === "FAILURE") {
        const error = plainObject(data.error);
        output.error = {
          code: trimmed(error && error.code) || "video_generation_failed",
          message: task.fail_reason || failureReason(data),
        };
      }
      return output;
    },
  },
};
