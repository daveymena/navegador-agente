import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startApp, launchChrome, waitFor} from './helpers.mjs';

test('chat de móvil: vista inicial, seguimiento, página verificada, cambio de pestaña y recarga', {timeout:90000}, async ()=>{
  const password='TestFlujo639';
  const app=await startApp({env:{HOSTED_READ_ONLY:'1',ALLOWED_WEB_HOSTS:'example.com',APP_PASSWORD:password}});
  let chrome;
  try {
    chrome=await launchChrome();
    const context=await chrome.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(app.baseUrl);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button[type=submit]').tap();
    await page.locator('#login-modal').waitFor({state:'hidden'});
    const input=page.getByRole('textbox',{name:'Escribe un mensaje o una tarea'});
    const send=page.getByRole('button',{name:'Enviar mensaje'});
    const submit=async (text)=>{await input.fill(text);await send.tap();};
    assert.ok(await input.isVisible());
    assert.equal(await page.locator('#browser-panel').isVisible(),false);
    const events=page.waitForResponse(r=>r.url().endsWith('/api/tasks')&&r.request().postDataJSON()?.hostedChat===true);
    await submit('Abre la página de inicio');
    assert.equal((await events).status(),202);
    await page.locator('#messages').getByText(/Estoy abriendo/).waitFor();
    await page.locator('#messages').getByText(/Abrí «Nueva pestaña/).waitFor({timeout:30000});
    await page.getByRole('button',{name:'Navegador',exact:true}).tap();
    await page.locator('#browser-frame').waitFor({state:'visible'});
    assert.match(await page.locator('#browser-status-title').innerText(),/Nueva pestaña/);
    await page.getByRole('button',{name:'Chat',exact:true}).tap();
    await submit('¿Qué página está abierta?');
    await page.locator('#messages').getByText(/Ahora está abierta «Nueva pestaña/).waitFor();
    const shortcut = page.getByRole('link',{name:/Meta Ads en VentasPro/});
    assert.ok(await shortcut.isVisible());
    assert.equal(await shortcut.getAttribute('href'),'https://ventasproia.com/facebook');
    assert.equal(await shortcut.getAttribute('target'),'_blank');
    assert.match(await shortcut.getAttribute('rel'),/noopener/);
    await submit('Abre Meta Ads');
    await page.locator('#messages').getByText(/Abre en otra pestaña tu panel conectado/).waitFor();
    assert.equal(await page.context().pages().length,1);
    await submit('Publica un producto');
    await page.locator('#messages').getByText(/No puedo publicar ni modificar sitios/).waitFor();
    await submit('Abre example.org');
    await page.locator('#messages').getByText(/sitio no está autorizado/).first().waitFor();
    await page.reload();
    await page.locator('#messages').getByText(/Ahora está abierta «Nueva pestaña/).waitFor();
    for (const [width,height] of [[320,630],[390,844],[768,900],[600,360]]) {
      await page.setViewportSize({width,height});
      await waitFor(async()=>{const b=await send.boundingBox();return b&&b.y+b.height<=height+1;},{timeoutMs:4000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    }
    await page.setViewportSize({width:1366,height:900});
    assert.ok(await input.isVisible());
    assert.ok(await page.locator('#browser-panel').isVisible());
    assert.equal(await page.locator('#mobile-chat-tab').isVisible(),false);
    assert.deepEqual(errors,[]);
  } finally { await chrome?.close();await app.stop(); }
});
