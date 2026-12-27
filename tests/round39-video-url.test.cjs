const test = require("node:test");
const assert = require("node:assert/strict");

function element(tag) {
  const listeners = new Map();
  return {
    tag, children: [], style: {},
    appendChild(child) { this.children.push(child); },
    addEventListener(name, handler) { listeners.set(name, handler); },
    removeEventListener(name) { listeners.delete(name); },
    emit(name) { return listeners.get(name)?.(); },
    removeAttribute(name) { delete this[name]; },
    setAttribute(name, value) { this[name] = value; },
  };
}

let saved;
global.localStorage = { getItem() { return null; }, setItem(key, value) { saved = JSON.parse(value); } };
global.document = { addEventListener() {}, createElement: element };
const {
  videoResultCandidatesForTask, videoResultUrlsForTask, selectVideoResult, renderVideo,
  refreshVideoTaskOnce, setTestSettings, setTestVisualState, els,
} = require("../app.js");
const baseUrl = "https://deeprouter.top";
const muse = "https://www.muse.ai/files/video.mp4?sig=1";
const direct = "https://cdn.example.org/download?id=1";
const file = "https://cdn.example.org/video.mp4";
setTestSettings({ baseUrl, apiKey: "test" });

function completed(media = [muse]) {
  return { type: "video", provider: "muse", jobId: "job", id: "task", status: "done", media };
}

test("r39 explicit video URLs outrank Muse files even without extensions", () => {
  for (const url of [direct, file]) {
    const data = { url: muse, result: { video_url: url } };
    assert.deepEqual(videoResultUrlsForTask(data), [url]);
    assert.deepEqual(videoResultCandidatesForTask(data), [url, muse]);
  }
  assert.deepEqual(videoResultUrlsForTask({ result: { video_url: muse } }), [muse]);
});

test("r39 keeps all distinct routes, with authenticated content before Muse", () => {
  const other = "https://other.example.org/download";
  const upstream = "https://up.example.org/v1/videos/job/content";
  const proxy = `${baseUrl}/v1/videos/job/content`;
  const bareMuse = "https://muse.ai/files/123";
  const data = {
    video_url: bareMuse, urls: [muse, proxy, upstream, other, file, direct, file],
    content: { video_url: direct },
  };
  assert.deepEqual(videoResultCandidatesForTask(data), [direct, file, other, upstream, proxy, bareMuse, muse]);
  assert.deepEqual(videoResultUrlsForTask({ url: file, video_url: direct }), [direct]);
});

test("r39 inline media is not duplicated in persistent candidates", async () => {
  for (const source of ["data:video/mp4;base64,AAAA", "blob:local"]) {
    const task = completed();
    await selectVideoResult(task, [source, direct, muse]);
    assert.deepEqual(task.media, [source]);
    assert.deepEqual(task.mediaCandidates, [direct, muse]);
    const [video] = renderVideo(source, task).children;
    await video.emit("error");
    assert.equal(video.src, direct);
  }
});

test("r39 card and viewer advance together, save the current source and stop at the last route", async (context) => {
  context.mock.method(global, "fetch", async () => new Response(null, { status: 404 }));
  for (const key of ["viewerTitle", "viewerDownload", "viewerVideo", "viewerImage", "viewerZoomLabel", "mediaViewer"]) {
    els[key] = element(key);
  }
  const task = completed([direct]);
  task.mediaCandidates = [direct, file, muse];
  setTestVisualState([], [task], null);
  const [video, open] = renderVideo(direct, task).children;
  await video.emit("error");
  assert.equal(video.src, file);
  assert.deepEqual(saved.visualTasks[0].media, [file]);
  open.emit("click");
  assert.equal(els.viewerVideo.src, file);
  await els.viewerVideo.emit("error");
  assert.equal(els.viewerDownload.href, muse);
  assert.equal(video.src, muse);
  await video.emit("error");
  await els.viewerVideo.emit("error");
  assert.deepEqual(task.media, [muse]);
  assert.deepEqual(saved.visualTasks[0].mediaCandidates, [direct, file, `${baseUrl}/v1/videos/job/content`, muse]);
});

test("r39 legacy multi-media tasks keep fallback routes", async (context) => {
  context.mock.method(global, "fetch", async () => new Response(null, { status: 404 }));
  const task = completed([muse, file]);
  const [video] = renderVideo(file, task).children;
  await video.emit("error");
  assert.equal(video.src, muse);
  assert.deepEqual(task.media, [muse]);
  assert.deepEqual(task.mediaCandidates, [file, `${baseUrl}/v1/videos/job/content`, muse]);
});

test("r40 done Muse tasks are upgraded once per remote task", async (context) => {
  const fetch = context.mock.method(global, "fetch", async () => Response.json({ result: { video_url: direct } }));
  const task = completed();
  await refreshVideoTaskOnce({ ...task, apiBaseUrl: "https://other.example.org" });
  await refreshVideoTaskOnce(completed([]));
  await refreshVideoTaskOnce(completed([file]));
  await Promise.all([refreshVideoTaskOnce(task), refreshVideoTaskOnce(task)]);
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(task.media, [direct]);
  assert.deepEqual(task.mediaCandidates, [direct, `${baseUrl}/v1/videos/job/content`, muse]);
  assert.equal(task.status, "done");
});

test("r39 unsuccessful rechecks leave completed tasks intact without retrying", async (context) => {
  const responses = [new Response("missing", { status: 404 }), Response.json({ status: "failed" }),
    Response.json({ status: "pending" }), new Response("invalid")];
  const fetch = context.mock.method(global, "fetch", async () => {
    if (!responses.length) throw new Error("offline");
    return responses.shift();
  });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const task = completed();
    await refreshVideoTaskOnce(task);
    await refreshVideoTaskOnce(task);
    assert.deepEqual(task, completed());
  }
  assert.equal(fetch.mock.callCount(), 5);
});
