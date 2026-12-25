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

test('CDP: primer acceso frío, iframe tardío y filtro hidratado a 2,4s, sin reabrir ni robar foco', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 const chrome=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 const context=await chrome.newContext(),browser=new BrowserController({config:{allowExternal:true}});
 browser.context=context;
 const urls=[];
 let mode='cold';
 await context.route('**/*',async r=>{
  const url=r.request().url();urls.push(url);
  const fulfill=(body)=>r.fulfill({contentType:'text/html; charset=utf-8',body});
  if(url==='https://www.facebook.com/marketplace/'){
   if(mode==='login')return fulfill('<form><input type=password><button>Iniciar sesión</button></form><script>history.replaceState({},"","/login")</script>');
   if(mode==='modal')return fulfill('<div role=dialog aria-modal=true><button>Bloqueo de seguridad</button></div>');
   return fulfill('<title>Marketplace</title><main id="app"></main><script>setTimeout(()=>{let f=document.createElement("iframe");f.src="/marketplace/delayed-frame";document.body.append(f)},600);setTimeout(()=>{document.getElementById("app").innerHTML="<section aria-label=Filtros><div>Ubicación</div><button>Cali · 40 km</button></section>"},2400)</script>');
  }
  if(url==='https://www.facebook.com/marketplace/delayed-frame')return fulfill('<p>Frame benigno</p>');
  if(url==='https://www.facebook.com/login')return fulfill('<form><input type=password><button>Iniciar sesión</button></form>');
  if(url==='https://www.tiktok.com/login')return fulfill('<input id=keep value=original>');
  return r.abort();
 });
 try{
  const active=await context.newPage();browser.registerPage(active);
  context.on('page',p=>browser.registerPage(p,{activate:!browser.marketplaceLocationOpening}));
  await active.goto('https://www.tiktok.com/login');
  const id=browser.activeId,focus=await active.evaluate(()=>document.hasFocus());
  const r=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(r.ubicacion,'Cali',JSON.stringify(r));
  assert.equal(urls.filter(x=>x==='https://www.facebook.com/marketplace/').length,1);
  assert.equal(urls.filter(x=>x==='https://www.facebook.com/marketplace/delayed-frame').length,1);
  assert.equal(context.pages().length,1);assert.equal(browser.activeId,id);
  assert.equal(await active.evaluate(()=>document.hasFocus()),focus);
  assert.equal(await active.locator('#keep').inputValue(),'original');
  mode='login';
  const login=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(login.ubicacion,null);assert.ok(['ruta_no_apta','filtro_temporal_navego'].includes(login.diagnostico.razon),JSON.stringify(login));
  assert.equal(urls.filter(x=>x==='https://www.facebook.com/login').length,0);
  assert.equal(context.pages().length,1);assert.equal(browser.activeId,id);
  mode='modal';
  const modal=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(modal.ubicacion,null);assert.equal(modal.diagnostico.razon,'modal_visible');
  assert.equal(urls.filter(x=>x==='https://www.facebook.com/marketplace/').length,3);
  assert.equal(context.pages().length,1);assert.equal(browser.activeId,id);
 }finally{await chrome.close();}
});

