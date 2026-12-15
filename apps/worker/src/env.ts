/** Bindings and configuration the Worker expects. Secrets are uploaded by Deploy with each version (docs/runbooks/secrets.md). */
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  ENVIRONMENT: string;
  /** `<team>.cloudflareaccess.com` (secret). */
  ACCESS_TEAM_DOMAIN: string;
  /** Application Audience (AUD) tag of the Access app (secret). */
  ACCESS_AUD: string;
  /**
   * Audience tag of the release check's Access app, in front of the new version's preview address
   * (secret; optional, ADR-035). It admits Deploy's health token only.
   */
  ACCESS_AUD_RELEASE?: string;
  /**
   * Audience tag of the passkey step-up Access app (secret; optional, ADR-029 part 2). Its assertion
   * admits the owner only and marks the request as stepped up (`stepUp`).
   */
  ACCESS_AUD_STEPUP?: string;
  /** Owner email allowed in, as one address or a JSON array of up to two (secret, ADR-045). */
  ALLOWED_EMAIL: string;
  /** The commit this Worker was built from, set by the Deploy workflow (a binding in cloudflare.config.ts, read at `cf build`). */
  GIT_SHA?: string;
  /** Service tokens let in, as JSON {"<client id>": "widget" | "operator"} (secret; optional). */
  SERVICE_CLIENTS?: string;
  /**
   * Workers AI (free allocation). Optional: when it is absent the extraction run does the
   * deterministic signals only and leaves the requirements step for later (src/extract/ai.ts).
   */
  AI?: import('./extract/ai').AiBinding;
  /**
   * The free-plan meter (src/usage/freePlan.ts) and the daily key check (src/credentials/), secrets,
   * optional: the account id and the read-only token `career-os-app-read` (Account Analytics, Account
   * API Tokens, Access: Service Tokens and Audit Logs, all Read). Without them the meter shows only what
   * this Worker counts itself, and the key check shows one line saying it cannot run.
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

export type AppBindings = {
  Bindings: Env;
  /** `stepUp`: the request came through the passkey step-up Access app (ADR-029 part 2). */
  Variables: { user: string; stepUp: boolean };
};
