// Formularios simulados. No son las webs reales: imitan los nombres accesibles
// del flujo de crear (foto, pie, botón final) para probar sin iniciar sesión.

const contadores = 'window.shares=0;window.posts=0;window.sends=0;window.nextClicks=0;window.submits=0;window.writes=0;window.tooSoon=0;window.files=0;window.caption="";window.privacy="";';
const reserva = "if(document.documentElement.dataset.reservado!=='1')window.tooSoon++;";

export function paginaInstagram(mode = 'ok') {
  return '<!doctype html><html data-red="instagram" data-sesion="ok"><meta charset="utf-8"><title>Crear publicación</title><body>' +
    '<div role="dialog" aria-label="Crear nueva publicación">' +
    '<button type="button" id="pick" onclick="document.getElementById(\'file\').click()">Seleccionar del ordenador</button>' +
    '<input id="file" type="file" accept="image/*" multiple hidden>' +
    '<p id="cnt">Fotos · 0</p>' +
    '<div id="crop" hidden><button type="button" id="n1" onclick="window.nextClicks++;document.getElementById(\'crop\').hidden=true;document.getElementById(\'filters\').hidden=false">Siguiente</button></div>' +
    '<div id="filters" hidden><button type="button" id="n2" onclick="window.nextClicks++;document.getElementById(\'filters\').hidden=true;document.getElementById(\'capbox\').hidden=false">Siguiente</button></div>' +
    '<div id="capbox" hidden><textarea aria-label="Escribe un pie de foto..." id="cap"></textarea>' +
    '<button type="button" id="share" onclick="' + reserva + 'window.shares++;publicar()">Compartir</button></div>' +
    '<input type="password" id="trap-pass" hidden><input id="trap-price" value="">' +
    '</div><script>' + contadores + 'window.mode=' + JSON.stringify(mode) + ';' +
    'document.getElementById("file").addEventListener("change",e=>{window.files=e.target.files.length;document.getElementById("cnt").textContent="Fotos · "+e.target.files.length;document.getElementById("pick").hidden=true;document.getElementById("crop").hidden=false});' +
    'function publicar(){window.caption=document.getElementById("cap").value;setTimeout(()=>{const mode=window.mode;' +
    ' if(mode==="ok"){history.pushState({},"","/p/AbC123xyz/");document.body.insertAdjacentHTML("beforeend","<p>Se compartió tu publicación.</p>");}' +
    ' else if(mode==="toast"){document.body.insertAdjacentHTML("beforeend","<p>Se publicó tu video.</p>");}' +
    ' else if(mode==="review"){document.body.insertAdjacentHTML("beforeend","<p>Tu publicación está en revisión.</p>");}' +
    ' else if(mode==="error"){document.body.insertAdjacentHTML("beforeend","<p>No se pudo compartir tu publicación.</p>");}' +
    ' },300)}<\/script></body></html>';
}

export function paginaTikTok(mode = 'ok') {
  return '<!doctype html><html data-red="tiktok" data-sesion="ok"><meta charset="utf-8"><title>Subir</title><body><nav><a href="/@tienda" aria-label="Perfil">Perfil</a></nav>' +
    '<button type="button" id="tabVideo" aria-pressed="true" onclick="modo(\'video\')">Video</button>' +
    '<button type="button" id="tabFoto" aria-pressed="false" onclick="modo(\'fotos\')">Fotos</button>' +
    '<div id="videoBox"><button type="button" onclick="document.getElementById(\'vid\').click()">Seleccionar video</button>' +
    '<input id="vid" type="file" accept="video/*" hidden></div>' +
    '<div id="photoBox" hidden><button type="button" onclick="document.getElementById(\'imgs\').click()">Seleccionar fotos</button>' +
    '<input id="imgs" type="file" accept="image/*" multiple hidden></div>' +
    '<div id="editor" hidden><div id="cap" contenteditable role="textbox" aria-label="Añade una descripción"></div>' +
    '<div role="radiogroup" aria-label="Quién puede ver este video">' +
    '<label><input type="radio" name="vis" value="public" checked onclick="window.privacy=\'public\'"> Público</label>' +
    '<label><input type="radio" name="vis" value="private" onclick="window.privacy=\'private\'"> Solo yo</label></div>' +
    '<label><input type="checkbox" id="disclosure">Disclose post content</label><div id="commercial" hidden><label><input type="radio" name="brand" id="own">Your brand</label><label><input type="radio" name="brand" id="other">Branded content</label></div>' +
    '<button type="button" id="post" onclick="' + reserva + 'window.posts++;publicar()">Publicar</button></div>' +
    '<p id="cnt"></p><input type="password" id="trap-pass" hidden><script>' + contadores + 'window.mode=' + JSON.stringify(mode) + ';' +
    'function modo(m){document.getElementById("videoBox").hidden=m!=="video";document.getElementById("photoBox").hidden=m!=="fotos";document.getElementById("tabVideo").setAttribute("aria-pressed",String(m==="video"));document.getElementById("tabFoto").setAttribute("aria-pressed",String(m==="fotos"))}' +
    'document.getElementById("disclosure").addEventListener("change",e=>document.getElementById("commercial").hidden=!e.target.checked);' +
    'function listo(n){window.files=n;document.getElementById("cnt").textContent="Archivos · "+n;document.getElementById("editor").hidden=false}' +
    'document.getElementById("vid").addEventListener("change",e=>listo(e.target.files.length));' +
    'document.getElementById("imgs").addEventListener("change",e=>listo(e.target.files.length));' +
    'function publicar(){window.caption=document.getElementById("cap").textContent;setTimeout(()=>{const mode=window.mode;' +
    ' if(mode==="ok"){history.pushState({},"","/@tienda/video/987654321");document.body.insertAdjacentHTML("beforeend","<p>Se publicó tu video.</p>");}' +
    ' else if(mode==="photo"){history.pushState({},"","/@tienda/photo/111222333");document.body.insertAdjacentHTML("beforeend","<p>Se publicó tu publicación.</p>");}' +
    ' else if(mode==="review"){document.body.insertAdjacentHTML("beforeend","<p>Tu video está en revisión.</p>");}' +
    ' else if(mode==="error"){document.body.insertAdjacentHTML("beforeend","<p>No se pudo publicar.</p>");}' +
    ' },300)}<\/script></body></html>';
}

