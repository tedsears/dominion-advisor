// Parser for dominion.games game logs (copied text).
// Tracks every player's zones (draw pile, hand, discard, play), owned cards, supply,
// the current turn's counters, and each player's buys with the coins they had.

import { CARDS, NAME_LOOKUP, BASE_SUPPLY, KINGDOM_CARDS, isAction, isTreasure, cost, initialSupply } from './cards.js';

// ---------- zones with hidden cards ----------
function zone() { return { known: [], unknown: 0 }; }
function zremove(z, card) {
  const i = z.known.lastIndexOf(card);
  if (i >= 0) { z.known.splice(i, 1); return true; }
  if (z.unknown > 0) { z.unknown--; return true; }
  return false;
}
function zsize(z) { return z.known.length + z.unknown; }

function newPlayer(name) {
  return {
    name, aliases: new Set([name]),
    deck: zone(), deckTop: [], hand: zone(), discard: zone(), play: zone(), aside: zone(),
    owned: {}, turns: 0, observations: [], hiddenDraws: 0, visibleDraws: 0,
  };
}

function addOwned(pl, c, n = 1) { pl.owned[c] = (pl.owned[c] || 0) + n; if (pl.owned[c] <= 0) delete pl.owned[c]; }

// ---------- card list parsing ----------
export function parseCardList(text) {
  text = text.trim().replace(/\.$/, '');
  if (!text || /^nothing$/i.test(text)) return { cards: [], hidden: 0 };
  const parts = text.split(/,\s*(?:and\s+)?|\s+and\s+/);
  const cards = [];
  let hidden = 0;
  for (let part of parts) {
    part = part.trim();
    if (!part) continue;
    const m = part.match(/^(a|an|the|\d+)\s+(.+)$/i);
    let n = 1, name = part;
    if (m) { n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : 1; name = m[2]; }
    name = name.replace(/\s*\(.*\)$/, '').trim();
    if (/^cards?$/i.test(name)) { hidden += n; continue; }
    const c = NAME_LOOKUP.get(name.toLowerCase());
    if (!c) return null; // not a card list
    for (let i = 0; i < n; i++) cards.push(c);
  }
  return { cards, hidden };
}

// Tick every kingdom card named anywhere in pasted text (any separators, plurals ok).
export function kingdomFromText(text) {
  const t = ' ' + text.toLowerCase().replace(/[^a-z]+/g, ' ') + ' ';
  return KINGDOM_CARDS.filter(c => {
    const n = c.toLowerCase();
    return [n, n + 's', n.replace(/y$/, 'ies')].some(f => t.includes(' ' + f + ' '));
  });
}
// ---------- line classification ----------
const TURN_RE = /^Turn\s+(\d+)\s*[-–—:]\s*(.+?)\s*$/i;

function cleanLine(raw) {
  return raw.replace(/\u00a0/g, ' ').replace(/^[\s\-•>*]+/, '').replace(/\s+/g, ' ').trim();
}

function matchActor(line, names) {
  for (const n of names) {
    if (line.startsWith(n + ' ')) return { actor: n, rest: line.slice(n.length + 1) };
  }
  return null;
}

// Turn the raw log into structured events.
function tokenize(text) {
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);
  // Player names from "X starts with ..." lines and turn headers.
  const names = new Set();
  for (const l of lines) {
    const m = l.match(/^(.+?) starts with /);
    if (m) names.add(m[1]);
  }
  const turnNames = [];
  for (const l of lines) { const m = l.match(TURN_RE); if (m) turnNames.push(m[2]); }
  for (const t of turnNames) if (!names.size) names.add(t);
  const sorted = () => [...names].sort((a, b) => b.length - a.length);

  const events = [];
  for (const line of lines) {
    const tm = line.match(TURN_RE);
    if (tm) {
      let full = tm[2].replace(/\s*\[.*\]$/, '');
      let actor = [...names].find(n => n === full) || sorted().find(n => full.startsWith(n));
      if (!actor) { names.add(full); actor = full; }
      events.push({ type: 'turn', actor, number: parseInt(tm[1], 10), full, line });
      continue;
    }
    const am = matchActor(line, sorted());
    if (!am) { events.push({ type: 'other', line }); continue; }
    const { actor, rest } = am;
    const ev = parseAction(rest);
    if (ev) { ev.actor = actor; ev.line = line; events.push(ev); }
    else events.push({ type: 'other', actor, line });
  }
  return { events, names: [...names] };
}

