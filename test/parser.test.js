import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLog, toSnapshot, parseCardList } from '../js/parser.js';
import { Analyzer, nextHandOdds } from '../js/search.js';

const log = readFileSync(new URL('./sample-log.txt', import.meta.url), 'utf8');

test('card lists', () => {
  assert.deepEqual(parseCardList('2 Coppers, an Estate and a Smithy').cards, ['Copper', 'Copper', 'Estate', 'Smithy']);
  assert.deepEqual(parseCardList('5 cards').hidden, 5);
  assert.deepEqual(parseCardList('3 Duchies').cards, ['Duchy', 'Duchy', 'Duchy']);
});

test('parses sample log', () => {
  const p = parseLog(log);
  assert.equal(p.me, 'T');
  assert.deepEqual(p.order, ['T', 'O']);
  const T = p.players[0];
  assert.equal(T.owned.Copper, 7);
  assert.equal(T.owned.Smithy, 1);
  assert.equal(T.owned.Village, 1);
  // Hand: after Village and Smithy: 2 Coppers + Estate (initial) + Copper (Village) + 2 Coppers + Estate (Smithy)
  assert.deepEqual(T.hand.known.slice().sort(), ['Copper', 'Copper', 'Copper', 'Copper', 'Copper', 'Estate', 'Estate'].sort());
  assert.equal(p.turnState.actions, 1);
  assert.equal(p.turnState.phase, 'action');
  // Draw pile: 12 cards total, 7 drawn this shuffle + 5 in hand... deck size = 12 - 5(hand start) - 1 - 3
  const deckSize = T.deck.known.length + T.deck.unknown + T.deckTop.length;
  assert.equal(deckSize, 12 - 5 - 1 - 3);
  const O = p.players[1];
  assert.equal(O.owned.Militia, 1);
  assert.equal(O.observations.length, 2);
  assert.deepEqual(O.observations[1].bought, ['Militia']);
  assert.equal(O.observations[1].coins, 4);
  assert.deepEqual(p.kingdom, ['Militia', 'Smithy', 'Village']);
});

test('analyzer runs', () => {
  const p = parseLog(log);
  const snap = toSnapshot(p, ['Militia', 'Smithy', 'Village', 'Market', 'Laboratory', 'Witch', 'Cellar', 'Moat', 'Gardens', 'Mine'], 'T');
  const a = new Analyzer(snap);
  const s = a.step(1500);
  assert.equal(s.kind, 'buy'); // no actions left in hand
  assert.ok(s.rollouts > 10, 'rollouts ' + s.rollouts);
  console.log(s.rollouts, s.rows.slice(0, 5).map(r => `${r.label} ${(r.win * 100).toFixed(1)}% ${r.margin.toFixed(1)}`));
  const odds = nextHandOdds(snap, 500);
  assert.ok(odds.length > 0);
});
