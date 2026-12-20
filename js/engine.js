// Fast Dominion Base-set game engine used for Monte Carlo rollouts.
// Zones are arrays of card names. deck: last element is the top card.

import { CARDS, isAction, isTreasure, isVictory, cost } from './cards.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

function removeOne(arr, card) {
  const i = arr.lastIndexOf(card);
  if (i < 0) return false;
  arr.splice(i, 1);
  return true;
}

export class Game {
  // players: [{name, deck, hand, discard, play, aside}], policies: one per player
  constructor({ players, supply, rng, policies, current = 0, turnCounts }) {
    this.players = players;
    this.supply = supply;
    this.rng = rng;
    this.policies = policies;
    this.current = current;
    this.turnCounts = turnCounts || players.map(() => 0);
    this.trash = [];
    this.resetTurnState();
    this.pilesInGame = Object.keys(supply);
    this.turnId = 0;
  }

  resetTurnState() {
    this.actions = 1; this.buys = 1; this.coins = 0;
    this.phase = 'action';
    this.merchants = 0; this.silverPlayed = false;
  }

  policy(p) { return this.policies[p]; }

  owned(p) {
    const pl = this.players[p];
    return pl.deck.concat(pl.hand, pl.discard, pl.play, pl.aside);
  }

  countOwned(p, pred) {
    const pl = this.players[p];
    let n = 0;
    for (const z of [pl.deck, pl.hand, pl.discard, pl.play, pl.aside]) for (const c of z) if (pred(c)) n++;
    return n;
  }

  emptyPiles() {
    let n = 0;
    for (const k of this.pilesInGame) if (this.supply[k] <= 0) n++;
    return n;
  }

  isOver() { return this.supply.Province <= 0 || this.emptyPiles() >= 3; }

  // ---- primitive moves ----
  drawOne(p) {
    const pl = this.players[p];
    if (pl.deck.length === 0) {
      if (pl.discard.length === 0) return null;
      pl.deck = shuffle(pl.discard, this.rng);
      pl.discard = [];
    }
    return pl.deck.pop();
  }

  draw(p, n) {
    const pl = this.players[p];
    for (let i = 0; i < n; i++) {
      const c = this.drawOne(p);
      if (c === null) break;
      pl.hand.push(c);
    }
  }

  gain(p, card, dest = 'discard') {
    if (!(this.supply[card] > 0)) return false;
    this.supply[card]--;
    const pl = this.players[p];
    if (dest === 'deck') pl.deck.push(card);
    else if (dest === 'hand') pl.hand.push(card);
    else pl.discard.push(card);
    return true;
  }

  trashFromHand(p, card) {
    if (removeOne(this.players[p].hand, card)) { this.trash.push(card); return true; }
    return false;
  }

  discardFromHand(p, card) {
    const pl = this.players[p];
    if (removeOne(pl.hand, card)) { pl.discard.push(card); return true; }
    return false;
  }

  others(p) {
    const res = [];
    for (let i = 1; i < this.players.length; i++) res.push((p + i) % this.players.length);
    return res;
  }

  // Attacked players who do not block with Moat.
  victims(p) {
    return this.others(p).filter(o => !(this.players[o].hand.includes('Moat') && this.policy(o).revealMoat(this, o)));
  }

  // ---- playing cards ----
  playActionFromHand(card) {
    const p = this.current;
    const pl = this.players[p];
    if (!removeOne(pl.hand, card)) throw new Error('not in hand: ' + card);
    this.actions--;
    pl.play.push(card);
    this.resolve(card);
  }

