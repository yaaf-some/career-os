/** Bindings and configuration the Worker expects. Secrets are set with `wrangler secret put`. */
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  ENVIRONMENT: string;
  /** `<team>.cloudflareaccess.com` (secret). */
  ACCESS_TEAM_DOMAIN: string;
  /** Application Audience (AUD) tag of the Access app (secret). */
  ACCESS_AUD: string;
  /** The one email address allowed in (secret). */
  ALLOWED_EMAIL: string;
}

export type AppBindings = { Bindings: Env; Variables: { user: string } };
