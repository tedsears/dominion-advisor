// Heuristic play policy for rollouts, and an opponent policy that copies observed buys.

import { CARDS, isAction, isTreasure, isVictory, isTerminal, cost } from './cards.js';

// Rough strength of kingdom cards for a generic "engine-lite / big money" bot.
const KINGDOM_VALUE = {
  Witch: 10, Laboratory: 8, Smithy: 7, Market: 6, 'Council Room': 6, Library: 6, Sentry: 5.5,
  Militia: 6.5, Artisan: 6, Festival: 5, Moneylender: 3.5, Bandit: 4.5, Poacher: 3.5,
  Chapel: 0, Village: 3.5, Merchant: 3.5, Vassal: 3.5, Bureaucrat: 3, 'Throne Room': 3,
  Harbinger: 3, Mine: 2.5, Remodel: 2.5, Workshop: 2, Cellar: 2, Moat: 2.5, Gardens: 0,
};

const TERMINAL_DRAW = new Set(['Smithy', 'Witch', 'Library', 'Council Room', 'Moat']);

function keepValue(c) {
  if (c === 'Curse') return -3;
  if (isVictory(c) && !isAction(c)) return -2;
  if (isTreasure(c)) return CARDS[c].coin;
  return 1.5 + (KINGDOM_VALUE[c] || 2) / 4;
}

export class HeuristicPolicy {
  constructor(opts = {}) {
    this.rng = opts.rng || Math.random;
    this.noise = opts.noise ?? 0.05;
  }

  revealMoat() { return true; }

  // ---------- action phase ----------
  chooseAction(g, p, playable) {
    if (playable.includes('Workshop') && this.gardensRush(g, p)) return 'Workshop';
    const hand = g.players[p].hand;
    const terminals = hand.filter(isTerminal);
    const nonTerm = playable.filter(c => !isTerminal(c));
    // Villages first when terminals wait.
    if (terminals.length && g.actions <= terminals.length) {
      for (const v of ['Festival', 'Village']) if (playable.includes(v)) return v;
    }
    const cantripOrder = ['Laboratory', 'Market', 'Sentry', 'Poacher', 'Merchant', 'Harbinger', 'Village', 'Festival', 'Cellar'];
    for (const c of cantripOrder) {
      if (!nonTerm.includes(c)) continue;
      if (c === 'Cellar' && !hand.some(x => isVictory(x) || x === 'Curse')) continue;
      return c;
    }
    if (playable.includes('Throne Room') && hand.some(c => isAction(c) && c !== 'Throne Room')) return 'Throne Room';
    // Choose best terminal.
    const score = c => {
      switch (c) {
        case 'Witch': return 10;
        case 'Library': return hand.length <= 5 ? 8 : 4;
        case 'Council Room': return 8.5;
        case 'Smithy': return 8;
        case 'Militia': return 7;
        case 'Moneylender': return hand.includes('Copper') ? 6.5 : 0.5;
        case 'Bandit': return 6;
        case 'Artisan': return 6;
        case 'Mine': return hand.some(x => x === 'Silver' || x === 'Copper') ? 5 : 0.3;
        case 'Remodel': return 4;
        case 'Bureaucrat': return 4.5;
        case 'Vassal': return 4;
        case 'Workshop': return 3;
        case 'Chapel': return this.chapelTrash(g, p).length ? 5 : 0.2;
        case 'Moat': return 3;
        case 'Throne Room': return 0.1;
        default: return 1;
      }
    };
    let best = null, bs = -1;
    for (const c of playable) { const s = score(c); if (s > bs) { bs = s; best = c; } }
    return best;
  }

  throneTarget(g, p) {
    const acts = g.players[p].hand.filter(c => isAction(c) && c !== 'Throne Room');
    if (!acts.length) {
      return g.players[p].hand.includes('Throne Room') ? 'Throne Room' : null;
    }
    const order = ['Witch', 'Laboratory', 'Smithy', 'Market', 'Festival', 'Council Room', 'Militia', 'Village', 'Sentry', 'Moneylender', 'Bandit', 'Artisan', 'Mine', 'Poacher', 'Merchant', 'Library'];
    for (const c of order) if (acts.includes(c)) return c;
    return acts[0];
  }

  // ---------- buy phase ----------
  chooseBuy(g, p) {
    return this.bestGain(g, p, g.coins, 'buy');
  }

  // Workshop/Gardens rush: when both are on the board, commit from the opening (or once the
  // deck already has 2+ Workshops). It won 67-70% vs money in tools/arena.mjs.
  gardensRush(g, p) {
    if (!g.pilesInGame.includes('Workshop') || !g.pilesInGame.includes('Gardens')) return false;
    const ws = g.owned(p).filter(c => c === 'Workshop').length;
    return g.turnCounts[p] <= 2 || ws >= 2;
  }

