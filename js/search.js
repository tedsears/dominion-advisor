// Monte Carlo evaluation of the current decision.
// Each rollout: deal a random consistent arrangement of hidden cards (shuffle order,
// opponents' hands), apply a candidate move, then play the game to the end with
// the heuristic policy for you and observed-buy policies for opponents.

import { Game, mulberry32, shuffle } from './engine.js';
import { HeuristicPolicy, ObservedBuyPolicy } from './policy.js';
import { CARDS, isAction, isTreasure, cost } from './cards.js';

function counts(arr) { const m = {}; for (const c of arr) m[c] = (m[c] || 0) + 1; return m; }

export function determinize(snap, rng) {
  const players = snap.players.map(sp => {
    const known = [...sp.deck.known, ...sp.deckTop, ...sp.hand.known, ...sp.discard.known, ...sp.play.known, ...sp.aside.known];
    const kc = counts(known);
    const pool = [];
    for (const [c, n] of Object.entries(sp.owned)) for (let i = 0; i < n - (kc[c] || 0); i++) pool.push(c);
    shuffle(pool, rng);
    const fill = n => pool.splice(0, Math.min(n, pool.length));
    const deck = shuffle([...sp.deck.known, ...fill(sp.deck.unknown)], rng);
    deck.push(...sp.deckTop); // known top cards, last = top
    const hand = [...sp.hand.known, ...fill(sp.hand.unknown)];
    const discard = [...sp.discard.known, ...fill(sp.discard.unknown)];
    const play = [...sp.play.known, ...fill(sp.play.unknown)];
    const aside = [...sp.aside.known, ...fill(sp.aside.unknown)];
    discard.push(...pool); // any untracked leftovers
    return { name: sp.name, deck, hand, discard, play, aside };
  });
  return players;
}

export function makeGame(snap, seed) {
  const rng = mulberry32(seed);
  const players = determinize(snap, rng);
  const policies = snap.players.map((sp, i) =>
    i === snap.me ? new HeuristicPolicy({ rng }) : new ObservedBuyPolicy(sp.observations, { rng }));
  const g = new Game({
    players, supply: { ...snap.supply }, rng, policies, current: snap.current,
    turnCounts: snap.players.map(p => p.turns),
  });
  g.pilesInGame = Object.keys(snap.supply);
  const t = snap.turn;
  g.actions = t.actions; g.buys = t.buys; g.coins = t.coins;
  g.merchants = t.merchants || 0; g.silverPlayed = !!t.silverPlayed;
  g.phase = t.phase === 'buy' ? 'buy' : 'action';
  return g;
}

// Coins available if all treasures in hand are played now.
function coinsWithTreasures(hand, t) {
  let coins = t.coins, silver = t.silverPlayed;
  for (const c of hand) if (isTreasure(c)) {
    coins += CARDS[c].coin;
    if (c === 'Silver' && !silver) { silver = true; coins += t.merchants || 0; }
  }
  return coins;
}

export function buyCombos(supply, coins, buys, maxBuys = 3) {
  const cards = Object.keys(supply).filter(c => supply[c] > 0 && c !== 'Curse' && cost(c) <= coins)
    .sort((a, b) => cost(b) - cost(a));
  const out = [[]];
  const rec = (start, combo, left, n) => {
    for (let i = start; i < cards.length; i++) {
      const c = cards[i];
      if (cost(c) > left) continue;
      const used = combo.filter(x => x === c).length;
      if (used >= supply[c]) continue;
      const next = [...combo, c];
      out.push(next);
      if (n + 1 < Math.min(buys, maxBuys)) rec(i, next, left - cost(c), n + 1);
    }
  };
  rec(0, [], coins, 0);
  // Prune: drop multi-buys containing Copper alongside nothing useful, keep the cap.
  let res = out.filter(c => c.length <= 1 || !c.includes('Copper') || c.every(x => x === 'Copper') === false);
  if (res.length > 30) {
    const singles = res.filter(c => c.length <= 1);
    const multi = res.filter(c => c.length > 1)
      .map(c => ({ c, s: c.reduce((a, x) => a + cost(x), 0) }))
      .filter(x => x.s >= coins - 2)
      .sort((a, b) => b.s - a.s)
      .slice(0, Math.max(0, 30 - singles.length)).map(x => x.c);
    res = [...singles, ...multi];
  }
  return res;
}

