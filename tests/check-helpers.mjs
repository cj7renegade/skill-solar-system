// Shared by the Proficiency Check tests: the scripted 10-question check and a mocked Claude client.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const SDK = require('@anthropic-ai/sdk');

export const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/check-quant.json', import.meta.url), 'utf8'));
export function mockClient(replies) {
  const requests = [];
  return { requests, beta: { messages: { stream: (params, options) => {
    requests.push({ params, options });
    const next = replies.shift();
    return { on: () => {}, finalMessage: async () => {
      if (options?.signal?.aborted) throw new SDK.APIUserAbortError();
      if (next === undefined) throw Error('No more scripted replies.');
      const r = typeof next === 'function' ? next(params) : next;
      if (r.error) throw r.error;
      return { content: [{ type: 'text', text: r.text }], stop_reason: r.stop || 'end_turn', model: params.model, usage: { input_tokens: 1000, output_tokens: 500 } };
    } };
  } } } };
}
