import { createRemoteJWKSet, jwtVerify } from "jose";
import type { WorkerEnv } from "./config";

export async function accessAuthorized(request: Request, env: WorkerEnv): Promise<boolean> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.CF_ACCESS_AUD || !env.CF_ACCESS_TEAM_DOMAIN) return false;
  try {
    const issuer = new URL(env.CF_ACCESS_TEAM_DOMAIN);
    if (issuer.protocol !== "https:" || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer.hostname)
      || issuer.username || issuer.password || issuer.port || issuer.pathname !== "/" || issuer.search || issuer.hash) return false;
    const jwks = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    await jwtVerify(token, jwks, {
      issuer: issuer.origin, audience: env.CF_ACCESS_AUD, algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "iss", "aud"],
    });
    return true;
  } catch {
    return false;
  }
}

export function validateRoute(request: Request, env: WorkerEnv): number | null {
  const url = new URL(request.url);
  if (!env.MCP_HOST || url.hostname !== env.MCP_HOST || url.pathname !== "/mcp") return 404;
  if (url.search || request.headers.has("X-Firefly-III-Url") || request.headers.has("Authorization")) return 400;
  if (!["GET", "POST", "DELETE"].includes(request.method)) return 405;
  return null;
}
