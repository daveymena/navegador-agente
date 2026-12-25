import test from 'node:test';
import assert from 'node:assert/strict';
import {crearRegistroPreparacion} from '../marketplace-prep-status.mjs';
const identity={jobId:'11111111-1111-4111-8111-111111111111',leaseOwner:'worker-1',intentoId:21,productoId:397},digest='a'.repeat(64);
test('registro de preparación acotado: identidad, replay, expiración y reinicio desconocido',()=>{
 let t=100;const r=crearRegistroPreparacion({now:()=>t,ttl:100,max:1});
 const p=r.iniciar(12,identity,digest,{productId:397},2);
 assert.ok(p);assert.equal(r.leer(12,identity,digest).estado,'en_curso');
 assert.equal(r.iniciar(12,identity,digest,{},2),null);
 assert.equal(r.iniciar(12,{...identity,leaseOwner:'otro'},digest,{},2),null);
 assert.equal(r.iniciar(13,identity,digest,{},2),null);
 for(const [owner,i,d] of [[13,identity,digest],[12,{...identity,leaseOwner:'otro'},digest],[12,{...identity,intentoId:22},digest],[12,{...identity,productoId:398},digest],[12,identity,'b'.repeat(64)]])assert.equal(r.leer(owner,i,d),null);
 r.vincular(p,{},'tab-5');r.etapa(p,'fotos');r.terminar(p,'preparada');
 assert.equal(r.leer(12,identity,digest).estado,'preparada');
 r.terminar(p,'detenida');assert.equal(r.leer(12,identity,digest).estado,'preparada');
 assert.equal(crearRegistroPreparacion().leer(12,identity,digest),null);
 t=201;assert.equal(r.leer(12,identity,digest),null);
});
