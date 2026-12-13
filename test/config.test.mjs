// Pruebas unitarias de config.mjs según el contrato del CONTRATO.md.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  VERSION,
  bool,
  int,
  isLocalHost,
  loadConfig,
  ensureApiToken,
  rotateApiToken,
  providerInfo
} from '../config.mjs';

let counter = 0;
function tempPath() {
  return path.join(tmpdir(), 'navegador-config-test-' + process.pid + '-' + (++counter));
}

function baseEnv(extra = {}) {
  return { DATA_DIR: tempPath(), ...extra };
}

test('config: loadConfig devuelve la forma anidada con defaults del contrato', () => {
  const env = baseEnv();
  const config = loadConfig(env);
  assert.equal(config.version, VERSION);
  assert.equal(config.port, 3000);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.password, '');
  assert.equal(config.publicAccess, false);
  assert.equal(config.allowExternal, true);
  assert.equal(config.allowPrivate, true);
  assert.equal(config.allowPasswords, false);
  assert.equal(config.dialogPolicy, 'accept');
  assert.equal(config.apiToken, null);
  assert.equal(config.corsOrigin, '');
  assert.deepEqual(config.llm, {
    id: 'deepseek',
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    provider: 'DeepSeek'
  });
  assert.equal(config.chrome.headless, true);
  assert.equal(config.chrome.executablePath, '');
  assert.ok(['chrome', 'chromium'].includes(config.chrome.channel));
  assert.deepEqual(config.limits, {
    maxSteps: 60,
    actionTimeout: 10000,
    navTimeout: 45000,
    manualWaitMs: 900000,
    taskTimeoutMs: 900000,
    settleMs: 250,
    captureIntervalMs: 40,
    captureQuality: 50,
    maxElements: 150,
    maxText: 8000,
    browserJobMs: 180000
  });
  assert.equal(config.demo.url, 'http://127.0.0.1:3000/demo');
  assert.ok(path.isAbsolute(config.dataDir));
  assert.equal(config.dataDir, path.resolve(env.DATA_DIR));
  // Sin DATA_DIR, el default del contrato es ./data junto al proyecto.
  assert.equal(path.basename(loadConfig({}).dataDir), 'data');
  assert.equal(config.profileDir, path.join(config.dataDir, 'browser-profile'));
  assert.equal(config.stateFile, path.join(config.dataDir, 'state.json'));
  assert.equal(config.tokenFile, path.join(config.dataDir, 'api-token.txt'));
  assert.equal(config.uploadDir, path.join(config.dataDir, 'uploads'));
  assert.equal(config.downloadDir, path.join(config.dataDir, 'downloads'));
  assert.ok(path.isAbsolute(config.publicDir));
  assert.equal(config.rootDir, path.dirname(config.publicDir));
});

test('config: overrides de entorno numéricos, booleanos y LLM', () => {
  const config = loadConfig(baseEnv({
    PORT: '4321',
    HOST: '127.0.0.1',
    APP_PASSWORD: 'secreta',
    DATA_DIR: tempPath(),
    LLM_API_KEY: 'llm-key',
    DEEPSEEK_API_KEY: 'deep-key',
    LLM_BASE_URL: 'http://127.0.0.1:9999/v1',
    LLM_MODEL: 'modelo-falso',
    HEADLESS: '0',
    ALLOW_EXTERNAL_BROWSING: '0',
    ALLOW_PRIVATE_NETWORK: '0',
    ALLOW_AGENT_PASSWORDS: '1',
    DIALOG_POLICY: 'dismiss',
    ACTION_TIMEOUT: '5000',
    NAV_TIMEOUT: '20000',
    MAX_STEPS: '12',
    SETTLE_MS: '0',
    MAX_ELEMENTS: '40',
    MAX_TEXT: '1234',
    API_CORS_ORIGIN: '*',
    AGENT_API_TOKEN: 'agt_test_token_123456'
  }));
  assert.equal(config.port, 4321);
  assert.equal(config.llm.apiKey, 'llm-key');
  assert.equal(config.llm.baseUrl, 'http://127.0.0.1:9999/v1');
  assert.equal(config.llm.model, 'modelo-falso');
  assert.equal(config.llm.provider, 'Otro compatible');
  assert.equal(config.chrome.headless, false);
  assert.equal(config.allowExternal, false);
  assert.equal(config.allowPrivate, false);
  assert.equal(config.allowPasswords, true);
  assert.equal(config.dialogPolicy, 'dismiss');
  assert.equal(config.limits.actionTimeout, 5000);
  assert.equal(config.limits.navTimeout, 20000);
  assert.equal(config.limits.maxSteps, 12);
  assert.equal(config.limits.settleMs, 0);
  assert.equal(config.limits.maxElements, 40);
  assert.equal(config.limits.maxText, 1234);
  assert.equal(config.corsOrigin, '*');
  assert.equal(config.apiToken, 'agt_test_token_123456');
  assert.equal(config.demo.url, 'http://127.0.0.1:4321/demo');
});

