/**
 * A strict fake of the Levants API for storefront tests. It replaces the browser's fetch, so the storefront's
 * own request code stays real (including its refresh-and-retry on 401). Like the server it stands in for:
 *
 * - a handler can only be registered for a route the server has (serverContract/routes.json);
 * - errors are built from the server's message catalogue (serverContract/messages.json);
 * - any request without a handler fails the test that made it.
 */

import { afterEach, beforeEach, vi } from "vitest";
import serverRoutes from "./serverContract/routes.json";
import serverMessages from "./serverContract/messages.json";

export type FakeRequest = { method: string; path: string; params: Record<string, string>; query: Record<string, string>; body: any };
export type FakeReply = { status: number; body: unknown };
type Handler = FakeReply | ((req: FakeRequest) => FakeReply | Promise<FakeReply>);

const ROUTES = (serverRoutes as string[]).map((line) => {
  const [method, fullPath] = line.split(" :: ")[0].split(" ");
  return { method, path: fullPath.replace(/^\/api/, "") };
});
const MESSAGES = new Map((serverMessages as { code: string; status: number; message: string }[]).map((m) => [m.code, m]));

const toMatcher = (pattern: string) => {
  const names: string[] = [];
  const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:(\w+)/g, (_, name) => { names.push(name); return "([^/]+)"; });
  const regex = new RegExp(`^${source}$`);
  return (path: string) => {
    const found = regex.exec(path);
    return found ? Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(found[i + 1])])) : null;
  };
};

export const ok = (data: unknown = null, message?: string, status = 200): FakeReply => ({
  status, body: { success: true, ...(message ? { message } : {}), ...(data !== null ? { data } : {}) },
});

/** An error exactly as the server sends a catalogue code. */
export const fail = (code: string, extra: { data?: unknown; params?: Record<string, string> } = {}): FakeReply => {
  const entry = MESSAGES.get(code);
  if (!entry) throw new Error(`fakeApi: "${code}" is not in the server message catalogue`);
  if (entry.status >= 500) {
    return { status: entry.status, body: { success: false, message: MESSAGES.get("INTERNAL_ERROR")!.message, data: null, error: { code: "INTERNAL_ERROR" } } };
  }
  const message = entry.message.replace(/\{(\w+)\}/g, (whole, name) => extra.params?.[name] ?? whole);
  return { status: entry.status, body: { success: false, message, data: extra.data ?? null, error: { code } } };
};

/** A validation error with the validator's field wording. */
export const invalid = (fieldMessage: string): FakeReply => ({
  status: 400, body: { success: false, message: fieldMessage, data: null, error: { code: "VALIDATION_FAILED" } },
});

export const NETWORK_DOWN = Symbol("network down");

export const deferred = (reply: FakeReply) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { handler: async () => { await gate; return reply; }, release };
};

class FakeApi {
  private handlers: { method: string; match: ReturnType<typeof toMatcher>; handler: any; once: boolean }[] = [];
  readonly log: FakeRequest[] = [];
  readonly unexpected: string[] = [];

  on(method: string, pattern: string, handler: Handler | typeof NETWORK_DOWN) { return this.register(method, pattern, handler, false); }
  once(method: string, pattern: string, handler: Handler | typeof NETWORK_DOWN) { return this.register(method, pattern, handler, true); }

  private register(method: string, pattern: string, handler: unknown, once: boolean) {
    const upper = method.toUpperCase();
    if (!ROUTES.some((route) => route.method === upper && route.path === pattern)) {
      throw new Error(`fakeApi: ${upper} /api${pattern} is not a route on the server (serverContract/routes.json)`);
    }
    this.handlers.unshift({ method: upper, match: toMatcher(pattern), handler, once });
    return this;
  }

  calls(method: string, pattern: string) {
    const match = toMatcher(pattern);
    return this.log.filter((req) => req.method === method.toUpperCase() && match(req.path));
  }

  reset() { this.handlers = []; this.log.length = 0; this.unexpected.length = 0; }

  readonly fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), "http://fake.local");
    const method = (init.method || "GET").toUpperCase();
    const path = url.pathname.replace(/^\/api/, "");
    const body = typeof init.body === "string" && init.body ? JSON.parse(init.body) : null;
    const index = this.handlers.findIndex((h) => h.method === method && h.match(path));
    const entry = index >= 0 ? this.handlers[index] : null;
    const req: FakeRequest = { method, path, params: entry ? entry.match(path)! : {}, query: Object.fromEntries(url.searchParams), body };
    this.log.push(req);
    if (!entry) {
      this.unexpected.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
      return new Response(JSON.stringify({ success: false, message: `fakeApi: no handler for ${method} ${path}` }), { status: 599 as number, headers: { "content-type": "application/json" } });
    }
    if (entry.once) this.handlers.splice(index, 1);
    const reply = typeof entry.handler === "function" ? await entry.handler(req) : entry.handler;
    if (reply === NETWORK_DOWN) throw new TypeError("Failed to fetch");
    const status = (reply as FakeReply).status;
    return new Response(status === 204 ? null : JSON.stringify((reply as FakeReply).body), { status, headers: { "content-type": "application/json" } });
  };
}

export const api = new FakeApi();

/** Install the fake for every test in the file; a request nobody expected fails the test. */
export const installFakeApi = () => {
  beforeEach(() => {
    api.reset();
    vi.stubGlobal("fetch", api.fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    const unexpected = api.unexpected.splice(0);
    if (unexpected.length) throw new Error(`fakeApi: unexpected requests:\n  ${unexpected.join("\n  ")}`);
  });
  return api;
};
