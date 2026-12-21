// Arena bot: same rule as js/policy.js, but discards to Militia/Poacher by rollouts.
// It clones the live game and reshuffles both draw piles (it does see the attacker's hand: a small cheat).
import { HeuristicPolicy as Base } from '../../js/policy.js';
import { Game, mulberry32, shuffle } from '../../js/engine.js';
import { discardSets } from '../../js/search.js';

const ROLLOUTS = +(globalThis.SD_ROLLOUTS || 60);

function clone(g, rng) {
  const players = g.players.map(p => ({ deck: shuffle(p.deck.slice(), rng), hand: p.hand.slice(), discard: p.discard.slice(), play: p.play.slice(), aside: p.aside.slice() }));
  const c = new Game({ players, supply: { ...g.supply }, rng, policies: g.players.map(() => new Base({ rng })), current: g.current, turnCounts: g.turnCounts.slice() });
  c.pilesInGame = g.pilesInGame; c.trash = g.trash.slice();
  c.actions = g.actions; c.buys = g.buys; c.coins = g.coins; c.phase = g.phase; c.merchants = g.merchants; c.silverPlayed = g.silverPlayed;
  return c;
}

export class HeuristicPolicy extends Base {
  discardDown(g, p, n) {
    const hand = g.players[p].hand;
    const sets = discardSets(hand, n);
    if (sets.length <= 1) return super.discardDown(g, p, n);
    const score = sets.map(() => 0);
    for (let r = 0; r < ROLLOUTS; r++) {
      const seed = (this.rng() * 2 ** 32) >>> 0;
      sets.forEach((cards, k) => {
        const c = clone(g, mulberry32(seed));
        const pl = c.players[p];
        for (const x of cards) { const i = pl.hand.indexOf(x); pl.hand.splice(i, 1); pl.discard.push(x); }
        if (c.current === p) c.finishTurn();
        else { c.buyPhase(); c.cleanup(); } // attacker finishes its turn (Militia resolved)
        c.runToEnd();
        score[k] += c.result(p).win;
      });
    }
    let best = 0;
    for (let k = 1; k < sets.length; k++) if (score[k] > score[best]) best = k;
    return sets[best];
  }
}
