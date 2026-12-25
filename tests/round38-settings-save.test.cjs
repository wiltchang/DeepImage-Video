const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync("app.js", "utf8");

for (const videoModel of ["muse-video", "muse-video-v2"]) {
  test(`r38 saves and renders ${videoModel} with missing output controls`, () => {
    let saved;
    const messages = [];
    const controls = {
      imageCountGroup: null,
      videoAudioGroup: null,
      museV2VideoModeGroup: null,
      museV2StyleGroup: { closest: () => null },
      museV2Extra: null,
      videoCountGroup: { closest: () => null },
    };
    const app = vm.runInNewContext(`${source}
      Object.assign(els, controls);
      state.settings.visualMode = "video";
      settingsFormValues = () => ({ ...state.settings, videoModel });
      render = renderOutputOptions;
      showToast = message => messages.push(message);
      ({ saveSettingsFromForm, renderOutputOptions });
    `, {
      controls, messages, videoModel, URL,
      document: { addEventListener() {} },
      localStorage: {
        getItem() { return null; },
        setItem(key, value) { saved = JSON.parse(value); },
      },
    });

    app.saveSettingsFromForm();
    assert.deepEqual(messages, ["设置已保存"]);
    assert.equal(saved.settings.videoModel, videoModel);
    assert.match(controls.videoCountGroup.innerHTML, /data-setting-key="videoCount"/);
    assert.doesNotThrow(() => app.renderOutputOptions());
    if (videoModel === "muse-video-v2") {
      assert.match(controls.museV2StyleGroup.innerHTML, /data-setting-key="museV2Style"/);
    }
  });
}
