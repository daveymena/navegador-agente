import {createHmac,randomBytes} from 'node:crypto';
// Synthetic HTML and images only; never a real Marketplace page.
export const secret = 'b2'.repeat(32);
export const jpgs = ["/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYI/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnQCOaRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf//Z","/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCcAI9AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/2Q=="];
export const sign = (scope, extras = {}, bridgeSecret=secret) => {
  const body = Buffer.from(JSON.stringify({ aud: 'navegador-ventaspro', scope, sub: 1, exp: Date.now() + 25_000, nonce: randomBytes(16).toString('hex'), ...extras })).toString('base64url');
  return body + '.' + createHmac('sha256', Buffer.from(bridgeSecret, 'hex')).update(body).digest('hex');
};
const testThumb = n => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><text x="10" y="30">${n}</text></svg>`);
export const form = '<!doctype html><meta charset=utf-8><title>Crear publicación</title><body><div id=s1><section id=adjuntos><div id=cnt>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</div>' +
  '<button type=button id=addp onclick="document.getElementById(\'f\').click()">Añadir fotos o arrastrar y soltar</button><input id=f type=file multiple style="display:none"><div id=gallery></div></section>' +
  '<label>Ubicación<input id=ciudad value="Cali"></label><div role=listbox id=cityOptions></div>' +
  '<label>Título<input id=t></label><label>Precio<input id=p></label>' +
  '<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>' +
  '<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>' +
  '<label>Descripción<textarea id=d></textarea></label>' +
  '<button type=button id=sig style="position:fixed;left:100px;top:100px;width:120px;height:40px" onclick="document.title=\'SIG\';document.getElementById(\'s1\').hidden=true;document.getElementById(\'s2\').hidden=false">Siguiente</button></div>' +
  '<div id=s2 hidden><button type=button style="position:fixed;left:100px;top:100px;width:120px;height:40px" onclick="document.title=\'Crear publicación\';document.getElementById(\'s2\').hidden=true;document.getElementById(\'s1\').hidden=false;document.getElementById(\'lateSidebar\').append(document.createElement(\'img\'));document.getElementById(\'lateSidebar\').firstChild.src=thumbs[2]">Atrás</button><button type=button onclick="fetch(\'/publish-click\',{method:\'POST\'});setTimeout(()=>{history.pushState({},\'\',\'/marketplace/item/777\');document.body.innerHTML=\'<main><h1>Peluche endpoint</h1><p>Tu anuncio se publicó.</p></main>\'},300)">Publicar</button></div><h2>Vista previa</h2><p id=ciudadPreview>Publicado hace unos segundos en Cali</p>' +
  '<div id=lateSidebar></div>' +
  '<script>const thumbs=' + JSON.stringify([1, 2, 3].map(testThumb)) + ';document.getElementById("f").addEventListener("change",e=>{document.getElementById("cnt").textContent="Fotos · "+e.target.files.length+"/10 Puedes añadir un máximo de 10 fotos";for(const file of e.target.files){const image=new Image(64,64);image.src=URL.createObjectURL(file);document.getElementById("gallery").append(image);}})<\/script>';

