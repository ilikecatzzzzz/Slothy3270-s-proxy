import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("routes YouTube video links to the local embed page", async () => {
  const mainSource = await readFile(new URL("../static/assets/js/main.js", import.meta.url), "utf8");
  const start = mainSource.indexOf("function parseIncomingUrl(value) {");
  const end = mainSource.indexOf("\n\nwindow.parseIncomingUrl", start);
  assert.ok(start >= 0 && end > start, "incoming URL parser was not found");

  const context = { URL, URLSearchParams, window: {} };
  vm.runInNewContext(`${mainSource.slice(start, end)}; globalThis.parseIncomingUrl = parseIncomingUrl;`, context);
  const parseIncomingUrl = context.parseIncomingUrl;

  const parsedWatchUrl = parseIncomingUrl("https://www.youtube.com/watch?v=video123&list=playlist#t=30");
  assert.equal(parseIncomingUrl(parsedWatchUrl), parsedWatchUrl);
  const watch = new URL(parsedWatchUrl, "https://proxy.example");
  assert.equal(watch.pathname, "/embed.html");
  assert.equal(watch.searchParams.get("v"), "video123");
  assert.equal(watch.searchParams.get("list"), "playlist");
  assert.equal(watch.hash, "#t=30");

  const short = new URL(parseIncomingUrl("https://youtu.be/video123?si=share"), "https://proxy.example");
  assert.equal(short.pathname, "/embed.html");
  assert.equal(short.searchParams.get("v"), "video123");
  assert.equal(short.searchParams.get("si"), "share");

  const shorts = new URL(parseIncomingUrl("http://youtube.com/shorts/video123?feature=share"), "https://proxy.example");
  assert.equal(shorts.pathname, "/embed.html");
  assert.equal(shorts.searchParams.get("v"), "video123");
  assert.equal(shorts.searchParams.get("feature"), "share");

  assert.equal(parseIncomingUrl("youtube.com"), "https://youtube.com/");
  assert.equal(parseIncomingUrl("https://www.youtube.com/watch?list=playlist"), "https://youtube.com/watch?list=playlist");
  assert.equal(parseIncomingUrl("https://youtube.com/watch?v="), "https://youtube.com/watch?v=");
  assert.equal(parseIncomingUrl("https://youtube.com/"), "https://youtube.com/");
  assert.equal(parseIncomingUrl("https://www.youtube.com/shorts/"), "https://youtube.com/shorts/");
  assert.equal(parseIncomingUrl("https://www.youtube.com/embed/video123"), "https://youtube.com/embed/video123");
  assert.equal(parseIncomingUrl("https://youtu.be/"), "https://youtu.be/");
  assert.equal(parseIncomingUrl("https://example.com/watch?v=video123"), "https://example.com/watch?v=video123");
});

test("embed page routes the player through the selected proxy", async () => {
  const embedSource = await readFile(new URL("../static/embed.html", import.meta.url), "utf8");
  assert.match(embedSource, /style="position:fixed;inset:0;width:100%;height:100%;border:0"/);
  assert.match(embedSource, /allow="autoplay; fullscreen; encrypted-media" allowfullscreen/);
  const scripts = [...embedSource.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, "embed URL setup script was not found");

  const player = { src: "" };
  const error = { hidden: true, textContent: "" };
  const encoded = [];
  const context = {
    URL,
    URLSearchParams,
    encodeURIComponent,
    location: { search: "?v=video123&list=playlist", hash: "#t=30" },
    document: {
      getElementById(id) {
        return id === "player" ? player : error;
      },
    },
    window: {
      __serviceWorkerReady: Promise.resolve(true),
      __ready: Promise.resolve(),
      __urls: {
        encodeUrl(url) {
          encoded.push(url);
          return `/uv/scramjet/${encodeURIComponent(url)}`;
        },
      },
      store: { get: () => "sj" },
    },
    console,
  };
  await vm.runInNewContext(scripts[0][1], context);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(player.src.startsWith("/uv/scramjet/"), true);
  assert.equal(encoded.length, 1);
  const videoUrl = new URL(encoded[0]);
  assert.equal(videoUrl.pathname, "/embed/video123");
  assert.equal(videoUrl.searchParams.get("autoplay"), "1");
  assert.equal(videoUrl.searchParams.get("rel"), "0");
  assert.equal(videoUrl.searchParams.get("origin"), "https://youtube.com");
  assert.equal(videoUrl.searchParams.get("enablejsapi"), "1");
  assert.equal(videoUrl.searchParams.get("list"), "playlist");
  assert.equal(videoUrl.hash, "#t=30");
  assert.equal(error.hidden, true);

  const uvPlayer = { src: "" };
  const uvContext = {
    URL,
    URLSearchParams,
    encodeURIComponent,
    location: { search: "?v=video456", hash: "" },
    document: {
      getElementById(id) {
        return id === "player" ? uvPlayer : { hidden: true, textContent: "" };
      },
    },
    window: {
      __serviceWorkerReady: Promise.resolve(true),
      __ready: Promise.resolve(),
      store: { get: () => "uv" },
    },
    __uv$config: {
      prefix: "/custom-uv/",
      encodeUrl: url => `encoded-${encodeURIComponent(url)}`,
    },
    console,
  };
  await vm.runInNewContext(scripts[0][1], uvContext);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(uvPlayer.src, /^\/custom-uv\/encoded-/);
});