test('config: LLM usa DEEPSEEK_* como fallback y LLM_* tiene prioridad', () => {
  const fallback = loadConfig(baseEnv({
    DEEPSEEK_API_KEY: 'deep-key',
    DEEPSEEK_BASE_URL: 'https://otro.example/v1',
    DEEPSEEK_MODEL: 'otro-modelo'
  }));
  assert.equal(fallback.llm.apiKey, 'deep-key');
  assert.equal(fallback.llm.baseUrl, 'https://otro.example/v1');
  assert.equal(fallback.llm.model, 'otro-modelo');

  const priority = loadConfig(baseEnv({
    LLM_API_KEY: 'llm-key',
    DEEPSEEK_API_KEY: 'deep-key',
    LLM_BASE_URL: 'http://127.0.0.1:1234/v1',
    DEEPSEEK_BASE_URL: 'https://otro.example/v1',
    LLM_MODEL: 'llm-modelo',
    DEEPSEEK_MODEL: 'otro-modelo'
  }));
  assert.equal(priority.llm.apiKey, 'llm-key');
  assert.equal(priority.llm.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(priority.llm.model, 'llm-modelo');
});

test('config: números inválidos caen al default y se recortan al rango, sin lanzar', () => {
  const invalid = loadConfig(baseEnv({
    PORT: 'abc',
    MAX_STEPS: '9999',
    ACTION_TIMEOUT: 'no-numérico',
    NAV_TIMEOUT: '5',
    SETTLE_MS: '-10',
    CAPTURE_INTERVAL_MS: '1'
  }));
  assert.equal(invalid.port, 3000);
  assert.equal(invalid.limits.maxSteps, 300);
  assert.equal(invalid.limits.actionTimeout, 10000);
  assert.equal(invalid.limits.navTimeout, 2000);
  assert.equal(invalid.limits.settleMs, 0);
  assert.equal(invalid.limits.captureIntervalMs, 20);

  const low = loadConfig(baseEnv({ MAX_STEPS: '0', PORT: '0' }));
  assert.equal(low.limits.maxSteps, 1);
  assert.equal(low.port, 1);

  const weirdDialog = loadConfig(baseEnv({ DIALOG_POLICY: 'preguntar' }));
  assert.equal(weirdDialog.dialogPolicy, 'accept');
});

test('config: HOST no local exige APP_PASSWORD y admite red externa con contraseña', () => {
  assert.throws(() => loadConfig({ HOST: '0.0.0.0', DATA_DIR: tempPath() }), /APP_PASSWORD/);
  const config = loadConfig({ HOST: '0.0.0.0', DATA_DIR: tempPath(), APP_PASSWORD: 'clave' });
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.password, 'clave');
  assert.equal(config.allowPrivate, false);
  assert.throws(
    () => loadConfig({ HOST: '0.0.0.0', DATA_DIR: tempPath(), APP_PASSWORD: 'clave', ALLOW_EXTERNAL_BROWSING: '0' }),
    /demo aislada|solo puede escuchar en localhost/i
  );
});

test('config: PUBLIC_ACCESS permite acceso público sin APP_PASSWORD', () => {
  const config = loadConfig({ HOST: '0.0.0.0', DATA_DIR: tempPath(), PUBLIC_ACCESS: '1' });
  assert.equal(config.publicAccess, true);
  assert.equal(config.password, '');
  assert.equal(config.host, '0.0.0.0');
});

