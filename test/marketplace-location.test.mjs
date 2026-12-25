import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {esVistaFiltrosMarketplace,extraerUbicacionControl,leerUbicacionMarketplaceSinArrancar} from '../marketplace-location.mjs';
const control=(label,contexto='Filtros de Marketplace')=>({label,contexto,visible:true,role:'button'});
test('solo ruta de filtro, no ficha, login, cuenta o dominio similar',()=>{
 for(const u of ['https://www.facebook.com/marketplace/','https://www.facebook.com/marketplace/123/','https://www.facebook.com/marketplace/search/?query=x'])assert(esVistaFiltrosMarketplace(u));
 for(const u of ['https://www.facebook.com/marketplace/item/123/','https://www.facebook.com/marketplace/create/item','https://www.facebook.com/marketplace/you/selling','https://www.facebook.com/login','https://www.facebook.com.evil.test/marketplace/','https://www.facebook.com:444/marketplace/','http://www.facebook.com/marketplace/'])assert(!esVistaFiltrosMarketplace(u));
});
test('ubicación inequívoca por control visible contextualizado',()=>{
 assert.equal(extraerUbicacionControl([control('Cali · 40 km')]),'Cali');
 assert.equal(extraerUbicacionControl([control('Ubicación: Cali, Valle del Cauca')]),'Cali, Valle del Cauca');
 assert.equal(extraerUbicacionControl([control('Cali · 40 km','Artículo de otro vendedor')]),null);
 assert.equal(extraerUbicacionControl([{...control('Cali · 40 km'),visible:false}]),null);
 assert.equal(extraerUbicacionControl([control('Cali · 40 km'),control('Yumbo · 20 km')]),null);
 assert.equal(extraerUbicacionControl([control('Publicado en Cali')]),null);
});
test('frase de radio explícita ES/EN bajo contexto de filtro, no de anuncios',()=>{
 for(const label of ['Cali · En un radio de 35 km','Cali · en un radio de 35 km','Cali · Within a radius of 35 km','Cali · Within 20 mi','Cali · In a radius of 35 km','Ubicación: Cali · En un radio de 35 km','Location: Cali · Within 20 mi'])
   assert.equal(extraerUbicacionControl([control(label,'Ubicación')]),'Cali',label);
 for(const label of ['Cali · Cerca de 35 km','Cali · En un radio de 35 km del vendedor','Cali · En un radio de 35 km promoción','Cali · Dentro de aproximadamente 35 km'])
   assert.equal(extraerUbicacionControl([control(label,'Ubicación')]),null,label);
 assert.equal(extraerUbicacionControl([control('Cali · En un radio de 35 km','Destacados de hoy')]),null);
 assert.equal(extraerUbicacionControl([control('Cali · En un radio de 35 km','Ubicación'),control('Yumbo · En un radio de 50 km','Filtros')]),null);
});
test('monitor apagado/ocupado o nueva pestaña: ninguna operación de escritura o arranque',async()=>{
 const fail=()=>assert.fail('No arrancar o navegar');
 let reads=0;const page={on:()=>{},off:()=>{},url:()=> 'https://www.facebook.com/marketplace/',isClosed:()=>false,evaluate:async()=>{reads++;return [control('Cali · 40 km')]}};
 const browser={ready:false,pending:0,page,start:fail,ensure:fail,observe:fail,act:fail};
 assert.equal(await leerUbicacionMarketplaceSinArrancar(browser),null);
 assert.equal(reads,0);
 browser.ready=true;browser.pending=1;assert.equal(await leerUbicacionMarketplaceSinArrancar(browser),null);assert.equal(reads,0);
 browser.pending=0;assert.equal(await leerUbicacionMarketplaceSinArrancar(browser),'Cali');assert.equal(reads,1);
 page.evaluate=async()=>{browser.page={...page};return [control('Cali · 40 km')]};
 assert.equal(await leerUbicacionMarketplaceSinArrancar(browser),null);
});
test('ruta exige HMAC dedicado y tenant asignado; no inicia, escribe ni navega',()=>{
 const s=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
 const start=s.indexOf("if (pathname === '/api/ventaspro/marketplace-location'"),end=s.indexOf('// Panel nativo',start);
 const r=s.slice(start,end);
 assert.match(r,/resolverConsultaUbicacionMarketplace/);
 assert.match(r,/VENTASPRO_PANEL_TENANT_ID/);
 const handler=readFileSync(new URL('../marketplace-location.mjs',import.meta.url),'utf8');
 assert.match(handler,/verificarVentas\(input\?\.ticket,'marketplace-location'\)/);
 assert.match(handler,/grant\.sub!==tenantId/);
 assert.match(handler,/!browser\.ready/);
 for(const bad of ['await startBrowser','browser.ensure','browser.observe','browser.act','browser.prepare','captureFrame'])assert(!r.includes(bad));
});
test('navegación durante lectura incluso misma URL o iframe: invalida',async()=>{
 const listeners=new Map();const page={url:()=> 'https://www.facebook.com/marketplace/',isClosed:()=>false,
 on:(event,fn)=>listeners.set(event,fn),off:(event)=>listeners.delete(event),evaluate:async()=>{listeners.get('framenavigated')?.();return [control('Cali · 40 km')]}};
 const browser={ready:true,pending:0,page};assert.equal(await leerUbicacionMarketplaceSinArrancar(browser),null);assert.equal(listeners.size,0);
});
test('lectura colgada vence sin recuperación ni bloqueo de tareas',async()=>{
 const listeners=new Map();const page={url:()=> 'https://www.facebook.com/marketplace/',isClosed:()=>false,on:(e,fn)=>listeners.set(e,fn),off:e=>listeners.delete(e),evaluate:()=>new Promise(()=>{})};
 const browser={ready:true,pending:0,page,start:()=>assert.fail('no start'),ensure:()=>assert.fail('no ensure')};
 assert.equal(await leerUbicacionMarketplaceSinArrancar(browser,{timeoutMs:10}),null);assert.equal(listeners.size,0);
});
