import type { McpServerConfig } from "@firefly-iii-mcp/core";

export const FINANCE_TAGS = [
  "about", "accounts", "transactions", "bills", "budgets",
  "available_budgets", "piggy_banks", "categories", "summary",
  "insight", "search", "recurrences", "tags"
] as const;

export type WorkerEnv = Env & {
  MCP_HOST?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  FIREFLY_III_WRITE_ENABLED?: string;
};

export type FinanceConfig = McpServerConfig & { allowWrites: boolean };

// Only trusted deployment bindings supply the origin or Firefly credentials.
export function getMcpServerConfig(env: WorkerEnv): FinanceConfig {
  const raw = env.FIREFLY_III_BASE_URL?.trim();
  const pat = env.FIREFLY_III_PAT?.trim();
  if (!raw || !pat) throw new Error("Firefly configuration missing");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("Firefly origin must be an HTTPS URL without credentials, query or fragment");
  }
  const allowed = new Set<string>(FINANCE_TAGS);
  const selected = env.FIREFLY_III_TOOLS?.split(",").map(t => t.trim()).filter(Boolean) ?? [...FINANCE_TAGS];
  if (!selected.length || selected.some(t => !allowed.has(t))) throw new Error("Invalid finance tool tags");
  return {
    baseUrl: url.toString().replace(/\/+$/, ""),
    pat,
    enableToolTags: selected,
    allowWrites: env.FIREFLY_III_WRITE_ENABLED === "true",
  };
}
