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
    assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,"blocked");
    const ledger={get:()=>null,set:()=>assert.fail("no debe preparar un envío")};
    const send=await publishMarketplaceDraft(page,{...draft,aprobacion:"prueba-22"},{...params,ledger});
    assert.equal(send.published,false);
    assert.equal(send.step,"ficha");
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

test("retoma el combo parcial con categoría hecha sin volver a escribir ni adjuntar dos veces", async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const combo = { ...draft, title: "Combo Secador Aguacate 2523 Vpg", price: 122500, category: ["Salud y belleza"] };
    await page.setContent(_html.replaceAll("Juguetes y juegos", "Salud y belleza"));
    await page.locator("#s").evaluate(el => el.disabled = true);
    const first = await prepareMarketplaceDraft(page, combo, fotos, params);
    assert.equal(first.step, "estado");
    assert.equal(await page.locator("#t").inputValue(), combo.title);
    assert.equal(await page.locator("#p").inputValue(), "122500");
    assert.equal(await page.locator("#c").inputValue(), "Salud y belleza");
    assert.deepEqual((await flags(page)).slice(0,2), [0,0]);
    assert.equal((await inspectMarketplaceDraft(page, combo, 2, params)).state, "partial");
    assert.equal((await inspectMarketplaceDraft(page, { ...combo, price: 120000 }, 2, params)).reason, "ficha_distinta");
    await page.locator("#t").clear();
    assert.equal((await inspectMarketplaceDraft(page, combo, 2, params)).reason, "ficha_distinta");
    assert.equal((await prepareMarketplaceDraft(page, combo, fotos, { ...params, resumeOnly: true })).ready, false);
    await page.locator("#t").fill(combo.title);
    await page.locator("#attached").evaluate(el => el.textContent="Se han adjuntado 1 foto");
    assert.equal((await inspectMarketplaceDraft(page, combo, 2, params)).reason, "fotos_sin_confirmar");
    assert.equal((await prepareMarketplaceDraft(page, combo, fotos, { ...params, resumeOnly: true })).ready, false);
    assert.deepEqual((await flags(page)).slice(0,2), [0,0]);
    await page.locator("#attached").evaluate(el => el.textContent="Se han adjuntado 0 fotos");
    await page.locator("#s").evaluate(el => el.disabled = false);
    const changed = [];
    await page.exposeFunction("changedInput", field => changed.push(field));
    await page.evaluate(() => document.body.addEventListener("input", e => window.changedInput(e.target.id)));
    const restored = await prepareMarketplaceDraft(page, combo, fotos, { ...params, resumeOnly: true });
    assert.equal(restored.ready, true, JSON.stringify(restored));
    assert.equal(await page.locator("#d").inputValue(), combo.description);
    assert.equal(await page.locator("#s").inputValue(), "Nuevo");
    assert.equal(changed.some(x=>["t","p","c"].includes(x)), false);
    assert.equal((await prepareMarketplaceDraft(page, combo, fotos, { ...params, resumeOnly: true })).ready, true);
    assert.deepEqual((await flags(page)).slice(0,2), [1,0]);
    const other = await browser.newPage();
    await other.setContent(_html.replaceAll("Juguetes y juegos", "Salud y belleza"));
    assert.equal((await prepareMarketplaceDraft(other, combo, fotos, { ...params, resumeOnly: true })).ready, false);
    assert.deepEqual(await flags(other), [0,0,0]);
  } finally { await browser.close(); }
});

test("si la carga anterior queda incierta o el documento cambia no se vuelve a adjuntar", async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.setContent(_html);
    await page.locator("#images").evaluate(el => el.onchange = () => {
      window.loads++;
      document.getElementById("attached").textContent="Lo sentimos, se produjo un error. Intenta de nuevo.";
    });
    assert.equal((await prepareMarketplaceDraft(page, draft, fotos, params)).step, "fotos_rechazadas");
    assert.equal((await inspectMarketplaceDraft(page, draft, 2, params)).reason, "fotos_sin_confirmar");
    assert.equal((await prepareMarketplaceDraft(page, draft, fotos, { ...params, resumeOnly:true })).ready, false);
    assert.deepEqual((await flags(page)).slice(0,2), [1,0]);
    const opts={...params, accepts:u=>u==="about:blank" || u.startsWith("data:text/html")};
    const replaced = await browser.newPage();
    await replaced.setContent(_html);
    await replaced.locator("#s").evaluate(el => el.disabled = true);
    assert.equal((await prepareMarketplaceDraft(replaced, draft, fotos, opts)).step,"estado");
    await replaced.goto("data:text/html,"+encodeURIComponent(_html));
    assert.equal((await inspectMarketplaceDraft(replaced, draft, 2, opts)).reason,"documento_distinto");
    assert.equal((await prepareMarketplaceDraft(replaced, draft, fotos, {...opts,resumeOnly:true})).ready,false);
    assert.deepEqual(await flags(replaced),[0,0,0]);
  } finally { await browser.close(); }
});

test("un selector de Estado ya abierto se usa solo si identifica su menú propio", async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const custom = '<button id="s" role="combobox" aria-label="Estado" aria-controls="opciones-estado" aria-expanded="true">Estado</button>' +
      '<div id="opciones-estado" role="listbox"><button role="option" onclick="document.getElementById(\'s\').setAttribute(\'aria-expanded\',\'false\');document.getElementById(\'s\').textContent=\'Nuevo\';this.parentElement.hidden=true">Nuevo</button></div>';
    const html = _html.replace(/<label>Estado<select.*?<\/select><\/label>/, custom);
    await page.setContent(html.replace(' aria-controls="opciones-estado"', ''));
    assert.equal((await prepareMarketplaceDraft(page, draft, fotos, params)).step, "estado");
    assert.deepEqual((await flags(page)).slice(0,2), [0,0]);
    await page.locator("#s").evaluate(el => el.setAttribute("aria-controls","opciones-estado"));
    assert.equal((await prepareMarketplaceDraft(page, draft, fotos, { ...params, resumeOnly:true })).ready, true);
    assert.deepEqual((await flags(page)).slice(0,2), [1,0]);
  } finally { await browser.close(); }
});
