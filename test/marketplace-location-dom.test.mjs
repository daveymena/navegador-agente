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