function parseAction(rest) {
  let r = rest.replace(/\s*\(\+?\$\d+\)\.?$/, '').replace(/\.$/, '').trim();
  let m;
  const list = s => parseCardList(s);
  if ((m = r.match(/^starts with (.+)$/))) { const l = list(m[1]); return l && { type: 'start', ...l }; }
  if (/^(re)?shuffles\b/.test(r)) return { type: 'shuffle' };
  if ((m = r.match(/^draws (.+)$/))) { const l = list(m[1]); return l && { type: 'draw', ...l }; }
  if ((m = r.match(/^plays (.+?)( again)?$/))) {
    const again = !!m[2];
    const l = list(m[1]); return l && { type: 'play', again, ...l };
  }
  if ((m = r.match(/^buys and gains (.+)$/))) { const l = list(m[1]); return l && { type: 'buygain', ...l }; }
  if ((m = r.match(/^buys (.+)$/))) { const l = list(m[1]); return l && { type: 'buy', ...l }; }
  if ((m = r.match(/^gains (.+?)(?: (onto|on top of|into|to) (?:their|his|her) (deck|hand))?$/))) {
    const l = list(m[1]); return l && { type: 'gain', dest: m[3] || null, ...l };
  }
  if ((m = r.match(/^trashes (.+)$/))) { const l = list(m[1]); return l && { type: 'trash', ...l }; }
  if ((m = r.match(/^discards (.+)$/))) { const l = list(m[1]); return l && { type: 'discard', ...l }; }
  if ((m = r.match(/^(?:topdecks|puts) (.+?)(?: (?:back )?(?:onto|on top of|on) (?:their|his|her) deck)$/))) {
    const l = list(m[1]); return l && { type: 'topdeck', ...l };
  }
  if ((m = r.match(/^topdecks (.+)$/))) { const l = list(m[1]); return l && { type: 'topdeck', ...l }; }
  if ((m = r.match(/^puts (.+?) into (?:their|his|her) hand$/))) { const l = list(m[1]); return l && { type: 'tohand', ...l }; }
  if ((m = r.match(/^sets aside (.+?)(?: .*)?$/))) { const l = list(m[1]); return l && { type: 'aside', ...l }; }
  if ((m = r.match(/^(?:reveals|looks at) (.+)$/))) { const l = list(m[1]); return { type: 'reveal', ...(l || { cards: [], hidden: 0 }) }; }
  return null;
}

// Insert a synthetic cleanup event before each turn's end-of-turn draw.
function insertCleanups(events) {
  const out = [];
  // Segment by turn headers.
  const segs = [];
  let cur = { header: null, evs: [] };
  for (const e of events) {
    if (e.type === 'turn') { segs.push(cur); cur = { header: e, evs: [] }; }
    else cur.evs.push(e);
  }
  segs.push(cur);
  segs.forEach((seg, si) => {
    if (seg.header) out.push(seg.header);
    if (!seg.header) { out.push(...seg.evs); return; }
    const P = seg.header.actor;
    const isLast = si === segs.length - 1;
    // Walk backwards over the trailing draws/shuffles of P.
    let total = 0, start = -1;
    for (let i = seg.evs.length - 1; i >= 0; i--) {
      const e = seg.evs[i];
      if (e.type === 'other' && !e.actor) continue;
      if (e.actor !== P) break;
      if (e.type === 'shuffle') { start = i; continue; }
      if (e.type === 'draw') {
        total += e.cards.length + e.hidden;
        start = i;
        if (total >= 5) {
          // Include a shuffle right before the cleanup draw.
          let j = i - 1;
          while (j >= 0 && seg.evs[j].type === 'other' && !seg.evs[j].actor) j--;
          if (j >= 0 && seg.evs[j].actor === P && seg.evs[j].type === 'shuffle') start = j;
          break;
        }
        continue;
      }
      break;
    }
    let isCleanup = start >= 0 && total > 0;
    if (isCleanup && isLast) {
      // In the turn still being played, only treat it as cleanup if 5 cards were drawn
      // and the draw did not come from a Library play.
      let prev = null;
      for (let i = start - 1; i >= 0; i--) if (seg.evs[i].actor === P) { prev = seg.evs[i]; break; }
      const fromCard = prev && prev.type === 'play' && prev.cards.some(c => ['Library', 'Smithy', 'Council Room', 'Laboratory', 'Witch', 'Moat'].includes(c));
      isCleanup = total >= 5 && !(prev && prev.type === 'play' && prev.cards.includes('Library')) && !(fromCard && total < 5);
      // Also accept if the previous event was a buy or treasure play.
      if (!isCleanup && prev && (prev.type === 'buygain' || prev.type === 'buy' || (prev.type === 'play' && prev.cards.every(isTreasure)))) isCleanup = true;
    }
    if (isCleanup) {
      out.push(...seg.evs.slice(0, start), { type: 'cleanup', actor: P }, ...seg.evs.slice(start));
    } else out.push(...seg.evs);
  });
  return out;
}

