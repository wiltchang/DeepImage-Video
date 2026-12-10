const assert = require("node:assert/strict");
const test = require("node:test");

global.localStorage = { getItem() { return null; }, setItem() {} };
global.document = { addEventListener() {} };

const { buildImageRequest, extractImageUrls, setTestSettings, bananaTaskOptions, bananaTaskValue, bananaBackgroundOptions, bananaBackgroundValue } = require("../app.js");

const B3 = "gemini-nano-banana-3";
const REF = { name: "ref.png", mime: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" };

function build(model, overrides = {}, references = []) {
  setTestSettings({
    baseUrl: "https://deeprouter.top",
    apiKey: "test-key",
    imageModel: model,
    imageApiStyle: "auto",
    imageAspectRatio: "9:16",
    imageSize: "2K",
    imageQuality: "auto",
    bananaBackground: "auto",
    bananaTask: "generate",
    bananaThinking: "medium",
    ...overrides,
  });
  const request = buildImageRequest("测试提示词", references, references.length > 0);
  return JSON.parse(request.body);
}

test("banana-3 背景已存设置回落 auto（请求不带 background）", () => {
  for (const bg of ["transparent", "opaque", "auto"]) {
    const body = build(B3, { bananaBackground: bg });
    assert.equal(bananaBackgroundValue(), "auto", bg);
    assert.equal(body.generationConfig.imageConfig.background, undefined, bg);
  }
});

test("bananaBackgroundOptions 不透明/透明始终置灰", () => {
  for (const bg of ["auto", "opaque", "transparent"]) {
    setTestSettings({ bananaBackground: bg });
    const opts = bananaBackgroundOptions();
    assert.equal(opts.find((o) => o.value === "opaque").disabledReason, "当前渠道不支持背景设置", bg);
    assert.equal(opts.find((o) => o.value === "transparent").disabledReason, "当前渠道不支持背景设置", bg);
    assert.equal(opts.find((o) => o.value === "auto").disabledReason, undefined, bg);
  }
  setTestSettings({ bananaBackground: "auto" });
});

test("banana-3 放大：task=UPSCALE、无 aspectRatio、保留 imageSize 与参考图", () => {
  const body = build(B3, { bananaTask: "upscale", imageSize: "2K" }, [REF]);
  const cfg = body.generationConfig.imageConfig;
  assert.equal(cfg.task, "UPSCALE");
  assert.equal(cfg.aspectRatio, undefined);
  assert.equal(cfg.imageSize, "2K");
  const parts = body.contents[0].parts;
  assert.ok(parts.some((p) => p.inlineData || p.inline_data));
});

test("banana-3 放大无参考图抛错", () => {
  assert.throws(() => build(B3, { bananaTask: "upscale" }, []), /参考图/);
});

test("banana-3 分层SVG 已存设置回落普通生成（无 task、保留 aspectRatio）", () => {
  const cfg = build(B3, { bananaTask: "svg" }).generationConfig.imageConfig;
  assert.equal(bananaTaskValue(), "generate");
  assert.equal(cfg.task, undefined);
  assert.ok(cfg.aspectRatio);
});

test("banana-3 思考等级", () => {
  assert.equal(build(B3, { bananaThinking: "high" }).generationConfig.thinkingConfig.thinkingLevel, "HIGH");
  assert.equal(build(B3, { bananaThinking: "minimal" }).generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
  assert.equal(build(B3, { bananaThinking: "medium" }).generationConfig.thinkingConfig, undefined);
});

test("非 banana-3 模型不残留 banana 字段", () => {
  for (const model of ["gemini-3-pro-image", "gemini-2.5-flash-image-preview"]) {
    const gc = build(model, { bananaBackground: "transparent", bananaTask: "svg", bananaThinking: "high" }).generationConfig;
    assert.equal(gc.imageConfig?.background, undefined, model);
    assert.equal(gc.imageConfig?.task, undefined, model);
    assert.equal(gc.thinkingConfig, undefined, model);
  }
});

test("bananaTaskOptions 分层SVG 始终置灰", () => {
  setTestSettings({ bananaTask: "generate" });
  for (const n of [0, 1, 3]) {
    const opts = bananaTaskOptions(n);
    assert.equal(opts.find((o) => o.value === "svg").disabledReason, "当前渠道不支持分层 SVG");
    assert.equal(opts.find((o) => o.value === "generate").disabledReason, undefined);
  }
  assert.equal(bananaTaskOptions(1).find((o) => o.value === "upscale").disabledReason, undefined);
  setTestSettings({ bananaTask: "svg" });
  assert.equal(bananaTaskOptions(1).find((o) => o.value === "svg").disabledReason, "当前渠道不支持分层 SVG");
  setTestSettings({ bananaTask: "generate" });
});

test("bananaTaskOptions 置灰逻辑", () => {
  setTestSettings({ bananaTask: "generate" });
  const up = (n) => bananaTaskOptions(n).find((o) => o.value === "upscale");
  assert.ok(up(0).disabledReason);
  assert.equal(up(1).disabledReason, undefined);
  setTestSettings({ bananaTask: "upscale" });
  assert.equal(up(0).disabledReason, undefined);
  setTestSettings({ bananaTask: "generate" });
});

test("extractImageUrls 接住 SVG", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';
  const inline = extractImageUrls({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/svg+xml", data: Buffer.from(svg).toString("base64") } }] } }],
  });
  assert.ok(inline.some((u) => u.startsWith("data:image/svg+xml")));
  const text = extractImageUrls({ candidates: [{ content: { parts: [{ text: svg }] } }] });
  assert.ok(text.some((u) => u.startsWith("data:image/svg+xml;utf8,")));
});