test("injects click routing into proxied YouTube HTML and redirects video links", async () => {
  const serviceWorkerSource = await readFile(new URL("../static/sw.js", import.meta.url), "utf8");
  const responseListeners = [];
  const scramjetListeners = {};
  const ultravioletListeners = {};
  class ScramjetServiceWorker {
    addEventListener(type, listener) {
      if (type === "handleResponse") responseListeners.push(listener);
      else scramjetListeners[type] = listener;
    }
  }
  class UVServiceWorker {
    on(type, listener) {
      ultravioletListeners[type] = listener;
    }
  }
  const context = {
    URL,
    importScripts() {},
    $scramjetLoadWorker: () => ({ ScramjetServiceWorker }),
    __uv$config: {},
    UVServiceWorker,
    location: "https://proxy.example/sw.js",
    self: { addEventListener() {}, clients: { matchAll: async () => [] } },
  };
  vm.runInNewContext(serviceWorkerSource, context);

  const scramjetRequest = { url: new URL("https://www.youtube-nocookie.com/embed/video123"), requestHeaders: {} };
  scramjetListeners.request(scramjetRequest);
  assert.equal(scramjetRequest.requestHeaders.referer, "https://youtube.com");
  assert.equal(scramjetRequest.requestHeaders.origin, "https://youtube.com");
  const otherScramjetRequest = { url: new URL("https://youtube.com/watch?v=video123"), requestHeaders: {} };
  scramjetListeners.request(otherScramjetRequest);
  assert.deepEqual(otherScramjetRequest.requestHeaders, {});

  const ultravioletRequest = {
    data: {
      url: new URL("https://youtube-nocookie.com/embed/video123"),
      headers: {},
    },
  };
  ultravioletListeners.request(ultravioletRequest);
  assert.equal(ultravioletRequest.data.headers.referer, "https://youtube.com");
  assert.equal(ultravioletRequest.data.headers.origin, "https://youtube.com");
  const otherUltravioletRequest = {
    data: { url: new URL("https://youtube.com/watch?v=video123"), headers: {} },
  };
  ultravioletListeners.request(otherUltravioletRequest);
  assert.deepEqual(otherUltravioletRequest.data.headers, {});

  const response = {
    destination: "document",
    url: new URL("https://www.youtube.com/"),
    responseHeaders: { "content-type": "text/html; charset=utf-8" },
    responseBody: "<html><head></head><body></body></html>",
    rawResponse: { rawHeaders: {} },
  };
  for (const listener of responseListeners) listener(response);
  assert.match(response.responseBody, /<head><script data-youtube-link-router>/);

  const [, script] = response.responseBody.match(/<script data-youtube-link-router>([\s\S]*?)<\/script>/);
  let clickListener;
  const messages = [];
  const windowObject = { parent: { postMessage: (message, origin) => messages.push({ message, origin }) } };
  const scriptContext = {
    URL,
    URLSearchParams,
    window: windowObject,
    document: {
      addEventListener(type, listener, capture) {
        assert.equal(type, "click");
        assert.equal(capture, true);
        clickListener = listener;
      },
    },
    location: { assign() {} },
  };
  vm.runInNewContext(script, scriptContext);

  let prevented = false;
  let propagationStopped = false;
  clickListener({
    target: {
      closest: () => ({
        href: "https://www.youtube.com/watch?v=video123&list=playlist",
        target: "",
        hasAttribute: () => false,
      }),
    },
    button: 0,
    defaultPrevented: false,
    preventDefault() {
      prevented = true;
    },
    stopImmediatePropagation() {
      propagationStopped = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(propagationStopped, true);
  clickListener({
    target: {
      closest: () => ({
        href: "https://www.youtube.com/shorts/video456?feature=share",
        target: "",
        hasAttribute: () => false,
      }),
    },
    button: 0,
    defaultPrevented: false,
    preventDefault() {},
    stopImmediatePropagation() {},
  });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].origin, "*");
  assert.equal(messages[0].message.type, "interstellar:tabs-navigate");
  const watchDestination = new URL(messages[0].message.value, "https://proxy.example");
  assert.equal(watchDestination.pathname, "/embed.html");
  assert.equal(watchDestination.searchParams.get("v"), "video123");
  assert.equal(watchDestination.searchParams.get("list"), "playlist");
  const shortsDestination = new URL(messages[1].message.value, "https://proxy.example");
  assert.equal(shortsDestination.pathname, "/embed.html");
  assert.equal(shortsDestination.searchParams.get("v"), "video456");
  assert.equal(shortsDestination.searchParams.get("feature"), "share");
});
