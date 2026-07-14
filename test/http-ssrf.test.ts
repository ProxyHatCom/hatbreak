import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock `fetch` from undici (keep the real ProxyAgent) and DNS resolution so the
// SSRF redirect + DNS-rebinding guards can be exercised fully offline.
const fetchMock = vi.fn();
vi.mock("undici", async (importOriginal) => {
  const actual = await importOriginal<typeof import("undici")>();
  return { ...actual, fetch: fetchMock };
});

const lookupMock = vi.fn();
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));

const { fetchPage, UnblockError } = await import("../src/http.js");

interface FakeResponse {
  status: number;
  body?: string;
  contentType?: string;
  url?: string;
  location?: string;
}

function fakeResponse({ status, body = "", contentType = "text/html", url = "", location }: FakeResponse) {
  return {
    status,
    url,
    headers: {
      get: (k: string) => {
        const key = k.toLowerCase();
        if (key === "content-type") return contentType;
        if (key === "location") return location ?? null;
        return null;
      },
    },
    text: async () => body,
  };
}

// By default hosts resolve to a public IP so the DNS guard is a no-op.
beforeEach(() => {
  fetchMock.mockReset();
  lookupMock.mockReset();
  lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("fetchPage SSRF hardening", () => {
  it("blocks a public URL that redirects to a private/loopback IP", async () => {
    // A 302 whose Location points at loopback — must be refused before it is followed.
    fetchMock.mockResolvedValueOnce(fakeResponse({ status: 302, location: "http://127.0.0.1/admin" }));
    const err = await fetchPage("https://public.example", { env: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(UnblockError);
    expect((err as Error).message).toMatch(/unsafe redirect/);
    expect((err as InstanceType<typeof UnblockError>).userMessage).toMatch(/private|internal|Refusing/);
    // Only the redirect response was fetched; the loopback hop was never followed.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks a public URL that redirects to the cloud-metadata IP", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse({ status: 301, location: "http://169.254.169.254/latest/meta-data" }));
    const err = await fetchPage("https://public.example", { env: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(UnblockError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks a hostname that resolves to a private IP (DNS rebinding)", async () => {
    lookupMock.mockResolvedValue([{ address: "10.0.0.7", family: 4 }]);
    const err = await fetchPage("https://internal.rebind.example", { env: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/private|internal|Refusing/);
    // Rejected purely on DNS — the network fetch is never attempted.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows a normal public redirect to a public host and returns the content", async () => {
    fetchMock
      .mockResolvedValueOnce(fakeResponse({ status: 302, location: "https://other.example/final" }))
      .mockResolvedValueOnce(fakeResponse({ status: 200, body: "<h1>arrived</h1>" }));
    const res = await fetchPage("https://public.example", { env: {} });
    expect(res.body).toContain("arrived");
    expect(res.url).toBe("https://other.example/final");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is best-effort: a DNS resolution failure does not block a normal public host", async () => {
    lookupMock.mockRejectedValue(new Error("ENOTFOUND"));
    fetchMock.mockResolvedValueOnce(fakeResponse({ status: 200, body: "<h1>ok</h1>" }));
    const res = await fetchPage("https://public.example", { env: {} });
    expect(res.body).toContain("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
