import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {BrowserController} from '../browser.mjs';
import {leerUbicacionMarketplaceSinArrancar} from '../marketplace-location.mjs';
import {ciudadClaveColombia,ciudadOpcionExacta} from '../marketplace-city-key.mjs';
test('ciudades colombianas y alias exactos; no extranjero ni coincidencia parcial',()=>{
 for(const texto of ['Cali','Santiago de Cali','Cali, Valle del Cauca','Santiago de Cali, Valle del Cauca, Colombia','Cali, Colombia'])assert.equal(ciudadClaveColombia(texto),'cali',texto);
 for(const texto of ['Calixto','Mexicali','Cali, California','Cali, Valle del Cauca, México','Cali, Antioquia','Cali, Valle del Cauca, Colombia, Estados Unidos'])assert.notEqual(ciudadClaveColombia(texto),'cali',texto);
 assert.equal(ciudadClaveColombia('Bogotá D.C., Colombia'),'bogota dc');
 assert.equal(ciudadClaveColombia('Medellín, Antioquia, Colombia'),'medellin');
 assert.equal(ciudadOpcionExacta('Cali\nCiudad','cali'),true);
 assert.equal(ciudadOpcionExacta('Santiago de Cali\nValle del Cauca, Colombia','cali'),true);
 assert.equal(ciudadOpcionExacta('Cali\nCalifornia, Estados Unidos','cali'),false);
 assert.equal(ciudadOpcionExacta('Calixto\nValle del Cauca','cali'),false);
});
test('CDP: lectura en pestaña propia de fondo, misma sesión y cierra exclusivamente target creado', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 const chrome=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 const context=await chrome.newContext();
 const browser=new BrowserController({config:{allowExternal:true}});
 browser.context=context;
 const urls=[];
 await context.route('**/*',async r=>{
   urls.push(r.request().url());
   const url=r.request().url();
   if(url==='https://www.facebook.com/marketplace/')return r.fulfill({contentType:'text/html; charset=utf-8',body:'<main><section aria-label="Filtros"><div>Ubicación</div><button>Cali · 40 km</button></section></main>'});
   if(url==='https://www.tiktok.com/login')return r.fulfill({contentType:'text/html; charset=utf-8',body:'<title>TikTok login ficticio</title><input id="mantener" value="sin tocar">'});
   return r.abort();
 });
 try {
  const active=await context.newPage();browser.registerPage(active);
  context.on('page',p=>browser.registerPage(p,{activate:!browser.marketplaceLocationOpening}));
  await active.goto('https://www.tiktok.com/login');
  const id=browser.activeId, before=await active.evaluate(()=>document.hasFocus());
  const r=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(r.ubicacion,'Cali',JSON.stringify(r));
  assert.equal(browser.activeId,id);assert.equal(browser.page,active);
  assert.equal(active.url(),'https://www.tiktok.com/login');assert.equal(await active.locator('#mantener').inputValue(),'sin tocar');
  assert.equal(await active.evaluate(()=>document.hasFocus()),before);
  assert.equal(context.pages().length,1);
  assert.equal(urls.filter(x=>x==='https://www.facebook.com/marketplace/').length,1);
  browser.pending=1;
  assert.equal(await leerUbicacionMarketplaceSinArrancar(browser,{permitirLecturaIndependiente:true}),null);
  assert.equal(context.pages().length,1);
 }finally{await chrome.close();}
});
