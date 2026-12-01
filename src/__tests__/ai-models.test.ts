import { describe, expect, it } from 'vitest';
import { aiModels } from '@/lib/aiModels';

describe('AI models have backups (OpenRouter retired gemini-2.5-flash, 1 Dec 2026)', () => {
  it('each job names a primary and backups, never the retired model', () => {
    for (const job of ['chat', 'bill'] as const) {
      const m = aiModels(job, {});
      expect(m.length).toBeGreaterThanOrEqual(2);
      expect(m.length).toBeLessThanOrEqual(3);
      expect(m).not.toContain('google/gemini-2.5-flash');
    }
  });
  it('an env var becomes the primary and the defaults stay as backups', () => {
    expect(aiModels('chat', { CHAT_MODEL: 'x/y' })[0]).toBe('x/y');
    expect(aiModels('bill', { BILL_VISION_MODEL: 'google/gemini-3.5-flash' })).toEqual(['google/gemini-3.5-flash', 'google/gemini-3.5-flash-lite', 'google/gemini-3.1-flash-lite']);
  });
});
