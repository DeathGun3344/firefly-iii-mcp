import { test } from "node:test";
import assert from "node:assert/strict";
import { getMcpServerConfig } from "../src/config.ts";
import { validateRoute, accessAuthorized } from "../src/security.ts";
import { enabledTools } from "../src/policy.ts";

const env = {
  MCP_HOST: "mcp.example.com",
  CF_ACCESS_TEAM_DOMAIN: "https://example.cloudflareaccess.com",
  CF_ACCESS_AUD: "synthetic-audience",
  FIREFLY_III_BASE_URL: "https://firefly.example.com/",
  FIREFLY_III_PAT: "fake-test-token",
};
test("URL is deployment-only; invalid schemes and credentials rejected", () => {
  assert.equal(getMcpServerConfig(env).baseUrl, "https://firefly.example.com");
  for (const bad of ["http://firefly.example.com", "https://user:pass@x.test", "https://x.test/?pat=x", "https://x.test/#x"]) {
    assert.throws(() => getMcpServerConfig({...env, FIREFLY_III_BASE_URL: bad}));
  }
});
test("no credentials means closed", () => {
  assert.throws(() => getMcpServerConfig({...env, FIREFLY_III_PAT:""}));
});
test("only correct hostname and MCP path; no secret/URL overrides", () => {
  assert.equal(validateRoute(new Request("https://mcp.example.com/mcp",{method:"POST"}),env),null);
  assert.equal(validateRoute(new Request("https://other.example.com/mcp"),env),404);
  assert.equal(validateRoute(new Request("https://mcp.example.com/sse"),env),404);
  assert.equal(validateRoute(new Request("https://mcp.example.com/mcp?baseUrl=https://bad.test"),env),400);
  assert.equal(validateRoute(new Request("https://mcp.example.com/mcp",{headers:{"X-Firefly-III-Url":"https://bad.test"}}),env),400);
  assert.equal(validateRoute(new Request("https://mcp.example.com/mcp",{headers:{Authorization:"Bearer fake"}}),env),400);
});
test("no JWT and malformed JWT refused", async () => {
  assert.equal(await accessAuthorized(new Request("https://mcp.example.com/mcp"),env),false);
  assert.equal(await accessAuthorized(new Request("https://mcp.example.com/mcp",{headers:{"Cf-Access-Jwt-Assertion":"invalid"}}),env),false);
});
test("tools are read only by default; admin and delete never exposed", () => {
  const read = enabledTools(getMcpServerConfig(env));
  assert.ok(read.some(t=>t.name==="list_budget"));
  assert.ok(read.some(t=>t.name==="list_piggy_bank"));
  assert.ok(read.some(t=>t.name==="list_bill"));
  assert.ok(read.every(t=>t.method.toUpperCase()==="GET"));
  assert.throws(()=>getMcpServerConfig({...env,FIREFLY_III_TOOLS:"users"}));
  const write=enabledTools(getMcpServerConfig({...env,FIREFLY_III_WRITE_ENABLED:"true"}));
  assert.ok(write.some(t=>t.name==="store_transaction"));
  assert.ok(write.some(t=>t.name==="update_budget"));
  for (const name of ["store_recurrence", "update_recurrence"]) {
    assert.ok(!read.some(t=>t.name===name));
    assert.ok(write.some(t=>t.name===name));
  }
  assert.ok(!write.some(t=>t.name==="delete_recurrence"));
  const filtered=enabledTools(getMcpServerConfig({...env,FIREFLY_III_WRITE_ENABLED:"true",FIREFLY_III_TOOLS:"accounts"}));
  assert.ok(!filtered.some(t=>t.name.includes("recurrence")));
  assert.ok(write.every(t=>t.method.toUpperCase()!=="DELETE"));
  assert.ok(!write.some(t=>t.name==="fire_rule"));
});

test("upstream never follows redirects or forwards request-supplied authorization", async () => {
  const { invoke } = await import("../src/upstream.ts");
  const config = getMcpServerConfig(env);
  const def = enabledTools(config).find(t=>t.name==="list_account");
  const reply = await invoke(def, {}, config, async (url, options) => {
    assert.equal(new URL(url).origin, "https://firefly.example.com");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.get("Authorization"), "Bearer fake-test-token");
    return Response.json({ data: [] });
  });
  assert.deepEqual(JSON.parse(reply.content[0].text), {data:[]});
});

test("redirect is refused without reissuing a request", async () => {
  const { invoke } = await import("../src/upstream.ts");
  const cfg = getMcpServerConfig(env);
  const def = enabledTools(cfg).find(t=>t.name==="list_account");
  let requests=0;
  const reply = await invoke(def, {}, cfg, async () => {requests++; return new Response(null,{status:302,headers:{Location:"https://untrusted.example/"}});});
  assert.equal(requests, 1);
  assert.equal(reply.content[0].text,"Firefly HTTP 302");
});
