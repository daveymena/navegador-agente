import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marketplaceItemIdentity, inspectMarketplaceListingDetail } from '../marketplace-draft.mjs';

test('canonical listing identity requires Facebook HTTPS and an item ID', () => {
  assert.deepEqual(marketplaceItemIdentity('https://www.facebook.com/marketplace/item/123456789/?ref=share#ref'), { url: 'https://www.facebook.com/marketplace/item/123456789/', listingId: '123456789' });
  for (const url of ['https://www.facebook.com/marketplace/you/selling', 'https://www.facebook.com/marketplace/item/12x/', 'https://example.test/marketplace/item/123/', 'http://www.facebook.com/marketplace/item/123/', 'https://user@www.facebook.com/marketplace/item/123/']) assert.equal(marketplaceItemIdentity(url), null);
});

test('detail must belong to exactly one main listing heading, not a generic confirmation', async () => {
  const fake = rows => ({ locator: selector => {
    assert.match(selector, /main h1/);
    return { filter: ({visible}) => {
      assert.equal(visible, true);
      return { evaluateAll: async fn => fn(rows.map(([title, context]) => ({innerText:title, closest: () => ({innerText:context})}))) };
    }};
  }});
  assert.equal(await inspectMarketplaceListingDetail(fake([['Árbol verde','Publicado hoy']]), 'Arbol verde'), 'Publicado hoy');
  assert.equal(await inspectMarketplaceListingDetail(fake([['Otro anuncio','Publicado hoy']]), 'Árbol verde'), null);
  assert.equal(await inspectMarketplaceListingDetail(fake([['Árbol verde','Publicado hoy'],['Árbol verde','Publicado ayer']]), 'Árbol verde'), null);
  assert.equal(await inspectMarketplaceListingDetail(fake([]), 'Árbol verde'), null);
});
