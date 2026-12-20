import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { prepareMarketplaceDraft, inspectMarketplaceDraft, editMarketplaceDraft, publishMarketplaceDraft } from "../marketplace-draft.mjs";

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


test("edita precio y copy de la misma ficha; nunca vuelve a cargar ni acepta el recibo anterior",{skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
  const browser=await chromium.launch({ executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:["--no-sandbox"] });
  try {
    const page=await browser.newPage();
    await page.setContent(_html);
    assert.equal((await prepareMarketplaceDraft(page,draft,fotos,params)).ready,true);
    const before=await page.locator("#galeria img").evaluateAll(nodes=>nodes.map(node=>node.src));
    const next={price:92000,description:"Revisión del copy."};
    assert.equal((await editMarketplaceDraft(page,draft,2,next,{...params,owner:23})).state,"blocked");
    assert.equal((await editMarketplaceDraft(page,draft,2,{...next,photo:1},params)).state,"unsupported_edit");
    assert.equal(await page.locator("#p").inputValue(),"89000");
    const result=await editMarketplaceDraft(page,draft,2,next,params);
    assert.equal(result.state,"ready");
    assert.equal(result.published,false);
    assert.equal(await page.locator("#p").inputValue(),"92000");
    assert.equal(await page.locator("#d").inputValue(),next.description);
    assert.deepEqual(await page.locator("#galeria img").evaluateAll(nodes=>nodes.map(node=>node.src)),before);
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"blocked");
    assert.equal((await inspectMarketplaceDraft(page,{...draft,...next},2,params)).state,"ready");
    const ledger={get:()=>null,set:()=>assert.fail("no se debe publicar")};
    assert.equal((await publishMarketplaceDraft(page,{...draft,aprobacion:"prueba-22"},{...params,ledger})).step,"ficha");
    assert.deepEqual((await flags(page)).slice(0,2),[1,0]);
  } finally { await browser.close(); }
});