import { fetch, ProxyAgent } from "undici";
import { detectBlock } from "./blocks.js";
import { hasProxy, resolveProxySpec } from "./proxy.js";
import { assertFetchable, assertHostDnsPublic } from "./ssrf.js";

/**
 * Error thrown when a page cannot be retrieved. `userMessage` is written for the
 * LLM/agent that called the tool — when a block happens without proxies, it *is*
 * the funnel: it tells the user exactly how to get past the block with residential IPs.
 * `blocked` marks anti-bot blocks (used to decide whether to escalate to a browser).
 */
export type UnblockErrorKind = "block" | "network" | "http" | "proxy" | "render";

export class UnblockError extends Error {
  constructor(
    message: string,
    readonly userMessage: string,
    readonly kind: UnblockErrorKind = "http",
  ) {
    super(message);
    this.name = "UnblockError";
  }

  /** Anti-bot block (as opposed to a genuine 404 or a missing host). */
  get blocked(): boolean {
    return this.kind === "block";
  }
}

export interface FetchResult {
  /** Final URL after redirects. */
  url: string;
  status: number;
  contentType: string;
  body: string;
  /** How the page was retrieved, for transparency in tool output. */
  via: string;
}

export interface FetchOptions {
  timeoutMs?: number;
  /** Retries through the proxy after a block (rotating IPs). Default 2. */
  maxProxyRetries?: number;
  env?: NodeJS.ProcessEnv;
}

// A believable desktop UA. Real residential IPs plus a normal UA is what gets
// through most bot walls; a missing/obviously-bot UA gets flagged on its own.
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

// Redirect budget for the manual follower below (matches the WHATWG fetch limit).
const MAX_REDIRECTS = 20;

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * Fetch following redirects MANUALLY so the SSRF guard runs on *every* hop. With
 * undici's `redirect:"follow"` a public URL that 30x-redirects to 127.0.0.1 or
 * 169.254.169.254 would be reached before any check; here each `Location` is
 * re-validated (URL-literal guard + DNS-rebinding guard) before we follow it.
 * Returns the final (non-redirect) response together with the URL it came from.
 */
async function fetchFollowingRedirects(
  startUrl: string,
  init: Parameters<typeof fetch>[1],
): Promise<{ res: Awaited<ReturnType<typeof fetch>>; finalUrl: string }> {
  let current = startUrl;
  for (let hop = 0; ; hop++) {
    const res = await fetch(current, { ...init, redirect: "manual" });
    const location = isRedirectStatus(res.status) ? res.headers.get("location") : null;
    if (!location) return { res, finalUrl: current };
    if (hop >= MAX_REDIRECTS) {
      throw new UnblockError(
        `too many redirects (>${MAX_REDIRECTS}) fetching ${startUrl}`,
        `${safeHost(startUrl)} redirected too many times.`,
      );
    }
    const next = new URL(location, current).toString();
    try {
      assertFetchable(next); // SSRF guard on the redirect target (IP literals).
      await assertHostDnsPublic(new URL(next).hostname); // …and its resolved IPs.
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new UnblockError(`unsafe redirect fetching ${startUrl}: ${reason}`, reason);
    }
    current = next;
  }
}

function proxyHint(host: string, reason: string): string {
  return (
    `${host} blocked this request (${reason}). This site uses bot detection that ` +
    `filters datacenter/server IPs. Route the request through residential IPs to get past it:\n` +
    `  • Simplest: set PROXYHAT_API_KEY — unhat auto-selects a residential sub-user. ` +
    `Get a key (free trial) at https://proxyhat.com\n` +
    `  • Or set PROXYHAT_USERNAME + PROXYHAT_PASSWORD (your dashboard proxy credentials).\n` +
    `  • Or set PROXY_URL to any http(s) proxy you already have.`
  );
}

