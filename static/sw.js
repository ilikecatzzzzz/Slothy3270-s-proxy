importScripts("/assets/ultraviolet/uv.bundle.js");
importScripts("/assets/ultraviolet/uv.config.js");
importScripts(__uv$config.sw || "/assets/ultraviolet/uv.sw.js");
importScripts("/assets/scramjet/scramjet.all.js");
const { ScramjetServiceWorker } = $scramjetLoadWorker();

const uv = new UVServiceWorker();
const sj = new ScramjetServiceWorker();

function isYoutubeNoCookieHost(hostname) {
  return hostname === "youtube-nocookie.com" || hostname.endsWith(".youtube-nocookie.com");
}

sj.addEventListener("request", event => {
  if (isYoutubeNoCookieHost(event.url.hostname.toLowerCase())) {
    event.requestHeaders.referer = "https://youtube.com";
    event.requestHeaders.origin = "https://youtube.com";
  }
});

uv.on("request", event => {
  const request = event.data;
  if (request?.url && isYoutubeNoCookieHost(request.url.hostname.toLowerCase())) {
    request.headers.referer = "https://youtube.com";
    request.headers.origin = "https://youtube.com";
  }
});

const YOUTUBE_LINK_ROUTER = `<script data-youtube-link-router>
  (() => {
    document.addEventListener("click", event => {
      const anchor = event.target?.closest?.("a[href]");
      if (!anchor || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;
      let link;
      try {
        link = new URL(anchor.href);
      } catch {
        return;
      }
      if (link.hostname !== "youtube.com" && !link.hostname.endsWith(".youtube.com")) return;
      const watch = link.pathname === "/watch";
      const match = link.pathname.match(/^\\/shorts\\/([^/]+)\\/?$/);
      const id = watch ? link.searchParams.get("v") : match?.[1];
      if (!id) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const params = new URLSearchParams(link.searchParams);
      params.delete("v");
      params.set("v", id);
      const destination = "/embed.html?" + params + link.hash;
      if (window.parent !== window) {
        window.parent.postMessage({ type: "interstellar:tabs-navigate", value: destination }, "*");
      } else {
        location.assign(destination);
      }
    }, true);
  })();
</script>`;

function injectYoutubeLinkRouter(event) {
  if (!["document", "iframe"].includes(event.destination)) return;
  const hostname = event.url.hostname.toLowerCase();
  if (hostname !== "youtube.com" && !hostname.endsWith(".youtube.com")) return;
  const contentType = Object.entries(event.responseHeaders).find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
  if (!contentType.toLowerCase().includes("text/html") || typeof event.responseBody !== "string") return;
  if (event.responseBody.includes("data-youtube-link-router")) return;
  const html = event.responseBody;
  if (/<\/head\s*>/i.test(html)) {
    event.responseBody = html.replace(/<\/head\s*>/i, `${YOUTUBE_LINK_ROUTER}</head>`);
  } else if (/<\/body\s*>/i.test(html)) {
    event.responseBody = html.replace(/<\/body\s*>/i, `${YOUTUBE_LINK_ROUTER}</body>`);
  } else {
    event.responseBody = `${html}${YOUTUBE_LINK_ROUTER}`;
  }
}

sj.addEventListener("handleResponse", injectYoutubeLinkRouter);

sj.addEventListener("handleResponse", event => {
  const kind = event.rawResponse.rawHeaders?.["x-interstellar-block"];
  if (!kind) return;
  if (["document", "iframe"].includes(event.destination)) {
    const page = kind === "not-found" ? "/not-found.html" : "/block.html";
    event.status = 302;
    event.responseHeaders = { location: `${page}#${encodeURIComponent(`|${event.url.href}`)}` };
  } else {
    event.status = 500;
    event.responseHeaders = {};
  }
  event.statusText = "";
  event.responseBody = null;
});

const userKey = new URL(location).searchParams.get("userkey");

function notifyWispFailure() {
  self.clients.matchAll({ type: "window" }).then(clients => {
    for (const client of clients) client.postMessage({ type: "wisp-failed" });
  });
}

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", event => {
  event.respondWith(
    (async () => {
      await sj.loadConfig();

      if (await sj.route(event)) {
        try {
          return await sj.fetch(event);
        } catch (error) {
          const text = String(error?.message ?? error);
          if (/WebSocketConnectFailed|WsImplSocketClosed|websocket/i.test(text) && !text.includes("WispCloseReason")) notifyWispFailure();
          throw error;
        }
      }

      if (event.request.url.startsWith(`${location.origin}/uv/`)) {
        return await uv.fetch(event);
      }

      return await fetch(event.request);
    })(),
  );
});
