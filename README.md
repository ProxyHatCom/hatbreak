<div align="center">

# 🎩 hatbreak

**Anti-detect web fetch engine.** Any URL → clean Markdown, escalating from a fast HTTP request to a real stealth browser through residential proxies — with an optional CAPTCHA solver.

[![npm](https://img.shields.io/npm/v/hatbreak)](https://www.npmjs.com/package/hatbreak)
[![license](https://img.shields.io/npm/l/hatbreak)](./LICENSE)

</div>

---

`hatbreak` is the engine that powers [HatFetch](https://github.com/ProxyHatCom/HatFetch). Give it a URL; it returns the page as clean, LLM-ready Markdown — and it only spends effort when a page needs it:

1. **HTTP** — fast fetch → main-content extraction → Markdown. Handles the server-rendered web with no browser.
2. **Stealth browser** — if the page is an empty JavaScript app, or gets blocked, it escalates to a real [Patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright) Chromium (patched to beat headless fingerprinting) running **through residential proxies**, with human-like behavior.
3. **CAPTCHA solver** (optional) — if an interactive Turnstile / reCAPTCHA / hCaptcha still appears, and you've configured a solver key, it solves and injects the token.

> [!TIP]
> **Recommended proxies — [ProxyHat](https://proxyhat.com?utm_source=github&utm_medium=readme&utm_campaign=hatbreak&utm_content=callout) residential IPs.** Every feature in this package is tested end-to-end against ProxyHat and works great. First-class integration; also works with any proxy, or none.


## Install

```bash
npm install hatbreak
```

## Quick start

```ts
import { Unblock } from "hatbreak";

const ub = new Unblock(); // reads PROXYHAT_API_KEY / CAPTCHA_API_KEY from env

const page = await ub.fetch("https://example.com");
console.log(page.markdown); // clean Markdown
console.log(page.via);      // "direct connection" | "ProxyHat residential + browser (auto: SPA)" | ...

const png = await ub.screenshot("https://example.com");
await ub.close();
```

Function API (no class):

```ts
import { retrieve } from "hatbreak";
const page = await retrieve("https://example.com", { render: "auto" });
```

## What it does (honestly)

| Target | Result |
|---|---|
| Server-rendered sites (news, docs, forums, catalogs) | ✅ Fast HTTP path |
| JavaScript / SPA sites | ✅ Auto-escalates to the browser and renders |
| Geo-restricted content | ✅ Exit from 150+ countries (residential) |
| Datacenter-IP blocks / IP rate limits | ✅ Rotating residential IPs |
| Common Cloudflare / anti-bot | ✅ Browser + residential fingerprint + behavior |
| Interactive CAPTCHAs (Turnstile / reCAPTCHA / hCaptcha) | ✅ With a solver key (`CAPTCHA_API_KEY`) |
| The very hardest anti-bot (aggressive DataDome / PerimeterX) | ⚠️ Sometimes blocked — returns an honest error, never a CAPTCHA page as "content" |

No engine passes 100% of anti-bot in 2026. `hatbreak` gets you the calm-to-hard web reliably and is honest about the rest.

## Configuration (environment variables)

| Variable | Description |
|---|---|
| `PROXYHAT_API_KEY` | ProxyHat API key — auto-selects a residential sub-user. Get one at [proxyhat.com](https://proxyhat.com). |
| `PROXYHAT_USERNAME` / `PROXYHAT_PASSWORD` | Explicit sub-user proxy credentials (alternative to the API key). |
| `PROXYHAT_SUBUSER` | With `PROXYHAT_API_KEY`: pick a sub-user by uuid or name instead of the first usable one. |
| `PROXYHAT_COUNTRY` / `PROXYHAT_REGION` / `PROXYHAT_CITY` | Geo targeting (default country `any`). Use the location codes from `GET https://api.proxyhat.com/v1/locations/*`. **A city needs its region**: `PROXYHAT_COUNTRY=us PROXYHAT_REGION=new_york PROXYHAT_CITY=new_york_city`. A city without a region is rejected with an error (the gateway cannot resolve it). |
| `PROXYHAT_STICKY` | Keep one IP for a session, e.g. `30m`. Omit for rotating. |
| `PROXYHAT_FILTER` | AI IP-quality tier: `medium` (default), `high`, `high-speed-fast`. |
| `PROXY_URL` | Any generic `http://user:pass@host:port` proxy instead of ProxyHat. |
| `CAPTCHA_API_KEY` | Enables the CAPTCHA solver. |
| `CAPTCHA_PROVIDER` | `capsolver` (default) or `2captcha`. |

With `PROXYHAT_API_KEY`, the first *usable* sub-user is picked: not suspended, lifecycle `active`, not still provisioning, and either not traffic-limited or with `used_traffic < traffic_limit`. Traffic is in bytes (1 GB = 10^9). A capped sub-user with `traffic_limit: 0` has **no traffic** (it is not "unlimited") and is skipped.

Proxy connection is built on the official [`proxyhat`](https://www.npmjs.com/package/proxyhat) SDK.

## `retrieve()` options

`retrieve(url, options)` is the function API behind `Unblock.fetch()`. All options are optional.

| Option | Type | Default | Description |
|---|---|---|---|
| `render` | `"auto" \| "http" \| "browser"` | `"auto"` | `http`: fast HTTP only. `browser`: force a real browser render. `auto`: HTTP first, escalate to the browser for an empty SPA shell, or for a block when a proxy is configured. |
| `onlyMainContent` | `boolean` | `true` | Extract just the main article/content (Readability) instead of the whole page. |
| `screenshot` | `boolean` | `false` | Also capture a PNG (`result.screenshot`). Always uses the browser. |
| `solver` | `SolverConfig \| null` | from env | CAPTCHA solver override (`{ provider, apiKey }`). Defaults to `CAPTCHA_API_KEY` / `CAPTCHA_PROVIDER`; `null` disables it. |
| `humanize` | `boolean` | `true` | Human-like mouse/scroll behavior in the browser. |
| `env` | `NodeJS.ProcessEnv` | `process.env` | Environment to read proxy and solver config from. |

`new Unblock({ env, solver })` takes the same `env` / `solver`; `ub.fetch(url, { render, onlyMainContent })` and `ub.screenshot(url)` forward to `retrieve()`. All errors (including bad URLs and proxy/geo configuration errors) are `UnblockError` with `kind`: `block`, `network`, `http`, `proxy` or `render`.

## `fetch` result

```ts
interface RetrieveResult {
  url: string;          // final URL after redirects
  title: string | null;
  markdown: string;     // clean, main-content Markdown
  links: string[];      // absolute links found
  via: string;          // how it was retrieved
  status: number;
  screenshot?: Buffer;  // when requested
}
```

## Safety

- **SSRF guard** — refuses internal / loopback / cloud-metadata addresses (it's a tool you may hand to an autonomous agent).
- **No silent block-pages** — if a challenge/block page slips through, `hatbreak` throws `UnblockError` instead of returning it as content.

## Roadmap

- Camoufox engine option for the hardest fingerprint checks
- Proxy-bound CAPTCHA solving
- `search` (query → results → fetch)

## License

MIT © [ProxyHat](https://proxyhat.com) — residential & mobile proxies for the hard web.
