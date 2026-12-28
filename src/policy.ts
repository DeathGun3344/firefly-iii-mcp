import { generatedTools } from "@firefly-iii-mcp/core";
import type { FinanceConfig } from "./config";
const WRITE_TOOLS = new Set([
  "store_account", "update_account", "store_transaction", "update_transaction",
  "store_bill", "update_bill", "store_budget", "update_budget", "store_budget_limit",
  "update_budget_limit", "store_category", "update_category", "store_piggy_bank",
  "update_piggy_bank", "store_tag", "update_tag",
  "store_recurrence", "update_recurrence",
]);
export function enabledTools(config: FinanceConfig) {
  const tags = new Set(config.enableToolTags);
  return generatedTools.filter(def => def.tags.some(tag => tags.has(tag)) &&
    (def.method.toUpperCase() === "GET" || (
      config.allowWrites && ["POST", "PUT"].includes(def.method.toUpperCase()) && WRITE_TOOLS.has(def.name)
    )) && !def.pathTemplate.endsWith("/attachments"));
}
