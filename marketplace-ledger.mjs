import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// A failed reservation must never turn into a second external submission.
export function createMarketplaceLedger(file) {
  let data, blocked = false;
  function load() {
    if (data !== undefined) return data;
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      return data = {};
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Registro de Marketplace inválido');
    }
    return data = parsed;
  }
  return {
    get(key) {
      if (blocked) throw new Error('Registro de Marketplace no disponible');
      const records = load();
      return Object.hasOwn(records, key) ? records[key] : null;
    },
    set(key, value) {
      if (blocked) throw new Error('Registro de Marketplace no disponible');
      const records = { ...load(), [key]: value };
      const temp = file + '.' + randomUUID() + '.tmp';
      let fd;
      try {
        fd = fs.openSync(temp, 'wx', 0o600);
        fs.writeFileSync(fd, JSON.stringify(records));
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temp, file);
        // Production runs on Linux; Windows does not expose directory fsync.
        if (process.platform !== 'win32') {
          const dir = fs.openSync(path.dirname(file), 'r');
          try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
        }
        data = records;
      } catch (err) {
        blocked = true;
        if (fd !== undefined) try { fs.closeSync(fd); } catch {}
        try { fs.unlinkSync(temp); } catch {}
        throw err;
      }
    },
  };
}
