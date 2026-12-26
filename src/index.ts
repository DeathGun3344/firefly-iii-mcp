import { Hono } from "hono";
import { FireflyIIIAgent } from "./agent";
import { getMcpServerConfig, type WorkerEnv } from "./config";
import { accessAuthorized, validateRoute } from "./security";

const app = new Hono<{ Bindings: WorkerEnv }>();
const reject = (status: number) => new Response(null, {
  status, headers: { "Cache-Control": "no-store" },
});
app.all("/mcp", async (c) => {
  const routeError = validateRoute(c.req.raw, c.env);
  if (routeError) return reject(routeError);
  if (!(await accessAuthorized(c.req.raw, c.env))) return reject(401);
  let config;
  try { config = getMcpServerConfig(c.env); } catch { return reject(503); }
  const agentContext = { ...c.executionCtx, props: config };
  const response = await FireflyIIIAgent.serve("/mcp").fetch(c.req.raw, c.env, agentContext);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
});
app.notFound(() => reject(404));
export default app;
export { FireflyIIIAgent } from "./agent";
