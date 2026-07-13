// unhat — anti-detect web fetch engine: URL → clean Markdown, auto-escalating
// HTTP → stealth browser through residential proxies, with an optional CAPTCHA solver.

export { Unblock } from "./engine.js";
export type { UnblockOptions, UnblockFetchOptions } from "./engine.js";

// Lower-level function API (same engine, no class).
export { retrieve } from "./engine-core.js";
export type { RenderMode, RetrieveOptions, RetrieveResult } from "./engine-core.js";

// Errors.
export { UnblockError } from "./http.js";
export type { UnblockErrorKind } from "./http.js";

// Browser lifecycle.
export { closeBrowser } from "./browser.js";

// CAPTCHA solver.
export { solverFromEnv } from "./solver.js";
export type { SolverConfig, SolverProvider, CaptchaKind } from "./solver.js";

// Proxy resolution (built on the official `proxyhat` SDK).
export { resolveProxySpec, hasProxy } from "./proxy.js";
export type { ProxySpec } from "./proxy.js";

// Markdown extraction utility.
export { htmlToMarkdown, looksLikeEmptyShell } from "./markdown.js";
