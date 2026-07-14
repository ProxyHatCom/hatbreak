import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser } from "patchright";
import { humanize } from "./humanize.js";
import type { ProxySpec } from "./proxy.js";
import { type SolverConfig, trySolveCaptcha } from "./solver.js";
import { assertFetchable, assertHostDnsPublic } from "./ssrf.js";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

export interface RenderResult {
  html: string;
  finalUrl: string;
  status: number;
  screenshot?: Buffer;
}

export interface RenderOptions {
  proxy?: ProxySpec | null;
  timeoutMs?: number;
  /** Scroll the page to trigger lazy-loaded content. Default true. */
  scroll?: boolean;
  /** Capture a PNG screenshot of the viewport. Default false. */
  screenshot?: boolean;
  /**
   * Block images/media/fonts to save (metered) residential bandwidth. Default
   * false: some JS-heavy / anti-bot sites break or serve stripped content when
   * resources are blocked, so full loading is the safe default.
   */
  blockAssets?: boolean;
  /** Perform human-like mouse/scroll behavior (helps behavioral checks). Default true. */
  humanize?: boolean;
  /** Optional CAPTCHA solver — solves interactive challenges if one appears. */
  solver?: SolverConfig | null;
}

let browserPromise: Promise<Browser> | null = null;

/** Download Patchright's Chromium on first use (lazy — keeps `npx` install light). */
async function installChromium(): Promise<void> {
  const pkgJson = require.resolve("patchright/package.json");
  const cli = path.join(path.dirname(pkgJson), "cli.js");
  console.error("unhat: downloading Chromium for browser mode (one-time, ~150MB)…");
  await execFileAsync(process.execPath, [cli, "install", "chromium"], { timeout: 300_000 });
}

/** Launch (or reuse) a single headless browser, downloading Chromium if missing. */
async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = (async () => {
      try {
        return await chromium.launch({ headless: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/executable doesn.?t exist|install|download/i.test(msg)) {
          await installChromium();
          return chromium.launch({ headless: true });
        }
        throw err;
      }
    })();
    browserPromise.catch(() => {
      browserPromise = null; // allow a later retry if launch failed
    });
  }
  return browserPromise;
}

async function autoScroll(page: import("patchright").Page): Promise<void> {
  await page
    .evaluate(async () => {
      await new Promise<void>((resolve) => {
        let total = 0;
        const step = 600;
        const timer = setInterval(() => {
          window.scrollBy(0, step);
          total += step;
          if (total >= document.body.scrollHeight || total > 15000) {
            clearInterval(timer);
            resolve();
          }
        }, 100);
      });
    })
    .catch(() => {});
}

/**
 * Render a URL in a real (stealth-patched) browser and return the final HTML.
 * A fresh context per call keeps sessions isolated and, for rotating proxies,
 * yields a fresh residential IP each time.
 */
export async function renderPage(url: string, options: RenderOptions = {}): Promise<RenderResult> {
  const {
    proxy,
    timeoutMs = 45_000,
    scroll = true,
    screenshot = false,
    blockAssets = false,
    humanize: doHumanize = true,
    solver = null,
  } = options;

  // SSRF guard for the browser path: validate the ENTRY host (URL-literal +
  // DNS-rebinding) before navigating. NOTE: this covers the initial target only —
  // in-page redirects/subresources during navigation are not intercepted here, so
  // the browser path is a weaker guarantee than the HTTP path's per-hop check.
  assertFetchable(url);
  await assertHostDnsPublic(new URL(url).hostname);

  const browser = await getBrowser();

  const context = await browser.newContext({
    ...(proxy ? { proxy: { server: proxy.server, username: proxy.username, password: proxy.password } } : {}),
    locale: "en-US",
    viewport: { width: 1366, height: 768 },
    ignoreHTTPSErrors: true,
  });

  // Optionally skip images/media/fonts to save (metered) residential bandwidth.
  // Off by default and never when capturing a screenshot.
  if (blockAssets && !screenshot) {
    await context.route("**/*", (route) => {
      const type = route.request().resourceType();
      if (type === "image" || type === "media" || type === "font") route.abort().catch(() => {});
      else route.continue().catch(() => {});
    });
  }

  try {
    const page = await context.newPage();
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    // Let SPA/network settle.
    await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {});

    // Behavioral signals, then an optional interactive-CAPTCHA solve as a last resort.
    if (doHumanize) await humanize(page);
    if (solver) {
      const solved = await trySolveCaptcha(page, solver, page.url() || url);
      if (solved) await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    }

    if (scroll) await autoScroll(page);
    await page.waitForTimeout(400);

    const html = await page.content();
    const shot = screenshot ? await page.screenshot({ type: "png" }) : undefined;
    return {
      html,
      finalUrl: page.url() || url,
      status: resp?.status() ?? 0,
      ...(shot ? { screenshot: shot } : {}),
    };
  } finally {
    await context.close().catch(() => {});
  }
}

/** Close the shared browser (for graceful shutdown / tests). */
export async function closeBrowser(): Promise<void> {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    browserPromise = null;
    await b?.close().catch(() => {});
  }
}
