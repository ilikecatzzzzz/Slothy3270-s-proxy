# Standalone Wisp Worker

This project is independent of the Cloudflare Pages frontend build. It uses the Workers-compatible `wisp-mux` protocol library with Cloudflare's Rust Workers runtime.

## Security behavior

- Accepts WebSocket upgrades only at `/wisp/`.
- Requires one `token` query parameter matching the `WISP_AUTH_TOKEN` Worker secret. Use a randomly generated secret of at least 32 bytes.
- Allows TCP only to `www.google.com`, `www.youtube.com`, `m.youtube.com`, `youtubei.googleapis.com`, `s.ytimg.com`, `i.ytimg.com`, and `googlevideo.com` plus its subdomains.
- Allows destination ports 80 and 443 only.
- Rejects UDP and other stream types.
- Limits each WebSocket connection to eight active TCP streams and bounds queued inbound WebSocket messages.

The token is part of the WebSocket URL, so treat it as a credential. Do not commit it or publish it in client-side source. Rotate it with `wrangler secret put WISP_AUTH_TOKEN` if it is exposed.

## Local development and deployment

Install Rust with the `wasm32-unknown-unknown` target and install the npm dependencies from this directory. The Wrangler build command installs `worker-build` and compiles the Rust Worker.

```sh
npm install
openssl rand -base64 32
npm run secret:put
npm run dev
```

Paste the generated token into the secret prompt. The endpoint is `wss://<worker-host>/wisp/?token=<URL-encoded-token>`.

Deploy separately from the Pages frontend:

```sh
npm run deploy
```

`npm run build` runs Wrangler's dry-run build. Nothing in this directory is included by the root Pages build.
