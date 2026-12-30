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
test("tools are read only by default; only explicit single-object deletes exposed", () => {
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
  assert.deepEqual(write.filter(t => t.method.toUpperCase()==="DELETE").map(t=>t.name).sort(), ["delete_account","delete_transaction"]);
  for (const d of write.filter(t => t.method.toUpperCase()==="DELETE")) {
    assert.deepEqual(d.inputSchema.required, ["id","confirm"]);
    assert.deepEqual(d.inputSchema.properties.confirm.enum,[true]);
    assert.equal(d.inputSchema.additionalProperties,false);
  }
  assert.ok(!filtered.some(t=>t.name==="delete_transaction"));
  assert.ok(filtered.some(t=>t.name==="delete_account"));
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


test("delete transaction requires true confirmation and only accepts a single numeric ID", async () => {
  const { invoke } = await import("../src/upstream.ts");
  const cfg = getMcpServerConfig({...env,FIREFLY_III_WRITE_ENABLED:"true"});
  const def = enabledTools(cfg).find(t=>t.name==="delete_transaction");
  let count = 0;
  const fetch = async (url, options) => {
    count++;
    assert.equal(url,"https://firefly.example.com/api/v1/transactions/123");
    assert.equal(options.method,"DELETE");
    assert.equal(options.body,undefined);
    assert.equal(options.redirect,"manual");
    return new Response(null,{status:204});
  };
  for (const args of [{id:"123"}, {id:"123",confirm:false}, {id:"123",confirm:"true"}, {id:"123/456",confirm:true}, {id:["123","456"],confirm:true}, {id:"123",confirm:true,extra:"other"}]) {
    const result=await invoke(def,args,cfg,fetch);
    assert.equal(result.isError,true);
  }
  assert.equal((await invoke(def,{id:"123",confirm:true},getMcpServerConfig(env),fetch)).isError,true);
  assert.equal(count,0);
  const result=await invoke(def,{id:"123",confirm:true},cfg,fetch);
  assert.deepEqual(JSON.parse(result.content[0].text),{deleted:true,id:"123"});
  assert.equal(count,1);
});

test("account delete refuses linked transactions, piggies or recurrence, only deletes an empty account", async () => {
  const { invoke } = await import("../src/upstream.ts");
  const cfg = getMcpServerConfig({...env,FIREFLY_III_WRITE_ENABLED:"true"});
  const def = enabledTools(cfg).find(t=>t.name==="delete_account");
  for (const linked of ["transactions","piggy-banks","recurrences",null]) {
    const calls=[];
    const reply=await invoke(def,{id:"123",confirm:true},cfg,async (url, opts) => {
      calls.push([url,opts.method]);
      assert.equal(opts.redirect,"manual");
      if (opts.method==="DELETE") {
        assert.equal(url,"https://firefly.example.com/api/v1/accounts/123");
        return new Response(null,{status:204});
      }
      if (url.includes("/transactions?")) return Response.json({data:linked==="transactions"?[{id:"1"}]:[],meta:{pagination:{total:linked==="transactions"?1:0,total_pages:1}}});
      if (url.includes("/piggy-banks?")) return Response.json({data:linked==="piggy-banks"?[{id:"1"}]:[],meta:{pagination:{total:linked==="piggy-banks"?1:0,total_pages:1}}});
      if (url.includes("/recurrences?")) return Response.json({data:linked==="recurrences"?[{attributes:{transactions:[{source_id:"123",destination_id:"444"}]}}]:[],meta:{pagination:{total_pages:1}}});
      throw new Error("Unexpected route");
    });
    assert.equal(calls.some(c=>c[1]==="DELETE"),!linked);
    if(linked) assert.equal(reply.isError,true);
    else assert.deepEqual(JSON.parse(reply.content[0].text),{deleted:true,id:"123"});
  }
});

test("account deletion fails closed on dependency read failure and pagination", async () => {
  const { invoke } = await import("../src/upstream.ts");
  const cfg = getMcpServerConfig({...env,FIREFLY_III_WRITE_ENABLED:"true"});
  const def = enabledTools(cfg).find(t=>t.name==="delete_account");
  for (const mode of ["failure","paged"]) {
    let del=0;
    const result=await invoke(def,{id:"123",confirm:true},cfg,async(url,opts)=>{
      if(opts.method==="DELETE"){del++;return new Response(null,{status:204});}
      if(mode==="failure")return new Response(null,{status:500});
      return Response.json({data:[],meta:{pagination:{total_pages:url.includes("/recurrences?")?2:1,total:0}}});
    });
    assert.equal(result.isError,true);
    assert.equal(del,0);
  }
});