test('CDP: un commit canónico de Marketplace recibe muestra nueva; control humano cancela y conserva ambas pestañas',{skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 const chrome=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 const context=await chrome.newContext(),browser=new BrowserController({config:{allowExternal:true}});
 browser.context=context;
 let mode='canonica',rootReads=0;
 await context.route('**/*',async r=>{
  const url=r.request().url();
  if(url==='https://www.facebook.com/marketplace/'){
   rootReads++;
   const html=mode==='canonica'?'<main id=app></main><script>setTimeout(()=>history.replaceState({},"","/marketplace/123456/"),300);setTimeout(()=>document.querySelector("#app").innerHTML="<section aria-label=Filtros><div>Ubicación</div><button>Cali · 40 km</button></section>",1100)</script>':mode==='multiple'?'<main id=app></main><script>setTimeout(()=>history.replaceState({},"","/marketplace/123456/"),100);setTimeout(()=>history.replaceState({},"","/marketplace/999999/"),300);setTimeout(()=>document.querySelector("#app").innerHTML="<section aria-label=Filtros><div>Ubicación</div><button>Cali · 40 km</button></section>",1100)</script>':'<main id=app></main><script>setTimeout(()=>document.querySelector("#app").innerHTML="<section aria-label=Filtros><div>Ubicación</div><button>Yumbo · 40 km</button></section>",1100)</script>';
   return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
  }
  if(url==='https://www.tiktok.com/login'||url==='https://www.instagram.com/')return r.fulfill({contentType:'text/html',body:'<input id=keep value=original>'});
  return r.abort();
 });
 try{
  const active=await context.newPage();browser.registerPage(active);
  const otra=await context.newPage();browser.registerPage(otra,{activate:false});
  await active.goto('https://www.tiktok.com/login');await otra.goto('https://www.instagram.com/');
  await active.bringToFront();
  context.on('page',p=>browser.registerPage(p,{activate:!browser.marketplaceLocationOpening}));
  const id=browser.activeId,focus=await active.evaluate(()=>document.hasFocus());
  const r=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(r.ubicacion,'Cali',JSON.stringify(r));assert.equal(rootReads,1);
  assert.equal(browser.activeId,id);assert.equal(await active.evaluate(()=>document.hasFocus()),focus);assert.equal(context.pages().length,2);
  mode='humano';
  const cambio=setTimeout(()=>browser.activatePage(otra),700);
  const cancelada=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});clearTimeout(cambio);
  assert.equal(cancelada.ubicacion,null);assert.equal(cancelada.diagnostico.razon,'control_cambio');
  assert.equal(browser.page,otra);assert.equal(context.pages().length,2);assert.equal(rootReads,2);
  mode='multiple';
  const inestable=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(inestable.ubicacion,null);assert.equal(inestable.diagnostico.razon,'filtro_temporal_navego');assert.equal(context.pages().length,2);assert.equal(rootReads,3);
 }finally{await chrome.close();}
});

test('Chromium pestaña existente: descarta muestra si navega iframe; segunda lectura devuelve nuevo control',{skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 const chrome=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 const context=await chrome.newContext(),browser=new BrowserController({config:{allowExternal:true}});
 browser.context=context;
 await context.route('**/*',r=>{const url=r.request().url();
  if(url==='https://www.facebook.com/marketplace/')return r.fulfill({contentType:'text/html; charset=utf-8',body:'<main><section aria-label=Filtros><div>Ubicación</div><button id=city>Cali · 40 km</button></section><iframe src="/frame-a"></iframe></main>'});
  if(url.endsWith('/frame-a')||url.endsWith('/frame-b'))return r.fulfill({contentType:'text/html',body:'<p>iframe benigno</p>'});
  return r.abort();
 });
 try{
  const page=await context.newPage();browser.registerPage(page);await page.goto('https://www.facebook.com/marketplace/');
  const evaluate=page.evaluate.bind(page);let lecturas=0;
  page.evaluate=async(...args)=>{
   const r=await evaluate(...args);
   if(++lecturas===1){await page.frames()[1].goto('https://www.facebook.com/frame-b');await page.locator('#city').evaluate(el=>el.innerText='Yumbo · 40 km');}
   return r;
  };
  const r=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(r.ubicacion,'Yumbo',JSON.stringify(r));assert.equal(lecturas,2);assert.equal(context.pages().length,1);
  lecturas=0;page.evaluate=async(...args)=>{const r=await evaluate(...args);await page.frames()[1].goto('https://www.facebook.com/frame-'+(++lecturas%2?'a':'b'));return r;};
  const inestable=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  assert.equal(inestable.ubicacion,null);assert.equal(inestable.diagnostico.razon,'iframe_inestable');assert.equal(lecturas,2);
 }finally{await chrome.close();}
});
