import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { prepareMarketplaceDraft, inspectMarketplaceDraft, publishMarketplaceDraft } from "../marketplace-draft.mjs";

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

test("preparar, retomar solo por lectura, cambiar controles detectados; cero reenvíos y clics",async()=>{
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:["--no-sandbox"]});
  try {
    const page=await (await browser.newContext()).newPage();
    await page.setContent(_html);
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"miss");
    assert.equal((await prepareMarketplaceDraft(page,draft,fotos,params)).ready,true);
    const antes=await flags(page);
    assert.equal(antes[0],1);
    assert.deepEqual(await inspectMarketplaceDraft(page,draft,2,params),{state:"ready",files:2,categoria:"juguetes y juegos"});
    assert.deepEqual(await flags(page),antes);
    await page.locator("#p").fill("$ 89.000");
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"ready");
    await page.locator("#p").fill("89000");
    const trasPrecio=await flags(page);
    assert.equal((await inspectMarketplaceDraft(page,draft,2,{...params,owner:23})).state,"blocked");
    assert.equal((await inspectMarketplaceDraft(page,{...draft,productId:394},2,params)).state,"blocked");
    assert.equal((await inspectMarketplaceDraft(page,{...draft,photosSource:"2".repeat(64)},2,params)).state,"blocked");
    assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,"blocked");
    assert.deepEqual(await flags(page),trasPrecio);

    await page.locator("#d").fill("Otra descripción");
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"blocked");
    await page.locator("#d").fill(draft.description);
    await page.locator("#s").selectOption("Usado");
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"blocked");
    await page.locator("#s").selectOption("Nuevo");

    await page.locator("#galeria img").first().evaluate((img, data)=>{img.src="data:image/svg+xml,"+encodeURIComponent(data);},svg("green"));
    await page.locator("#galeria img").first().evaluate(el=>el.decode());
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"ready");
    const ledger={get:()=>null,set:()=>assert.fail("no debe preparar un envío")};
    const send=await publishMarketplaceDraft(page,{...draft,aprobacion:"prueba-22"},{...params,ledger});
    assert.equal(send.published,false);
    assert.notEqual(send.step,"ficha");
    assert.deepEqual((await flags(page)).slice(0,2),[1,0]);

    const other=await page.context().newPage();
    await other.setContent(_html);
    assert.equal((await inspectMarketplaceDraft(other,draft,2,params)).state,"miss");
    await other.locator("#t").fill("Una ficha no vinculada");
    assert.equal((await inspectMarketplaceDraft(other,draft,2,params)).state,"blocked");
    await other.locator("#t").clear();
    await other.locator("#attached").evaluate(el=>{el.textContent="Se han adjuntado 1 foto";});
    assert.equal((await inspectMarketplaceDraft(other,draft,2,params)).state,"blocked");
    assert.equal((await flags(other))[0],0);
    await page.setContent(_html);
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"blocked");
  } finally { await browser.close(); }
});
