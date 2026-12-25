const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

global.localStorage = { getItem() { return null; }, setItem() {} };
global.document = { addEventListener() {} };
const app = require("../app.js");
const models = [
  ["doubao-seedance-2-6-261215", "Seedance 2.6", ["720p", "1080p", "4k"]],
  ["doubao-seedance-2-6-flash-261215", "Seedance 2.6 Flash", ["720p", "1080p"]],
  ["doubao-seedance-2-5-flash-261115", "Seedance 2.5 Flash", ["480p", "720p"]],
];
const standard = "doubao-seedance-2-5-260628";
const values = (options) => options.map(({ value }) => value);
const media = (mime, id) => ({ mime, id, dataUrl: `data:${mime};base64,${id}` });
const firstFrame = media("image/jpeg", "first");
const lastFrame = media("image/png", "last");
const video = media("video/mp4", "clip");
const audios = Array.from({ length: 10 }, (_, index) => media("audio/mpeg", `audio${index}`));

function use(videoModel, draft = {}, videoResolution = "720p") {
  app.setTestSettings({ visualMode: "video", videoModel, videoDuration: 18, videoAspectRatio: "4:3", videoResolution, videoAudio: true });
  app.setTestDraftMedia(draft);
}

function body() {
  const request = app.buildVideoRequest("测试", app.inferModelProfile(app.getTestSettings().videoModel));
  assert.equal(request.endpoint, "/v1/video/generations");
  return JSON.parse(request.body);
}

test("r38 active asset versions", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /\shref="\.\/styles\.css\?v=20261225-r38"/);
  assert.match(html, /\ssrc="\.\/app\.js\?v=20261225-r38"/);
});

for (const [model, label, resolutions] of models) {
  test(`${label}: catalog, identity and resolution fallback`, () => {
    const entry = app.MODEL_CATALOG.find(({ id }) => id === model);
    assert.equal(entry.label, label);
    assert.equal(entry.vendor, "Doubao");
    assert.equal(entry.provider, "seedance");
    assert.deepEqual(entry.capabilities, ["文生视频", "图生视频", "首尾帧", "参考视频", "音频"]);
    assert.ok(entry.description.includes(resolutions.join("/")));
    assert.match(entry.description, /4-30 秒/);
    for (const separator of ["-", ".", "_"]) {
      const alias = model.replaceAll("-", separator);
      assert.equal(app.isSeedanceNewModel(alias), true);
      assert.equal(app.isSeedance25Model(alias), false);
      assert.equal(app.isSeedance26FlashModel(alias), label === "Seedance 2.6 Flash");
      assert.equal(app.isSeedance25FlashModel(alias), label === "Seedance 2.5 Flash");
    }
    for (const resolution of ["480p", "720p", "1080p", "4k"]) {
      use(model, {}, resolution);
      assert.deepEqual(values(app.videoResolutionOptionsForModel()), resolutions);
      assert.equal(app.effectiveVideoResolution(), resolutions.includes(resolution) ? resolution : "720p");
    }
  });

  test(`${label}: duration, ratio and official text request`, () => {
    use(model);
    assert.deepEqual(values(app.videoDurationOptionsForModel()).map(Number), [-1, ...Array.from({ length: 27 }, (_, index) => index + 4)]);
    assert.deepEqual([-1, 1, 31].map((value) => app.normalizeSeedDanceDuration(value, model)), [-1, 4, 30]);
    assert.deepEqual(values(app.videoAspectOptionsForModel()), ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);
    const metadata = { content: [{ type: "text", text: "测试" }], duration: 18, ratio: "4:3", resolution: "720p", generate_audio: true, watermark: false };
    assert.deepEqual(body(), { model, prompt: "测试", ...metadata, metadata });
    for (const draft of [{ firstFrame }, { lastFrame }, { videoImages: [firstFrame] }, { videoReferences: [video] }, { audios }]) {
      app.setTestDraftMedia(draft);
      assert.equal(app.effectiveVideoAspectRatio(), "adaptive");
      assert.equal(app.effectiveVideoDuration(), draft.videoReferences ? -1 : 18);
      if (draft.firstFrame || draft.lastFrame) assert.deepEqual(values(app.videoAspectOptionsForModel()), ["adaptive"]);
      else {
        app.setTestDraftMedia({ firstFrame, ...draft });
        assert.throws(body, /首尾帧.*移除/);
      }
    }
  });

  test(`${label}: frames, multimodal and audio-only content`, () => {
    use(model, { firstFrame, lastFrame });
    assert.deepEqual(body().content.slice(1), [
      { type: "image_url", image_url: { url: firstFrame.dataUrl }, role: "first_frame" },
      { type: "image_url", image_url: { url: lastFrame.dataUrl }, role: "last_frame" },
    ]);
    const audioContent = audios.map(({ dataUrl }) => ({ type: "audio_url", audio_url: { url: dataUrl }, role: "reference_audio" }));
    app.setTestDraftMedia({ audios });
    assert.deepEqual(body().content.slice(1), audioContent);
    app.setTestDraftMedia({ videoImages: [firstFrame], videoReferences: [video], audios });
    const request = body();
    assert.equal(request.duration, -1);
    assert.equal(request.ratio, "adaptive");
    assert.deepEqual(request.content.slice(1), [
      { type: "image_url", image_url: { url: firstFrame.dataUrl }, role: "reference_image" },
      { type: "video_url", video_url: { url: video.dataUrl }, role: "reference_video" },
      ...audioContent,
    ]);
    for (const key of ["content", "duration", "ratio", "resolution", "generate_audio", "watermark"]) {
      assert.deepEqual(request.metadata[key], request[key]);
    }
  });
}

