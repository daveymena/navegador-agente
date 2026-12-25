
import test from 'node:test';
import assert from 'node:assert/strict';
import { ciudadVisibleDeFichaMarketplace } from '../marketplace-draft.mjs';

function formulario(valor, cuerpo, cantidad = 1, abierto = null) {
  const selector = {
    or: () => selector, and: () => selector, filter: () => selector, count: async () => cantidad,
    first: () => ({
      evaluate: async f => f({ value: valor }),
      isEnabled: async () => true,
      getAttribute: async () => abierto,
    }),
    innerText: async () => cuerpo,
  };
  return { getByRole: () => selector, getByLabel: () => selector, locator: () => selector };
}
test('reutiliza solo la ciudad confirmada tanto por el campo como por la vista previa', async () => {
  const cali = 'Vista previa\nProducto\nPublicado hace un momento en Cali\nDetalles';
  assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali', cali)), 'Cali');
  assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Medellín', cali)), undefined);
  assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali', 'Filtro\nCali')), undefined);
  assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali', cali, 2)), undefined);
  assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali', cali, 1, 'true')), undefined);
});
test('campo + vista previa admiten nombres exactos con departamento colombiano, no otro país',async()=>{
 const cali='Vista previa\nProducto\nPublicado hace un momento en Santiago de Cali, Valle del Cauca, Colombia\nDetalles';
 assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali, Valle del Cauca',cali)),'Cali, Valle del Cauca');
 assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali, México',cali)),undefined);
 assert.equal(await ciudadVisibleDeFichaMarketplace(formulario('Cali, Valle del Cauca','Vista previa\nProducto\nPublicado hace un momento en Calixto\nDetalles')),undefined);
});
