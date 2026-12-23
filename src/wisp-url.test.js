import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("prefers localStorage wisp_url and falls back to the configured default", async () => {
  const searchSource = await readFile(new URL("../static/assets/js/search.js", import.meta.url), "utf8");
  const start = searchSource.indexOf("const DEFAULT_WISP_URL =");
  const end = searchSource.indexOf("\n\n  function filteredTransport", start);
  assert.ok(start >= 0 && end > start, "Wisp URL selection was not found");

  async function getWispUrl({ stored = null, custom = null } = {}) {
    const context = {
      localStorage: { getItem: key => (key === "wisp_url" ? stored : null) },
      customWispUrl: () => custom,
      location: { protocol: "https:", host: "proxy.example" },
      console,
    };
    vm.runInNewContext(`${searchSource.slice(start, end)}; globalThis.getWispUrl = getWispUrl;`, context);
    return context.getWispUrl();
  }

  assert.equal(await getWispUrl({ stored: "wss://remote.example/wisp/", custom: "wss://settings.example/wisp/" }), "wss://remote.example/wisp/");
  assert.equal(await getWispUrl({ custom: "wss://settings.example/wisp/" }), "wss://settings.example/wisp/");
  assert.equal(await getWispUrl(), "wss://YOUR_WISP_DOMAIN/wisp/");
});