  resolve(card) {
    const p = this.current;
    const pl = this.players[p];
    const pol = this.policy(p);
    const d = CARDS[card];
    if (d.cards) this.draw(p, d.cards);
    if (d.actions) this.actions += d.actions;
    if (d.buys) this.buys += d.buys;
    if (d.coins) this.coins += d.coins;

    switch (card) {
      case 'Artisan': {
        const g = pol.gainChoice(this, p, 5, 'hand');
        if (g) this.gain(p, g, 'hand');
        if (pl.hand.length) {
          const t = pol.artisanTopdeck(this, p);
          if (removeOne(pl.hand, t)) pl.deck.push(t);
        }
        break;
      }
      case 'Bandit': {
        this.gain(p, 'Gold');
        for (const o of this.victims(p)) {
          const revealed = [];
          for (let i = 0; i < 2; i++) { const c = this.drawOne(o); if (c !== null) revealed.push(c); }
          const cands = revealed.filter(c => isTreasure(c) && c !== 'Copper');
          let trashed = null;
          if (cands.length) {
            trashed = cands.includes('Silver') ? 'Silver' : cands[0];
            this.trash.push(trashed);
          }
          let skip = trashed;
          for (const c of revealed) {
            if (c === skip) { skip = null; continue; }
            this.players[o].discard.push(c);
          }
        }
        break;
      }
      case 'Bureaucrat': {
        this.gain(p, 'Silver', 'deck');
        for (const o of this.victims(p)) {
          const h = this.players[o].hand;
          const v = ['Estate', 'Gardens', 'Duchy', 'Province'].find(c => h.includes(c));
          if (v) { removeOne(h, v); this.players[o].deck.push(v); }
        }
        break;
      }
      case 'Cellar': {
        const ds = pol.cellarDiscards(this, p);
        let n = 0;
        for (const c of ds) if (this.discardFromHand(p, c)) n++;
        this.draw(p, n);
        break;
      }
      case 'Chapel': {
        const ts = pol.chapelTrash(this, p).slice(0, 4);
        for (const c of ts) this.trashFromHand(p, c);
        break;
      }
      case 'Council Room':
        for (const o of this.others(p)) this.draw(o, 1);
        break;
      case 'Harbinger': {
        const c = pol.harbingerPick(this, p);
        if (c && removeOne(pl.discard, c)) pl.deck.push(c);
        break;
      }
      case 'Library': {
        while (pl.hand.length < 7) {
          const c = this.drawOne(p);
          if (c === null) break;
          if (isAction(c) && pol.librarySkip(this, p, c)) pl.aside.push(c);
          else pl.hand.push(c);
        }
        while (pl.aside.length) pl.discard.push(pl.aside.pop());
        break;
      }
      case 'Merchant':
        this.merchants++;
        break;
      case 'Militia':
        for (const o of this.victims(p)) {
          const h = this.players[o].hand;
          if (h.length > 3) {
            const ds = this.policy(o).discardDown(this, o, h.length - 3);
            for (const c of ds) this.discardFromHand(o, c);
          }
        }
        break;
      case 'Mine': {
        const t = pol.mineTrash(this, p);
        if (t && this.trashFromHand(p, t)) {
          const g = pol.gainChoice(this, p, cost(t) + 3, 'hand', isTreasure);
          if (g) this.gain(p, g, 'hand');
        }
        break;
      }
      case 'Moneylender':
        if (pl.hand.includes('Copper') && pol.moneylenderTrash(this, p)) {
          this.trashFromHand(p, 'Copper');
          this.coins += 3;
        }
        break;
      case 'Poacher': {
        const n = Math.min(this.emptyPiles(), pl.hand.length);
        if (n > 0) for (const c of pol.discardDown(this, p, n)) this.discardFromHand(p, c);
        break;
      }
      case 'Remodel': {
        if (!pl.hand.length) break;
        const t = pol.remodelTrash(this, p);
        if (this.trashFromHand(p, t)) {
          const g = pol.gainChoice(this, p, cost(t) + 2, 'discard');
          if (g) this.gain(p, g);
        }
        break;
      }
      case 'Sentry': {
        const revealed = [];
        for (let i = 0; i < 2; i++) { const c = this.drawOne(p); if (c !== null) revealed.push(c); }
        const r = pol.sentryDecide(this, p, revealed);
        for (const c of r.trash) this.trash.push(c);
        for (const c of r.discard) pl.discard.push(c);
        for (const c of r.keep) pl.deck.push(c); // last pushed ends on top
        break;
      }
      case 'Throne Room': {
        const target = pol.throneTarget(this, p);
        if (target && removeOne(pl.hand, target)) {
          pl.play.push(target);
          this.resolve(target);
          this.resolve(target);
        }
        break;
      }
      case 'Vassal': {
        const c = this.drawOne(p);
        if (c !== null) {
          if (isAction(c) && pol.vassalPlay(this, p, c)) { pl.play.push(c); this.resolve(c); }
          else pl.discard.push(c);
        }
        break;
      }
      case 'Witch':
        for (const o of this.victims(p)) this.gain(o, 'Curse');
        break;
      case 'Workshop': {
        const g = pol.gainChoice(this, p, 4, 'discard');
        if (g) this.gain(p, g);
        break;
      }
      default: break;
    }
  }

