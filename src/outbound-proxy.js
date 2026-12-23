import http from "node:http";
import https from "node:https";
import { SocksClient } from "socks";
import { SocksProxyAgent } from "socks-proxy-agent";

const SOCKS_TIMEOUT_MS = 5000;

export function createWispTCPSocketClass(agent, createSocksConnection = options => SocksClient.createConnection(options)) {
  class DataQueue {
    constructor(maxSize) {
      this.max_size = maxSize;
      this.queue = [];
      this.waiters = [];
      this.closed = false;
    }

    put(data) {
      if (this.closed) return;
      this.queue.push(data);
      this.waiters.shift()?.();
    }

    async get() {
      if (this.queue.length) return this.queue.shift();
      if (this.closed) return null;
      await new Promise(resolve => this.waiters.push(resolve));
      return this.queue.shift() ?? null;
    }

    close() {
      this.closed = true;
      this.queue.length = 0;
      while (this.waiters.length) this.waiters.shift()();
    }

    get size() {
      return this.queue.length;
    }
  }

  return class OutboundTCPSocket {
    constructor(hostname, port) {
      this.hostname = hostname;
      this.port = port;
      this.recv_buffer_size = 128;
      this.data_queue = new DataQueue(this.recv_buffer_size);
      this.socket = null;
      this.paused = false;
    }

    async connect() {
      try {
        const result = await createSocksConnection({
          proxy: agent.proxy,
          destination: { host: this.hostname, port: this.port },
          command: "connect",
          timeout: SOCKS_TIMEOUT_MS,
        });
        this.socket = result.socket;
      } catch (error) {
        throw new Error(`SOCKS proxy connection to ${this.hostname}:${this.port} failed; direct outbound is disabled.`, { cause: error });
      }

      this.socket.setNoDelay(true);
      this.socket.on("data", data => this.data_queue.put(data));
      this.socket.on("close", () => {
        this.data_queue.close();
        this.socket = null;
      });
      this.socket.on("error", error => {
        console.warn(`Outbound TCP connection to ${this.hostname}:${this.port} ended with error: ${error.code ?? error.message}`);
      });
      this.socket.on("end", () => {
        if (!this.socket) return;
        this.socket.destroy();
        this.socket = null;
      });
    }

    recv() {
      return this.data_queue.get();
    }

    send(data) {
      return new Promise(resolve => this.socket.write(data, resolve));
    }

    close() {
      if (!this.socket) return;
      this.socket.end();
      this.socket = null;
    }

    pause() {
      if (this.data_queue.size >= this.data_queue.max_size && this.socket) {
        this.socket.pause();
        this.paused = true;
      }
    }

    resume() {
      if (this.socket && this.paused) {
        this.socket.resume();
        this.paused = false;
      }
    }
  };
}

export function configureOutboundSocksProxy(proxyUrl, wisp) {
  if (!proxyUrl?.trim()) throw new Error("OUTBOUND_SOCKS_PROXY is required; direct outbound connections are disabled.");
  try {
    if (new URL(proxyUrl.trim()).protocol !== "socks5h:") {
      throw new Error("OUTBOUND_SOCKS_PROXY must use socks5h for remote DNS resolution.");
    }
    const agent = new SocksProxyAgent(proxyUrl.trim(), { timeout: SOCKS_TIMEOUT_MS });
    http.globalAgent = agent;
    https.globalAgent = agent;
    wisp.options.allow_udp_streams = false;

    return {
      agent,
      TCPSocket: createWispTCPSocketClass(agent),
    };
  } catch (error) {
    throw new Error("Invalid OUTBOUND_SOCKS_PROXY; refusing direct outbound connections.", { cause: error });
  }
}
