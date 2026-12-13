import { bindings, defineConfig, triggers } from 'cf/config';

// The one Cloudflare config for career-os (ADR-042). `cf` reads it for build, deploy, versions
// and triggers, and the Cloudflare Vite plugin reads it for `pnpm dev`. The Worker's code stays
// in ../worker/src; the web app lives here because Vite's client build is the static asset set.
//
// Secrets never go in this file: ACCESS_TEAM_DOMAIN, ACCESS_AUD, ALLOWED_EMAIL and the rest are
// uploaded with each version from a secrets file (docs/runbooks/secrets.md).

// career.example.com and the D1 id are placeholders in git (AGENTS.md rule 1). Deploy reads the
// real hostname and database id from Cloudflare and passes them in the environment.
const hostname = process.env.CAREER_OS_HOSTNAME ?? 'career.example.com';
const databaseId = process.env.CAREER_OS_D1_ID;
// Local dev and `build:check` run with no production id. `cf d1 migrations` wants an id, not a
// name, so local state gets this fixed one. Deploy sets the real id and refuses a build that
// does not carry it.
const LOCAL_DATABASE_ID = '00000000-0000-4000-8000-000000000000';

export default defineConfig({
  worker: {
    name: 'career-os',
    entrypoint: '../worker/src/index.ts',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],

    // The only public entry is the custom domain, and Cloudflare Access sits in front of it
    // (infra/access.tf). workers.dev stays off. Version URLs are on for one reason: Deploy
    // checks each new version at its "release" alias before promoting it (ADR-035). Access
    // guards that alias for Deploy's token only, and the Worker refuses any request without a
    // valid Access assertion, on every hostname.
    workersDev: false,
    previewUrls: true,
    domains: [hostname],

    // Static SPA from Vite's client build. runWorkerFirst sends every request through the
    // Worker so the Access JWT is checked on assets too, not only on /api.
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: true,
    },

    // Discovery (ADR-025): a daily enqueue, then one claimed board scan every 15 minutes.
    // The cron strings must match DAILY_CRON and FREQUENT_CRON in worker/src/discovery/index.ts.
    // The third reads job-alert emails (MAIL_CRON in worker/src/mail/inbound.ts), in its own
    // invocation so it never shares the discovery tick's D1 query budget.
    triggers: [
      triggers.scheduled({ schedule: '0 6 * * *' }),
      triggers.scheduled({ schedule: '*/15 * * * *' }),
      triggers.scheduled({ schedule: '7,22,37,52 * * * *' }),
    ],

    observability: { enabled: true, headSamplingRate: 1 },

    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: 'career-os', id: databaseId ?? LOCAL_DATABASE_ID }),
      // Workers AI, free allocation only (docs/architecture.md). Used by the extraction step in
      // src/extract/ai.ts; the Worker runs without it (signals only), so the binding is optional.
      AI: bindings.ai(),
      ENVIRONMENT: bindings.text('production'),
      // The commit this version was built from; Deploy's release check reads it from /healthz.
      // Only set in CI: `cf` evaluates this file at build time, so GIT_SHA must be in the
      // environment of `cf build`, not of the upload.
      GIT_SHA: process.env.GIT_SHA ? bindings.text(process.env.GIT_SHA) : false,
      // The three values verifyAccess needs. Only names live here: Deploy uploads the values
      // from a secrets file, and `pnpm dev` reads them from apps/web/.dev.vars (git-ignored).
      // Plugin v2 passes a local value only to a secret declared here, so without these the
      // Worker answers 503 "access not configured" in dev. The optional ones (ACCESS_AUD_RELEASE,
      // SERVICE_CLIENTS) stay undeclared and are still uploaded by Deploy.
      ACCESS_TEAM_DOMAIN: bindings.secret(),
      ACCESS_AUD: bindings.secret(),
      ALLOWED_EMAIL: bindings.secret(),
    },
  },
});
