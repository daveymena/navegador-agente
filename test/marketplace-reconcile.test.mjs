import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { consultarReciboMarketplace } from '../marketplace-draft.mjs';
const expected={productId:400,title:'Babero Impermeable Manga Larga Bebé',price:44900,city:'Cali',aprobacion:'test-reconcile-001'};
const key=expected.aprobacion+':'+expected.productId;
const at='2026-12-24T21:50:00Z';
const now=()=> '2026-12-24T21:51:05Z';
const card=(title=expected.title)=>'<div><div>Esta publicación se está revisando.</div><div>'+title+'</div><div>$ 44 900</div><div>Disponible · Publicado el 24/12</div><div>Publicado en Marketplace · 0 clics en la publicación</div><button>Marcar como agotado</button><button>Promocionar publicación</button><button>Compartir</button></div>';
const modal=(age='un minuto',city='Cali',title=expected.title)=>'<div role=dialog><h2>Tu publicación</h2><div>Esta publicación está en revisión</div><p>Revisaremos la publicación antes de mostrarla</p><h3>'+title+'</h3><div>$ 44 900 · Disponible · '+city+'</div><div>Publicación: hace aproximadamente '+age+'</div><div>Publicado en 1 lugar</div></div>';
const data=fields=>({estado:'incierto',at,intentoAt:at,owner:12,productId:400,title:expected.title,price:expected.price,city:'Cali',...fields});
const store=receipt=>({get:k=>k===key?receipt:null,set(){throw Error('La reconciliación no puede escribir');}});
test('recibo confirmado se lee sin navegador ni volver a publicar',async()=>{
  const r=await consultarReciboMarketplace(null,expected,{ledger:store(data({estado:'en_revision',evidencia:'fixture'})),owner:12});
  assert.equal(r.confirmado,true);assert.equal(r.estado,'en_revision');
  assert.equal((await consultarReciboMarketplace(null,expected,{ledger:store(data({estado:'publicada'})),owner:12})).confirmado,false);
  assert.equal((await consultarReciboMarketplace(null,expected,{ledger:store(data({estado:'en_revision'})),owner:99})).confirmado,false);
  assert.equal((await consultarReciboMarketplace(null,{...expected,price:1},{ledger:store(data({estado:'en_revision'})),owner:12})).confirmado,false);
});
test('lectura de listado y modal: exige identidad, recibo y frescura; legacy sólo observado', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
  const srv=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<body>'+card()+'</body>');});
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+srv.address().port;
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();await page.goto(origin+'/marketplace/you/selling');
    const consult=(receipt,extra={})=>consultarReciboMarketplace(page,expected,{ledger:store(receipt),owner:12,fixtureOrigin:origin,now,...extra});
    assert.equal((await consult(data({toastFresco:true}))).confirmado,true);
    assert.equal((await consult(data({toastFresco:false}))).confirmado,false);
    assert.equal((await consult({estado:'incierto',at})).confirmado,false);
    await page.evaluate(s=>document.body.insertAdjacentHTML('beforeend',s),modal());
    const observed=await consult({estado:'incierto',at});
    assert.equal(observed.confirmado,false);assert.equal(observed.observado,'en_revision');
    await page.evaluate(s=>document.querySelector('[role=dialog]').outerHTML=s,modal('diez minutos','Bogotá'));
    assert.equal((await consult({estado:'incierto',at})).observado,undefined);
    await page.evaluate(s=>document.querySelector('[role=dialog]').outerHTML=s,modal('10 minutos'));
    assert.equal((await consult({estado:'incierto',at})).observado,undefined);
    assert.equal((await consult(null)).confirmado,false);
    await page.goto(origin+'/otra-red');
    assert.equal((await consult(data({toastFresco:true}))).confirmado,false);
  }finally{await browser.close();await new Promise(r=>srv.close(r));}
});