test("r36 material ceilings apply to requests and whole upload batches", async (context) => {
  app.els.toast = { classList: { toggle() {} } };
  context.after(() => { delete app.els.toast; });
  const timer = global.setTimeout;
  context.mock.method(global, "setTimeout", (...args) => timer(...args).unref());
  for (const [model] of models) {
    use(model);
    assert.equal(app.videoReferenceImageLimit(), 30);
    assert.equal(app.videoReferenceVideoLimit(), 10);
    for (const [key, kind, item, limit, error] of [
      ["videoImages", "image-reference", firstFrame, 30, /参考图最多 30 张，当前 31/],
      ["videoReferences", "video-reference", video, 10, /参考视频最多 10 个，当前 11/],
      ["audios", "audio", audios[0], 10, /参考音频最多 10 个，当前 11/],
    ]) {
      app.setTestDraftMedia({ [key]: Array(limit + 1).fill(item) });
      assert.throws(body, error);
      app.setTestDraftMedia({ [key]: Array(limit - 1).fill(item) });
      await app.handleReferenceFiles({ target: { files: [item, item] } }, kind);
      assert.match(app.els.toast.textContent, error);
      assert.equal(app.videoDraftReferenceCount(), limit - 1);
    }
  }
});

test("r36 legacy Seedance keeps its resolution and audio behavior", () => {
  use(standard, { videoImages: [firstFrame], audios });
  assert.equal(app.isSeedance25Model(standard), true);
  assert.equal(app.isSeedanceNewModel(standard), false);
  assert.deepEqual(values(app.videoResolutionOptionsForModel()), ["480p", "720p", "1080p", "4k"]);
  assert.deepEqual(body().content.filter(({ type }) => type === "audio_url").map(({ audio_url }) => audio_url.url), [audios[0].dataUrl]);
  app.setTestDraftMedia({ audios });
  assert.throws(body, /同时上传参考图片或参考视频/);
  use("doubao-seedance-2-0-fast-260128");
  assert.deepEqual(values(app.videoResolutionOptionsForModel()), ["480p", "720p"]);
});
