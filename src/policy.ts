import { generatedTools, type McpToolDefinition } from "@firefly-iii-mcp/core";
import type { FinanceConfig } from "./config";
const WRITE_TOOLS = new Set([
  "store_account", "update_account", "store_transaction", "update_transaction",
  "store_bill", "update_bill", "store_budget", "update_budget", "store_budget_limit",
  "update_budget_limit", "store_category", "update_category", "store_piggy_bank",
  "update_piggy_bank", "store_tag", "update_tag",
  "store_recurrence", "update_recurrence",
]);
// Never expose bulk deletion or administration. Require an explicit confirmation
// on the two single-object operations, in addition to authenticated write access.
const DELETE_ROUTES = new Map([
  ["delete_transaction", "/v1/transactions/{id}"],
  ["delete_account", "/v1/accounts/{id}"],
]);
export function isConfirmedDeleteTool(def: McpToolDefinition) {
  return def.method.toUpperCase() === "DELETE" &&
    DELETE_ROUTES.get(def.name) === def.pathTemplate;
}
export function enabledTools(config: FinanceConfig) {
  const tags = new Set(config.enableToolTags);
  return generatedTools.filter(def => def.tags.some(tag => tags.has(tag)) &&
    (def.method.toUpperCase() === "GET" || (
      config.allowWrites && ((["POST", "PUT"].includes(def.method.toUpperCase()) && WRITE_TOOLS.has(def.name)) || isConfirmedDeleteTool(def))
    )) && !def.pathTemplate.endsWith("/attachments"))
    .map(def => isConfirmedDeleteTool(def) ? {
      ...def,
      description: def.description + " Destructive single-object operation. Obtain the account owner's explicit approval for this exact ID before setting confirm=true. Account deletion requires no linked transactions, recurrences or piggy banks.",
      inputSchema: {
        ...def.inputSchema,
        properties: {
          id: { type: "string", pattern: "^[1-9][0-9]*$", description: "Exact numeric ID of the object to delete." },
          confirm: { type: "boolean", enum: [true], description: "True only after explicit owner confirmation for this exact object." },
        },
        required: ["id", "confirm"],
        additionalProperties: false,
      },
    } : def);
}
