import { fetch } from "undici";
import type { Page } from "patchright";

/**
 * Optional interactive-CAPTCHA solving via a third-party service (bring your own
 * key). Handles Cloudflare Turnstile, reCAPTCHA v2, and hCaptcha widgets that a
 * stealth browser + residential IP couldn't make disappear. Best-effort by design.
 */

export type SolverProvider = "capsolver" | "2captcha";
export type CaptchaKind = "turnstile" | "recaptcha" | "hcaptcha";

export interface SolverConfig {
  provider: SolverProvider;
  apiKey: string;
}

export interface Challenge {
  kind: CaptchaKind;
  sitekey: string;
}

/** Read solver config from env: CAPTCHA_API_KEY (+ optional CAPTCHA_PROVIDER). */
export function solverFromEnv(env: NodeJS.ProcessEnv = process.env): SolverConfig | null {
  const apiKey = env.CAPTCHA_API_KEY?.trim();
  if (!apiKey) return null;
  const provider: SolverProvider = env.CAPTCHA_PROVIDER?.trim().toLowerCase() === "2captcha" ? "2captcha" : "capsolver";
  return { provider, apiKey };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return (await res.json()) as Record<string, unknown>;
}

/** Detect a supported CAPTCHA widget on the page and read its sitekey. */
export async function detectChallenge(page: Page): Promise<Challenge | null> {
  return (await page.evaluate(() => {
    const key = (sel: string): string | null => document.querySelector(sel)?.getAttribute("data-sitekey") ?? null;
    let sitekey = key(".cf-turnstile");
    if (sitekey) return { kind: "turnstile", sitekey };
    sitekey = key(".h-captcha");
    if (sitekey) return { kind: "hcaptcha", sitekey };
    sitekey = key(".g-recaptcha");
    if (sitekey) return { kind: "recaptcha", sitekey };
    return null;
  })) as Challenge | null;
}

function tokenFrom(solution: Record<string, unknown> | undefined): string {
  if (!solution) return "";
  return (solution.token as string) || (solution.gRecaptchaResponse as string) || (solution.text as string) || "";
}

/** Solve a challenge via CapSolver's createTask / getTaskResult API. */
async function solveCapSolver(apiKey: string, ch: Challenge, pageUrl: string): Promise<string> {
  const taskType = {
    turnstile: "AntiTurnstileTaskProxyLess",
    recaptcha: "ReCaptchaV2TaskProxyLess",
    hcaptcha: "HCaptchaTaskProxyLess",
  }[ch.kind];

  const created = await postJson("https://api.capsolver.com/createTask", {
    clientKey: apiKey,
    task: { type: taskType, websiteURL: pageUrl, websiteKey: ch.sitekey },
  });
  if (created.errorId) throw new Error(`CapSolver: ${created.errorDescription || created.errorCode}`);
  if (created.status === "ready") return tokenFrom(created.solution as Record<string, unknown>);

  const taskId = created.taskId as string;
  for (let i = 0; i < 40; i++) {
    await sleep(2000);
    const result = await postJson("https://api.capsolver.com/getTaskResult", { clientKey: apiKey, taskId });
    if (result.errorId) throw new Error(`CapSolver: ${result.errorDescription}`);
    if (result.status === "ready") return tokenFrom(result.solution as Record<string, unknown>);
  }
  throw new Error("CapSolver timed out waiting for a solution");
}

/** Solve via 2captcha's classic in.php / res.php API. */
async function solve2Captcha(apiKey: string, ch: Challenge, pageUrl: string): Promise<string> {
  const params = new URLSearchParams({ key: apiKey, json: "1", pageurl: pageUrl });
  if (ch.kind === "turnstile") {
    params.set("method", "turnstile");
    params.set("sitekey", ch.sitekey);
  } else if (ch.kind === "hcaptcha") {
    params.set("method", "hcaptcha");
    params.set("sitekey", ch.sitekey);
  } else {
    params.set("method", "userrecaptcha");
    params.set("googlekey", ch.sitekey);
  }

  const inRes = await fetch(`https://2captcha.com/in.php?${params}`, { signal: AbortSignal.timeout(30_000) });
  const inBody = (await inRes.json()) as { status: number; request: string };
  if (inBody.status !== 1) throw new Error(`2captcha: ${inBody.request}`);
  const id = inBody.request;

  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const res = await fetch(`https://2captcha.com/res.php?key=${apiKey}&action=get&id=${id}&json=1`, {
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json()) as { status: number; request: string };
    if (body.status === 1) return body.request;
    if (body.request !== "CAPCHA_NOT_READY") throw new Error(`2captcha: ${body.request}`);
  }
  throw new Error("2captcha timed out waiting for a solution");
}

export function solveChallenge(config: SolverConfig, ch: Challenge, pageUrl: string): Promise<string> {
  return config.provider === "2captcha"
    ? solve2Captcha(config.apiKey, ch, pageUrl)
    : solveCapSolver(config.apiKey, ch, pageUrl);
}

/** Inject the solved token into the page's response field(s) and trigger submit. */
export async function injectToken(page: Page, ch: Challenge, token: string): Promise<void> {
  await page.evaluate(
    ({ kind, token }: { kind: CaptchaKind; token: string }) => {
      const names =
        kind === "turnstile"
          ? ["cf-turnstile-response"]
          : kind === "hcaptcha"
            ? ["h-captcha-response", "g-recaptcha-response"]
            : ["g-recaptcha-response"];
      for (const name of names) {
        let el = document.querySelector<HTMLTextAreaElement>(`[name="${name}"]`);
        if (!el) {
          el = document.createElement("textarea");
          el.name = name;
          el.style.display = "none";
          document.body.appendChild(el);
        }
        el.value = token;
      }
      (document.querySelector("form") as HTMLFormElement | null)?.requestSubmit?.();
    },
    { kind: ch.kind, token },
  );
}

/**
 * Detect, solve, and inject a CAPTCHA on the page. Returns true if a challenge was
 * found and a token injected. Never throws — solving is a best-effort last resort.
 */
export async function trySolveCaptcha(page: Page, config: SolverConfig, pageUrl: string): Promise<boolean> {
  try {
    const ch = await detectChallenge(page);
    if (!ch) return false;
    const token = await solveChallenge(config, ch, pageUrl);
    if (!token) return false;
    await injectToken(page, ch, token);
    await page.waitForTimeout(1500);
    return true;
  } catch {
    return false;
  }
}
