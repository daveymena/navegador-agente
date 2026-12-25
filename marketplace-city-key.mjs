// Respaldo de ciudades principales del selector VentasPro geo-colombia (sin GPS/IP).
const departamentos={
  "Amazonas": ["Leticia", "Puerto Nariño"],
  "Antioquia": ["Medellín", "Bello", "Itagüí", "Envigado", "Apartadó", "Turbo", "Rionegro", "Sabaneta"],
  "Arauca": ["Arauca", "Tame"],
  "Atlántico": ["Barranquilla", "Soledad", "Malambo", "Sabanalarga", "Puerto Colombia"],
  "Bogotá D.C.": ["Bogotá D.C."],
  "Bolívar": ["Cartagena", "Magangué", "Turbaco"],
  "Boyacá": ["Tunja", "Duitama", "Sogamoso", "Chiquinquirá"],
  "Caldas": ["Manizales", "Villamaría", "La Dorada"],
  "Caquetá": ["Florencia"],
  "Casanare": ["Yopal", "Aguazul"],
  "Cauca": ["Popayán", "Santander de Quilichao"],
  "Cesar": ["Valledupar", "Aguachica"],
  "Chocó": ["Quibdó", "Istmina"],
  "Córdoba": ["Montería", "Cereté", "Lorica", "Sahagún"],
  "Cundinamarca": ["Soacha", "Zipaquirá", "Facatativá", "Fusagasugá", "Chía", "Mosquera", "Madrid", "Girardot"],
  "Guainía": ["Inírida"],
  "Guaviare": ["San José del Guaviare"],
  "Huila": ["Neiva", "Pitalito", "Garzón"],
  "La Guajira": ["Riohacha", "Maicao"],
  "Magdalena": ["Santa Marta", "Ciénaga"],
  "Meta": ["Villavicencio", "Acacías", "Granada"],
  "Nariño": ["Pasto", "Tumaco", "Ipiales"],
  "Norte de Santander": ["Cúcuta", "Ocaña", "Villa del Rosario", "Los Patios"],
  "Putumayo": ["Mocoa", "Puerto Asís"],
  "Quindío": ["Armenia", "Calarcá"],
  "Risaralda": ["Pereira", "Dosquebradas", "Santa Rosa de Cabal"],
  "San Andrés y Providencia": ["San Andrés"],
  "Santander": ["Bucaramanga", "Floridablanca", "Girón", "Piedecuesta", "Barrancabermeja"],
  "Sucre": ["Sincelejo", "Corozal"],
  "Tolima": ["Ibagué", "Espinal", "Melgar"],
  "Valle del Cauca": ["Cali", "Palmira", "Tuluá", "Buenaventura", "Buga", "Cartago", "Jamundí", "Yumbo"],
  "Vaupés": ["Mitú"],
  "Vichada": ["Puerto Carreño"],
};
const normalizar=v=>v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[.]/g,"").trim().replace(/\s+/g," ");
const alias=v=>v==="santiago de cali"?"cali":v==="bogota"?"bogota dc":v;
const geo=new Map();
for(const [d,cs] of Object.entries(departamentos))for(const c of cs){
 const key=alias(normalizar(c));const ds=geo.get(key)||new Set();ds.add(normalizar(d));geo.set(key,ds);
}
export function ciudadClaveColombia(value){
 if(typeof value!=="string"||value.length>120||/[\u0000-\u001f\u007f]/.test(value))return null;
 const partes=value.split(",").map(normalizar);
 if(!partes.length||partes.length>3||partes.some(p=>!p||!/^\p{L}[\p{L}\p{N} '’-]*$/u.test(p)))return null;
 let [ciudad,...extras]=partes;ciudad=alias(ciudad);
 if(!extras.length)return ciudad;
 const ds=geo.get(ciudad);
 if(!ds||ds.size!==1)return null;
 if(extras.at(-1)==="colombia")extras=extras.slice(0,-1);
 if(extras.length>1||extras.length===1&&!ds.has(extras[0]))return null;
 return ciudad;
}
export function ciudadOpcionExacta(label,esperada){
 if(typeof label!=="string")return false;
 const lines=label.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 if(lines.length<1||lines.length>3)return false;
 // Una etiqueta de tipo (Ciudad/City) no aporta geografía. Cualquier otro
 // detalle de la opción debe validar el departamento y país colombiano.
 const datos=lines.filter(x=>! /^(ciudad|city)$/i.test(x));
 return ciudadClaveColombia(datos.join(", "))===esperada;
}
