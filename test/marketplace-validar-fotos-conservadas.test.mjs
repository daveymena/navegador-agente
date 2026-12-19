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

test("orden sobre ficha abierta: quitar un adjunto no permite sustituir otro ni cambiar el precio",async()=>{
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:["--no-sandbox"]});
  try {
    const page=await browser.newPage();
    await page.setContent(_html);
    assert.equal((await prepareMarketplaceDraft(page,draft,fotos,params)).ready,true);
    await page.evaluate(()=>{
      document.querySelector("#galeria img:last-child").remove();
      document.querySelector("#attached").textContent="Se han adjuntado 1 foto";
    });
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"blocked");
    const opts={...params,conservarFotosAbiertas:true};
    const ready=await inspectMarketplaceDraft(page,draft,2,opts);
    assert.equal(ready.state,"ready");
    assert.equal(ready.files,1);
    assert.match(ready.continuidad,/^[0-9a-f]{64}$/);
    await page.locator("#p").fill("90000");
    assert.equal((await inspectMarketplaceDraft(page,draft,2,opts)).state,"blocked");
    await page.locator("#p").fill("89000");
    await page.locator("#galeria img").first().evaluate((img,s)=>{img.src="data:image/svg+xml,"+encodeURIComponent(s);},svg("green"));
    await page.locator("#galeria img").first().evaluate(el=>el.decode());
    assert.equal((await inspectMarketplaceDraft(page,draft,2,opts)).state,"blocked");
    const ledger={get:()=>null,set:()=>assert.fail("no debe preparar un envío")};
    const send=await publishMarketplaceDraft(page,{...draft,aprobacion:"prueba-22",continuidad:ready.continuidad},{...params,ledger});
    assert.equal(send.step,"ficha");
    assert.deepEqual((await flags(page)).slice(0,2),[1,0]);
  } finally { await browser.close(); }
});
