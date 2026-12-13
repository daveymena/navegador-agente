import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { BrowserController } from '../browser.mjs';
const shell=process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const jpg={name:'prueba.jpg',mimeType:'image/jpeg',buffer:Buffer.from([255,216,255,217])};
async function fixture(t,{url='https://www.facebook.com/marketplace/create/item',buttons=1,visible=false}={}) {
 const browser=await chromium.launch({executablePath:shell,args:['--no-sandbox']}); t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<input type=file id=f '+(visible?'':'hidden')+'><output id=n>0</output>'+
  '<script>f.onchange=()=>n.textContent=f.files.length</script>'+
  '<button onclick=f.click()>Añadir fotos</button>'.repeat(buttons)}));
 await page.goto(url);
 const service={run:fn=>fn(),prepare:()=>page,config:{limits:{actionTimeout:3000}}};
 return {page,upload:()=>BrowserController.prototype.humanUpload.call(service,jpg)};
}
test('un JPG sigue el botón oficial hacia un input oculto', {skip:!shell}, async t=>{
 const {page,upload}=await fixture(t);
 assert.equal((await upload()).selectionOnly,true);
 assert.equal(await page.locator('#n').innerText(),'1');
});
test('dos botones ambiguos no reciben el archivo', {skip:!shell}, async t=>{
 const {page,upload}=await fixture(t,{buttons:2});
 await assert.rejects(upload(),{code:'upload_field'});
 assert.equal(await page.locator('#n').innerText(),'0');
});
test('la excepción solo se admite en el formulario de Marketplace', {skip:!shell}, async t=>{
 const {page,upload}=await fixture(t,{url:'https://example.invalid/create/item'});
 await assert.rejects(upload(),{code:'upload_field'});
 assert.equal(await page.locator('#n').innerText(),'0');
});
test('la subida visible habitual se mantiene', {skip:!shell}, async t=>{
 const {page,upload}=await fixture(t,{url:'https://example.invalid/upload',visible:true});
 assert.equal((await upload()).ok,true);
 assert.equal(await page.locator('#n').innerText(),'1');
});