// ---------- main ----------
export function parseLog(text, opts = {}) {
  const { events: raw, names } = tokenize(text);
  const events = insertCleanups(raw);
  const warnings = [];
  const players = new Map();
  const order = [];
  const getP = n => {
    if (!players.has(n)) { players.set(n, newPlayer(n)); }
    return players.get(n);
  };
  for (const n of names) getP(n);
  for (const e of raw) if (e.type === 'turn' && !order.includes(e.actor)) order.push(e.actor);
  for (const n of names) if (!order.includes(n)) order.push(n);

  const gainedTotal = {};
  const seenCards = new Set();
  let turnActor = null, turnNumber = 0;
  let T = null; // current turn counters
  const newT = () => ({ actions: 1, buys: 1, coins: 0, merchants: 0, silverPlayed: false, phase: 'action',
    resolving: null, throneFree: 0, bought: [], startProvinces: null });

  const supplyNow = () => {
    // Provinces left estimate for observations.
    const n = order.length || 2;
    const start = n <= 2 ? 8 : 12;
    return start - (gainedTotal.Province || 0);
  };

  const finishTurn = () => {
    if (turnActor && T) {
      const pl = getP(turnActor);
      pl.observations.push({ coins: T.coinsAtBuy ?? T.coins, buys: T.buysAtBuy ?? T.buys, bought: T.bought.slice(), provinces: T.startProvinces, turn: pl.turns });
    }
  };

  // Remove card from the first zone in the list that can hold it: a known copy there,
  // else a hidden card there (an opponent's hand is mostly hidden).
  const take = (pl, card, zonesOrder) => {
    for (const zn of zonesOrder) {
      if (zn === 'deck') {
        const i = pl.deckTop.lastIndexOf(card);
        if (i >= 0) { pl.deckTop.splice(i, 1); return 'deck'; }
      }
      const z = pl[zn];
      const i = z.known.lastIndexOf(card);
      if (i >= 0) { z.known.splice(i, 1); return zn; }
      if (z.unknown > 0) { z.unknown--; return zn; }
    }
    // Fallback: anywhere.
    for (const zn of ['hand', 'deck', 'discard', 'play', 'aside']) {
      if (zn === 'deck' && pl.deckTop.length) { const i = pl.deckTop.lastIndexOf(card); if (i >= 0) { pl.deckTop.splice(i, 1); return 'deck'; } }
      if (zremove(pl[zn], card)) { return zn; }
    }
    warnings.push(`${pl.name}: could not locate ${card}`);
    return null;
  };

  // A hidden card that turned out to be X means one copy of X believed known elsewhere
  // is really unaccounted for: turn surplus known copies back into hidden cards.
  const reconcile = (pl) => {
    const known = {};
    const count = arr => { for (const c of arr) known[c] = (known[c] || 0) + 1; };
    count(pl.deckTop);
    for (const zn of ['deck', 'hand', 'discard', 'play', 'aside']) count(pl[zn].known);
    for (const c of Object.keys(known)) {
      let extra = known[c] - (pl.owned[c] || 0);
      for (const zn of ['deck', 'discard']) {
        while (extra > 0) {
          const i = pl[zn].known.lastIndexOf(c);
          if (i < 0) break;
          pl[zn].known.splice(i, 1); pl[zn].unknown++; extra--;
        }
      }
      if (extra > 0 && pl.deckTop.includes(c)) {
        pl.deck.unknown += pl.deckTop.length; pl.deckTop = [];
      }
    }
  };

  const drawKnown = (pl, card) => {
    // Draw comes from the top first.
    if (pl.deckTop.length) {
      const top = pl.deckTop[pl.deckTop.length - 1];
      if (top === card) { pl.deckTop.pop(); pl.hand.known.push(card); return; }
      // Known top mismatched: dissolve the known order into the deck.
      pl.deck.known.push(...pl.deckTop); pl.deckTop = [];
    }
    if (!zremove(pl.deck, card)) {
      // Try elsewhere (tracking drift)
      if (!take(pl, card, ['discard', 'aside'])) {}
      else warnings.push(`${pl.name}: drew ${card} not in tracked draw pile`);
    }
    pl.hand.known.push(card);
  };

  const drawHidden = (pl, n) => {
    for (let i = 0; i < n; i++) {
      if (pl.deckTop.length) { pl.deckTop.pop(); }
      else if (pl.deck.unknown > 0) pl.deck.unknown--;
      else if (pl.deck.known.length) {
        // Which known card was drawn is hidden: blur the deck.
        pl.deck.unknown += pl.deck.known.length - 1; pl.deck.known = [];
      } else warnings.push(`${pl.name}: hidden draw from empty draw pile`);
      pl.hand.unknown++;
    }
  };

  const ctxCard = () => (T && T.resolving) || null;

  for (const e of events) {
    if (e.type === 'turn') {
      finishTurn();
      turnActor = e.actor; turnNumber = e.number;
      T = newT();
      T.startProvinces = supplyNow();
      getP(turnActor).turns++;
      continue;
    }
    if (e.type === 'other') continue;
    const pl = getP(e.actor);
    const mine = e.actor === turnActor;
    for (const c of e.cards || []) seenCards.add(c);

    switch (e.type) {
      case 'start':
        for (const c of e.cards) { pl.discard.known.push(c); addOwned(pl, c); }
        break;
      case 'shuffle':
        pl.deck.known.push(...pl.deckTop, ...pl.discard.known);
        pl.deck.unknown += pl.discard.unknown;
        pl.deckTop = []; pl.discard = zone();
        break;
      case 'draw':
        for (const c of e.cards) drawKnown(pl, c);
        if (e.hidden) { drawHidden(pl, e.hidden); pl.hiddenDraws += e.hidden; }
        pl.visibleDraws += e.cards.length;
        break;
      case 'cleanup':
        for (const zn of ['hand', 'play', 'aside']) {
          pl.discard.known.push(...pl[zn].known); pl.discard.unknown += pl[zn].unknown; pl[zn] = zone();
        }
        if (T && mine) { T.phase = 'cleanup'; }
        break;
      case 'play': {
        for (const c of e.cards) {
          if (!e.again) {
            const from = take(pl, c, ctxCard() === 'Vassal' && isAction(c) ? ['discard', 'deck', 'hand'] : ['hand', 'discard', 'deck']);
            pl.play.known.push(c);
            if (mine && T && isAction(c)) {
              const free = T.throneFree > 0 || from === 'discard' || from === 'deck';
              if (T.throneFree > 0) T.throneFree--;
              if (!free) T.actions--;
            }
          }
          if (mine && T) applyStatic(T, c);
        }
        break;
      }
      case 'buygain':
      case 'buy':
        if (mine && T) {
          if (T.coinsAtBuy === undefined) { T.coinsAtBuy = T.coins; T.buysAtBuy = T.buys; }
          for (const c of e.cards) { T.bought.push(c); T.coins -= cost(c); T.buys--; }
          T.phase = 'buy'; T.resolving = null;
        }
        if (e.type === 'buy') break;
        // fallthrough to gain
      case 'gain': {
        const r = ctxCard();
        let dest = 'discard';
        if (e.dest === 'hand') dest = 'hand';
        else if (e.dest === 'deck') dest = 'deck';
        else if (e.type === 'gain' && mine && (r === 'Artisan' || r === 'Mine')) dest = 'hand';
        else if (e.type === 'gain' && mine && r === 'Bureaucrat' && e.cards[0] === 'Silver') dest = 'deck';
        for (const c of e.cards) {
          addOwned(pl, c);
          gainedTotal[c] = (gainedTotal[c] || 0) + 1;
          if (dest === 'hand') pl.hand.known.push(c);
          else if (dest === 'deck') pl.deckTop.push(c);
          else pl.discard.known.push(c);
        }
        break;
      }
      case 'trash': {
        const r = ctxCard();
        const fromDeck = r === 'Sentry' || (r === 'Bandit' && !mine);
        for (const c of e.cards) {
          take(pl, c, fromDeck ? ['deck', 'hand'] : ['hand', 'play', 'deck']);
          addOwned(pl, c, -1);
          if (mine && T && r === 'Moneylender' && c === 'Copper') T.coins += 3;
        }
        break;
      }
      case 'discard': {
        const r = ctxCard();
        let src = ['hand', 'deck'];
        if (r === 'Sentry' || r === 'Vassal' || (r === 'Bandit' && !mine)) src = ['deck', 'hand'];
        if (r === 'Library') src = ['aside', 'deck', 'hand'];
        for (const c of e.cards) { const z = take(pl, c, src); pl.discard.known.push(c); }
        for (let i = 0; i < e.hidden; i++) {
          if (pl.hand.unknown > 0) { pl.hand.unknown--; pl.discard.unknown++; }
          else if (pl.hand.known.length) { pl.discard.unknown++; pl.hand.known.pop(); }
        }
        break;
      }
      case 'topdeck': {
        const r = ctxCard();
        let src = ['hand', 'discard', 'deck'];
        if (r === 'Harbinger') src = ['discard', 'hand'];
        if (r === 'Sentry') src = ['deck', 'hand'];
        for (const c of e.cards) { take(pl, c, src); pl.deckTop.push(c); }
        break;
      }
      case 'tohand':
        for (const c of e.cards) { take(pl, c, ['aside', 'deck', 'discard']); pl.hand.known.push(c); }
        break;
      case 'aside':
        for (const c of e.cards) { take(pl, c, ['deck', 'hand']); pl.aside.known.push(c); }
        break;
      default: break;
    }
    if (pl.deck.unknown + pl.hand.unknown + pl.discard.unknown > 0) reconcile(pl);

    if (e.type === 'play' && mine && T) {
      const last = e.cards[e.cards.length - 1];
      if (isAction(last)) T.resolving = last;
      if (last === 'Throne Room' && !e.again) T.throneFree++;
      if (e.cards.some(isTreasure)) { T.phase = 'buy'; T.resolving = null; }
    }
  }

  const ended = !!(T && T.phase === 'cleanup');
  if (!ended) {
    // Current turn still in progress: do not record it as an observation yet.
  }
  const currentObs = T;
  if (ended) finishTurn();

  // Kingdom: kingdom cards seen in the log (user should complete to 10 in the UI).
  const kingdom = [...seenCards].filter(c => KINGDOM_CARDS.includes(c)).sort();

  // Who is "me": the player with the most visible (non-hidden) draws.
  let me = opts.me;
  if (!me) {
    let best = -1;
    for (const p of players.values()) if (p.visibleDraws - p.hiddenDraws * 2 > best) { best = p.visibleDraws - p.hiddenDraws * 2; me = p.name; }
  }

  return {
    order, players: order.map(n => players.get(n)), me, kingdom, gainedTotal,
    current: turnActor, turnNumber,
    turnState: currentObs && !ended ? {
      actions: currentObs.actions, buys: currentObs.buys, coins: currentObs.coins,
      merchants: currentObs.merchants, silverPlayed: currentObs.silverPlayed, phase: currentObs.phase,
    } : { actions: 1, buys: 1, coins: 0, merchants: 0, silverPlayed: false, phase: 'action' },
    turnEnded: ended,
    warnings,
  };
}

