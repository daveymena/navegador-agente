import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PROVIDERS, providerId, publicProfiles } from './providers.mjs';

export const VERSION = '1.0.0';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'si', 'sí', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return fallback;
}

export function int(value, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const number = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

export function isLocalHost(host) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(host || '').toLowerCase());
}

function readTokenFile(file) {
  try {
    const token = fs.readFileSync(file, 'utf8').trim();
    return /^[A-Za-z0-9_-]{16,}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * Lee la configuración desde variables de entorno. Es pura (no lanza el navegador),
 * salvo un fichero de token existente que solo se lee.
 */
export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || path.join(rootDir, 'data'));
  const port = int(env.PORT, 3000, { min: 1, max: 65535 });
  const host = String(env.HOST || '127.0.0.1');
  const password = String(env.APP_PASSWORD || '');
  const localHost = isLocalHost(host);
  const hostedDemo = bool(env.HOSTED_DEMO, false);
  const hostedReadOnly = bool(env.HOSTED_READ_ONLY, false) && !hostedDemo;
  const ventasProEmbed = bool(env.VENTASPRO_EMBED, false);
  if (ventasProEmbed && !hostedReadOnly) {
    throw new Error('VENTASPRO_EMBED requiere el modo alojado protegido.');
  }
  const allowedHosts = new Set(String(env.ALLOWED_WEB_HOSTS || '').split(',')
    .map(h => h.trim().toLowerCase()).filter(h => /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(h)));
  const allowExternal = !hostedDemo && bool(env.ALLOW_EXTERNAL_BROWSING, true);
  const allowPrivate = !hostedDemo && !hostedReadOnly && bool(env.ALLOW_PRIVATE_NETWORK, localHost);
  const maxSteps = int(env.MAX_STEPS, 60, { min: 1, max: 300 });
  const actionTimeout = int(env.ACTION_TIMEOUT, 10000, { min: 1000, max: 120000 });
  const navTimeout = int(env.NAV_TIMEOUT, 45000, { min: 2000, max: 180000 });
  const persistLlmKey = bool(env.PERSIST_LLM_KEY, true);
  const llmConfigFile = path.join(dataDir, 'llm.json');
  const llmProfilesFile = path.join(dataDir, 'llm-profiles.json');
  let storedLlm = {};
  if (persistLlmKey) {
    try {
      const parsed = JSON.parse(fs.readFileSync(llmConfigFile, 'utf8'));
      if (parsed && typeof parsed === 'object') storedLlm = parsed;
    } catch {}
  }
  let savedProfiles = {};
  if (persistLlmKey) {
    try {
      const parsed = JSON.parse(fs.readFileSync(llmProfilesFile, 'utf8'));
      if (parsed && typeof parsed === 'object') savedProfiles = parsed;
    } catch {}
  }
  const legacyUrl = String(storedLlm.baseUrl || PROVIDERS.deepseek.baseUrl);
  const legacyId = providerId(legacyUrl);
  const profiles = { ...(savedProfiles.providers || {}) };
  if (storedLlm.apiKey && !profiles[legacyId]) profiles[legacyId] = storedLlm;
  const activeId = PROVIDERS[savedProfiles.active] ? savedProfiles.active : legacyId;
  const active = profiles[activeId] || PROVIDERS[activeId];
  let apiKey = String(env.LLM_API_KEY || env.DEEPSEEK_API_KEY || active.apiKey || '').slice(0, 500);
  const baseUrl = String(env.LLM_BASE_URL || env.DEEPSEEK_BASE_URL || active.baseUrl || PROVIDERS.deepseek.baseUrl);
  const model = String(env.LLM_MODEL || env.DEEPSEEK_MODEL || active.model || PROVIDERS.deepseek.model);
  if (hostedDemo) apiKey = '';
  if (hostedReadOnly) {
    if (!allowedHosts.size || !allowExternal) throw new Error('Configura ALLOWED_WEB_HOSTS con los dominios autorizados.');
    if ([...password].length < 12) throw new Error('APP_PASSWORD debe tener al menos 12 caracteres.');
    const providerUrls = ['deepseek','arena','openai','groq','openrouter'].map(id => PROVIDERS[id].baseUrl);
    if (apiKey && !providerUrls.includes(baseUrl.replace(/\/+$/, ''))) throw new Error('Selecciona una URL oficial para el proveedor alojado.');
  }
  const tokenFile = path.join(dataDir, 'api-token.txt');
  const dialogPolicy = String(env.DIALOG_POLICY || 'accept').toLowerCase() === 'dismiss' ? 'dismiss' : 'accept';

  if (!localHost && !password) {
    throw new Error('APP_PASSWORD es obligatoria al escuchar fuera de localhost.');
  }
  if (!localHost && !allowExternal && !hostedDemo) {
    throw new Error('La demo aislada (ALLOW_EXTERNAL_BROWSING=0) solo puede escuchar en localhost.');
  }

  return {
    version: VERSION,
    rootDir,
    publicDir: path.join(rootDir, 'public'),
    dataDir,
    profileDir: path.join(dataDir, 'browser-profile'),
    stateFile: path.join(dataDir, 'state.json'),
    tokenFile,
    llmConfigFile,
    llmProfilesFile,
    llmProfiles: profiles,
    persistLlmKey,
    uploadDir: path.resolve(env.UPLOAD_DIR || path.join(dataDir, 'uploads')),
    downloadDir: path.resolve(env.DOWNLOAD_DIR || path.join(dataDir, 'downloads')),
    port,
    host,
    password,
    hostedDemo,
    hostedReadOnly,
    ventasProEmbed,
    allowedHosts,
    allowExternal,
    allowPrivate,
    allowPasswords: !hostedDemo && !hostedReadOnly && bool(env.ALLOW_AGENT_PASSWORDS, false),
    dialogPolicy,
    apiToken: String(env.AGENT_API_TOKEN || env.PUBLIC_API_TOKEN || '') || readTokenFile(tokenFile),
    corsOrigin: String(env.API_CORS_ORIGIN || ''),
    llm: {
      id: providerId(baseUrl),
      apiKey,
      baseUrl,
      model,
      provider: PROVIDERS[providerId(baseUrl)].name
    },
    chrome: {
      channel: String(env.CHROME_CHANNEL || (process.platform === 'win32' ? 'chrome' : 'chromium')),
      executablePath: String(env.PLAYWRIGHT_EXECUTABLE_PATH || ''),
      headless: bool(env.HEADLESS, true)
    },
    autoStartBrowser: bool(env.AUTO_START_BROWSER, true),
    limits: {
      maxSteps,
      actionTimeout,
      navTimeout,
      manualWaitMs: int(env.MANUAL_WAIT_MS, 900000, { min: 60000, max: 7200000 }),
      taskTimeoutMs: int(env.TASK_TIMEOUT_MS, 900000, { min: 60000, max: 7200000 }),
      settleMs: int(env.SETTLE_MS, 250, { min: 0, max: 5000 }),
      captureIntervalMs: int(env.CAPTURE_INTERVAL_MS, 40, { min: 20, max: 5000 }),
      captureQuality: int(env.CAPTURE_QUALITY, 50, { min: 20, max: 90 }),
      maxElements: int(env.MAX_ELEMENTS, 150, { min: 20, max: 400 }),
      maxText: int(env.MAX_TEXT, 8000, { min: 500, max: 40000 })
    },
    demo: {
      url: `http://127.0.0.1:${port}/demo`
    },
    startUrl: `http://127.0.0.1:${port}/inicio`
  };
}

/** Crea la carpeta de datos y genera/lee el token de la API si aún no existe. */
export function ensureApiToken(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  for (const dir of [config.uploadDir, config.downloadDir]) fs.mkdirSync(dir, { recursive: true });
  if (config.apiToken) return config.apiToken;
  const existing = readTokenFile(config.tokenFile);
  if (existing) {
    config.apiToken = existing;
    return existing;
  }
  const token = 'agt_' + crypto.randomBytes(32).toString('base64url');
  fs.writeFileSync(config.tokenFile, token + '\n', { mode: 0o600 });
  config.apiToken = token;
  return token;
}

/** Reemplaza el token de la API y lo persiste. */
export function rotateApiToken(config) {
  const token = 'agt_' + crypto.randomBytes(32).toString('base64url');
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(config.tokenFile, token + '\n', { mode: 0o600 });
  config.apiToken = token;
  return token;
}

export function providerInfo(config) {
  return {
    name: config.llm.provider,
    id: config.llm.id,
    baseUrl: config.llm.baseUrl,
    model: config.llm.model,
    configured: Boolean(config.llm.apiKey),
    profiles: publicProfiles(config.llmProfiles)
  };
}

