import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readControlMode, persistControlMode } from '../control-mode.mjs';
test('perfil nuevo arranca habitual; anterior, ilegible o corrupto conserva control manual', () => {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-control-'));
 const file=path.join(dir,'control-mode.json'),old=path.join(dir,'state.json');
 try {
  assert.equal(readControlMode(file,old),'agent');
  fs.writeFileSync(old,'{}');
  assert.equal(readControlMode(file,old),'manual');
  persistControlMode(file,'agent');
  assert.equal(readControlMode(file,old),'agent');
  persistControlMode(file,'manual');
  assert.equal(readControlMode(file,old),'manual');
  fs.writeFileSync(file,'{');
  assert.equal(readControlMode(file,old),'manual');
  fs.writeFileSync(file,'null');
  assert.equal(readControlMode(file,old),'manual');
  assert.throws(()=>persistControlMode(file,'other'),/Modo inválido/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
