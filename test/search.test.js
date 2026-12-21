import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { parseLog, toSnapshot } from '../js/parser.js';
import { rootOptions, makeGame } from '../js/search.js';

const snapOf = (file, kingdom) =>
  toSnapshot(parseLog(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), { me: 'm' }), kingdom, 'm');

test('Laboratory in hand with an Action left: no "go to Buy" option', () => {
  const snap = snapOf('./real-log-187423774-t11.txt',
    ['Artisan', 'Festival', 'Harbinger', 'Laboratory', 'Library', 'Militia', 'Mine', 'Poacher', 'Remodel', 'Throne Room']);
  const r = rootOptions(snap);
  assert.equal(r.kind, 'action');
  assert.deepEqual(r.options.map(o => o.label), ['Play Laboratory']);
});

test('penultimate Province rule: behind with 2 Provinces left, buy Duchy not Province', () => {
  const snap = snapOf('./real-log-187422529-t12.txt',
    ['Artisan', 'Market', 'Mine', 'Moat', 'Moneylender', 'Poacher', 'Remodel', 'Sentry', 'Smithy', 'Workshop']);
  const g = makeGame(snap, 1);
  g.coins = 8;
  assert.ok(g.vp(snap.me) < g.vp(1 - snap.me));
  assert.equal(g.policy(snap.me).chooseBuy(g, snap.me), 'Duchy');
});