// Base-set cards that never cost anything to play (the +Action ones and the pure-gain attacks), with the cards each
// can take from the draw pile (Sentry looks at 2 after drawing 1; Cellar draws one per discard).
const FREE_PLAYS = {
  Laboratory: () => 2, Market: () => 1, Festival: () => 0, Village: () => 1, Merchant: () => 1,
  Poacher: () => 1, Harbinger: () => 1, Sentry: () => 3, Cellar: hand => hand.length - 1,
  // Terminal attacks that only add: +$2/+2 cards/Gold or Silver, and hurt the opponent.
  Militia: () => 0, Witch: () => 2, Bandit: () => 0, Bureaucrat: () => 0,
};

export function rootOptions(snap) {
  const me = snap.players[snap.me];
  const hand = me.hand.known;
  const t = snap.myTurn || snap.turn;
  if (t.phase !== 'buy' && t.actions > 0) {
    const acts = [...new Set(hand.filter(isAction))];
    if (acts.length) {
      // A non-terminal that only adds (Lab, Market, Festival...) is normally always worth playing.
      // Rollouts can't see that: their buy heuristic spends the extra cards and coins badly,
      // which made "go to Buy" look better than playing them.
      // Exceptions, left to the rollouts: Poacher with an empty pile (it discards), and any
      // draw that would reshuffle the discard now, leaving this turn's played cards out.
      const emptyPiles = Object.values(snap.supply).filter(n => n === 0).length;
      const drawPile = me.deck.known.length + me.deck.unknown + (me.deckTop || []).length;
      const discardSize = me.discard.known.length + me.discard.unknown;
      const reshuffles = c => FREE_PLAYS[c](hand) > drawPile && discardSize > 0;
      const free = acts.some(c => c in FREE_PLAYS && !(c === 'Poacher' && emptyPiles > 0) && !reshuffles(c));
      const options = acts.map(c => ({ type: 'play', card: c, label: `Play ${c}` }));
      if (!free) options.push({ type: 'endActions', label: 'Play no more Actions (go to Buy)' });
      return { kind: 'action', options };
    }
  }
  const coins = coinsWithTreasures(hand, t);
  const combos = buyCombos(snap.supply, coins, t.buys);
  return {
    kind: 'buy', coins, buys: t.buys,
    options: combos.map(c => ({ type: 'buy', cards: c, label: c.length ? 'Buy ' + c.join(' + ') : 'Buy nothing' })),
  };
}

function applyOption(g, opt, me) {
  // If an opponent is mid-turn, let them finish first.
  let guard = 0;
  while (g.current !== me && !g.isOver() && guard++ < 10) g.finishTurn();
  if (g.isOver()) return;
  const hand = g.players[me].hand;
  if (opt.type === 'play') {
    if (hand.includes(opt.card) && g.actions > 0) g.playActionFromHand(opt.card);
    g.finishTurn();
  } else if (opt.type === 'endActions') {
    g.phase = 'buy';
    g.finishTurn();
  } else if (opt.type === 'buy') {
    g.phase = 'buy';
    g.playTreasures();
    for (const c of opt.cards) {
      if (g.buys > 0 && g.supply[c] > 0 && cost(c) <= g.coins) g.buyCard(c);
    }
    g.cleanup();
  }
}

export function rollout(snap, opt, seed) {
  const g = makeGame(snap, seed);
  applyOption(g, opt, snap.me);
  g.runToEnd();
  return g.result(snap.me);
}

