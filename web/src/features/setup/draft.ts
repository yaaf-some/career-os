import type { DetectedMail } from './integrations';

/**
 * What the wizard has collected so far, kept in memory only. The mail login is
 * reused for the digest, so the app password is asked for once. Nothing here
 * is stored in the browser.
 */
export interface WizardDraft {
  email: string;
  detected: DetectedMail | null;
  /** Nothing was detected: the server is typed by hand. */
  manual: boolean;
  imapHost: string;
  imapPort: string;
  imapUser: string;
  /** The sending server's login, when it differs from the mail login. */
  smtpUser: string;
  appPassword: string;
  smtpHost: string;
  smtpPort: string;
  smtpSecurity: 'starttls' | 'smtps';
}

export const EMPTY_DRAFT: WizardDraft = {
  email: '',
  detected: null,
  manual: false,
  imapHost: '',
  imapPort: '993',
  imapUser: '',
  smtpUser: '',
  appPassword: '',
  smtpHost: '',
  smtpPort: '587',
  smtpSecurity: 'starttls',
};