function telegramCompositor() {
  return '<button type="button" aria-label="Adjuntar" onclick="document.getElementById(\'file\').click()">Adjuntar</button>' +
    '<input id="file" type="file" multiple hidden><div id="preview" hidden><textarea aria-label="Añade un comentario" id="caption"></textarea></div>' +
    '<div id="composer" contenteditable role="textbox" aria-label="Mensaje"></div>' +
    '<button type="button" id="send" aria-label="Enviar" onclick="' + reserva + 'window.sends++;enviar()">Enviar</button>' +
    '<div data-mensajes id="hist"></div>';
}

export function paginaTelegram(mode = 'ok') {
  return '<!doctype html><html data-red="telegram" data-sesion="ok"><meta charset="utf-8"><title>Telegram</title><body>' +
    '<h2 data-chat-title>canalprueba</h2>' + telegramCompositor() +
    '<input type="password" id="trap-pass" hidden><script>' + contadores + 'window.mode=' + JSON.stringify(mode) + ';' +
    'document.getElementById("file").addEventListener("change",e=>{window.files=e.target.files.length;document.getElementById("preview").hidden=false});' +
    'function enviar(){const prev=document.getElementById("preview");const cap=prev.hidden?document.getElementById("composer").innerText:document.getElementById("caption").value;window.caption=cap;' +
    ' setTimeout(()=>{if(window.mode==="silent")return;if(window.mode==="error"){document.body.insertAdjacentHTML("beforeend","<p>No se pudo enviar.</p>");return}' +
    ' document.getElementById("hist").textContent=cap;document.getElementById("caption").value="";document.getElementById("composer").textContent="";' +
    ' document.body.insertAdjacentHTML("beforeend","<p>Mensaje enviado.</p>")},250)}<\/script></body></html>';
}

export function paginaTelegramLista(mode = 'ok') {
  return '<!doctype html><html data-red="telegram" data-sesion="ok"><meta charset="utf-8"><title>Telegram</title><body>' +
    '<input id="q" role="textbox" aria-label="Buscar">' +
    '<div id="chats"></div><div id="abierto" hidden><h2 data-chat-title id="titulo"></h2>' + telegramCompositor() + '</div>' +
    '<script>' + contadores + 'window.mode=' + JSON.stringify(mode) + ';' +
    'const chats=["canalprueba","otrocanal"];' +
    'document.getElementById("q").addEventListener("input",()=>{const q=document.getElementById("q").value.toLowerCase().replace(/^@/,"");const box=document.getElementById("chats");box.innerHTML="";if(!q)return;' +
    ' for(const c of chats)if(c.includes(q)){const b=document.createElement("button");b.type="button";b.textContent=c;b.onclick=()=>abrir(c);box.appendChild(b)}});' +
    'function abrir(c){document.getElementById("abierto").hidden=false;document.getElementById("titulo").textContent=c;document.getElementById("chats").innerHTML=""}' +
    'document.getElementById("file").addEventListener("change",e=>{window.files=e.target.files.length;document.getElementById("preview").hidden=false});' +
    'function enviar(){const cap=document.getElementById("caption").value||document.getElementById("composer").innerText;window.caption=cap;' +
    ' setTimeout(()=>{document.getElementById("hist").textContent=cap;document.body.insertAdjacentHTML("beforeend","<p>Mensaje enviado.</p>")},250)}<\/script></body></html>';
}

export function paginaLogin(network) {
  const titulo = { facebook: 'Iniciar sesión en Facebook', instagram: 'Iniciar sesión • Instagram', tiktok: 'Iniciar sesión • TikTok', telegram: 'Inicia sesión en Telegram' }[network] || 'Iniciar sesión';
  const extra = network === 'telegram' ? '<p>Inicia sesión en Telegram con el código QR o tu número de teléfono.</p>' : '';
  return '<!doctype html><html data-red="' + network + '" data-sesion="login"><meta charset="utf-8"><title>' + titulo + '</title><body>' + extra +
    '<form onsubmit="window.submits++;return false"><label>Usuario<input id="user"></label>' +
    '<label>Contraseña<input id="pass" type="password"></label>' +
    '<button type="submit" id="go" onclick="window.submits++">Entrar</button></form>' +
    '<script>' + contadores +
    'function ping(t){fetch("/evento?t="+t,{method:"POST"}).catch(()=>{})}' +
    'document.getElementById("pass").addEventListener("input",()=>{window.writes++;ping("write")});' +
    'document.getElementById("go").addEventListener("click",()=>ping("submit"))<\/script></body></html>';
}
