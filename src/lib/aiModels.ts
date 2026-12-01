/**
 * Which AI models the site asks OpenRouter for, with fallbacks.
 *
 * 1 Dec 2026: OpenRouter retired google/gemini-2.5-flash ("no provider serves
 * this model anymore") and the chat and the bill reader both went down,
 * because each named that one model and nothing else. Now each job names a
 * primary and backups: OpenRouter tries them in order (its `models` field),
 * so one retirement no longer takes the site down. An env var still wins
 * as the primary.
 */
export type AiJob = 'chat' | 'bill';

const DEFAULTS: Record<AiJob, string[]> = {
  // Short answers: the light model is plenty.
  chat: ['google/gemini-3.5-flash-lite', 'google/gemini-3.1-flash-lite', 'google/gemini-2.5-flash-lite'],
  // Reading a bill photo or PDF: the fuller model first, accuracy matters.
  bill: ['google/gemini-3.5-flash', 'google/gemini-3.5-flash-lite', 'google/gemini-3.1-flash-lite'],
};

const ENV: Record<AiJob, string> = { chat: 'CHAT_MODEL', bill: 'BILL_VISION_MODEL' };

export function aiModels(job: AiJob, env: Record<string, string | undefined> = process.env): string[] {
  const first = env[ENV[job]]?.trim();
  const list = first ? [first, ...DEFAULTS[job]] : [...DEFAULTS[job]];
  return [...new Set(list)].slice(0, 3); // OpenRouter takes up to 3
}

/** The fields to spread into an OpenRouter chat/completions body. */
export function modelFields(job: AiJob): { model: string; models: string[] } {
  const models = aiModels(job);
  return { model: models[0], models };
}
