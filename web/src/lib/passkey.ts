/**
 * Passkeys in the browser (onboarding / in-app account and passkeys). Uses the JSON helpers the platform now
 * ships (`parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`,
 * `toJSON`), feature-detected. There is no polyfill: a browser without them is
 * told to update.
 */

type CredentialJson = { toJSON(): object };

interface PublicKeyCredentialStatics {
  parseCreationOptionsFromJSON?: (options: object) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (options: object) => PublicKeyCredentialRequestOptions;
}

export type PasskeyFailure = 'unsupported' | 'cancelled' | 'duplicate' | 'failed';

export class PasskeyError extends Error {
  constructor(
    readonly reason: PasskeyFailure,
    message: string,
  ) {
    super(message);
    this.name = 'PasskeyError';
  }
}

function statics(): PublicKeyCredentialStatics | null {
  if (typeof window === 'undefined' || !('PublicKeyCredential' in window)) return null;
  return window.PublicKeyCredential as unknown as PublicKeyCredentialStatics;
}

/** True when this browser can make and use passkeys. */
export function passkeysAvailable(): boolean {
  const pk = statics();
  return Boolean(
    pk?.parseCreationOptionsFromJSON &&
      pk.parseRequestOptionsFromJSON &&
      typeof navigator !== 'undefined' &&
      navigator.credentials,
  );
}

export const UNSUPPORTED_MESSAGE =
  'This browser cannot use passkeys yet. Update iOS or your browser and try again.';

function requireSupport(): PublicKeyCredentialStatics {
  const pk = statics();
  if (!passkeysAvailable() || !pk) throw new PasskeyError('unsupported', UNSUPPORTED_MESSAGE);
  return pk;
}

function explain(err: unknown): PasskeyError {
  if (err instanceof PasskeyError) return err;
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return new PasskeyError('cancelled', 'The passkey prompt was closed. Try again when you are ready.');
  }
  if (name === 'InvalidStateError') {
    return new PasskeyError('duplicate', 'This device already has a Career OS passkey.');
  }
  return new PasskeyError('failed', 'The passkey could not be used. Try again.');
}

/** The server wraps options as `{ publicKey: … }`; the helpers want the inside. */
function inner(options: unknown): object {
  const wrapped = options as { publicKey?: object } | null;
  return wrapped?.publicKey ?? (options as object);
}

/** Makes a passkey and returns the JSON the server checks. */
export async function createPasskey(options: unknown): Promise<object> {
  const pk = requireSupport();
  try {
    const publicKey = pk.parseCreationOptionsFromJSON!(inner(options));
    const credential = (await navigator.credentials.create({ publicKey })) as
      | (Credential & CredentialJson)
      | null;
    if (!credential) throw new PasskeyError('cancelled', 'The passkey prompt was closed.');
    return credential.toJSON();
  } catch (err) {
    throw explain(err);
  }
}

/** Signs in with a passkey and returns the JSON the server checks. */
export async function signInWithPasskey(options: unknown): Promise<object> {
  const pk = requireSupport();
  try {
    const publicKey = pk.parseRequestOptionsFromJSON!(inner(options));
    const credential = (await navigator.credentials.get({ publicKey })) as
      | (Credential & CredentialJson)
      | null;
    if (!credential) throw new PasskeyError('cancelled', 'The passkey prompt was closed.');
    return credential.toJSON();
  } catch (err) {
    throw explain(err);
  }
}
