import { McpAgent } from "agents/mcp";
import { Server } from "@firefly-iii-mcp/core";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { enabledTools, isConfirmedDeleteTool } from "./policy";
import { invoke } from "./upstream";
import type { FinanceConfig } from "./config";

export class FireflyIIIAgent extends McpAgent<Env, {}, FinanceConfig> {
  server = new Server({ name: "Private Firefly III MCP", version: "1.0.0" }, { capabilities: { tools: {} } });

  async init() {
    const tools = new Map(enabledTools(this.props).map(def => [def.name, def]));
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: Array.from(tools.values()).map(def => ({
        name: def.name, description: def.description,
        inputSchema: { ...def.inputSchema, type: "object" as const },
        annotations: { readOnlyHint: def.method.toUpperCase() === "GET", destructiveHint: isConfirmedDeleteTool(def) }
      }))
    }));
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const def = tools.get(params.name);
      if (!def) return { isError: true, content: [{ type: "text", text: "Tool not permitted" }] };
      const args = params.arguments ?? {};
      return invoke(def, args, this.props);
    });
  }
}
