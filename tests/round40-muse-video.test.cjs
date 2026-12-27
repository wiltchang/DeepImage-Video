const test = require("node:test");
const assert = require("node:assert/strict");

global.localStorage = { getItem() { return null; }, setItem() {} };
global.document = {
  addEventListener() {},
  createElement() {
    return {
      children: [], appendChild(child) { this.children.push(child); },
      addEventListener(name, listener) { this[name] = listener; },
    };
  },
};
const { videoResultCandidatesForTask, renderVideo, recheckMuseVideoTask, setTestSettings } = require("../app.js");
const base = "https://deeprouter.top";
const oldBase = "https://old.example.org";
const jobId = "task_PjGa91c7IxbbLkMVgKXIU0iDwFNeZjGX";
const upstream = "task_UrHPq8JkKs9zUVPKT6eEXxzJ8sqWaRch";
const path = `/v1/videos/${jobId}`;
const content = `${base}${path}/content`;
const wrong = `/v1/videos/${upstream}/content`;
const muse = "https://muse.ai/files/example/x.mp4";
const direct = `https://pub-example.r2.dev/videos/${upstream}.mp4`;
setTestSettings({ baseUrl: base, apiKey: "test" });

function payload(video_url = direct) {
  return { data: {
    id: upstream, task_id: upstream, model: "muse-video", status: "completed",
    url: wrong, video_url: wrong, data: [{ url: muse }],
    result: { url: muse, video_url, share_url: muse, fallback_urls: [muse] },
  } };
}

function completed() {
  return { type: "video", id: "record", model: "muse-video", jobId, status: "done", media: [direct] };
}

test("r40 replaces upstream routes with one job content URL and excludes share links", () => {
  const data = payload();
  assert.deepEqual(videoResultCandidatesForTask(data, completed()), [direct, content, muse]);
  data.data.result.share_url = "https://share.example.org/page.mp4";
  data.data.result.shareUrl = "https://share.example.org/page";
  assert.deepEqual(videoResultCandidatesForTask(data, completed()), [direct, content, muse]);
  assert.deepEqual(videoResultCandidatesForTask({ status: "submitted" }, completed()), []);
});

test("r40 legacy R2 error downloads authenticated job content before Muse without startup recheck", async (context) => {
  const fetch = context.mock.method(global, "fetch", async () => new Response("video", { headers: { "Content-Type": "video/mp4" } }));
  const task = { ...completed(), apiBaseUrl: oldBase, mediaCandidates: [direct, base + wrong, muse] };
  const [video] = renderVideo(direct, task).children;
  await video.error();
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, `${oldBase}${path}/content`);
  assert.equal(options.headers.Authorization, "Bearer test");
  assert.match(video.src, /^blob:/);
  assert.deepEqual(task.media, [video.src]);
  assert.deepEqual(task.mediaCandidates, [direct, url, muse]);
  assert.deepEqual(task.mediaSourceUrls, [url]);
});

test("r40 a lone legacy Muse or raw content source can recover without a status request", async (context) => {
  const fetch = context.mock.method(global, "fetch", async () => new Response("video", { headers: { "Content-Type": "video/mp4" } }));
  for (const source of [muse, content, base + wrong, direct]) {
    const task = { ...completed(), media: [source] };
    const [video] = renderVideo(source, task).children;
    await video.error();
    assert.match(video.src, /^blob:/);
    assert.deepEqual(task.mediaSourceUrls, [content]);
  }
  assert.deepEqual(fetch.mock.calls.map((call) => call.arguments[0]), Array(4).fill(content));
});

test("r40 R2-only startup retries current gateway after original gateway fails", async (context) => {
  const fresh = `${direct}?fresh`;
  const fetch = context.mock.method(global, "fetch", async (url) => url.startsWith(oldBase)
    ? new Response(null, { status: 404 }) : Response.json(payload(fresh)));
  const task = { ...completed(), apiBaseUrl: oldBase };
  await recheckMuseVideoTask(task);
  await recheckMuseVideoTask(task);
  assert.deepEqual(fetch.mock.calls.map((call) => call.arguments[0]), [oldBase + path, base + path]);
  assert.deepEqual(task.media, [fresh]);
  assert.deepEqual(task.mediaCandidates, [fresh, content, muse]);
});

test("r40 startup skips local caches unless a Muse candidate remains", async (context) => {
  const fetch = context.mock.method(global, "fetch", async () => Response.json(payload()));
  for (const source of ["blob:local", "data:video/mp4;base64,AAAA", "idb-media:key"]) {
    await recheckMuseVideoTask({ ...completed(), media: [source] });
  }
  assert.equal(fetch.mock.callCount(), 0);
  await recheckMuseVideoTask({ ...completed(), media: ["blob:local"], mediaCandidates: [muse] });
  assert.equal(fetch.mock.callCount(), 1);
});

test("r40 exhausted playback refreshes once after startup even across rerenders", async (context) => {
  let checks = 0;
  const fresh = `${direct}?renewed`;
  context.mock.method(global, "fetch", async (url) => {
    if (url === content) return new Response(null, { status: 404 });
    assert.equal(url, base + path);
    return Response.json(payload(++checks === 1 ? direct : fresh));
  });
  const task = completed();
  await recheckMuseVideoTask(task);
  const [video] = renderVideo(direct, task).children;
  await video.error();
  assert.equal(video.src, muse);
  await Promise.all([video.error(), video.error()]);
  assert.equal(video.src, fresh);
  assert.deepEqual(task.mediaCandidates, [fresh, content, muse]);
  const [rerendered] = renderVideo(fresh, task).children;
  await rerendered.error();
  await rerendered.error();
  assert.equal(checks, 2);
});
