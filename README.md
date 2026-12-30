# Private Firefly III MCP Worker

Hardened Cloudflare Worker deployment of [etnperlong/firefly-iii-mcp](https://github.com/etnperlong/firefly-iii-mcp), retaining its generated Firefly API tools and Agents SDK transport.

## Deployment
Use a dedicated Cloudflare Access self-hosted application on a dedicated custom hostname and a Service Auth policy allowing only a dedicated service token. Do not use a Bypass policy. The Worker independently verifies the signed Access JWT against the team JWKS, issuer and application audience before processing every MCP request.

1. Run `npm ci`, `npm test`, `npm run build`.
2. Deploy using the project-local Wrangler (`npm run deploy`); the Worker is not reachable via workers.dev or preview URLs. Attach the custom hostname only after creating Access protection.
3. Create the following **runtime** bindings through Worker Settings, not GitHub. Never commit a PAT or service token:

| Binding | Value |
|---|---|
| MCP_HOST | exact protected hostname, without scheme or path |
| CF_ACCESS_TEAM_DOMAIN | HTTPS Access team origin |
| CF_ACCESS_AUD | application AUD tag |
| FIREFLY_III_BASE_URL | HTTPS base URL of your Firefly installation, without /api |
| FIREFLY_III_PAT | Firefly personal access token, type Secret |
| FIREFLY_III_WRITE_ENABLED | omit or false for read-only; true allows selected create/update and individually confirmed delete operations |
| FIREFLY_III_TOOLS | optional comma-separated subset of the allowed finance tags in src/config.ts |

Access service credentials must be stored securely by the client. Send them as CF-Access-Client-Id and CF-Access-Client-Secret headers, not URL parameters. Use Streamable HTTP at the protected hostname with path /mcp. The legacy /sse endpoint is disabled.

## Security
- Missing settings or invalid/missing Access JWT fail closed. Requests cannot supply Firefly URL, PAT, arbitrary headers or query overrides.
- Firefly's HTTPS URL and PAT stay in Worker runtime configuration; outgoing API requests refuse redirects, and response contents are not logged.
- Read-only by default; writes explicitly configurable, restricted to selected finance objects. Only single transaction and empty account deletion are exposed; both require explicit owner approval for that exact ID and `confirm: true`. Account deletion is blocked when transactions, piggy banks or recurrences are linked. No bulk destroy, purge, admin, webhook or trigger tools. The client must separately authorize any actual write.
- Non-GET MCP transport methods are not financial write permissions. The server checks the tool allowlist before making upstream calls.
- Disable alternate hosts and previews, disable request/response logging of financial data, keep dependencies updated, and rotate tokens if exposed. A Firefly PAT can have broad permissions; this gateway reduces what is exposed but does not change the PAT's scope.

Verify that anonymous access is rejected before setting the real PAT; then test initialization and tools/list using authorized service credentials. Test with synthetic data before any real write.
