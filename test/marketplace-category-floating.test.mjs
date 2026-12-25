import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { prepareMarketplaceDraft, inspectMarketplaceDraft } from "../marketplace-draft.mjs";

const draft = { productId: 429, title: "Peluche de prueba", price: 89000, description: "Ficticio. No publicar.",
  condition: "Nuevo", category: ["Juguetes y juegos"], photosSource: "1".repeat(64) };
const owner=22, accepts=url=>url === "about:blank";
const params={accepts,owner};
const svg = (color) => '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="' + color + '"/></svg>';
const fotos = ["red", "blue"].map((c,i)=>({name:"foto-"+(i+1)+".svg",mimeType:"image/svg+xml",buffer:Buffer.from(svg(c)),hash:"h"+i}));
const _html = `<div id=attached>Se han adjuntado 0 fotos</div>
<label>Título<input id=t></label><label>Precio<input id=p></label>
<label>Categoría<select id=c><option>Selecciona la categoría</option><option>Juguetes y juegos</option><option>Varios</option></select></label>
<label>Estado<select id=s><option>Selecciona el estado</option><option>Nuevo</option><option>Usado</option></select></label>
<label>Descripción<textarea id=d></textarea></label>
<input type=file id=images multiple><div id=galeria></div><button id=pub>Publicar</button>
<script>
window.loads=0; window.submits=0; window.inputs=0;
document.getElementById("pub").onclick=()=>window.submits++;
document.body.addEventListener("input",()=>window.inputs++);
document.getElementById("images").onchange=e=>{
 window.loads++;
 document.getElementById("attached").textContent="Se han adjuntado "+e.target.files.length+" fotos";
 for (const file of e.target.files) {const img=new Image(64,64);img.src=URL.createObjectURL(file);document.getElementById("galeria").append(img);}
};
</script>`;
const flags=page=>page.evaluate(()=>[window.loads,window.submits,window.inputs]);

test("verifica la categoría de Facebook con etiqueta flotante separada y retoma la misma ficha", async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const combo = {...draft, productId:380, title:"Combo de prueba", price:120000, category:["Electrodomésticos"]};
    const control = '<button id=c role=combobox aria-label="Categoría" aria-expanded="false"><span>Categoría</span><span id=value></span></button><div id=menu role=listbox hidden><button role=option>Electrodomésticos</button></div>';
    const setup = _html.replace(/<label>Categoría<select.*?<\/select><\/label>/, control) + `<script>
      c.onclick=()=>{c.setAttribute('aria-expanded','true');menu.hidden=false;};
      menu.firstElementChild.onclick=()=>{c.setAttribute('aria-expanded','false');menu.hidden=true;document.querySelector('#value').textContent='Electrodomésticos';};
    </script>`;
    await page.setContent(setup);
    await page.locator('#s').evaluate(el => el.disabled = true);
    assert.equal((await prepareMarketplaceDraft(page, combo, fotos, params)).step, 'estado');
    assert.equal((await inspectMarketplaceDraft(page, combo, 2, params)).state, 'partial');
    await page.locator('#s').evaluate(el => el.disabled = false);
    const r=await prepareMarketplaceDraft(page, combo, fotos, {...params,resumeOnly:true});
    assert.equal(r.ready,true,JSON.stringify(r));
    assert.equal((await inspectMarketplaceDraft(page, combo, 2, params)).state, 'ready');
    await page.locator('#c').evaluate(el=>el.setAttribute('aria-valuetext','Una categoría diferente'));
    assert.equal((await inspectMarketplaceDraft(page, combo, 2, params)).state, 'blocked');
    assert.deepEqual((await flags(page)).slice(0,2), [1,0]);
  } finally { await browser.close(); }
});

test("categoría aprobada vacía no admite parecido; legacy ausente y fallback explícito conservan comportamiento", async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:["--no-sandbox"]});
 try{
  for(const caso of [
    {category:["Ropa y calzado"],categoryFallbacks:[],ready:false},
    {category:["Ropa y calzado"],ready:true,selected:"Ropa y calzado de hombre"},
    {category:["Ropa y calzado"],categoryFallbacks:["Ropa y calzado de hombre"],ready:true,selected:"Ropa y calzado de hombre"},
    {category:["Hogar"],categoryFallbacks:[],ready:true,selected:"Hogar"},
  ]){
   const page=await browser.newPage();
   const control='<button id=c role=combobox aria-label="Categoría" aria-expanded="false"><span>Categoría</span><span id=value></span></button><div id=menu role=listbox hidden><button role=option>Ropa y calzado de hombre</button><button role=option>Hogar</button></div>';
   const setup=_html.replace(/<label>Categoría<select.*?<\/select><\/label>/,control)+`<script>
     c.onclick=()=>{c.setAttribute('aria-expanded','true');menu.hidden=false;};
     for(const opt of menu.children)opt.onclick=()=>{c.setAttribute('aria-expanded','false');menu.hidden=true;document.querySelector('#value').textContent=opt.textContent;};
   </script>`;
   await page.setContent(setup);
   const {ready,selected,...categoria}=caso;
   const r=await prepareMarketplaceDraft(page,{...draft,...categoria},fotos,params);
   assert.equal(r.ready,ready,JSON.stringify(r));
   if(!ready){assert.equal(r.step,"categoria");assert.match(r.reason,/no existe/);assert.equal(await page.locator("#value").innerText(),"");assert.deepEqual((await flags(page)).slice(0,2),[0,0]);}
   else{assert.equal(await page.locator("#value").innerText(),selected);assert.deepEqual((await flags(page)).slice(0,2),[1,0]);if(categoria.categoryFallbacks===undefined)assert.equal((await inspectMarketplaceDraft(page,{...draft,...categoria,categoryFallbacks:[]},2,params)).state,"blocked");}
   await page.close();
  }
 }finally{await browser.close();}
});
