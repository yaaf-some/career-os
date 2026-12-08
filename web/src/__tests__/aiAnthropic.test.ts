import { describe, expect, it } from 'vitest';
import { canTurnOnAnthropic } from '@/features/settings/connections/aiAnthropic';
import { serverKindName } from '@/lib/ai';

describe('Anthropic opt-in (ADR-016)', () => {
  it('needs the warning confirmed, a model, and a key typed now or already stored', () => {
    const base = { confirmed: true, model: 'claude-haiku-5-5', newKey: '', keySet: false };
    expect(canTurnOnAnthropic(base)).toBe(false);
    expect(canTurnOnAnthropic({ ...base, confirmed: false, newKey: 'sk-ant-x' })).toBe(false);
    expect(canTurnOnAnthropic({ ...base, model: '', newKey: 'sk-ant-x' })).toBe(false);
    expect(canTurnOnAnthropic({ ...base, newKey: 'sk-ant-x' })).toBe(true);
    expect(canTurnOnAnthropic({ ...base, keySet: true })).toBe(true);
    expect(canTurnOnAnthropic({ ...base, keySet: true, newKey: '   ' })).toBe(true);
  });

  it('names the Anthropic API in banners and never calls it a local server', () => {
    expect(serverKindName('anthropic')).toBe('Anthropic API');
  });
});
