import type { McpToolDefinition } from "@firefly-iii-mcp/core";
import { Validator } from "@cfworker/json-schema";
import { openapiSchemaToJsonSchema } from "@openapi-contrib/openapi-schema-to-json-schema";
import type { FinanceConfig } from "./config";
import { isConfirmedDeleteTool } from "./policy.ts";

const error = (message: string) => ({
  isError: true as const, content: [{ type: "text" as const, text: message }]
});
export async function invoke(
  def: McpToolDefinition, args: Record<string, unknown>, config: FinanceConfig, request: typeof fetch = (input, init) => fetch(input, init),
) {
  try {
    // Client confirmation is never forwarded to Firefly. Enforce it here even if
    // this function is invoked without the MCP tool-list filtering.
    const destructive = def.method.toUpperCase() === "DELETE";
    if (destructive && (!config.allowWrites || !isConfirmedDeleteTool(def) ||
        args.confirm !== true || typeof args.id !== "string" ||
        !/^[1-9][0-9]*$/.test(args.id) ||
        Object.keys(args).some(k => k !== "id" && k !== "confirm"))) {
      return error("Single-object deletion requires write access, an exact numeric ID and confirm=true");
    }
    const validation = new Validator(openapiSchemaToJsonSchema(def.inputSchema), "4").validate(args);
    if (!validation.valid) return error("Invalid tool arguments");
    let path = def.pathTemplate;
    const query = new URLSearchParams();
    for (const parameter of def.executionParameters) {
      const value = args[parameter.name];
      if (value == null) continue;
      if (parameter.in === "path") {
        const segment = String(value);
        if (segment === "." || segment === ".." || /[\\/]/.test(segment)) return error("Invalid path parameter");
        path = path.replace(`{${parameter.name}}`, encodeURIComponent(segment));
      } else if (parameter.in === "query") query.set(parameter.name, String(value));
      // No client-defined headers are forwarded upstream.
    }
    if (!path.startsWith("/v1/") || path.includes("{")) return error("Invalid API route");
    const endpoint = new URL(config.baseUrl + "/api" + path);
    if (endpoint.origin !== new URL(config.baseUrl).origin) return error("Invalid API origin");
    endpoint.search = query.toString();
    const headers = new Headers({ Accept: "application/json", Authorization: "Bearer " + config.pat });
    let body;
    if (def.requestBodyContentType && args.requestBody !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(args.requestBody);
    }
    // Do not let upstream redirects forward the PAT or the request to other destinations.
    // Deleting an account with dependent entries could silently cascade. Refuse
    // unless the account is empty and has no associated scheduled/savings objects.
    if (def.name === "delete_account") {
      const get = async (route: string) => {
        const res = await request(config.baseUrl + "/api" + route, { method: "GET", headers, redirect: "manual" });
        if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) throw new Error("Account dependency check failed");
        const payload = await res.json() as { data?: unknown[]; meta?: { pagination?: { total_pages?: number; total?: number } } };
        if (!Array.isArray(payload.data)) throw new Error("Account dependency check failed");
        return payload;
      };
      const id = String(args.id);
      const entries = await get("/v1/accounts/" + id + "/transactions?type=all&limit=1&page=1");
      if (entries.data!.length || (entries.meta?.pagination?.total ?? 0) > 0) return error("Account has linked transactions; delete them individually only after approval");
      const piggies = await get("/v1/accounts/" + id + "/piggy-banks?limit=1&page=1");
      if (piggies.data!.length || (piggies.meta?.pagination?.total ?? 0) > 0) return error("Account has linked piggy banks");
      const recurrences = await get("/v1/recurrences?limit=100&page=1");
      if ((recurrences.meta?.pagination?.total_pages ?? 1) > 1) return error("Cannot verify all recurrence dependencies");
      for (const rec of recurrences.data! as Array<{ attributes?: { transactions?: Array<{ source_id?: string; destination_id?: string }> } }>) {
        if (!Array.isArray(rec.attributes?.transactions)) return error("Cannot verify recurrence dependencies");
        if (rec.attributes!.transactions!.some(t => String(t.source_id) === id || String(t.destination_id) === id)) return error("Account has linked recurrences");
      }
    }
    let response: Response;
    try { response = await request(endpoint.toString(), { method: def.method.toUpperCase(), headers, body, redirect: "manual" }); }
    catch (e) { return error(e instanceof Error && /illegal invocation/i.test(e.message) ? "Firefly fetch invocation failed" : "Firefly network request failed"); }
    if (!response.ok) return error(`Firefly HTTP ${response.status}`);
    if (destructive && response.status === 204) {
      return { content: [{ type: "text" as const, text: JSON.stringify({ deleted: true, id: args.id }) }] };
    }
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) return error("Unexpected Firefly response");
    return { content: [{ type: "text" as const, text: JSON.stringify(await response.json()) }] };
  } catch {
    return error("Firefly request failed");
  }
}