// Incremental analyzer: call step(ms) repeatedly; read stats().
export class Analyzer {
  constructor(snap, seed = 12345) {
    this.snap = snap;
    this.root = rootOptions(snap);
    this.stats = this.root.options.map(o => ({ ...o, n: 0, w: 0, w2: 0, m: 0, m2: 0 }));
    this.i = 0;
    this.seed = seed;
  }
  step(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const seed = (this.seed + this.i * 7919) >>> 0;
      for (const s of this.stats) {
        const r = rollout(this.snap, s, seed);
        s.n++; s.w += r.win; s.w2 += r.win * r.win; s.m += r.margin; s.m2 += r.margin * r.margin;
      }
      this.i++;
    }
    return this.summary();
  }
  summary() {
    const rows = this.stats.map(s => {
      const n = Math.max(1, s.n);
      const win = s.w / n, margin = s.m / n;
      const winSE = Math.sqrt(Math.max(0, s.w2 / n - win * win) / n);
      const marginSE = Math.sqrt(Math.max(0, s.m2 / n - margin * margin) / n);
      return { label: s.label, type: s.type, card: s.card, cards: s.cards, n: s.n, win, winSE, margin, marginSE };
    });
    rows.sort((a, b) => (b.win - a.win) || (b.margin - a.margin));
    return { kind: this.root.kind, coins: this.root.coins, buys: this.root.buys, rollouts: this.i, rows };
  }
}

// Probability each card shows up in your next 5-card hand (after this turn's cleanup).
export function nextHandOdds(snap, samples = 3000) {
  const rng = mulberry32(99);
  const tally = {};
  for (let s = 0; s < samples; s++) {
    const pl = determinize(snap, rng)[snap.me];
    let deck = pl.deck;
    const discard = [...pl.discard, ...pl.hand, ...pl.play, ...pl.aside];
    const seen = new Set();
    for (let i = 0; i < 5; i++) {
      if (!deck.length) { if (!discard.length) break; deck = shuffle(discard.splice(0), rng); }
      seen.add(deck.pop());
    }
    for (const c of seen) tally[c] = (tally[c] || 0) + 1;
  }
  return Object.entries(tally).map(([c, n]) => ({ card: c, p: n / samples })).sort((a, b) => b.p - a.p);
}

// Unique ways to pick n cards from a hand (as sorted name lists).
export function discardSets(hand, n) {
  const out = new Map();
  const rec = (start, pick) => {
    if (pick.length === n) { const k = pick.map(i => hand[i]).sort(); out.set(k.join('|'), k); return; }
    for (let i = start; i < hand.length; i++) rec(i + 1, [...pick, i]);
  };
  rec(0, []);
  return [...out.values()];
}

function discardRollout(snap, cards, seed) {
  const g = makeGame(snap, seed);
  const me = snap.me;
  const pl = g.players[me];
  for (const c of cards) {
    const i = pl.hand.indexOf(c);
    if (i >= 0) { pl.hand.splice(i, 1); pl.discard.push(c); }
  }
  if (g.current === me) g.finishTurn(); // Poacher: finish my own turn
  g.runToEnd();
  return g.result(me);
}

// Searched discard (Militia, Poacher): each way to discard n cards from my hand, scored by rollouts.
export class DiscardAnalyzer {
  constructor(snap, n, seed = 12345) {
    this.snap = snap;
    const hand = snap.players[snap.me].hand.known;
    this.stats = discardSets(hand, Math.min(n, hand.length))
      .map(cards => ({ type: 'discard', cards, label: 'Discard ' + (cards.join(' + ') || 'nothing'), n: 0, w: 0, w2: 0, m: 0, m2: 0 }));
    this.i = 0;
    this.seed = seed;
  }
  step(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const seed = (this.seed + this.i * 7919) >>> 0;
      for (const s of this.stats) {
        const r = discardRollout(this.snap, s.cards, seed);
        s.n++; s.w += r.win; s.w2 += r.win * r.win; s.m += r.margin; s.m2 += r.margin * r.margin;
      }
      this.i++;
    }
    return this.summary();
  }
  summary() {
    return { ...Analyzer.prototype.summary.call({ stats: this.stats, i: this.i, root: { kind: 'discard' } }) };
  }
}
