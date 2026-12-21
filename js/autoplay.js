// Auto-player for dominion.games, for games against the site's built-in bots only.
// Load it on the game page with the bookmarklet from autoplay.html. It reads the game
// log, asks the advisor for the best move, and answers the game's own questions.
// It refuses to act in rated games or when any opponent is a person.

import { parseLog, toSnapshot } from './parser.js';
import { Analyzer, DiscardAnalyzer, makeGame } from './search.js';
import { KINGDOM_CARDS, CARDS, isAction, isTreasure, cost } from './cards.js';

const AP = window.__dominionAutoplay || (window.__dominionAutoplay = {});
if (AP.timer) clearInterval(AP.timer);
if (AP.panel) AP.panel.remove();

const state = {
  running: true,
  busy: false,
  thinkMs: Number(localStorage.getItem('dominion-autoplay-ms')) || 3000,
  forceBuy: null, // turn key on which we chose "no more Actions"
  lastQ: null,
  gamesLeft: 0,          // further games to start after this one
  recorded: new Set(),   // game ids already saved
  decisions: [],         // this game's advisor picks
  decisionsFor: null,    // game id the decisions belong to
};
const STORE = 'dominion-autoplay-games';
const loadGames = () => { try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; } };
const saveGames = a => localStorage.setItem(STORE, JSON.stringify(a));
const gameIdNow = () => { const m = ((document.querySelector('.log-line') || {}).innerText || '').match(/Game #(\d+)/); return m ? Number(m[1]) : null; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- game access ----------
const game = () => {
  try { return window.angular.element(document.body).injector().get('game'); } catch { return null; }
};
const leaves = qs => qs.flatMap(q => (q.subquestions ? leaves(q.subquestions) : [q]));
const qidName = q => {
  const id = q.story && q.story.questionId;
  if (!id || !window.QuestionIds) return '';
  for (const k in window.QuestionIds) if (window.QuestionIds[k] === id) return k;
  return '';
};
const actName = q => (q.type && q.type.actionType && q.type.actionType.name) || '';
const cardName = (G, id) => {
  const c = G.state.cards[id];
  return c && c.cardName ? c.cardName.name : null;
};
const elName = (G, e) => (typeof e === 'number' ? cardName(G, e) : e && e.id !== undefined ? cardName(G, e.id) : null);

function logText() {
  return [...document.querySelectorAll('.log-line')].map(l => l.innerText.replace(/\s+/g, ' ').trim()).join('\n');
}

function kingdomOf(G) {
  const s = new Set();
  G.state.cards.forEach(c => { const n = c && c.cardName; if (n && n.isKingdomCard && n.isKingdomCard()) s.add(n.name); });
  return [...s];
}

// Bot games only: every opponent shown with the site's bot marker, and the game unrated.
function guard(G) {
  const opps = G.playerModel.opponents || [];
  const bots = document.querySelectorAll('player-info-top-row.bot').length;
  const first = (document.querySelector('.log-line') || {}).innerText || '';
  if (!opps.length) return 'No opponents found.';
  if (bots < opps.length) return 'Paused: an opponent is not a built-in bot. Auto-play only runs against bots.';
  if (!/unrated/i.test(first)) return 'Paused: this game is rated. Auto-play only runs in unrated bot games.';
  const k = kingdomOf(G);
  const other = k.filter(c => !KINGDOM_CARDS.includes(c));
  if (other.length) return 'Paused: kingdom has non-Base cards (' + other.join(', ') + ').';
  return null;
}

// Log name of the player at this seat (the log uses initials such as "m").
function myLogName(G, parsed) {
  const meP = (G.state.players || []).find(p => p.isMe);
  const cands = [meP && meP.initials, meP && meP.name].filter(Boolean);
  for (const c of cands) if (parsed.order.includes(c)) return c;
  return parsed.me;
}

// ---------- analysis ----------
async function analyze(snap) {
  const a = new Analyzer(snap, (Math.random() * 1e9) | 0);
  const end = Date.now() + state.thinkMs;
  let s;
  do {
    s = a.step(120);
    show(s, false);
    await new Promise(r => setTimeout(r, 0));
  } while (Date.now() < end && state.running);
  show(s, true);
  return s;
}

function buildSnap(G, overrides) {
  const parsed = parseLog(logText());
  const me = myLogName(G, parsed);
  return { parsed, me, snap: toSnapshot(parsed, kingdomOf(G), me, overrides) };
}

// Policy view of the position, for choices inside a card.
function policyView(G) {
  const { snap } = buildSnap(G);
  const g = makeGame(snap, 1);
  return { g, p: snap.me, pol: g.policy(snap.me) };
}

// ---------- answering ----------
function choose(q, idxs) {
  idxs = [...new Set(idxs)].filter(i => i >= 0);
  if (!idxs.length) { if (q.min === 0) q.answerDecline(); else return false; return true; }
  for (const i of idxs) q.answer(i);
  if (!(q.max === 1 && idxs.length === 1 && q.type.immediatelySend)) q.answerDone();
  return true;
}

// Indices of elements matching names, one element per name.
function pick(G, q, names) {
  const used = new Set();
  const out = [];
  for (const n of names) {
    const i = q.content.elements.findIndex((e, j) => !used.has(j) && elName(G, e) === n);
    if (i >= 0) { used.add(i); out.push(i); }
  }
  return out;
}

// Discard to Militia / for Poacher: simulate each way to discard and pick the best.
async function searchedDiscard(G, q, hand, n) {
  const { snap } = buildSnap(G);
  snap.players[snap.me].hand = { known: hand.slice(), unknown: 0 };
  const a = new DiscardAnalyzer(snap, n, (Math.random() * 1e9) | 0);
  const end = Date.now() + Math.min(state.thinkMs, 5000);
  let s;
  do {
    s = a.step(120);
    show(s, false);
    await new Promise(r => setTimeout(r, 0));
  } while (Date.now() < end && state.running);
  show(s, true);
  if (!state.running || !s.rows.length) return true;
  noteDecision(s, gameIdNow() + ':discard');
  return choose(q, pick(G, q, s.rows[0].cards));
}

function handleCardQuestion(G, q, name) {
  const els = q.content.elements.map(e => elName(G, e));
  const { g, p, pol } = policyView(G);
  const hand = g.players[p].hand;
  const offered = new Set(els.filter(Boolean));
  const gainFrom = purpose => {
    const maxCost = Math.max(...[...offered].map(cost));
    const c = pol.gainChoice(g, p, maxCost, purpose, x => offered.has(x));
    return choose(q, pick(G, q, [c || [...offered][0]]));
  };
  // Ordering questions (e.g. Sentry putting cards back): keep the game's default order.
  if (q.type.isOrder) { q.answerDone(); return true; }
  switch (name) {
    case 'START_GAME': return choose(q, [0]);
    case 'MILITIA': case 'POACHER': {
      // searchedDiscard() exists, but in tools/arena.mjs it won 47-48% vs this rule, so the rule stays.
      const n = q.min || q.max;
      g.players[p].hand = els.filter(Boolean);
      return choose(q, pick(G, q, pol.discardDown(g, p, n)));
    }
    case 'CELLAR': return choose(q, pick(G, q, pol.cellarDiscards(g, p)).slice(0, q.max));
    case 'CHAPEL': return choose(q, pick(G, q, pol.chapelTrash(g, p)).slice(0, q.max));
    case 'THRONE_ROOM': {
      g.players[p].hand = els.filter(Boolean);
      const t = pol.throneTarget(g, p);
      return choose(q, t ? pick(G, q, [t]) : []);
    }
    case 'MINE_TRASH': { const t = pol.mineTrash(g, p); return choose(q, t ? pick(G, q, [t]) : []); }
    case 'REMODEL_TRASH': return choose(q, pick(G, q, [pol.remodelTrash(g, p)]));
    case 'ARTISAN_TOPDECK': return choose(q, pick(G, q, [pol.artisanTopdeck(g, p)]));
    case 'MINE_GAIN': case 'ARTISAN_GAIN': return gainFrom('hand');
    case 'REMODEL_GAIN': case 'WORKSHOP': return gainFrom('discard');
    case 'HARBINGER_TOPDECK': { const c = pol.harbingerPick(g, p); return choose(q, c ? pick(G, q, [c]) : []); }
    case 'MONEYLENDER': return choose(q, pick(G, q, ['Copper']));
    case 'VASSAL': return choose(q, [0]);
    case 'LIBRARY': {
      // Library asks with two buttons per Action drawn: put in hand / set aside.
      const img = q.content.elements.map(e => (e && e.imageName) || '');
      const keep = img.findIndex(s => /put-in-hand/.test(s));
      const skip = img.findIndex(s => /refuse/.test(s));
      if (keep >= 0 && skip >= 0) return choose(q, [g.actions > 0 ? keep : skip]);
      return choose(q, g.actions <= 0 ? [0] : []);
    }
    case 'GAME_MAY_REACT_WITH': return choose(q, pick(G, q, ['Moat']));
    case 'GAME_MAY_RESOLVE_ABILITY':
      // Moat's reaction to an Attack can also arrive as a single "Moat" ability button.
      if (actName(q) === 'React' && (q.buttons || []).some(b => /Moat/.test(b.text || ''))) return choose(q, [0]);
      return null;
    case 'BUREAUCRAT': return choose(q, [0]);
    case 'BANDIT': {
      const order = ['Silver', 'Gold'];
      return choose(q, pick(G, q, [order.find(c => offered.has(c)) || els[0]]));
    }
    case 'SENTRY_TRASH': case 'SENTRY_DISCARD': {
      const r = pol.sentryDecide(g, p, els.filter(Boolean));
      return choose(q, pick(G, q, name === 'SENTRY_TRASH' ? r.trash : r.discard));
    }
    default: return null; // unknown: leave it to the person
  }
}

// Side buttons such as "End Actions" live outside the question tree.
function pressGameButton(G, re) {
  const b = (G.questionModel.gameButtons || []).find(x => re.test(x.text || ''));
  if (b) { b.onClick(); return true; }
  return false;
}

async function handleMainTurn(G, ls) {
  const buyQ = ls.find(q => actName(q) === 'Buy');
  const playQ = ls.find(q => actName(q) === 'Play' && q.content.elements.some(e => typeof e === 'number'));
  const autoQ = ls.find(q => q.buttons && q.buttons.some(b => /Treasure/i.test(b.text)));
  const turnKey = gameIdNow() + ':' + logText().split('\n').filter(l => /^Turn \d+/.test(l)).length;

  const handNames = playQ ? playQ.content.elements.filter(e => typeof e === 'number').map(e => cardName(G, e)) : [];
  const playableActions = handNames.filter(isAction);
  const buyPhase = state.forceBuy === turnKey || !playableActions.length;
  // In the buy phase, play treasures first: the buy is analysed once, with the real coins.
  if (buyPhase && autoQ && handNames.some(isTreasure)) {
    autoQ.answer(autoQ.content.elements.findIndex(e => !(typeof e === 'number')));
    return;
  }
  const overrides = buyPhase ? { phase: 'buy' } : {};
  const { snap } = buildSnap(G, overrides);
  const s = await analyze(snap);
  if (!state.running) return;
  const best = s.rows[0];
  if (!best) return;
  noteDecision(s, turnKey);
  if (s.kind === 'action') {
    if (best.type === 'play') {
      const i = playQ.content.elements.findIndex(e => typeof e === 'number' && cardName(G, e) === best.card);
      if (i >= 0) { playQ.answer(i); return; }
    }
    state.forceBuy = turnKey;
    if (autoQ) { autoQ.answer(autoQ.content.elements.findIndex(e => !(typeof e === 'number'))); return; }
    if (pressGameButton(G, /^End Actions$/i)) return;
  }
  // Buy phase: play treasures first.
  if (autoQ && handNames.some(isTreasure)) {
    autoQ.answer(autoQ.content.elements.findIndex(e => !(typeof e === 'number')));
    return;
  }
  if (!buyQ) { pressGameButton(G, /^End Actions$/i); return; }
  const want = best.cards || [];
  if (!want.length) { buyQ.answerDecline(); return; }
  const i = buyQ.content.elements.findIndex(e => elName(G, e) === want[0]);
  if (i >= 0) buyQ.answer(i); else buyQ.answerDecline();
}

function noteDecision(s, turnKey) {
  const id = gameIdNow();
  if (state.decisionsFor !== id) { state.decisions = []; state.decisionsFor = id; }
  state.decisions.push({
    turn: turnKey, kind: s.kind, coins: s.coins, rollouts: s.rollouts,
    top: s.rows.slice(0, 3).map(r => ({ move: r.label, win: +r.win.toFixed(4), margin: +r.margin.toFixed(2) })),
  });
}

// Save the finished game once, then start the next one if back-to-back is on.
async function onGameOver(G) {
  const gr = G.metaGameModel && G.metaGameModel.gameResult;
  const id = gameIdNow();
  if (!gr || !id || gr.gameId !== id || state.recorded.has(id)) return false;
  state.recorded.add(id);
  const games = loadGames();
  if (!games.some(g => g.gameId === id)) {
    const players = [...(G.state.players || [])];
    const nameOf = pid => { const p = players.find(x => x.playerId === pid); return p ? p.name : String(pid); };
    let warnings = [];
    try { warnings = [...new Set(parseLog(logText()).warnings)]; } catch (e) { warnings = ['parse error: ' + e.message]; }
    games.push({
      gameId: id, date: new Date().toISOString(), kingdom: kingdomOf(G).sort(),
      me: (players.find(p => p.isMe) || {}).name,
      result: (gr.playerResults || []).map(r => ({ name: nameOf(r.playerId), rank: r.rank, points: r.score && r.score.totalPoints, turns: r.score && r.score.usedTurns })),
      decisions: state.decisionsFor === id ? state.decisions : [],
      warnings, log: logText(),
    });
    saveGames(games);
  }
  updateCount();
  if (state.gamesLeft > 0 && state.running) {
    state.gamesLeft--; gamesInput.value = String(state.gamesLeft + 1);
    status(`Game saved. Next game in 5 s (${state.gamesLeft} more after it).`);
    await sleep(5000);
    if (!state.running) return true;
    const click = ng => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('ng-click') === ng && x.offsetParent !== null); if (b) b.click(); return !!b; };
    click('$ctrl.ok()');
    await sleep(3000);
    if (!click('$ctrl.readyClick()')) status('Could not find the Ready button. Start the next game yourself.');
  } else {
    status('Game over and saved. ' + (state.running ? 'Start another game when ready.' : ''));
  }
  return true;
}

