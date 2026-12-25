import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {controlesUbicacionVisibles,extraerUbicacionControl} from '../marketplace-location.mjs';
test('DOM Chromium: no leer detrás de modal, controles ocultos ni contenedores ambiguos',async t=>{
 const {chromium}=await import('playwright');
 const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||chromium.executablePath();
 if(!existsSync(executablePath))return t.skip('Chromium no instalado; npm run setup antes de esta prueba visual');
 const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage({viewport:{width:800,height:600}});
  const base='<aside aria-label="Filtros"><h2>Filtros</h2><button>Cali · 40 km</button></aside>';
  const cases=[
   [base,'Cali'],
   ['<aside><div><h2>Ubicación</h2><button>Cali · En un radio de 35 km</button></div></aside>','Cali'],
   ['<aside aria-label="Location"><button>Cali · Within a radius of 35 km</button></aside>','Cali'],
   ['<aside><h2>Filtros</h2><button>Cali · En un radio de 35 km</button></aside><main><h2>Destacados de hoy</h2><button>Yumbo · 35 km</button></main>','Cali'],
   ['<main><h2>Destacados de hoy</h2><button>Cali · En un radio de 35 km</button></main>',null],
   ['<aside><h2>Ubicación</h2><p>Datos del artículo</p><button>Cali · En un radio de 35 km</button></aside>',null],
   ['<aside><h2>Ubicación</h2><button>Cali · En un radio de 35 km</button></aside><div role="dialog">Editar</div>',null],
   ['<aside><h2>Ubicación</h2><button>Cali · En un radio de 35 km</button></aside><aside><h2>Location</h2><button>Yumbo · Within 20 mi</button></aside>',null],
   ['<aside aria-label="Filtros"><h2>Filtros</h2><button style="opacity:0">Cali · 40 km</button></aside>',null],
   [base+'<div role="dialog" style="position:absolute;top:100px;left:200px;width:300px;height:50px">Confirmar cuenta</div>',null],
   [base+'<div style="position:absolute;inset:0;z-index:999;background:rgba(0,0,0,0.3)"></div>',null],
   ['<main><h2>Filtros</h2><p>Ventas del día</p><p>Otro producto de colección</p><button>Cali · 40 km</button><span>Comprador</span></main>',null],
   ['<aside aria-label="Filtros"><h2>Filtros</h2><p>'+('Relleno de anuncio '.repeat(30))+'</p><button>Cali · 40 km</button></aside>',null],
   ['<aside aria-label="Filtros"><h2>Filtros</h2><a href="/marketplace/item/123/">Cali · 40 km</a></aside>',null],
   [base+'<aside aria-label="Filtros"><button>Yumbo · 20 km</button></aside>',null],
   [base+'<main><button>Yumbo · 20 km</button><a href="/marketplace/item/111/">Cali · 10 km</a></main>','Cali'],
   [base+'<div role="dialog" hidden>Otro modal</div>','Cali'],
  ];
  for(const [html,expected] of cases){await page.setContent(html);assert.equal(extraerUbicacionControl(await page.evaluate(controlesUbicacionVisibles)),expected);}
 }finally{await browser.close();}
});

test('DOM Chromium: sidebar largo, enlaces y encabezado inmediato de Ubicación, diagnóstico sin DOM', async t=>{
 const {chromium}=await import('playwright');
 const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||chromium.executablePath();
 if(!existsSync(executablePath))return t.skip('Chromium no instalado');
 const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const sidebar=(control,heading='<div><span>Ubicación</span></div>',extra='')=>`
    <div style="display:flex">
     <div style="width:370px">
      <h1>Marketplace</h1><input placeholder="Buscar en Marketplace">
      <div>Explorar todo</div><div>Notificaciones</div><p>Bandeja de entrada</p><div>Estado de cuenta</div><div>Compra</div><div>Venta</div><button>Crear publicación</button>
      ${heading}<div><div>${control}</div></div>${extra}
      <h2>Categorías</h2><div>${'Vehículos, electrónica, hogar, bebés, herramientas '.repeat(20)}</div>
     </div><main><h2>Destacados de hoy</h2><button>Yumbo · 15 km</button><article><h2>Ubicación</h2><button>Jamundí · 15 km</button></article><a href="/marketplace/item/991">Bogotá · 15 km</a></main>
    </div>`;
  const btn='<div role="button" tabindex="0"><span>Cali · En un radio de 15 km</span></div>';
  const link='<a role="link" href="#"><span>Cali · En un radio de 15 km</span></a>';
  const cases=[
   [sidebar(btn),'Cali'],
   [sidebar(link),'Cali'],
   [sidebar('<a href="/marketplace/location/"><span>Cali · En un radio de 15 km</span></a>'),'Cali'],
   [sidebar('<a role="button" href="/marketplace/"><span>Cali · En un radio de 15 km</span></a>'),'Cali'],
   [sidebar('<div role="button" aria-label="Cambiar ubicación"><span>Cali · En un radio de 15 km</span></div>'),'Cali'],
   [sidebar('<div role="button" aria-label="Ubicación: Cali"><span>Cali · En un radio de 15 km</span></div>'),'Cali'],
   [sidebar('<div role="button" aria-label="Ubicación: Yumbo"><span>Cali · En un radio de 15 km</span></div>'),null],
   [sidebar('<a href="/marketplace/item/123/">Cali · En un radio de 15 km</a>'),null],
   [sidebar('<a href="/marketplace/you/selling">Cali · En un radio de 15 km</a>'),null],
   [sidebar('<a href="/profile.php?id=17">Cali · En un radio de 15 km</a>'),null],
   [sidebar('<a href="https://example.invalid/marketplace/">Cali · En un radio de 15 km</a>'),null],
   [sidebar(btn,'<div hidden>Ubicación</div>'),null],
   [sidebar(btn,'<div>Ubicación</div><div>Otro producto</div>'),null],
   [sidebar(btn,'<div>Destacados de hoy</div>'),null],
   [sidebar(btn,'<div>Ubicación</div>','<div><button>Yumbo · 15 km</button></div>'),null],
   [sidebar(btn)+'<div role="dialog">Confirmar cambios</div>',null],
   [sidebar(btn)+'<aside><h2>Ubicación</h2><button>Yumbo · 15 km</button></aside>',null],
   [sidebar('<a role="link" href="#" hidden>Cali · En un radio de 15 km</a>'),null]
  ];
  for(const [html,expected] of cases){
   await page.setContent(html);
   const before=await page.content();
   const got=await page.evaluate(controlesUbicacionVisibles,true);
   assert.equal(extraerUbicacionControl(got.controles),expected,html.slice(0,900));
   assert.deepEqual(Object.keys(got).sort(),['controles','counts','razon']);
   for(const n of Object.values(got.counts))assert(Number.isSafeInteger(n)&&n>=0);
   assert.equal(await page.content(),before);
  }
  await page.setContent(sidebar(btn,'<div>Destacados de hoy</div>'));
  const diag=await page.evaluate(controlesUbicacionVisibles,true);
  assert.equal(diag.razon,'sin_contexto');assert.equal(diag.controles.length,0);
  assert(!JSON.stringify(diag).includes('Cali'));
  await page.setContent(sidebar(btn)+'<div role="dialog">NO EXPORTAR</div>');
  assert.equal((await page.evaluate(controlesUbicacionVisibles,true)).razon,'modal_visible');
 }finally{await browser.close();}
});
