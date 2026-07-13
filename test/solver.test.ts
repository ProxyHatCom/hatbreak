import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.mock("undici", async (importOriginal) => {
  const actual = await importOriginal<typeof import("undici")>();
  return { ...actual, fetch: fetchMock };
});

const { solverFromEnv, solveChallenge } = await import("../src/solver.js");

function json(body: unknown) {
  return { status: 200, json: async () => body };
}

beforeEach(() => fetchMock.mockReset());

describe("solverFromEnv", () => {
  it("returns null without a key", () => {
    expect(solverFromEnv({})).toBeNull();
  });

  it("defaults to capsolver", () => {
    expect(solverFromEnv({ CAPTCHA_API_KEY: "k" })).toEqual({ provider: "capsolver", apiKey: "k" });
  });

  it("honors CAPTCHA_PROVIDER=2captcha", () => {
    expect(solverFromEnv({ CAPTCHA_API_KEY: "k", CAPTCHA_PROVIDER: "2captcha" })).toEqual({
      provider: "2captcha",
      apiKey: "k",
    });
  });
});

describe("solveChallenge (CapSolver)", () => {
  it("returns the token from a ready createTask response", async () => {
    fetchMock.mockResolvedValueOnce(json({ errorId: 0, status: "ready", solution: { token: "TS_TOKEN" } }));
    const token = await solveChallenge(
      { provider: "capsolver", apiKey: "k" },
      { kind: "turnstile", sitekey: "0xABC" },
      "https://site.example",
    );
    expect(token).toBe("TS_TOKEN");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("api.capsolver.com/createTask");
    const sent = JSON.parse((init as { body: string }).body);
    expect(sent.task.type).toBe("AntiTurnstileTaskProxyLess");
    expect(sent.task.websiteKey).toBe("0xABC");
  });

  it("throws a helpful error on a CapSolver error response", async () => {
    fetchMock.mockResolvedValueOnce(json({ errorId: 1, errorDescription: "Invalid key" }));
    await expect(
      solveChallenge({ provider: "capsolver", apiKey: "bad" }, { kind: "recaptcha", sitekey: "x" }, "https://x"),
    ).rejects.toThrow(/Invalid key/);
  });
});
