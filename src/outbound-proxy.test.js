import assert from "node:assert/strict";
import test from "node:test";
import { createWispTCPSocketClass } from "./outbound-proxy.js";

test("Wisp outbound TCP fails closed and sends hostnames to SOCKS for remote DNS", async () => {
  let connectionOptions;
  const TCPSocket = createWispTCPSocketClass({ proxy: {} }, async options => {
    connectionOptions = options;
    throw new Error("SOCKS server unavailable");
  });
  const socket = new TCPSocket("youtube.com", 443);

  await assert.rejects(socket.connect(), /direct outbound is disabled/);
  assert.equal(connectionOptions.destination.host, "youtube.com");
  assert.equal(connectionOptions.destination.port, 443);
});
