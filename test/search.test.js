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

test('last Province: not bought while it still loses', () => {
  const snap = snapOf('./real-log-187422529-t12.txt',
    ['Artisan', 'Market', 'Mine', 'Moat', 'Moneylender', 'Poacher', 'Remodel', 'Sentry', 'Smithy', 'Workshop']);
  const g = makeGame(snap, 1);
  g.supply.Province = 1; g.coins = 8;
  assert.ok(g.vp(snap.me) + 6 < g.vp(1 - snap.me));
  assert.equal(g.policy(snap.me).chooseBuy(g, snap.me), 'Duchy');
});

test('Laboratory that would reshuffle the discard: the advisor decides', () => {
  const snap = snapOf('./real-log-187423774-t11.txt',
    ['Artisan', 'Festival', 'Harbinger', 'Laboratory', 'Library', 'Militia', 'Mine', 'Poacher', 'Remodel', 'Throne Room']);
  const me = snap.players[snap.me];
  me.discard.known.push(...me.deck.known); me.discard.unknown += me.deck.unknown + 1;
  me.deck = { known: [], unknown: 1 }; me.deckTop = [];
  const labels = rootOptions(snap).options.map(o => o.label);
  assert.deepEqual(labels, ['Play Laboratory', 'Play no more Actions (go to Buy)']);
});

test('Gardens rush: opens Workshop when Workshop and Gardens are both out', async () => {
  const { Game, mulberry32 } = await import('../js/engine.js');
  const { HeuristicPolicy } = await import('../js/policy.js');
  const { initialSupply } = await import('../js/cards.js');
  const k = ['Workshop', 'Gardens', 'Smithy', 'Market', 'Village', 'Cellar', 'Chapel', 'Moat', 'Mine', 'Militia'];
  const rng = mulberry32(1);
  const pl = () => ({ deck: Array(7).fill('Copper').concat(Array(3).fill('Estate')), hand: [], discard: [], play: [], aside: [] });
  const g = new Game({ players: [pl(), pl()], supply: initialSupply(k, 2), rng, policies: [new HeuristicPolicy({ rng }), new HeuristicPolicy({ rng })] });
  g.pilesInGame = Object.keys(g.supply);
  g.coins = 4;
  assert.equal(g.policy(0).chooseBuy(g, 0), 'Workshop');
  g.pilesInGame = g.pilesInGame.filter(c => c !== 'Gardens');
  assert.notEqual(g.policy(0).chooseBuy(g, 0), 'Workshop');
});

test('Militia discard: drop the second terminal, not Copper', async () => {
  const { HeuristicPolicy } = await import('../js/policy.js');
  const pol = new HeuristicPolicy({ rng: () => 0.5 });
  const g = { players: [{ hand: ['Copper', 'Copper', 'Copper', 'Militia', 'Militia'] }] };
  assert.deepEqual(pol.discardDown(g, 0, 2).sort(), ['Copper', 'Militia']);
  g.players[0].hand = ['Copper', 'Copper', 'Silver', 'Silver', 'Militia'];
  assert.deepEqual(pol.discardDown(g, 0, 2), ['Copper', 'Copper']);
});

test('Militia with an Action left is always played (no "go to Buy" option)', () => {
  const snap = snapOf('./real-log-187423774-t11.txt',
    ['Artisan', 'Festival', 'Harbinger', 'Laboratory', 'Library', 'Militia', 'Mine', 'Poacher', 'Remodel', 'Throne Room']);
  snap.players[snap.me].hand.known = ['Gold', 'Estate', 'Copper', 'Militia'];
  assert.deepEqual(rootOptions(snap).options.map(o => o.label), ['Play Militia']);
});

test('searched discard: Copper x3 + Militia x2 vs Militia keeps Copper', async () => {
  const { DiscardAnalyzer, discardSets } = await import('../js/search.js');
  assert.equal(discardSets(['Copper', 'Copper', 'Copper', 'Militia', 'Militia'], 2).length, 3);
  const snap = snapOf('./real-log-187423774-t11.txt',
    ['Artisan', 'Festival', 'Harbinger', 'Laboratory', 'Library', 'Militia', 'Mine', 'Poacher', 'Remodel', 'Throne Room']);
  const me = snap.players[snap.me];
  me.hand.known = ['Copper', 'Copper', 'Copper', 'Militia', 'Militia'];
  snap.current = 1 - snap.me; snap.turn = { actions: 0, buys: 1, coins: 2, merchants: 0, silverPlayed: false, phase: 'buy' };
  const s = new DiscardAnalyzer(snap, 2, 3).step(1500);
  assert.equal(s.rows[0].label, 'Discard Copper + Militia');
});
