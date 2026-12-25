const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync("app.js", "utf8");
const renderSource = source.slice(source.indexOf("function visualTasksNewestFirst("), source.indexOf("function reconcileVisualTaskNodes("));

function renderHistory(scrollTop, sessionId = "current") {
  const visualCanvas = { scrollTop, scrollHeight: 1200, clientHeight: 500 };
  const imageGrid = { dataset: { sessionId }, children: [{ dataset: { taskId: "old" } }] };
  const visualTasks = [
    { id: "old", sessionId: "current", createdAt: 1 },
    { id: "video", sessionId: "current", createdAt: 2 },
    { id: "image", sessionId: "current", createdAt: 2 },
    { id: "other", sessionId: "other", createdAt: 3 },
  ];
  const render = vm.runInNewContext(`${renderSource}\nrenderImages`, {
    state: { settings: { visualMode: "image" }, visualTasks },
    activeVisualSessionId: "current",
    els: { visualCanvas, imageGrid, imageEmpty: {}, visualEmptyText: {} },
    renderVisualTask() {},
    renderQueuePanel() {},
    reconcileVisualTaskNodes(grid, tasks) {
      visualCanvas.scrollHeight += (tasks.length - grid.children.length) * 150;
      grid.children = tasks.map((task) => ({ dataset: { taskId: task.id } }));
    },
  });
  render();
  return { imageGrid, visualCanvas, render };
}

test("r37 mixed history is newest first, stable on ties and session scoped", () => {
  const { imageGrid } = renderHistory(0);
  assert.deepEqual(imageGrid.children.map((node) => node.dataset.taskId), ["video", "image", "old"]);
});

test("r37 follows new tasks only near the top and resets on session change", () => {
  assert.equal(renderHistory(95).visualCanvas.scrollTop, 0);
  assert.equal(renderHistory(400, "other").visualCanvas.scrollTop, 0);
  const { visualCanvas, render } = renderHistory(96);
  assert.equal(visualCanvas.scrollTop, 396);
  render();
  assert.equal(visualCanvas.scrollTop, 396);
  visualCanvas.scrollTop = 50;
  render();
  assert.equal(visualCanvas.scrollTop, 50);
});

test("r38 active asset versions", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /href="\.\/styles\.css\?v=20261225-r38"/);
  assert.match(html, /src="\.\/app\.js\?v=20261225-r38"/);
});