test('config: loadConfig no muta el objeto de entorno', () => {
  const env = baseEnv({ PORT: '4123', HEADLESS: '0' });
  const snapshot = { ...env };
  loadConfig(env);
  assert.deepEqual(env, snapshot);
});

test('config: helpers bool, int e isLocalHost', () => {
  assert.equal(bool(undefined, false), false);
  assert.equal(bool('', true), true);
  assert.equal(bool('1'), true);
  assert.equal(bool('true'), true);
  assert.equal(bool('SI'), true);
  assert.equal(bool('sí'), true);
  assert.equal(bool('on'), true);
  assert.equal(bool('0'), false);
  assert.equal(bool('no'), false);
  assert.equal(bool('off'), false);
  assert.equal(bool('cosa-rara', true), true);
  assert.equal(bool('cosa-rara', false), false);

  assert.equal(int('7', 5), 7);
  assert.equal(int(7, 5), 7);
  assert.equal(int('x', 5), 5);
  assert.equal(int(undefined, 5), 5);
  assert.equal(int('200', 5, { max: 100 }), 100);
  assert.equal(int('-3', 5, { min: 0 }), 0);

  for (const host of ['127.0.0.1', 'localhost', '::1', '[::1]', 'LOCALHOST']) {
    assert.equal(isLocalHost(host), true, host);
  }
  for (const host of ['0.0.0.0', 'example.com', '192.168.1.1', '']) {
    assert.equal(isLocalHost(host), false, host);
  }
});

test('config: ensureApiToken crea carpetas, genera y persiste el token', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'navegador-token-'));
  try {
    const config = loadConfig({ DATA_DIR: dir, PORT: '3999' });
    assert.equal(config.apiToken, null);
    const token = ensureApiToken(config);
    assert.match(token, /^agt_[A-Za-z0-9_-]{20,}$/);
    assert.equal(config.apiToken, token);

    for (const expected of [dir, config.uploadDir, config.downloadDir]) {
      assert.equal((await stat(expected)).isDirectory(), true, 'debe existir ' + expected);
    }
    const file = config.tokenFile;
    assert.equal((await readFile(file, 'utf8')).trim(), token);
    if (process.platform !== 'win32') {
      assert.equal((await stat(file)).mode & 0o777, 0o600);
    }
    // Idempotente y legible desde otra configuración con el mismo DATA_DIR.
    assert.equal(ensureApiToken(config), token);
    assert.equal(loadConfig({ DATA_DIR: dir }).apiToken, token);
    // Un token explícito del entorno tiene prioridad y no se sobrescribe.
    const explicit = loadConfig({ DATA_DIR: path.join(dir, 'explicito'), AGENT_API_TOKEN: 'agt_explicit_token_123' });
    assert.equal(ensureApiToken(explicit), 'agt_explicit_token_123');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('config: rotateApiToken invalida el anterior y lo persiste', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'navegador-rotate-'));
  try {
    const config = loadConfig({ DATA_DIR: dir, PORT: '3998' });
    const first = ensureApiToken(config);
    const rotated = rotateApiToken(config);
    assert.notEqual(rotated, first);
    assert.match(rotated, /^agt_/);
    assert.equal(config.apiToken, rotated);
    assert.equal((await readFile(config.tokenFile, 'utf8')).trim(), rotated);
    assert.equal(loadConfig({ DATA_DIR: dir }).apiToken, rotated);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('config: providerInfo resume proveedor, modelo y configuración', () => {
  const configured = loadConfig(baseEnv({
    LLM_API_KEY: 'k',
    LLM_BASE_URL: 'https://api.deepseek.com',
    LLM_MODEL: 'deepseek-chat'
  }));
  assert.deepEqual(providerInfo(configured), {
    name: 'DeepSeek',
    id: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    configured: true,
    profiles: {}
  });
  const local = loadConfig(baseEnv({ LLM_BASE_URL: 'http://127.0.0.1:9999/v1' }));
  assert.equal(providerInfo(local).name, 'Otro compatible');
  assert.equal(providerInfo(local).configured, false);
  assert.equal(VERSION, '1.0.0');
});
