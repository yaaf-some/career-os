import { Fingerprint } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, Notice, Sheet, SheetDescription, SheetTitle } from '@/components/ui';
import { PasskeyError, passkeysAvailable, UNSUPPORTED_MESSAGE } from '@/lib/passkey';
import { describeSetupError, isUnlockRequired, useUnlockMutation } from './api';

interface UnlockApi {
  /**
   * Runs `action`. If the server says it needs a recent passkey check, asks for
   * one in a sheet and runs `action` again once, so the tap that started it is
   * not lost. Rejects with a cancelled `PasskeyError` if the sheet is closed.
   */
  withUnlock: <T>(action: () => Promise<T>) => Promise<T>;
}

/** Without a provider (a bare component in a test) the action just runs. The app always has one. */
const UnlockContext = createContext<UnlockApi>({ withUnlock: (action) => action() });

export function useUnlock(): UnlockApi {
  return useContext(UnlockContext);
}

interface Waiter {
  resolve: () => void;
  reject: (err: unknown) => void;
}

/** One unlock sheet for the whole app, opened at the moment a guarded action needs it. */
export function UnlockProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const waiter = useRef<Waiter | null>(null);
  const unlock = useUnlockMutation();

  const finish = useCallback((err?: unknown) => {
    const current = waiter.current;
    waiter.current = null;
    setOpen(false);
    if (!current) return;
    if (err) current.reject(err);
    else current.resolve();
  }, []);

  const ask = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        // A second guarded action while the sheet is open waits for the same check.
        const previous = waiter.current;
        waiter.current = {
          resolve: () => {
            previous?.resolve();
            resolve();
          },
          reject: (err) => {
            previous?.reject(err);
            reject(err);
          },
        };
        unlock.reset();
        setOpen(true);
      }),
    [unlock],
  );

  const withUnlock = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T> => {
      try {
        return await action();
      } catch (err) {
        if (!isUnlockRequired(err)) throw err;
        await ask();
        return action();
      }
    },
    [ask],
  );

  const api = useMemo(() => ({ withUnlock }), [withUnlock]);
  const supported = passkeysAvailable();

  const confirm = () =>
    unlock.mutate(undefined, { onSuccess: () => finish() });

  return (
    <UnlockContext.Provider value={api}>
      {children}
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) finish(new PasskeyError('cancelled', 'Cancelled.'));
        }}
        ariaLabel="Confirm with your passkey"
        maxWidthClass="md:max-w-md"
      >
        <div className="flex flex-col gap-4 p-4">
          <div className="space-y-1">
            <SheetTitle className="text-sm font-semibold">Confirm it is you</SheetTitle>
            <SheetDescription className="text-xs text-muted">
              Changing connections needs your passkey. After that you can keep going for 15 minutes.
            </SheetDescription>
          </div>
          {!supported ? <Notice tone="warning">{UNSUPPORTED_MESSAGE}</Notice> : null}
          {unlock.isError ? <Notice tone="danger">{describeSetupError(unlock.error)}</Notice> : null}
          <Button variant="primary" disabled={!supported || unlock.isPending} onClick={confirm}>
            <Fingerprint aria-hidden="true" className="h-4 w-4" />
            <span>{unlock.isPending ? 'Waiting for your passkey…' : 'Use passkey'}</span>
          </Button>
          <Button variant="ghost" onClick={() => finish(new PasskeyError('cancelled', 'Cancelled.'))}>
            Not now
          </Button>
        </div>
      </Sheet>
    </UnlockContext.Provider>
  );
}
