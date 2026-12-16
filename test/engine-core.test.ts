import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock at the http/browser boundary only (as test/http.test.ts mocks undici):
// stub the HTTP fetch primitive and the browser renderer, keep everything else
// (markdown extraction, block detection, SSRF guard, proxy/solver) real so the
// escalation *decisions* in retrieve() are what's under test — no Chromium, no network.
const fetchPageMock = vi.fn();
vi.mock("../src/http.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/http.js")>();
  return { ...actual, fetchPage: fetchPageMock }; // keep the real UnblockError class.
});

const renderMock = vi.fn();
vi.mock("../src/browser.js", () => ({ renderPage: renderMock, closeBrowser: vi.fn() }));

const { retrieve } = await import("../src/engine-core.js");
const { UnblockError } = await import("../src/http.js");

function httpResult(body: string, over: Partial<Record<string, unknown>> = {}) {
  return {
    url: "https://site.example/",
    status: 200,
    contentType: "text/html",
    body,
    via: "direct connection",
    ...over,
  };
}

// A full, content-rich document so real Readability/turndown extraction yields the
// marker text (a bare fragment gets discarded as too short and extracts to nothing).
function rendered(marker: string) {
  const html =
    "<html><head><title>Rendered</title></head><body><article><h1>Rendered</h1><p>" +
    `${marker}. ` +
    "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor. ".repeat(12) +
    "</p></article></body></html>";
  return { html, finalUrl: "https://site.example/", status: 200 };
}

const SPA_SHELL =
  '<html><head><title>App</title></head><body><div id="root"></div>' +
  '<script src="/app.js"></script><script src="/vendor.js"></script></body></html>';
const RICH_ARTICLE =
  "<html><head><title>News</title></head><body><article><h1>Real Article</h1><p>" +
  "Lorem ipsum dolor sit amet consectetur adipiscing elit. ".repeat(20) +
  "</p></article></body></html>";

beforeEach(() => {
  fetchPageMock.mockReset();
  renderMock.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("retrieve() escalation orchestration", () => {
  it("escalates an empty SPA/JS shell to the browser path", async () => {
    fetchPageMock.mockResolvedValueOnce(httpResult(SPA_SHELL));
    renderMock.mockResolvedValueOnce(rendered("Loaded via browser"));

    const res = await retrieve("https://site.example", { env: {} });

    expect(fetchPageMock).toHaveBeenCalledTimes(1);
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(res.markdown).toContain("Loaded via browser");
    expect(res.via).toMatch(/SPA/);
  });

  it("escalates an anti-bot block (with a proxy configured) to the browser path", async () => {
    fetchPageMock.mockRejectedValueOnce(new UnblockError("blocked", "blocked hint", "block"));
    renderMock.mockResolvedValueOnce(rendered("unblocked content"));

    const res = await retrieve("https://site.example", { env: { PROXY_URL: "http://u:p@host:8080" } });

    expect(fetchPageMock).toHaveBeenCalledTimes(1);
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(res.markdown).toContain("unblocked content");
    expect(res.via).toMatch(/unblock/);
  });

  it("does NOT escalate a clean, content-rich HTTP response", async () => {
    fetchPageMock.mockResolvedValueOnce(httpResult(RICH_ARTICLE));

    const res = await retrieve("https://site.example", { env: {} });

    expect(fetchPageMock).toHaveBeenCalledTimes(1);
    expect(renderMock).not.toHaveBeenCalled();
    expect(res.via).toBe("direct connection");
    expect(res.markdown).toContain("Real Article");
  });

  it("never fetches an SSRF-refused URL (guard fires before any I/O)", async () => {
    await expect(retrieve("http://169.254.169.254/latest/meta-data", { env: {} })).rejects.toThrow(/private|internal/);

    expect(fetchPageMock).not.toHaveBeenCalled();
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("normalizes a city-without-region proxy error to UnblockError in browser mode", async () => {
    const env = { PROXYHAT_USERNAME: "u", PROXYHAT_PASSWORD: "p", PROXYHAT_CITY: "new_york_city" };
    const err = await retrieve("https://site.example", { render: "browser", env }).catch((e) => e);
    expect(err).toBeInstanceOf(UnblockError);
    expect(err.kind).toBe("proxy");
    expect(err.message).toMatch(/PROXYHAT_REGION/);
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("reports a browser render failure as kind render", async () => {
    renderMock.mockRejectedValue(new Error("boom"));
    const err = await retrieve("https://site.example", { render: "browser", env: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(UnblockError);
    expect(err.kind).toBe("render");
  });

  it("wraps an SSRF-refused URL in UnblockError", async () => {
    await expect(retrieve("http://127.0.0.1/", { env: {} })).rejects.toBeInstanceOf(UnblockError);
  });

  it("solver: null disables the env-configured solver", async () => {
    renderMock.mockResolvedValue(rendered("ok"));
    const env = { CAPTCHA_API_KEY: "k", CAPTCHA_PROVIDER: "capsolver" };
    await retrieve("https://site.example", { render: "browser", env, solver: null });
    expect(renderMock.mock.calls[0]![1].solver).toBeNull();
    await retrieve("https://site.example", { render: "browser", env });
    expect(renderMock.mock.calls[1]![1].solver).not.toBeNull();
  });
});
