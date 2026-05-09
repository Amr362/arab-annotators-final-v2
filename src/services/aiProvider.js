// =============================================
// Arab Annotators - AI Provider
// Supports: gemini | openrouter
// =============================================
import dotenv from 'dotenv';
dotenv.config();

const PROVIDER = (process.env.AI_PROVIDER || 'gemini').toLowerCase();

// ── Gemini via REST ──────────────────────────
async function callGemini(messages, systemPrompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'your_api_key_here') {
    throw new Error('GEMINI_AUTH_ERROR: GEMINI_API_KEY is missing');
  }

  const contents = messages.map(m => ({
    role:  m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const body = {
    system_instruction: systemPrompt
      ? { parts: [{ text: systemPrompt }] }
      : undefined,
    contents,
    generationConfig: { maxOutputTokens: 2048, temperature: 0.7 },
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
  const res  = await fetch(url, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    if (res.status === 429) throw new Error(`GEMINI_QUOTA_ERROR: ${err}`);
    if (res.status === 401) throw new Error(`GEMINI_AUTH_ERROR: ${err}`);
    throw new Error(`Gemini API error ${res.status}: ${err}`);
  }

  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response generated.';
}

// ── OpenRouter via REST ──────────────────────
async function callOpenRouter(messages, systemPrompt) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is missing');

  const model = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
  const allMessages = [];
  if (systemPrompt) allMessages.push({ role: 'system', content: systemPrompt });
  allMessages.push(...messages);

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer':  'https://arabannotators.store',
      'X-Title':       'Arab Annotators',
    },
    body: JSON.stringify({ model, messages: allMessages, max_tokens: 2048, temperature: 0.7 }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenRouter API error ${res.status}: ${err}`);
  }

  const data = await res.json();
  return data.choices?.[0]?.message?.content || 'No response generated.';
}

// ── Public Interface ─────────────────────────
export async function generateAIResponse({ messages, systemPrompt }) {
  if (PROVIDER === 'openrouter') return callOpenRouter(messages, systemPrompt);
  return callGemini(messages, systemPrompt);
}

export function getProviderInfo() {
  return {
    provider: PROVIDER,
    model: PROVIDER === 'openrouter'
      ? (process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini')
      : 'gemini-1.5-flash',
  };
}