function applyStatic(T, c) {
  const d = CARDS[c];
  if (d.coin) {
    T.coins += d.coin;
    if (c === 'Silver' && !T.silverPlayed) { T.silverPlayed = true; T.coins += T.merchants; }
  }
  if (d.actions) T.actions += d.actions;
  if (d.buys) T.buys += d.buys;
  if (d.coins) T.coins += d.coins;
  if (c === 'Merchant') T.merchants++;
}

// Supply remaining given kingdom and gains.
export function computeSupply(kingdom, numPlayers, gainedTotal) {
  const s = initialSupply(kingdom, numPlayers);
  for (const [c, n] of Object.entries(gainedTotal)) if (c in s) s[c] = Math.max(0, s[c] - n);
  return s;
}

// Serializable snapshot of the position for the search worker.
export function toSnapshot(parsed, kingdom, meName, overrides = {}) {
  const meIdx = parsed.order.indexOf(meName);
  const supply = computeSupply(kingdom, parsed.order.length, parsed.gainedTotal);
  const players = parsed.players.map(p => ({
    name: p.name,
    owned: { ...p.owned },
    deck: { known: p.deck.known.slice(), unknown: p.deck.unknown }, deckTop: p.deckTop.slice(),
    hand: { known: p.hand.known.slice(), unknown: p.hand.unknown },
    discard: { known: p.discard.known.slice(), unknown: p.discard.unknown },
    play: { known: p.play.known.slice(), unknown: p.play.unknown },
    aside: { known: p.aside.known.slice(), unknown: p.aside.unknown },
    observations: p.observations,
    turns: p.turns,
  }));
  let current = parsed.order.indexOf(parsed.current);
  let ts = { ...parsed.turnState };
  if (parsed.turnEnded || current < 0) {
    current = current < 0 ? 0 : (current + 1) % parsed.order.length;
    ts = { actions: 1, buys: 1, coins: 0, merchants: 0, silverPlayed: false, phase: 'action' };
  }
  const fresh = { actions: 1, buys: 1, coins: 0, merchants: 0, silverPlayed: false, phase: 'action' };
  const turn = { ...ts, ...(current === meIdx ? overrides : {}) };
  const myTurn = current === meIdx ? turn : { ...fresh, ...overrides };
  return { players, supply, kingdom, me: meIdx, current, turn, myTurn };
}
