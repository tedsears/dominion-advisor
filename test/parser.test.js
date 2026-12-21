import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLog, toSnapshot, parseCardList, kingdomFromText } from '../js/parser.js';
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

// Real dominion.games log (vs the Lord Rattington bot, who trashes hard with Chapel).
const realLog = readFileSync(new URL('./real-log-187397516.txt', import.meta.url), 'utf8');

test('real log: no tracking warnings at any point, zones add up', () => {
  const lines = realLog.split('\n');
  for (let n = 1; n <= lines.length; n++) {
    const p = parseLog(lines.slice(0, n).join('\n'));
    assert.deepEqual(p.warnings, [], `after line ${n}: ${lines[n - 1]}`);
    for (const pl of p.players) {
      const inZones = ['deck', 'hand', 'discard', 'play', 'aside']
        .reduce((a, z) => a + pl[z].known.length + pl[z].unknown, 0) + pl.deckTop.length;
      const owned = Object.values(pl.owned).reduce((a, b) => a + b, 0);
      assert.equal(inZones, owned, `${pl.name} after line ${n}`);
    }
  }
});

test('real log: positions and final decks', () => {
  const lines = realLog.split('\n');
  const upTo = header => parseLog(lines.slice(0, lines.indexOf(header) + 1).join('\n'));
  let p = upTo('Turn 7 - maxishere');
  assert.equal(p.me, 'm');
  const m = p.players.find(x => x.name === 'm');
  assert.deepEqual(m.hand.known.slice().sort(), ['Bureaucrat', 'Copper', 'Copper', 'Merchant', 'Poacher', 'Silver']);
  p = upTo('Turn 11 - maxishere');
  const m2 = p.players.find(x => x.name === 'm');
  assert.deepEqual(m2.deckTop, []);
  assert.deepEqual(m2.hand.known.slice().sort(), ['Estate', 'Gold', 'Gold', 'Province', 'Silver']);
  p = parseLog(realLog);
  const L = p.players.find(x => x.name === 'L');
  assert.deepEqual(L.owned, { Copper: 1, Chapel: 1, Silver: 2, Merchant: 1, 'Council Room': 1, Gold: 1, Province: 5, Duchy: 1 });
  assert.equal(p.players.find(x => x.name === 'm').owned.Province, 3);
});

test('kingdom from pasted text', () => {
  assert.deepEqual(kingdomFromText('Throne Room, council room\nLaboratories; Mine & Chapel').sort(),
    ['Chapel', 'Council Room', 'Laboratory', 'Mine', 'Throne Room'].sort());
  assert.deepEqual(kingdomFromText('Gardens Poacher Vassal Bureaucrat Merchant').length, 5);
});

test('real logs from auto-play: no tracking warnings (Vassal, Sentry, Library, Bandit, Witch)', () => {
  for (const id of [187420726, 187420971]) {
    const lines = readFileSync(new URL(`./real-log-${id}.txt`, import.meta.url), 'utf8').split('\n');
    for (let n = 1; n <= lines.length; n++) {
      const p = parseLog(lines.slice(0, n).join('\n'));
      assert.deepEqual(p.warnings, [], `game ${id} after line ${n}: ${lines[n - 1]}`);
    }
  }
});