async function tick() {
  if (!state.running || state.busy) return;
  const G = game();
  if (!G || !G.questionModel) return;
  if (G.metaGameModel && G.metaGameModel.gameResult && G.metaGameModel.gameResult.gameId === gameIdNow()) {
    if (state.recorded.has(gameIdNow())) return;
    state.busy = true;
    try { await onGameOver(G); } finally { state.busy = false; }
    return;
  }
  const qs = G.questionModel.openQuestions || [];
  if (!qs.length) { status(document.querySelector('.log-line') ? 'Waiting for the bot…' : 'Waiting for a game…'); return; }
  const g = guard(G);
  if (g) { status(g); return; }
  state.busy = true;
  try {
    const ls = leaves(qs);
    const names = ls.map(qidName);
    const isMain = ls.some(q => actName(q) === 'Buy') || names.some(n => /GAME_(ACTION|BUY)_PHASE|GAME_TURN_SELECT|GAME_MAY_PLAY|GAME_MAY_BUY/.test(n));
    if (isMain) { await handleMainTurn(G, ls); }
    else {
      const q = ls[0];
      const name = names[0];
      const done = await handleCardQuestion(G, q, name);
      if (done === null) {
        status(`Your choice needed (${name || 'unknown question'}). Answer it, and auto-play continues.`);
        if (state.lastQ !== q) { state.lastQ = q; try { new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=').play(); } catch {} }
      }
    }
  } catch (e) {
    status('Error: ' + e.message + '. Paused.');
    state.running = false; updateBtn();
    console.error(e);
  } finally {
    await new Promise(r => setTimeout(r, 600));
    state.busy = false;
  }
}

// ---------- panel ----------
const panel = document.createElement('div');
AP.panel = panel;
panel.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;width:300px;background:rgba(20,20,28,.92);color:#eee;font:12px/1.35 system-ui,sans-serif;padding:8px 10px;border-radius:8px;box-shadow:0 2px 10px #000a';
const title = document.createElement('div'); title.style.cssText = 'font-weight:600;margin-bottom:4px'; title.textContent = 'Advisor auto-play (bot games only)';
const statusEl = document.createElement('div'); statusEl.style.minHeight = '16px';
const rowsEl = document.createElement('div'); rowsEl.style.cssText = 'margin-top:4px;color:#bbb;white-space:pre';
const ctrl = document.createElement('div'); ctrl.style.cssText = 'margin-top:6px;display:flex;gap:6px;align-items:center';
const btn = document.createElement('button'); btn.style.cssText = 'padding:2px 8px';
const sel = document.createElement('select');
for (const ms of [1000, 3000, 8000, 20000]) { const o = document.createElement('option'); o.value = ms; o.textContent = `${ms / 1000} s/move`; sel.append(o); }
sel.value = String(state.thinkMs);
sel.addEventListener('change', () => { state.thinkMs = Number(sel.value); localStorage.setItem('dominion-autoplay-ms', sel.value); });
const close = document.createElement('button'); close.textContent = '×'; close.style.cssText = 'margin-left:auto;padding:0 6px';
close.addEventListener('click', () => { state.running = false; clearInterval(AP.timer); panel.remove(); });
ctrl.append(btn, sel, close);
const ctrl2 = document.createElement('div'); ctrl2.style.cssText = 'margin-top:6px;display:flex;gap:6px;align-items:center';
const gamesLabel = document.createElement('label'); gamesLabel.textContent = 'Games in a row ';
const gamesInput = document.createElement('input'); gamesInput.type = 'number'; gamesInput.min = '1'; gamesInput.max = '100'; gamesInput.value = '1'; gamesInput.style.width = '48px';
gamesInput.addEventListener('change', () => { state.gamesLeft = Math.max(0, Math.min(99, (parseInt(gamesInput.value, 10) || 1) - 1)); });
gamesLabel.append(gamesInput);
const dl = document.createElement('button'); dl.style.cssText = 'padding:2px 6px;margin-left:auto';
dl.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(loadGames(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `dominion-games-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
const clr = document.createElement('button'); clr.textContent = 'Clear'; clr.style.cssText = 'padding:2px 6px';
clr.addEventListener('click', () => { if (confirm('Delete all saved games from this browser?')) { saveGames([]); updateCount(); } });
ctrl2.append(gamesLabel, dl, clr);
panel.append(title, statusEl, rowsEl, ctrl, ctrl2);
function updateCount() { const g = loadGames(); const w = g.filter(x => (x.result.find(r => r.name === x.me) || {}).rank === 1).length; dl.textContent = `Download ${g.length} game${g.length === 1 ? '' : 's'}${g.length ? ` (${w} won)` : ''}`; }
updateCount();
document.body.append(panel);
function updateBtn() { btn.textContent = state.running ? 'Pause' : 'Resume'; }
btn.addEventListener('click', () => { state.running = !state.running; updateBtn(); status(state.running ? 'Running' : 'Paused'); });
updateBtn();

function status(t) { statusEl.textContent = t; }
function show(s, done) {
  const head = s.kind === 'buy' ? `Buy with $${s.coins}` : s.kind === 'discard' ? 'Discard' : 'Action';
  status(`${head}: ${s.rows[0] ? s.rows[0].label : '…'}${done ? '' : ' (thinking)'}`);
  rowsEl.textContent = s.rows.slice(0, 3).map(r => `${(r.win * 100).toFixed(1).padStart(5)}%  ${r.label}`).join('\n');
}

status('Running');
AP.timer = setInterval(tick, 700);
