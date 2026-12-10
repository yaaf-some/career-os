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
  /** Service tokens let in, as JSON {"<client id>": "widget" | "operator"} (secret; optional). */
  SERVICE_CLIENTS?: string;
  /**
   * Workers AI (free allocation). Optional: when it is absent the extraction run does the
   * deterministic signals only and leaves the requirements step for later (src/extract/ai.ts).
   */
  AI?: import('./extract/ai').AiBinding;
}

export type AppBindings = { Bindings: Env; Variables: { user: string } };
