import { bindings, defineConfig, triggers } from 'cf/config';

// OIDC Security Token Service (STS) Worker for GitHub Actions -> Cloudflare keyless auth (ADR-047).
// Runs on workers.dev (`workersDev: true`) so GitHub Actions runners do not hit the custom domain's
// Free-plan Bot Fight Mode challenge; every request fails closed unless authenticated by a valid
// GitHub Actions OIDC JWT from `refs/heads/main`.
//
// Secrets never go in this file: CF_MASTER_TOKEN, CF_ACCOUNT_ID, CF_ZONE_ID,
// R2_PARENT_ACCESS_KEY_ID, TOFU_STATE_PASSPHRASE, ALLOWED_EMAIL, HEALTH_CHECK_CLIENT_ID, and
// HEALTH_CHECK_CLIENT_SECRET live in Cloudflare as Worker secrets on `career-os-sts`.
export default defineConfig({
  worker: {
    name: 'career-os-sts',
    entrypoint: './src/index.ts',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],

    workersDev: true,
    previewUrls: false,

    // Daily sweep removes any leftover `career-os-sts-*` ephemeral tokens whose TTL expired.
    triggers: [triggers.scheduled({ schedule: '0 6 * * *' })],

    observability: { enabled: true, headSamplingRate: 1 },

    env: {
      GITHUB_REPO: bindings.text(process.env.GITHUB_REPO ?? 'yaaf-some/career-os'),
      STS_AUDIENCE: bindings.text(process.env.STS_AUDIENCE ?? 'career-os-sts'),
      CF_MASTER_TOKEN: bindings.secret(),
      CF_ACCOUNT_ID: bindings.secret(),
      CF_ZONE_ID: bindings.secret(),
    },
  },
});
