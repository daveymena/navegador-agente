export type SalesProduct={name:string;price:number;stock:number;demo:boolean;status:string;slug:string};
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();

/** Conservative local sales assistant. Uses only catalog facts; never invents shipping, discounts or order status. */
export function generateSalesReply(message:string,products:SalesProduct[]):{text:string;intent:string;handoff:boolean}|null{
  const q=normalize(message);if(!q)return null;
  const live=products.filter(p=>!p.demo&&p.status==='active'&&p.stock>0);
  if(/\b(persona|asesor|asesora|humano|operador|llamar|llamame)\b/.test(q))return {text:'Claro. Pauso las respuestas automáticas para que te atienda una persona del comercio.',intent:'human_handoff',handoff:true};
  if(/\b(envio|envios|flete|domicilio|cobertura|municipio|ciudad|cuando llega|entrega)\b/.test(q))return {text:'El costo y la cobertura del envío no están verificados en este chat. No quiero darte un dato incorrecto; una persona del comercio te lo confirma antes de tomar el pedido.',intent:'shipping_handoff',handoff:true};
  const match=live.find(p=>{const n=normalize(p.name);if(!n)return false;if((` ${q} `).includes(` ${n} `))return true;const qWords=new Set(q.split(' '));const distinctive=n.split(' ').filter(w=>w.length>=3);const hits=distinctive.filter(w=>qWords.has(w)).length;return (hits>=Math.min(2,distinctive.length)&&distinctive.length>0)||distinctive.some(w=>w.length>=5&&qWords.has(w));});
  if(match&&/\b(precio|cuanto|cuesta|valor|stock|disponible|tienen|tienes|quiero|interesa|producto|comprar|compr[oó])\b/.test(q))return {text:`${match.name}: el precio registrado en el catálogo es ${new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(match.price)} COP. El inventario también debe confirmarse por el comercio antes de cerrar el pedido.`,intent:'product_info',handoff:false};
  if(/\b(productos|catalogo|que venden|que tienes|que tienen|opciones|precio|precios)\b/.test(q)){
    if(!live.length)return {text:'Aún no hay productos activos verificados para compartir. Una persona del comercio puede ayudarte con el catálogo.',intent:'catalog_empty',handoff:true};
    const lines=live.slice(0,4).map(p=>`• ${p.name}: ${new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(p.price)} COP`);
    return {text:`Estos son algunos productos del catálogo (precio registrado; disponibilidad por confirmar):\n${lines.join('\n')}\n¿Cuál te interesa?`,intent:'catalog',handoff:false};
  }
  if(/\b(hola|buenas|buenos dias|buenas tardes|buenas noches)\b/.test(q))return {text:'¡Hola! Soy el asistente de ventas del comercio. Puedo compartir productos y precios registrados. ¿Qué producto te interesa?',intent:'greeting',handoff:false};
  if(/\b(pedido|comprar|compra|pagar|pago|transferencia|contraentrega)\b/.test(q))return {text:'Puedo orientarte con el producto, pero no confirmar pagos, fletes ni crear un despacho desde el chat. Una persona del comercio revisará los datos y confirmará el pedido.',intent:'order_handoff',handoff:true};
  return null;
}
