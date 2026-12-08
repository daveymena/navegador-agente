import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSalesReply } from '../src/sales-agent.ts';

const products=[
  {name:'Combo 5 en 1 + cepillo alisador',price:130000,stock:10,demo:false,status:'active',slug:'combo'},
  {name:'Muestra ficticia',price:100,stock:5,demo:true,status:'active',slug:'demo'},
  {name:'Sin stock',price:20000,stock:0,demo:false,status:'active',slug:'empty'}
];

test('agente comercial: usa catálogo no demo, no inventa envíos/descuentos y deriva a persona',()=>{
  const price=generateSalesReply('¿Cuánto cuesta el Combo 5 en 1?',products);
  assert.equal(price.intent,'product_info');assert.match(price.text,/130\.000/);assert.doesNotMatch(price.text,/flete gratis|descuento/i);
  const shipping=generateSalesReply('¿Cuánto cuesta el envío a Medellín?',products);
  assert.equal(shipping.handoff,true);assert.match(shipping.text,/no están verificados/);
  const handoff=generateSalesReply('Quiero hablar con una persona',products);
  assert.equal(handoff.intent,'human_handoff');assert.equal(handoff.handoff,true);
  const irrelevant=generateSalesReply('asdf qwerty',products);assert.equal(irrelevant,null);
  const catalog=generateSalesReply('¿Qué productos tienen?',products);assert.match(catalog.text,/Combo 5 en 1/);assert.doesNotMatch(catalog.text,/Muestra ficticia|Sin stock/);
});
