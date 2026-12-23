import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("filters tunnel cookies and reverse-proxy headers on Bare HTTP and WebSocket requests", async () => {
  const searchSource = await readFile(new URL("../static/assets/js/search.js", import.meta.url), "utf8");
  const start = searchSource.indexOf("  function filteredTransport(");
  const end = searchSource.indexOf("\n  async function hashSignature", start);
  assert.ok(start >= 0 && end > start, "filtered transport factory was not found");

  const factoryContext = {};
  vm.runInNewContext(`${searchSource.slice(start, end)}; globalThis.createTransport = filteredTransport;`, factoryContext);

  const modulePath = "/mock/transport.js";
  const generatedCode = factoryContext.createTransport(modulePath).replace(`await import(${JSON.stringify(modulePath)})`, "await Promise.resolve({ default: BaseTransportImpl })");

  class BaseTransportImpl {
    async request(...args) {
      this.requestArgs = args;
      return args;
    }

    connect(...args) {
      this.connectArgs = args;
      return args;
    }
  }

  const [FilteredTransport] = await vm.runInNewContext(`(async () => {${generatedCode}})()`, { BaseTransportImpl, Headers });
  const transport = new FilteredTransport();
  const incomingHeaders = {
    Cookie: "session=kept; tunnel_phishing_protection=a=b; Tunnels.Relay.WebForwarding=x; prefs=ok",
    "X-Forwarded-For": "127.0.0.1",
    "x-forwarded-host": "devtunnel.invalid",
    "x-forwarded-proto": "https",
    "X-Original-Host": "wrong.invalid",
    Accept: "text/html",
  };
  const expectedHeaders = { cookie: "session=kept; prefs=ok", accept: "text/html" };
  const lowercase = headers => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

  await transport.request(new URL("https://youtube.com/"), "GET", null, incomingHeaders, undefined);
  assert.deepEqual(lowercase(transport.requestArgs[3]), expectedHeaders);

  const nativeHeaders = new Headers(incomingHeaders);
  await transport.request(new URL("https://youtube.com/"), "GET", null, nativeHeaders, undefined);
  assert.deepEqual(lowercase(transport.requestArgs[3]), expectedHeaders);

  transport.connect(
    new URL("wss://youtube.com/"),
    [],
    incomingHeaders,
    () => {},
    () => {},
    () => {},
    () => {},
  );
  assert.deepEqual(lowercase(transport.connectArgs[2]), expectedHeaders);
});
