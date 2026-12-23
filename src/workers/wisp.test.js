import assert from "node:assert/strict";
import test from "node:test";
import { stripUntrustedProxyHeaders } from "./wisp.js";

test("strips reverse-proxy host and identity headers from Wisp upgrades", () => {
  const headers = {
    host: "invalid.internal",
    "x-forwarded-host": "codespaces.example",
    "x-forwarded-proto": "https",
    "x-forwarded-for": "203.0.113.1",
    "x-real-ip": "203.0.113.1",
    forwarded: "for=203.0.113.1;host=codespaces.example;proto=https",
    "x-original-host": "invalid.internal",
    origin: "https://proxy.example",
    upgrade: "websocket",
    "sec-websocket-key": "valid-key",
  };

  stripUntrustedProxyHeaders(headers);

  assert.deepEqual(headers, {
    origin: "https://proxy.example",
    upgrade: "websocket",
    "sec-websocket-key": "valid-key",
  });
});
