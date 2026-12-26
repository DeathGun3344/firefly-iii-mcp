import type { McpToolDefinition } from "@firefly-iii-mcp/core";
import { Validator } from "@cfworker/json-schema";
import { openapiSchemaToJsonSchema } from "@openapi-contrib/openapi-schema-to-json-schema";
import type { FinanceConfig } from "./config";

const error = (message: string) => ({
  isError: true as const, content: [{ type: "text" as const, text: message }]
});
export async function invoke(
  def: McpToolDefinition, args: Record<string, unknown>, config: FinanceConfig, request: typeof fetch = (input, init) => fetch(input, init),
) {
  try {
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
    let response: Response;
    try { response = await request(endpoint.toString(), { method: def.method.toUpperCase(), headers, body, redirect: "manual" }); }
    catch (e) { return error(e instanceof Error && /illegal invocation/i.test(e.message) ? "Firefly fetch invocation failed" : "Firefly network request failed"); }
    if (!response.ok) return error(`Firefly HTTP ${response.status}`);
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) return error("Unexpected Firefly response");
    return { content: [{ type: "text" as const, text: JSON.stringify(await response.json()) }] };
  } catch {
    return error("Firefly request failed");
  }
}
