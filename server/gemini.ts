// Gemini integration (Master PRD §11). Every call uses a response schema; if the
// key is missing or a call fails, callers fall back to deterministic rules.
import { GoogleGenAI, Type } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

const REASONING_CHAIN = [process.env.GEMINI_MODEL_REASONING, 'gemini-3.1-pro-preview', 'gemini-2.5-pro', 'gemini-3.5-flash'].filter(Boolean) as string[];
const FAST_CHAIN = [process.env.GEMINI_MODEL_FAST, 'gemini-3.5-flash', 'gemini-2.5-flash'].filter(Boolean) as string[];
const working: Record<'reasoning' | 'fast', string | null> = { reasoning: null, fast: null };

export const geminiStatus = () => ({
  geminiConfigured: !!ai,
  reasoningModel: working.reasoning ?? REASONING_CHAIN[0],
  fastModel: working.fast ?? FAST_CHAIN[0],
});

export { Type };

export async function generateJson<T>(
  tier: 'reasoning' | 'fast',
  prompt: string,
  schema: Record<string, unknown>,
  opts: { grounded?: boolean; temperature?: number; system?: string } = {},
): Promise<{ data: T; model: string; grounded: boolean }> {
  if (!ai) throw new Error('GEMINI_API_KEY not configured');
  const chain = [...new Set([working[tier], ...(tier === 'reasoning' ? REASONING_CHAIN : FAST_CHAIN)].filter(Boolean) as string[])];
  let lastErr: unknown;
  for (const model of chain) {
    const attempts = opts.grounded ? [true, false] : [false];
    for (const grounded of attempts) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: opts.system,
            temperature: opts.temperature ?? 0.4,
            responseMimeType: 'application/json',
            responseSchema: schema,
            ...(grounded ? { tools: [{ googleSearch: {} }] } : {}),
          },
        });
        const text = res.text ?? '';
        const data = JSON.parse(text) as T;
        working[tier] = model;
        return { data, model, grounded };
      } catch (e) {
        lastErr = e;
        const msg = String((e as Error)?.message ?? e);
        // model not found / unsupported → try next model; tool+schema unsupported → retry ungrounded
        if (/not found|404|unsupported|not supported|invalid argument|400/i.test(msg)) continue;
        if (/429|quota|rate/i.test(msg)) throw e;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
