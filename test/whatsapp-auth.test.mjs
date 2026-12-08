import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptTenantBlob,decryptTenantBlob,WhatsAppHub } from '../src/whatsapp.ts';

test('Baileys: credenciales cifradas y autenticadas por comercio',()=>{
  const key=Buffer.from('a'.repeat(64),'hex');const tenant='4eb7b4ce-234e-4ca4-b744-3a8e1735c923';const clear=JSON.stringify({session:'secreto-de-prueba',keyPair:{private:'no-log'}});
  const encrypted=encryptTenantBlob(key,tenant,clear);
  assert.equal(encrypted.includes('secreto-de-prueba'),false);
  assert.equal(decryptTenantBlob(key,tenant,encrypted),clear);
  assert.throws(()=>decryptTenantBlob(key,'5eb7b4ce-234e-4ca4-b744-3a8e1735c923',encrypted));
  const damaged=JSON.parse(encrypted);damaged.data=Buffer.from('alterado').toString('base64');
  assert.throws(()=>decryptTenantBlob(key,tenant,JSON.stringify(damaged)));
});

test('Baileys: estado de QR no se declara conectado antes del escaneo real',()=>{
  const temp='/tmp/vitrina-atlas-whatsapp-test';const hub=new WhatsAppHub(temp,'b'.repeat(64),async()=>{});
  assert.equal(hub.status('4eb7b4ce-234e-4ca4-b744-3a8e1735c923').configured,true);
  assert.equal(hub.status('4eb7b4ce-234e-4ca4-b744-3a8e1735c923').state,'disconnected');
  assert.equal(hub.status('4eb7b4ce-234e-4ca4-b744-3a8e1735c923',true).qr,null);
  const noKey=new WhatsAppHub(temp,'',async()=>{});assert.equal(noKey.status('4eb7b4ce-234e-4ca4-b744-3a8e1735c923').state,'needs_key');
});
