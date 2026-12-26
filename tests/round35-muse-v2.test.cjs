const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

let saved;
global.localStorage = { getItem() { return null; }, setItem(key, value) { saved = JSON.parse(value); } };
global.document = { addEventListener() {} };
const app = require("../app.js");
const model = "muse-video-v2";
const media = (mime, id, extra = {}) => ({ id, mime, size: 1, dataUrl: `data:${mime};base64,${id}`, ...extra });
const image = media("image/png", "first");
const last = media("image/jpeg", "last");
const video = media("video/mp4", "video", { duration: 4 });
const audio = media("audio/mpeg", "audio");
const values = (options) => options.map(({ value }) => value);
const durations = () => values(app.videoDurationOptionsForModel()).map(Number);
const base = Array.from({ length: 28 }, (_, index) => index + 3);
const long = [...base, 35, 40, 45, 50, 55, 60];
const short = [...base, 40, 50, 60];

function use(settings = {}, draft = {}) {
  app.setTestSettings({ visualMode: "video", videoModel: model, ...settings });
  app.setTestDraftMedia(draft);
}

function request(prompt = "按 @Image1 生成") {
  return app.buildVideoRequest(prompt, app.inferModelProfile(app.getTestSettings().videoModel));
}

const body = () => JSON.parse(request().body);

