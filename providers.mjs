export const PROVIDERS = Object.freeze({
  deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  arena: { name: 'Arena API', baseUrl: 'https://api.arena.ai/v1', model: 'coding-router-preview' },
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
  openrouter: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1-mini' },
  groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.1-8b-instant' },
  ollama: { name: 'Ollama local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2:3b' },
  custom: { name: 'Otro compatible', baseUrl: '', model: '' }
});

export function providerId(baseUrl = '') {
  const url = String(baseUrl).toLowerCase();
  if (url.includes('api.deepseek.com')) return 'deepseek';
  if (url.includes('api.arena.ai')) return 'arena';
  if (url.includes('api.openai.com')) return 'openai';
  if (url.includes('openrouter.ai')) return 'openrouter';
  if (url.includes('api.groq.com')) return 'groq';
  if (url.includes('127.0.0.1:11434') || url.includes('localhost:11434')) return 'ollama';
  return 'custom';
}

export function publicProfiles(profiles = {}) {
  return Object.fromEntries(Object.entries(profiles).map(([id, profile]) => [id, {
    configured: Boolean(profile?.apiKey),
    baseUrl: profile?.baseUrl || PROVIDERS[id]?.baseUrl || '',
    model: profile?.model || PROVIDERS[id]?.model || ''
  }]));
}
