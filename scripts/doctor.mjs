#!/usr/bin/env node
/**
 * Doctor de instalación: comprueba Node, Playwright, Chrome/Chromium, permisos y puerto.
 * Uso:  node scripts/doctor.mjs           (solo diagnóstico)
 *       node scripts/doctor.mjs --install (instala Chromium de Playwright si falta)
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const install = process.argv.includes('--install');
const results = [];

function check(name, ok, detail = '', { optional = false } = {}) {
  results.push({ name, ok, detail, optional });
  console.log((ok ? 'OK   ' : optional ? 'AVISO' : 'FALLA') + '  ' + name + (detail ? ' — ' + detail : ''));
}

const major = Number(process.versions.node.split('.')[0]);
check('Node.js >= 22', major >= 22, 'v' + process.versions.node);

let playwright = null;
try {
  playwright = require('playwright');
  check('Playwright instalado', true, 'v' + require('playwright/package.json').version);
} catch (error) {
  check('Playwright instalado', false, 'Ejecuta: npm install');
}

const chromeCandidates = [
  process.env.PLAYWRIGHT_EXECUTABLE_PATH,
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
].filter(Boolean);
const executable = chromeCandidates.find(candidate => fs.existsSync(candidate));
check('Chrome/Chromium disponible', Boolean(executable), executable || 'Se usará el Chromium de Playwright; si no está, ejecuta npm run setup');

const chromiumDirs = [];
for (const base of [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright'), process.env.HOME && path.join(process.env.HOME, '.cache', 'ms-playwright')].filter(Boolean)) {
  try {
    for (const entry of fs.readdirSync(base)) if (/^chromium/.test(entry)) chromiumDirs.push(entry);
  } catch {}
}
check('Chromium de Playwright', chromiumDirs.length > 0, chromiumDirs.slice(-2).join(', ') || 'Ejecuta: npm run setup');

const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
try {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.doctor-test'), 'ok');
  fs.unlinkSync(path.join(dataDir, '.doctor-test'));
  check('DATA_DIR escribible', true, dataDir);
} catch (error) {
  check('DATA_DIR escribible', false, dataDir + ' — ' + error.message);
}

function portFree(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}
const port = Number(process.env.PORT || 3000);
check('Puerto libre (' + port + ')', await portFree(port), 'Si está ocupado, cierra la instancia anterior o cambia PORT');

check('Clave de IA configurada', Boolean(process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY), 'Opcional: la demo local funciona sin clave; las tareas abiertas la necesitan', { optional: true });

async function installChromium() {
  const cli = path.join(root, 'node_modules', 'playwright', 'cli.js');
  if (!fs.existsSync(cli)) {
    console.error('\nNo encuentro node_modules/playwright. Ejecuta primero: npm install');
    process.exitCode = 1;
    return;
  }
  console.log('\nInstalando Chromium de Playwright…');
  const child = spawn(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit' });
  child.on('exit', code => {
    if (code === 0) console.log('\nChromium instalado. Vuelve a ejecutar: node scripts/doctor.mjs');
    else process.exitCode = code || 1;
  });
}

if (playwright) {
  try {
    const channel = process.env.CHROME_CHANNEL || (process.platform === 'win32' ? 'chrome' : 'chromium');
    const options = { headless: true, args: ['--disable-dev-shm-usage'] };
    if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) options.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
    else if (channel !== 'chromium') options.channel = channel;
    const browser = await playwright.chromium.launch(options);
    check('Lanzar navegador', true, browser.version());
    await browser.close();
  } catch (error) {
    check('Lanzar navegador', false, String(error.message).split('\n')[0]);
    if (install) await installChromium();
  }
} else if (install) {
  console.log('\nNo puedo instalar Chromium sin Playwright. Ejecuta: npm install');
  process.exitCode = 1;
}

const failed = results.filter(result => !result.ok && !result.optional);
console.log('\n' + (failed.length ? 'Hay ' + failed.length + ' comprobación(es) pendiente(s).' : 'Todo listo: puedes ejecutar npm start.'));
if (failed.length && !install) console.log('Sugerencia: npm run setup (instala dependencias del navegador cuando falten).');
if (failed.length) process.exitCode = 1;
