/** Bindings and configuration the Worker expects. Secrets are set with `wrangler secret put`. */
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  /**
   * The locked bucket the daily audit export writes to (infra/audit.tf, src/audit/export.ts).
   * Optional in the type so tests and a Worker without the binding skip the export.
   */
  AUDIT_ARCHIVE?: R2Bucket;
  ENVIRONMENT: string;
  /** `<team>.cloudflareaccess.com` (secret). */
  ACCESS_TEAM_DOMAIN: string;
  /** Application Audience (AUD) tag of the Access app (secret). */
  ACCESS_AUD: string;
  /** The one email address allowed in (secret). */
  ALLOWED_EMAIL: string;
  /** The commit this Worker was built from, set by the Deploy workflow (`wrangler versions upload --var`). */
  GIT_SHA?: string;
  /** Service tokens let in, as JSON {"<client id>": "widget" | "operator"} (secret; optional). */
  SERVICE_CLIENTS?: string;
  /**
   * Workers AI (free allocation). Optional: when it is absent the extraction run does the
   * deterministic signals only and leaves the requirements step for later (src/extract/ai.ts).
   */
  AI?: import('./extract/ai').AiBinding;
  /**
   * The free-plan meter (src/usage/freePlan.ts, secrets; optional): the account id and a token with
   * Account Analytics Read only. Without them the meter shows only what this Worker counts itself.
   */
  CF_ACCOUNT_ID?: string;
  CF_ANALYTICS_TOKEN?: string;
  /** Adzuna API app id and key (secrets; optional). Without them the Adzuna feed fetches nothing. */
  ADZUNA_APP_ID?: string;
  ADZUNA_APP_KEY?: string;
  /** USAJOBS API key and the email USAJOBS asks for as the User-Agent (secrets; optional). */
  USAJOBS_API_KEY?: string;
  USAJOBS_EMAIL?: string;
}

export type AppBindings = { Bindings: Env; Variables: { user: string } };
