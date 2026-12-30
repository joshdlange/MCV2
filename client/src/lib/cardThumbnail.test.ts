import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardThumbnail } from './cardThumbnail';
import { CATALOG_SCAN_DELIVERY, optimizedImageUrl } from './utils';
import { LEGACY_DEAD_CARD_PLACEHOLDER_URL } from '../../../shared/cardImageUrls';

const base = 'https://res.cloudinary.com/dgu7hjfvn/image/upload/';
const path = 'v123/mcv/sets/Example/one.jpg';
const original = base + path;

test('dense lists and grids reuse exact established Cloudinary URLs', () => {
  assert.equal(cardThumbnail(original, 'compact'), base + 'w_200,q_auto,f_auto/' + path);
  assert.equal(cardThumbnail(original, 'grid'), optimizedImageUrl(original, 300));
  assert.equal(cardThumbnail(original, 'large'), optimizedImageUrl(original, 300));
});
test('bulk delivery transforms are replaced and never chained', () => {
  const scan = base + CATALOG_SCAN_DELIVERY + '/v123/marvel-cards/catalog-standard/test.jpg';
  for (const size of ['compact','grid','large'] as const) {
    const result = cardThumbnail(scan, size);
    assert.ok(!result.includes('1600'));
    assert.equal(cardThumbnail(result, size), result);
  }
});
test('no new transformation for light, private, pre-sized or external images', () => {
  for (const src of [base+'v123/marvel-cards/card_15.jpg', base+'s--abc--/'+path, base+'t_thumb/'+path, original+'?__cld_token__=test', '/local.png', 'https://example.com/photo.jpg']) {
    assert.equal(cardThumbnail(src, 'grid'), src);
  }
});
test('empty images and retired placeholder do not trigger remote downloads', () => {
  for (const src of [undefined, null, '', '  ', LEGACY_DEAD_CARD_PLACEHOLDER_URL+'?v=9']) assert.equal(cardThumbnail(src,'grid'), '');
});
test('reuses a larger already requested variant, but not one smaller than required', t => {
  const grid = optimizedImageUrl(original, 160);
  t.mock.method(performance, 'getEntriesByName', (name:string) => name === grid ? [{}] : []);
  assert.equal(cardThumbnail(original,'compact'),grid);
  assert.equal(cardThumbnail(original,'large'),optimizedImageUrl(original,300));
});

test('every delivery helper leaves opaque URLs untouched and reuses established recipes', () => {
  for (const url of [base+'t_detail/'+path,base+'s--sign--/'+path,base+'c_crop,w_100/q_auto/'+path,
    base+CATALOG_SCAN_DELIVERY+'/t_other/'+path,original+'?token=x', 'https://example.org/image/upload/'+path]) {
    assert.equal(optimizedImageUrl(url, 60), url);
    assert.equal(cardThumbnail(url,'large'),url);
  }
  assert.equal(cardThumbnail(base+'mcv/sets/A%20B/one.jpg','compact'),base+'w_200,q_auto,f_auto/mcv/sets/A%20B/one.jpg');
  assert.equal(optimizedImageUrl(original, 48),cardThumbnail(original,'compact'));
  assert.equal(optimizedImageUrl(original, 250),cardThumbnail(original,'large'));
  assert.equal(optimizedImageUrl(original, 160),cardThumbnail(original,'preview'));
});
