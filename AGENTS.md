# AGENTS.md

`hatbreak` is the engine behind [HatFetch](https://github.com/ProxyHatCom/HatFetch): any URL to clean Markdown, escalating HTTP, then a Patchright stealth browser, then an optional CAPTCHA solver, through ProxyHat residential proxies. Exports `Unblock`, `retrieve`, `resolveProxySpec`, `UnblockError`. Built on the `proxyhat` npm SDK (gateway grammar lives there).

## Commands

Node only via Docker (no host npm):

```bash
docker run --rm -v "$PWD":/w -w /w --user 1000 -e HOME=/tmp node:22 npm ci
docker run --rm -v "$PWD":/w -w /w --user 1000 -e HOME=/tmp node:22 npm test
docker run --rm -v "$PWD":/w -w /w --user 1000 -e HOME=/tmp node:22 npx tsc --noEmit
```

## Environment variables

Proxy precedence (src/proxy.ts): `PROXYHAT_USERNAME`+`PROXYHAT_PASSWORD`, then `PROXYHAT_API_KEY` (looks up a sub-user via `GET /v1/sub-users`, or `PROXYHAT_SUBUSER` uuid/name), then `PROXY_URL`, else direct.
Targeting: `PROXYHAT_COUNTRY`, `PROXYHAT_REGION`, `PROXYHAT_CITY`, `PROXYHAT_STICKY` (e.g. `30m`), `PROXYHAT_FILTER` (`medium`, `high`, `high-speed-fast`). Solver: `CAPTCHA_API_KEY`, `CAPTCHA_PROVIDER` (`capsolver` | `2captcha`).

## Traps

- Traffic is integer bytes, 1 GB = 10^9. `traffic_limit: 0` on a capped sub-user means NO traffic, never unlimited. Usable = not suspended, `lifecycle_status` active, not `provisioning`, and not traffic-limited or `used_traffic < traffic_limit`.
- A city needs its region (`-region-new_york-city-new_york_city`); `PROXYHAT_CITY` without `PROXYHAT_REGION` throws. Use location codes verbatim from `GET /v1/locations/*`. ZIP targeting does not exist.
- A sticky session id saturates at about 5 parallel tunnels; the SDK generates a fresh sid per spec, keep it that way for concurrent clients.
- Sub-user lookups are cached per API key for the process; failures are not cached.
- The SSRF guard (src/ssrf.ts) is a safety feature for agent use: do not weaken it.
- Never print or log proxy passwords or API keys. Releases (npm publish) are done by GitHub Release workflow only.