function stillBlockedHint(host: string, reason: string): string {
  return (
    `${host} is still blocking us (${reason}) even through the configured proxy. ` +
    `This is a heavily protected target. Try: a residential exit in the site's home ` +
    `country (PROXYHAT_COUNTRY), a higher AI-filter tier (PROXYHAT_FILTER=high), or a ` +
    `sticky session (PROXYHAT_STICKY=30m). See https://proxyhat.com for options.`
  );
}

/**
 * Fetch a URL as text, transparently retrying through residential proxies when
 * the target blocks us. Throws {@link UnblockError} with a user-facing message
 * (the funnel) when the page can't be retrieved.
 */
export async function fetchPage(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  const { timeoutMs = 30_000, maxProxyRetries = 2, env = process.env } = options;
  assertFetchable(url); // SSRF guard: refuse internal/loopback/metadata targets.
  await assertHostDnsPublic(new URL(url).hostname); // …and hosts that resolve to them (rebinding).
  const host = safeHost(url);
  const proxied = hasProxy(env);

  // Resolve the proxy spec once (may call the ProxyHat API for API-key mode). A
  // fresh dispatcher is built per attempt below so rotating IPs actually rotate.
  let spec = null;
  if (proxied) {
    try {
      spec = await resolveProxySpec(env);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new UnblockError(`proxy setup failed: ${reason}`, reason, "proxy");
    }
  }

  // Attempt 0 = direct if no proxy configured, else straight through the proxy.
  // Each subsequent attempt rebuilds the proxy agent to encourage a fresh IP.
  const totalAttempts = spec ? maxProxyRetries + 1 : 1;
  let lastBlockReason = "bot detection";

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    const proxy = spec ? { agent: new ProxyAgent(spec.uri), label: spec.label } : null;

    let res;
    let finalUrl = url;
    try {
      const out = await fetchFollowingRedirects(url, {
        headers: {
          "user-agent": DEFAULT_UA,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(timeoutMs),
        ...(proxy ? { dispatcher: proxy.agent } : {}),
      });
      res = out.res;
      finalUrl = out.finalUrl;
    } catch (err) {
      // An SSRF/redirect refusal is a hard stop — never retry it or mask it as a network error.
      if (err instanceof UnblockError) throw err;
      // Network/timeout error. If we have more proxy attempts, try again.
      if (attempt < totalAttempts - 1) continue;
      const reason = err instanceof Error ? err.message : String(err);
      throw new UnblockError(
        `network error fetching ${url}: ${reason}`,
        `Could not reach ${host}: ${reason}. ` +
          (proxied ? "The proxy connection may have failed — check your credentials." : ""),
        "network",
      );
    }

    const contentType = res.headers.get("content-type") ?? "";
    const body = await res.text();
    const block = detectBlock(res.status, body);

    if (block.blocked) {
      lastBlockReason = block.reason ?? "bot detection";
      if (!proxied) {
        // No proxy configured — this is the funnel moment.
        throw new UnblockError(`blocked fetching ${url}: ${lastBlockReason}`, proxyHint(host, lastBlockReason), "block");
      }
      // Proxy configured: keep trying with fresh IPs.
      if (attempt < totalAttempts - 1) continue;
      throw new UnblockError(
        `blocked fetching ${url} after ${totalAttempts} attempts: ${lastBlockReason}`,
        stillBlockedHint(host, lastBlockReason),
        "block",
      );
    }

    // A genuine (non-block) HTTP error — surface it plainly.
    if (res.status >= 400) {
      throw new UnblockError(
        `HTTP ${res.status} fetching ${url}`,
        `${host} returned HTTP ${res.status}. The page may not exist or requires authentication.`,
      );
    }

    return {
      url: res.url || finalUrl,
      status: res.status,
      contentType,
      body,
      via: proxy ? proxy.label : "direct connection",
    };
  }

  // Unreachable in practice; keeps the type checker happy.
  throw new UnblockError(`failed to fetch ${url}`, proxyHint(host, lastBlockReason));
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
