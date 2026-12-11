/**
 * The storefront's request client: query strings, sessions renewed once on expiry, and how errors and empty
 * replies come back. Every portal screen goes through it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api, { ApiError, getApiBaseUrl, resolveApiUrl } from "@/api/client";

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let replies: Response[] = [];
const reply = (status: number, body?: unknown, contentType = "application/json") =>
  new Response(body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": contentType } });

beforeEach(() => {
  calls = [];
  replies = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = replies.shift();
    if (!next) throw new Error(`no reply queued for ${url}`);
    return next;
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("requests", () => {
  it("sends cookies, asks for JSON, and builds query strings including lists, skipping blanks", async () => {
    replies.push(reply(200, { success: true }));
    await api.get("/products", { page: 2, tag: ["milk", "eggs"], search: undefined, inStock: true });
    const url = new URL(calls[0].url);
    expect(url.pathname.endsWith("/products")).toBe(true);
    expect(url.searchParams.getAll("tag")).toEqual(["milk", "eggs"]);
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.has("search")).toBe(false);
    expect(calls[0].init.credentials).toBe("include");
    expect(new Headers(calls[0].init.headers).get("Accept")).toBe("application/json");
  });

  it("sends JSON bodies with a JSON content type, and files without one", async () => {
    replies.push(reply(200, {}), reply(200, {}));
    await api.post("/portal/support-requests", { subject: "Hi" });
    expect(new Headers(calls[0].init.headers).get("Content-Type")).toBe("application/json");
    const form = new FormData();
    form.append("file", "x");
    await api.postForm("/portal/support-requests", form);
    expect(new Headers(calls[1].init.headers).get("Content-Type")).toBeNull();
  });

  it("turns server-relative file paths into full addresses and leaves full ones alone", () => {
    expect(resolveApiUrl("/media/catalogue/a.png")).toBe(`${getApiBaseUrl().replace(/\/api\/?$/, "")}/media/catalogue/a.png`);
    expect(resolveApiUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(resolveApiUrl("")).toBe("");
  });
});

describe("expired sessions", () => {
  it("renews once and retries when a portal request meets an expired pass", async () => {
    replies.push(reply(401, { message: "Invalid or expired token" }), reply(200, { success: true }), reply(200, { success: true, data: { ok: 1 } }));
    const res = await api.get<{ data: { ok: number } }>("/portal/addresses");
    expect(res.data.ok).toBe(1);
    expect(calls.map((c) => new URL(c.url).pathname.replace(/^.*\/api/, ""))).toEqual(["/portal/addresses", "/portal/auth/refresh", "/portal/addresses"]);
  });

  it("gives up with the original error when renewal is refused", async () => {
    replies.push(reply(401, { message: "Invalid or expired token" }), reply(401, { message: "Refresh token required" }));
    await expect(api.get("/portal/addresses")).rejects.toMatchObject({ status: 401, message: "Invalid or expired token" });
    expect(calls).toHaveLength(2);
  });

  it("carries on when another tab renewed a moment earlier, instead of signing out", async () => {
    replies.push(
      reply(401, { message: "Invalid or expired token" }),
      reply(401, { success: false, message: "Session was just renewed in another tab", error: { code: "CUSTOMER_REFRESH_JUST_ROTATED" } }),
      reply(200, { success: true, data: { ok: 2 } }),
    );
    const res = await api.get<{ data: { ok: number } }>("/portal/addresses");
    expect(res.data.ok).toBe(2);
    expect(calls).toHaveLength(3);
  });

  it("shares one renewal between requests that expire together", async () => {
    let refreshes = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/portal/auth/refresh")) { refreshes += 1; await new Promise((r) => setTimeout(r, 10)); return reply(200, {}); }
      return refreshes ? reply(200, { success: true }) : reply(401, { message: "expired" });
    });
    await Promise.all([api.get("/portal/addresses"), api.get("/portal/auth/me"), api.get("/portal/orders")]);
    expect(refreshes).toBe(1);
  });

  it("does not renew for sign-in or other public account requests", async () => {
    replies.push(reply(401, { message: "Invalid email or password" }));
    await expect(api.post("/portal/auth/login", { email: "a", password: "b" })).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });
});

describe("answers", () => {
  it("uses the server's message, a plain-text body, or a status line for errors", async () => {
    replies.push(reply(400, { message: "We do not currently deliver to that postcode." }));
    await expect(api.post("/portal/addresses", {})).rejects.toMatchObject({ message: "We do not currently deliver to that postcode.", status: 400 });
    replies.push(reply(502, "Bad gateway", "text/plain"));
    await expect(api.get("/products")).rejects.toMatchObject({ message: "Bad gateway", status: 502 });
    replies.push(reply(500, undefined, "text/plain"));
    await expect(api.get("/products")).rejects.toMatchObject({ message: "Request failed with status 500" });
  });

  it("returns an empty object for a success without JSON", async () => {
    replies.push(reply(204, undefined, "text/plain"));
    expect(await api.post("/portal/auth/logout")).toEqual({});
  });
});
