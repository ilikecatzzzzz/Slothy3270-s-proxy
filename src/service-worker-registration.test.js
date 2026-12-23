import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("waits for the proxy service worker to activate", async () => {
  const searchSource = await readFile(new URL("../static/assets/js/search.js", import.meta.url), "utf8");
  const start = searchSource.indexOf("async function registerProxyServiceWorker()");
  const end = searchSource.indexOf("\n\nwindow.__serviceWorkerReady", start);
  assert.ok(start >= 0 && end > start, "service worker registration function was not found");

  let stateChangeListener;
  const worker = {
    state: "installing",
    addEventListener(_type, listener) {
      stateChangeListener = listener;
    },
    removeEventListener() {},
  };
  let registrationArgs;
  const context = {
    navigator: {
      serviceWorker: {
        async register(...args) {
          registrationArgs = args;
          return { active: null, installing: worker, waiting: null };
        },
      },
    },
  };
  vm.runInNewContext(
    `${searchSource.slice(start, end)}; globalThis.registerProxyServiceWorker = registerProxyServiceWorker;`,
    context,
  );

  let resolved = false;
  const ready = context.registerProxyServiceWorker().then(value => {
    resolved = true;
    return value;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(resolved, false);
  assert.equal(registrationArgs[0], "../sw.js");
  assert.equal(registrationArgs[1].scope, "/uv/");

  worker.state = "activated";
  stateChangeListener();
  assert.equal(await ready, true);
});
