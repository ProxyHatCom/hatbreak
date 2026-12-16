# Changelog

## 0.1.3

- Fix: with `PROXYHAT_API_KEY`, a capped sub-user with `traffic_limit: 0` is no longer treated as usable. Per the ProxyHat API, `0` means no traffic (not unlimited). A sub-user is now usable when it is not suspended, its `lifecycle_status` is `active`, it is not `provisioning`, and it is either not traffic-limited or `used_traffic < traffic_limit`.
- Fix: `PROXYHAT_CITY` without `PROXYHAT_REGION` now throws a clear error instead of building a username the gateway rejects.
- Fix: `PROXYHAT_REGION` without `PROXYHAT_COUNTRY` is rejected. Proxy setup failures are `kind: "proxy"` in both the HTTP and browser paths, browser render failures are `kind: "render"`, and `screenshot()` throws `UnblockError`.
- Docs: `retrieve()` options, geo targeting example (`us` / `new_york` / `new_york_city`), `PROXYHAT_SUBUSER`; add AGENTS.md.
- Fix: `solver: null` now really disables CAPTCHA solving (it used to fall back to the env solver). A missing `lifecycle_status` is treated as not usable. Proxy-setup and URL errors in browser mode are now `UnblockError` (`kind: "proxy"` / `"http"`).
