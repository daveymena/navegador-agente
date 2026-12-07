import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchChrome, startApp, waitFor } from './helpers.mjs';

test('demo alojada: contraseña, interfaz móvil, toque, escritura y confirmación', {timeout: 90000}, async () => {
  const password = 'demo-ficticia-solo-para-test-999';
  const app = await startApp({env:{APP_PASSWORD:password, HOSTED_DEMO:'1'}});
  let chrome;
  try {
    assert.equal((await fetch(app.baseUrl + '/api/state')).status, 401);
    assert.equal((await fetch(app.baseUrl + '/api/v1/openapi.json')).status, 404);
    chrome = await launchChrome();
    const context = await chrome.newContext({viewport:{width: 390,height:844},deviceScaleFactor:2,hasTouch:true,isMobile:true});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(app.baseUrl);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button[type=submit]').tap();
    await page.locator('#login-modal').waitFor({state:'hidden'});
    const getState = async () => (await context.request.get(app.baseUrl+'/api/state')).json();
    assert.equal((await getState()).realBrowsing,false);
    assert.equal((await getState()).apiToken,undefined);
    const settings = await context.request.post(app.baseUrl+'/api/settings',{data:{}});
    assert.equal(settings.status(), 404);
    await page.locator('#mobile-chat-tab').tap();
    await page.locator('#demo-button').tap();
    const task = await waitFor(async () => (await getState()).tasks.find(t=>t.status==='done'),{timeoutMs:30000});
    assert.match(JSON.stringify(task.result), /Solicitud guardada/i);
    assert.equal((await getState()).tasks.length,1);
    await page.locator('#mobile-browser-tab').tap();
    await page.locator('#control-button').tap();
    await page.locator('#mobile-keyboard-input').waitFor({state:'visible'});
    await page.locator('#expand-button').tap();
    await page.locator('#mobile-keyboard-input').waitFor({state:'visible'});
    const frame = page.locator('#browser-frame');
    await frame.waitFor({state:'visible'});
    const stage = await page.locator('#browser-stage').boundingBox();
    const click = page.waitForRequest(r=>r.url().endsWith('/api/browser/command') && r.postDataJSON()?.kind==='click');
    await page.touchscreen.tap(stage.x+stage.width/2,stage.y+stage.height/2);
    await click;
    await page.locator('#mobile-keyboard-input').fill('Texto ficticio');
    const typing = page.waitForResponse(r=>r.url().endsWith('/api/browser/command') && r.request().postDataJSON()?.kind==='type');
    await page.locator('#mobile-keyboard button').tap();
    assert.equal((await typing).status(),200);
    await page.locator('#expand-button').tap();
    for (const width of [320,390,768,1280]) {
      await page.setViewportSize({width,height:844});
      const overflow = await page.evaluate(()=>document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `Desborde de ${overflow} px a ${width}px`);
    }
    assert.deepEqual(errors, []);
    assert.ok(!app.log().includes('test-token-3200'));
  } finally { await chrome?.close(); await app.stop(); }
});