  rushGain(g, p, maxCost, filter) {
    const s = g.supply;
    const ws = g.owned(p).filter(c => c === 'Workshop').length;
    const ok = c => s[c] > 0 && cost(c) <= maxCost && (!filter || filter(c));
    const list = [['Workshop', ws < 8 && s.Gardens > 4], ['Gardens', true], ['Estate', s.Gardens === 0 || ws >= 8],
      ['Workshop', true], ['Estate', true], ['Copper', true]];
    for (const [c, cond] of list) if (cond && ok(c)) return c;
    return null;
  }

  // Pick a card to gain with at most maxCost. purpose: buy | hand | discard
  bestGain(g, p, maxCost, purpose, filter) {
    if (this.gardensRush(g, p)) {
      const c = this.rushGain(g, p, maxCost, filter);
      if (c) return c;
    }
    const s = g.supply;
    const can = c => s[c] > 0 && cost(c) <= maxCost && (!filter || filter(c));
    const prov = s.Province;
    const owned = g.owned(p);
    const count = c => owned.reduce((n, x) => n + (x === c), 0);
    const n = owned.length;
    const golds = count('Gold');
    const treasureMoney = owned.reduce((m, c) => m + (isTreasure(c) ? CARDS[c].coin : 0), 0);

    // Don't end the game on the last Province while it still loses. (A penultimate-Province
    // rule was tried too: it cost 2-8% in tools/arena.mjs self-play, so it's left out.)
    let provOk = true;
    if (prov === 1 && g.vp) {
      const mine = g.vp(p);
      let opp = -Infinity;
      for (let i = 0; i < g.players.length; i++) if (i !== p) opp = Math.max(opp, g.vp(i));
      if (mine + 6 < opp) provOk = false;
    }
    if (provOk && can('Province') && (golds > 0 || prov <= 6 || treasureMoney >= 16)) return 'Province';
    if (can('Duchy') && prov <= 4) return 'Duchy';
    if (can('Estate') && prov <= 2) return 'Estate';
    if (can('Gold') && maxCost >= 6) {
      // Artisan/Festival-type 6+ cards rarely beat Gold for this bot.
      return 'Gold';
    }
    if (can('Duchy') && prov <= 5) return 'Duchy';

    // Kingdom choice.
    const terminals = owned.filter(isTerminal).length;
    const villages = owned.filter(c => c === 'Village' || c === 'Festival').length;
    let best = null, bestScore = 0;
    for (const c of g.pilesInGame) {
      if (!isAction(c) || !can(c)) continue;
      let v = KINGDOM_VALUE[c] ?? 2;
      // This rule can't play a Chapel deck well: opening Chapel lost 9% in tools/arena.mjs.
      if (c === 'Chapel') v = -1;
      if (isTerminal(c)) {
        const allowed = Math.max(1, Math.floor(n / 12)) + villages;
        if (terminals >= allowed) v -= 6;
        if (TERMINAL_DRAW.has(c) && owned.some(x => TERMINAL_DRAW.has(x)) && villages === 0) v -= 2;
      }
      if (c === 'Witch' && count('Witch') >= 2) v -= 6;
      if ((c === 'Village' || c === 'Festival') && terminals <= villages) v -= 3;
      if (c === 'Village' && terminals > villages + 1) v += 3;
      if (c === 'Moneylender' && (count('Moneylender') > 0 || count('Copper') < 4)) v -= 5;
      if (c === 'Moat' && !g.pilesInGame.some(k => CARDS[k].types.includes('Attack'))) v -= 2;
      v += cost(c) * 0.3 + (this.rng() - 0.5) * this.noise * 10;
      if (v > bestScore) { bestScore = v; best = c; }
    }
    // Silver is the bar a kingdom card must clear.
    if (best && bestScore >= 5.5) return best;
    if (can('Silver')) return 'Silver';
    if (best && bestScore > 2.5) return best;
    return null;
  }

  gainChoice(g, p, maxCost, purpose, filter) {
    const c = this.bestGain(g, p, maxCost, purpose, filter);
    if (c) return c;
    if (filter) {
      // e.g. Mine must gain a treasure.
      for (const t of ['Gold', 'Silver', 'Copper']) if (g.supply[t] > 0 && cost(t) <= maxCost && filter(t)) return t;
    }
    return null;
  }

  // ---------- card sub-decisions ----------
  cellarDiscards(g, p) {
    const hand = g.players[p].hand;
    const out = hand.filter(c => c === 'Curse' || (isVictory(c) && !isAction(c)));
    const deadActions = hand.filter(isTerminal);
    // Extra terminals with no actions left are dead.
    if (g.actions <= 0 && deadActions.length > 1) out.push(...deadActions.slice(1));
    return out;
  }

  chapelTrash(g, p) {
    const hand = g.players[p].hand;
    const owned = g.owned(p);
    let money = owned.reduce((m, c) => m + (isTreasure(c) ? CARDS[c].coin : 0), 0);
    const out = [];
    for (const c of hand) if (c === 'Curse') out.push(c);
    if (g.supply.Province > 4) for (const c of hand) if (c === 'Estate' && out.length < 4) out.push(c);
    for (const c of hand) {
      if (c === 'Copper' && out.length < 4 && money - 1 >= 6) { out.push(c); money--; }
    }
    return out;
  }

