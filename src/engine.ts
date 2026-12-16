import { closeBrowser } from "./browser.js";
import { UnblockError } from "./http.js";
import { retrieve, type RenderMode, type RetrieveResult } from "./engine-core.js";
import type { SolverConfig } from "./solver.js";

export interface UnblockOptions {
  /** Environment to read proxy/solver config from. Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /** CAPTCHA solver config. Omit to auto-detect from CAPTCHA_API_KEY; `null` disables solving. */
  solver?: SolverConfig | null;
}

export interface UnblockFetchOptions {
  /** `auto` (default) HTTP→browser escalation, `http` fast-only, `browser` force render. */
  render?: RenderMode;
  /** Extract just the main article/content. Default true. */
  onlyMainContent?: boolean;
}

/**
 * The unhat engine: fetch any URL as clean Markdown, escalating from a fast HTTP
 * request to a real stealth browser through residential proxies, with an optional
 * CAPTCHA solver — all behind one call.
 *
 * ```ts
 * const ub = new Unblock();               // reads PROXYHAT_API_KEY / CAPTCHA_API_KEY from env
 * const page = await ub.fetch("https://example.com");
 * console.log(page.markdown, page.via);
 * await ub.close();
 * ```
 */
export class Unblock {
  private readonly env: NodeJS.ProcessEnv;
  private readonly solver?: SolverConfig | null;

  constructor(options: UnblockOptions = {}) {
    this.env = options.env ?? process.env;
    this.solver = options.solver;
  }

  /** Fetch a URL and return clean Markdown (+ links, final URL, how it was retrieved). */
  fetch(url: string, options: UnblockFetchOptions = {}): Promise<RetrieveResult> {
    return retrieve(url, { ...options, env: this.env, solver: this.solver });
  }

  /** Render a URL in a real browser and return a PNG screenshot. */
  async screenshot(url: string): Promise<Buffer> {
    const result = await retrieve(url, { screenshot: true, env: this.env, solver: this.solver });
    if (!result.screenshot) throw new UnblockError("No screenshot was captured", "No screenshot was captured", "render");
    return result.screenshot;
  }

  /** Close the shared headless browser (call on shutdown). */
  close(): Promise<void> {
    return closeBrowser();
  }
}
