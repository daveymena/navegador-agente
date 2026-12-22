import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// La entrega del control es un punto de control durable. Un acuse HTTP no
// puede preceder al guardado: matar el proceso justo después de un 200 no
// debe devolver involuntariamente el control a Atlas.
export function readControlMode(file, legacyStateFile) {
  try {
    const mode = JSON.parse(fs.readFileSync(file, 'utf8'));
    return mode === 'agent' || mode === 'manual' ? mode : 'manual';
  } catch (error) {
    if (error?.code !== 'ENOENT') return 'manual';
    // Instalación nueva: comportamiento habitual. Un perfil anterior no
    // guardaba el modo; no se puede inferir que el dueño cedió el control.
    return fs.existsSync(legacyStateFile) ? 'manual' : 'agent';
  }
}
export function persistControlMode(file, mode) {
  if (mode !== 'agent' && mode !== 'manual') throw new Error('Modo inválido.');
  const temp = file + '.' + randomUUID() + '.tmp';
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(mode));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, file);
    if (process.platform !== 'win32') {
      const dir = fs.openSync(path.dirname(file), 'r');
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    }
  } catch (error) {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
}