  harbingerPick(g, p) {
    const d = g.players[p].discard;
    let best = null, bv = 1.9; // Silver or better (arena: +2% over Gold-only)
    for (const c of d) { const v = keepValue(c); if (v > bv) { bv = v; best = c; } }
    return best;
  }

  librarySkip(g, p, c) { return g.actions <= 0; }

  discardDown(g, p, n) {
    // Next turn has one Action (plus villages in hand), so extra terminals are dead: drop them
    // before money. e.g. Copper x3 + Militia x2 -> discard Militia + Copper, keep $4.
    const hand = g.players[p].hand.slice();
    const villages = hand.filter(c => c === 'Village' || c === 'Festival').length;
    const terms = hand.filter(isTerminal).sort((a, b) => keepValue(b) - keepValue(a));
    const dead = terms.slice(1 + villages);
    const val = new Map(hand.map(c => [c, keepValue(c)]));
    const order = hand.map((c, i) => ({ c, v: val.get(c) }));
    for (const d of dead) { const o = order.find(x => x.c === d && x.v === val.get(d)); if (o) o.v = -1; }
    order.sort((a, b) => a.v - b.v);
    return order.slice(0, n).map(x => x.c);
  }

  mineTrash(g, p) {
    const h = g.players[p].hand;
    if (h.includes('Silver') && g.supply.Gold > 0) return 'Silver';
    if (h.includes('Copper') && g.supply.Silver > 0) return 'Copper';
    if (h.includes('Gold')) return null;
    return null;
  }

  moneylenderTrash() { return true; }

  remodelTrash(g, p) {
    const h = g.players[p].hand;
    if (h.includes('Gold') && g.supply.Province > 0 && g.supply.Province <= 6) return 'Gold';
    if (h.includes('Curse')) return 'Curse';
    if (h.includes('Estate')) return 'Estate';
    if (h.includes('Province') && g.supply.Province <= 2) return 'Province';
    const sorted = h.slice().sort((a, b) => keepValue(a) - keepValue(b));
    return sorted[0];
  }

  artisanTopdeck(g, p) {
    const h = g.players[p].hand;
    if (g.actions <= 0) {
      const a = h.find(isAction);
      if (a) return a;
    }
    const nonV = h.filter(c => !isVictory(c) && c !== 'Curse');
    if (nonV.includes('Copper')) return 'Copper';
    const pool = nonV.length ? nonV : h;
    return pool.slice().sort((a, b) => keepValue(a) - keepValue(b))[0];
  }

  sentryDecide(g, p, revealed) {
    const owned = g.owned(p);
    const money = owned.reduce((m, c) => m + (isTreasure(c) ? CARDS[c].coin : 0), 0);
    const r = { trash: [], discard: [], keep: [] };
    let m = money;
    for (const c of revealed) {
      if (c === 'Curse' || (c === 'Estate' && g.supply.Province > 3)) r.trash.push(c);
      else if (c === 'Copper' && m > 7) { r.trash.push(c); m--; }
      else if (isVictory(c) && !isAction(c)) r.discard.push(c);
      else r.keep.push(c);
    }
    r.keep.sort((a, b) => keepValue(a) - keepValue(b)); // best ends on top
    return r;
  }

  vassalPlay() { return true; }
}

// Opponent policy: action play uses the heuristic; buys copy what this player was
// observed buying at a similar coin total and game stage.
export class ObservedBuyPolicy extends HeuristicPolicy {
  // observations: [{coins, buys, bought:[...], provinces}]
  constructor(observations, opts = {}) {
    super(opts);
    this.obs = observations || [];
    this.planTurn = -1;
    this.plan = null;
  }

  chooseBuy(g, p) {
    if (this.planTurn !== g.turnId) {
      this.planTurn = g.turnId;
      this.plan = this.makePlan(g, p);
    }
    if (this.plan) {
      while (this.plan.length) {
        const c = this.plan.shift();
        if (g.supply[c] > 0 && cost(c) <= g.coins) return c;
      }
      return null;
    }
    return super.chooseBuy(g, p);
  }

  makePlan(g, p) {
    if (!this.obs.length) return null;
    const coins = g.coins, buys = g.buys, prov = g.supply.Province;
    let total = 0, near = 0;
    const weights = this.obs.map(o => {
      const spent = o.bought.reduce((s, c) => s + cost(c), 0);
      if (o.bought.length > buys || spent > coins) return 0;
      const dc = Math.abs(o.coins - coins);
      const ds = Math.abs((o.provinces ?? prov) - prov);
      if (dc <= 1) near++;
      const w = Math.exp(-1.5 * dc) * Math.exp(-0.35 * ds);
      total += w;
      return w;
    });
    if (total <= 0) return null;
    // Trust observations more as matching data accumulates.
    const pEmp = near / (near + 1.5);
    if (this.rng() > pEmp) return null;
    let r = this.rng() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) return this.obs[i].bought.slice();
    }
    return this.obs[this.obs.length - 1].bought.slice();
  }
}
