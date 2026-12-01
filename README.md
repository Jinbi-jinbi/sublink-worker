<div align="center">
  <img src="public/favicon.png" alt="Sublink Worker" width="120" height="120"/>

  <h1><b>Sublink Worker</b></h1>
  <h5><i>One Worker, All Subscriptions</i></h5>

  <p><b>A lightweight subscription converter and manager for proxy protocols, deployable on Cloudflare Workers, Vercel, Node.js, or Docker.</b></p>

  <a href="https://trendshift.io/repositories/12291" target="_blank">
    <img src="https://trendshift.io/api/badge/repositories/12291" alt="7Sageer%2Fsublink-worker | Trendshift" width="250" height="55"/>
  </a>

  <br>

<p style="display: flex; align-items: center; gap: 10px;">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/7Sageer/sublink-worker">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare Workers" style="height: 32px;"/>
  </a>
  <a href="https://vercel.com/new/clone?repository-url=https://github.com/7Sageer/sublink-worker&env=KV_REST_API_URL,KV_REST_API_TOKEN&envDescription=Vercel%20KV%20credentials%20for%20data%20storage&envLink=https://vercel.com/docs/storage/vercel-kv">
    <img src="https://vercel.com/button" alt="Deploy to Vercel" style="height: 32px;"/>
  </a>
</p>

  <h3>📚 Documentation</h3>
  <p>
    <a href="https://app.sublink.works"><b>⚡ Live Demo</b></a> ·
    <a href="https://sublink.works/en/"><b>Documentation</b></a> 
    <a href="https://sublink.works"><b>中文文档</b></a>·
  </p>
  <p>
    <a href="https://sublink.works/guide/quick-start/">Quick Start</a> ·
    <a href="https://sublink.works/api/">API Reference</a> ·
    <a href="https://sublink.works/guide/faq/">FAQ</a>
  </p>
</div>

## 🚀 Quick Start

### One-Click Deployment
- Choose a "deploy" button above to click
- That's it! See the [Document](https://sublink.works/guide/quick-start/) for more information.

### Alternative Runtimes
- **Node.js**: `npm run build:node && node dist/node-server.cjs`
- **Vercel**: `vercel deploy` (configure KV in project settings)
- **Docker**: `docker pull ghcr.io/7sageer/sublink-worker:latest`
- **Docker Compose**: `docker compose up -d` (includes Redis)

## ✨ Features

### Supported Protocols
ShadowSocks • VMess • VLESS • Hysteria2 • Trojan • TUIC

### Client Support
Sing-Box • Clash • Xray/V2Ray • Surge

### Input Support
- Base64 subscriptions
- HTTP/HTTPS subscriptions
- Full configs (Sing-Box JSON, Clash YAML, Surge INI)

### Core Capabilities
- Import subscriptions from multiple sources
- Generate fixed/random short links (KV-based)
- Light/Dark theme toggle
- Flexible API for script automation
- Multi-language support (Chinese, English, Persian, Russian)
- Web interface with predefined rule sets and customizable policy groups

## 🔗 Combined Mihomo Subscription

`GET /combined/:token` merges one Cloudflare-optimized VMess subscription with a 3X-UI Mihomo subscription and returns a single Mihomo YAML for Clash Verge Rev.

- All VMess nodes come from the optimized source unchanged; only their display names are normalized (`VMess-US-01` …).
- The 3X-UI source contributes only VLESS and Hysteria2; its VMess nodes are filtered out to avoid duplicates.
- VLESS REALITY (`public-key`, `short-id`, SNI, fingerprint, flow) and Hysteria2 (`password`, SNI, ALPN, obfs, up/down, receive window) keep their original parameters.
- The optimized IPs are never re-generated or replaced by this route.
- Output is cached per Worker isolate for `COMBINED_CACHE_TTL_SECONDS` (default 300) and served with `Cache-Control: private, max-age=<ttl>`.

### Scenario profiles

Open `https://<worker-host>/combined/<COMBINED_SUB_TOKEN>/ui` to build scenario-specific links from the same node set:

- Pick any combination of the unified rule categories, or start from the **Streaming** / **Download** / **All** / **Minimal** presets.
- The page generates `/combined/<token>?selectedRules=["Streaming","Youtube"]&name=Video` links.
- `selectedRules` only accepts names from the built-in rule catalog; unknown names are ignored.
- `name` is returned as a `Content-Disposition` filename so clients that honor it can show the profile name on import.
- Node merging is unchanged: the result is still 50 VMess + 1 VLESS + 1 Hysteria2.

### Configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `COMBINED_VMESS_SUB_URL` | yes | — | HTTPS URL of the optimized VMess subscription |
| `COMBINED_XUI_SUB_URL` | yes | — | HTTPS URL of the 3X-UI Mihomo subscription |
| `COMBINED_SUB_TOKEN` | yes | — | URL-safe token used as `/combined/:token` |
| `EXPECTED_VMESS_COUNT` | no | `50` | Expected VMess node count; a mismatch adds a `Warning` header |
| `COMBINED_FETCH_TIMEOUT_MS` | no | `10000` | Upstream fetch timeout (1000–60000) |
| `COMBINED_MAX_RESPONSE_BYTES` | no | `2097152` | Per-source response limit (1 KiB–10 MiB) |
| `COMBINED_CACHE_TTL_SECONDS` | no | `300` | In-memory cache TTL; `0` disables caching (0–3600) |

Both subscription URLs must use HTTPS. Private, loopback, and link-local hosts are rejected; the route never accepts a subscription URL from query parameters.

### Deploy on Cloudflare Workers

```bash
wrangler secret put COMBINED_VMESS_SUB_URL
wrangler secret put COMBINED_XUI_SUB_URL
wrangler secret put COMBINED_SUB_TOKEN
# Optional: set EXPECTED_VMESS_COUNT in wrangler.toml [vars] or as a secret
npm run deploy
```

Then import `https://<worker-host>/combined/<COMBINED_SUB_TOKEN>` in Clash Verge Rev. The response uses `text/yaml; charset=utf-8` and includes the standard rule providers and policy groups, plus `VMess 优选 IP`, `VLESS Reality`, and `Hysteria2 UDP` groups.

For local Node.js/Vercel deployments, set the same variables in the process environment.

## 🤝 Contributing

Issues and Pull Requests are welcome to improve this project.

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## ⚠️ Disclaimer

This project is for learning and exchange purposes only. Please do not use it for illegal purposes. All consequences resulting from the use of this project are solely the responsibility of the user and are not related to the developer.

## ⭐ Star History

Thanks to everyone who has starred this project! 🌟

<a href="https://star-history.com/#7Sageer/sublink-worker&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=7Sageer/sublink-worker&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=7Sageer/sublink-worker&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=7Sageer/sublink-worker&type=Date" />
 </picture>
</a>