test("r35 exact v2 identity, controls, capabilities and summary", () => {
  for (const id of [model, "MUSE-Video-V2"]) assert.equal(app.isMuseVideoV2Model(id), true);
  for (const id of ["muse-video", "muse-video-20s", "muse-video-v20", "vendor/muse-video-v2", "muse-video-v2-fast"]) {
    assert.equal(app.isMuseVideoV2Model(id), false);
  }
  use({ videoAspectRatio: "21:9", videoResolution: "1080p", videoCount: 4 });
  assert.deepEqual(values(app.videoAspectOptionsForModel()), ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
  assert.deepEqual(values(app.videoResolutionOptionsForModel()), ["720p", "1080p"]);
  assert.deepEqual(app.settingsSummaryParts(), ["21:9", "1080p", "6s"]);
  assert.equal(app.videoAudioRowHidden(model), false);
  assert.deepEqual(app.inferModelProfile(model).capabilities, ["文生视频", "首尾帧", "参考图", "参考视频", "参考音频", "编辑", "续拍"]);
});

test("r35 entering v2 resets once; saved settings restore and reject invalid values", () => {
  const defaults = { museV2FirstLastFrame: false, museV2VideoMode: "auto", museV2Style: "custom", museV2Extra: "", museV2UsePreset: true };
  const invalid = { museV2FirstLastFrame: "false", museV2VideoMode: "bad", museV2Style: "constructor", museV2Extra: 2, museV2UsePreset: 0 };
  for (const settings of [{}, invalid]) {
    const restored = app.normalizeState({ settings: { videoModel: model, ...settings } }).settings;
    for (const [key, value] of Object.entries(defaults)) assert.equal(restored[key], value);
    assert.equal(restored.videoDuration, 6);
  }
  use({ videoModel: "muse-video", videoDuration: 9 });
  app.applyModelSelection("video", model);
  assert.equal(app.effectiveVideoDuration(), 6);
  const custom = { museV2Style: "motion_comic", museV2Extra: "慢镜头", museV2UsePreset: false, museV2VideoMode: "extend", videoDuration: 50 };
  use(custom);
  app.applyModelSelection("video", "MUSE-VIDEO-V2");
  const restored = app.normalizeState(saved).settings;
  for (const [key, value] of Object.entries(custom)) assert.equal(restored[key], value);
});

test("r35 duration follows current references and mode, rounding ties down", () => {
  use({ videoDuration: 35 });
  assert.deepEqual(durations(), long);
  for (const draft of [{ videoImages: [image] }, { videoReferences: [video] }, { audio }, { audios: [audio] }]) {
    app.setTestDraftMedia(draft);
    assert.deepEqual(durations(), short);
    assert.equal(app.effectiveVideoDuration(), 30);
    assert.equal(body().seconds, 30);
    assert.equal(app.effectiveVideoDurationForValue(45), 40);
    assert.equal(app.effectiveVideoDurationForValue(46), 50);
  }
  for (const museV2VideoMode of ["edit", "extend"]) {
    use({ museV2VideoMode });
    assert.deepEqual(durations(), short);
    assert.equal(app.normalizeState({ settings: { videoModel: model, museV2VideoMode, videoDuration: 55 } }).settings.videoDuration, 50);
  }
  use({ museV2FirstLastFrame: true }, { firstFrame: image });
  assert.deepEqual(durations(), long);
  for (const [input, expected] of [[0, 3], [99, 60], [32.5, 30], [33, 35], [7.5, 7], ["55", 55], [null, 6], ["", 6], ["oops", 6], [NaN, 6]]) {
    assert.equal(app.normalizeMuseV2Duration(input), expected);
  }
});

test("r35 exact text and multimodal JSON bodies; optional fields omitted", () => {
  use({ museV2Extra: "  ", videoResolution: "4k", videoAspectRatio: "adaptive" });
  assert.equal(request().endpoint, "/v1/videos");
  assert.throws(() => request(" "), /提示词/);
  assert.deepEqual(body(), {
    model, prompt: "按 @Image1 生成", seconds: 6, aspect_ratio: "16:9", resolution: "720p", first_last_frame: false,
    metadata: { audio: true, video_mode: "auto", style: "custom", use_preset: true },
  });
  const second = media("audio/mp4", "second");
  use({ videoDuration: "40", videoAudio: false, museV2VideoMode: "edit", museV2Style: "tiktok_commerce",
    museV2Extra: "  近景  ", museV2UsePreset: false, videoResolution: "1080p", videoAspectRatio: "21:9", videoCameraMotion: "orbit" },
  { videoImages: [image], videoReferences: [video], audio: second, audios: [audio, second] });
  assert.deepEqual(body(), {
    model, prompt: "按 @Image1 生成", seconds: 40, aspect_ratio: "21:9", resolution: "1080p", first_last_frame: false,
    images: [image.dataUrl], videos: [video.dataUrl], audios: [audio.dataUrl, second.dataUrl],
    metadata: { audio: false, video_mode: "edit", style: "tiktok_commerce", use_preset: false, extra: "近景" },
  });
  assert.equal(app.videoDraftReferenceCount(), 4);
  assert.equal(app.videoReferenceMeta().length, 4);
  assert.equal(app.buildVideoReferences().length, 4);
  app.setTestDraftMedia({ audio });
  assert.equal(app.videoDraftReferenceCount(), 1);
});

test("r35 frame order, blocked purposes and conflicts", () => {
  use({ museV2FirstLastFrame: true });
  assert.throws(body, /首帧/);
  assert.equal(app.videoMediaBlockedReason("last-frame"), "请先上传首帧");
  for (const kind of ["audio", "video-reference", "image-reference"]) assert.match(app.videoMediaBlockedReason(kind), /首尾帧/);
  assert.equal(app.museV2DisabledReason("museV2VideoMode", "edit"), "首尾帧模式不能使用参考视频");
  app.setTestDraftMedia({ firstFrame: image });
  assert.deepEqual(body().images, [image.dataUrl]);
  assert.equal(app.videoMediaBlockedReason("last-frame"), "");
  app.setTestDraftMedia({ firstFrame: image, lastFrame: last });
  assert.equal(body().first_last_frame, true);
  assert.deepEqual(body().images, [image.dataUrl, last.dataUrl]);
  assert.match(app.museV2DisabledReason("museV2FirstLastFrame", "false"), /移除首帧/);
  for (const draft of [{ audio }, { videoImages: [image] }, { videoReferences: [video] }]) {
    app.setTestDraftMedia({ firstFrame: image, ...draft });
    assert.throws(body, /移除参考/);
  }
  use({}, { lastFrame: last });
  assert.throws(body, /移除首帧/);
  assert.equal(app.videoMediaBlockedReason("first-frame"), "请先在视频设置切换为首尾帧模式");
  app.setTestDraftMedia({ videoImages: [image], videoReferences: [video], audio });
  assert.match(app.museV2DisabledReason("museV2FirstLastFrame", "true"), /参考图、参考视频、参考音频/);
});

test("r35 edit and extend require a video", () => {
  for (const museV2VideoMode of ["edit", "extend"]) {
    use({ museV2VideoMode });
    assert.match(app.museV2DisabledReason("museV2VideoMode", museV2VideoMode), /必须先上传参考视频/);
    assert.throws(body, /必须先上传参考视频/);
    app.setTestDraftMedia({ videoReferences: [media("video/quicktime", "mov")] });
    assert.equal(body().metadata.video_mode, museV2VideoMode);
  }
});

test("r35 media validation rejects invalid batches, accepts exact limits and unknown duration", () => {
  const max = 128 * 1024 * 1024;
  for (const [draft, expected] of [
    [{ videoImages: Array(21).fill(image) }, /20/], [{ videoReferences: Array(6).fill(video) }, /5/],
    [{ audios: Array(6).fill(audio) }, /5/], [{ videoImages: [media("image/bmp", "bad")] }, /JPEG/],
    [{ videoReferences: [media("video/webm", "bad")] }, /MP4/], [{ audio: media("audio/ogg", "bad") }, /MP3/],
    [{ videoReferences: [{ ...video, duration: 3.99 }] }, /4 秒/],
    [{ videoReferences: [video, { ...video, duration: 27 }] }, /30 秒/],
    [{ audios: [audio, { ...audio, size: max }] }, /128/],
  ]) {
    use({}, draft);
    assert.throws(body, expected);
  }
  use({}, { videoImages: Array(20).fill(image), videoReferences: Array(5).fill({ ...video, duration: 6 }),
    audios: [...Array(4).fill(audio), media("audio/wav", "wav", { size: max - 4 })] });
  assert.equal(app.videoDraftReferenceCount(), 30);
  assert.deepEqual([body().images.length, body().videos.length, body().audios.length], [20, 5, 5]);
});

test("r35 failed uploads reject the whole batch, including after metadata probes", async (context) => {
  use({}, { videoReferences: [video] });
  app.els.toast = { classList: { toggle() {} } };
  const timer = global.setTimeout;
  context.mock.method(global, "setTimeout", (...args) => timer(...args).unref());
  const upload = (files) => app.handleReferenceFiles({ target: { files } }, "video-reference");
  const clip = new Blob(["clip"], { type: "video/mp4" });
  await upload([clip, new Blob(["bad"], { type: "video/webm" })]);
  assert.match(app.els.toast.textContent, /MP4/);
  assert.equal(app.videoDraftReferenceCount(), 1);
  global.FileReader = class {
    readAsDataURL() {
      this.result = video.dataUrl;
      this.onload();
    }
  };
  const durations = [5, 3];
  document.createElement = () => ({
    set src(value) {
      this.duration = durations.shift();
      this.onloadedmetadata();
    },
  });
  context.after(() => {
    delete global.FileReader;
    delete document.createElement;
    delete app.els.toast;
  });
  await upload([clip, clip]);
  assert.match(app.els.toast.textContent, /至少 4 秒/);
  assert.deepEqual(body().videos, [video.dataUrl]);
});

test("r35 retry restores long duration and v2 options, not legacy style", () => {
  use({ videoDuration: 55, museV2FirstLastFrame: true, museV2Style: "live_action_drama", museV2Extra: "夜景", museV2UsePreset: false });
  const params = app.videoTaskParams();
  assert.equal(params.style, undefined);
  use({ videoModel: "muse-video", videoStyle: "animation" });
  app.applyVisualTaskSettings({ type: "video", model, params });
  assert.deepEqual(app.videoTaskParams(), params);
  assert.equal(app.effectiveVideoDuration(), 55);
  assert.equal(app.getTestSettings().videoStyle, "animation");
});

test("r35 legacy Muse base and fixed requests stay unchanged", () => {
  for (const [videoModel, seconds] of [["muse-video", "7"], ["muse-video-20s", "20"]]) {
    use({ videoModel, videoDuration: 7, videoCameraMotion: "orbit", videoStyle: "commercial", museV2FirstLastFrame: true },
      { firstFrame: image, lastFrame: last, videoImages: Array(6).fill(image) });
    assert.deepEqual(body(), { model: videoModel, prompt: "按 @Image1 生成", seconds, aspect_ratio: "16:9", camera_motion: "orbit",
      style: "commercial", first_frame: image.dataUrl, last_frame: last.dataUrl, images: Array(4).fill(image.dataUrl) });
    assert.equal(app.videoAudioRowHidden(videoModel), true);
    assert.equal(app.videoMediaBlockedReason("audio"), "Muse 不支持参考音频（原生有声）");
    assert.equal(app.videoMediaBlockedReason("video-reference"), "Muse 不支持参考视频");
  }
});

test("r35 panel controls, multi-audio picker and asset versions", () => {
  const html = fs.readFileSync("index.html", "utf8");
  for (const id of ["museV2FirstLastFrameGroup", "museV2VideoModeGroup", "museV2StyleGroup", "museV2UsePresetGroup", "museV2Extra"]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(html, /id="audioReferenceFile"[^>]*\.mp3,\.wav,\.m4a[^>]*multiple/);
  assert.match(html, /styles\.css\?v=20261226-r39/);
  assert.match(html, /app\.js\?v=20261226-r39/);
});