  playTreasures() {
    const p = this.current;
    const pl = this.players[p];
    const keep = [];
    for (const c of pl.hand) {
      if (!isTreasure(c)) { keep.push(c); continue; }
      pl.play.push(c);
      this.coins += CARDS[c].coin;
      if (c === 'Silver' && !this.silverPlayed) { this.silverPlayed = true; this.coins += this.merchants; }
    }
    pl.hand = keep;
  }

  buyCard(card) {
    this.coins -= cost(card);
    this.buys--;
    this.gain(this.current, card);
  }

  // ---- turn flow ----
  actionPhase() {
    const p = this.current;
    const pol = this.policy(p);
    let guard = 0;
    while (this.actions > 0 && guard++ < 100) {
      const playable = this.players[p].hand.filter(isAction);
      if (!playable.length) break;
      const c = pol.chooseAction(this, p, playable);
      if (!c) break;
      this.playActionFromHand(c);
    }
    this.phase = 'buy';
  }

  buyPhase() {
    const p = this.current;
    this.phase = 'buy';
    this.playTreasures();
    const pol = this.policy(p);
    let guard = 0;
    while (this.buys > 0 && guard++ < 10) {
      const c = pol.chooseBuy(this, p);
      if (!c || cost(c) > this.coins || !(this.supply[c] > 0)) break;
      this.buyCard(c);
    }
  }

  cleanup() {
    const p = this.current;
    const pl = this.players[p];
    for (const z of [pl.hand, pl.play, pl.aside]) while (z.length) pl.discard.push(z.pop());
    this.draw(p, 5);
    this.turnCounts[p]++;
    this.current = (p + 1) % this.players.length;
    this.turnId++;
    this.resetTurnState();
  }

  // Finish the current turn from whatever phase it is in.
  finishTurn() {
    if (this.phase === 'action') this.actionPhase();
    this.buyPhase();
    this.cleanup();
  }

  runToEnd(maxTurns = 120) {
    let t = 0;
    while (!this.isOver() && t++ < maxTurns) this.finishTurn();
  }

  vp(p) {
    const all = this.owned(p);
    let v = 0;
    const gardens = all.filter(c => c === 'Gardens').length;
    for (const c of all) if (CARDS[c].vp) v += CARDS[c].vp;
    v += gardens * Math.floor(all.length / 10);
    return v;
  }

  // Result from player p's perspective: win share and VP margin vs best opponent.
  result(p) {
    const scores = this.players.map((_, i) => this.vp(i));
    // Tie-break: fewer turns wins.
    const key = i => scores[i] * 1000 - this.turnCounts[i];
    let best = -Infinity;
    for (let i = 0; i < scores.length; i++) best = Math.max(best, key(i));
    const winners = scores.map((_, i) => i).filter(i => key(i) === best);
    const win = winners.includes(p) ? 1 / winners.length : 0;
    let oppBest = -Infinity;
    for (let i = 0; i < scores.length; i++) if (i !== p) oppBest = Math.max(oppBest, scores[i]);
    return { win, margin: scores[p] - oppBest, scores };
  }
}

export { removeOne, isVictory };
