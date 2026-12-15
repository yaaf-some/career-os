export interface Env {
  GITHUB_REPO: string;
  STS_AUDIENCE: string;
  CF_MASTER_TOKEN: string;
  CF_ACCOUNT_ID: string;
  CF_ZONE_ID: string;
  R2_PARENT_ACCESS_KEY_ID?: string;
  TOFU_STATE_PASSPHRASE?: string;
  ALLOWED_EMAIL?: string;
  HEALTH_CHECK_CLIENT_ID?: string;
  HEALTH_CHECK_CLIENT_SECRET?: string;
}
