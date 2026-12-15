/** The passkey re-check's test in Usage (#459): it leaves for the check and shows what came back. */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStepUp, STEP_UP_CHECK_PATH, startStepUpCheck, stepUpLanded } from '@/app/stepUp';
import { UsageToday } from '@/app/YouControls';
import { EMPTY_USAGE, mount } from './harness';

vi.mock('@/app/stepUp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/stepUp')>()),
  startStepUpCheck: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

const at = (url: string) => window.history.replaceState(null, '', url);

describe('the passkey check result on the address', () => {
  it('reads passed and not-asked, and nothing else', () => {
    at('/?step-up=passed');
    expect(stepUpLanded()).toBe('passed');
    at('/?step-up=not-asked');
    expect(stepUpLanded()).toBe('not-asked');
    at('/?step-up=yes');
    expect(stepUpLanded()).toBeNull();
    at('/');
    expect(stepUpLanded()).toBeNull();
  });

  it('takes only its own parameter off the address', () => {
    at('/?step-up=passed&add=1');
    clearStepUp();
    expect(window.location.search).toBe('?add=1');
    at('/?step-up=passed');
    clearStepUp();
    expect(window.location.search).toBe('');
  });

  it('checks on the Worker path the step-up app guards', () => {
    expect(STEP_UP_CHECK_PATH).toBe('/api/step-up/check');
  });
});

describe('You: the passkey check in Usage', () => {
  it('leaves for the check when the button is pressed', async () => {
    mount(<UsageToday />, { usage: EMPTY_USAGE });
    fireEvent.click(await screen.findByRole('button', { name: 'Test the passkey check' }));
    expect(startStepUpCheck).toHaveBeenCalledTimes(1);
  });

  it('shows a pass, then takes it off the address', async () => {
    at('/?step-up=passed');
    mount(<UsageToday />, { usage: EMPTY_USAGE });
    expect((await screen.findByText(/^Passkey check passed/)).getAttribute('role')).toBe('status');
    expect(window.location.search).toBe('');
  });

  it('says plainly when the passkey was not asked for', async () => {
    at('/?step-up=not-asked');
    mount(<UsageToday />, { usage: EMPTY_USAGE });
    expect(await screen.findByText(/did not ask for your passkey/)).toBeTruthy();
  });

  it('shows no result without one', async () => {
    mount(<UsageToday />, { usage: EMPTY_USAGE });
    await screen.findByText('Free plan');
    expect(screen.queryByText(/^Passkey check passed/)).toBeNull();
    expect(screen.queryByText(/did not ask for your passkey/)).toBeNull();
  });
});
