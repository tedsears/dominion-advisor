import { parseLog, toSnapshot, parseCardList, kingdomFromText } from './parser.js';
import { nextHandOdds } from './search.js';
import { KINGDOM_CARDS, CARDS } from './cards.js';

const $ = id => document.getElementById(id);
let parsed = null;
let worker = null;

function fmt(known, unknown = 0) {
  const m = {};
  for (const c of known) m[c] = (m[c] || 0) + 1;
  const parts = Object.entries(m).sort((a, b) => CARDS[b[0]].cost - CARDS[a[0]].cost || a[0].localeCompare(b[0]))
    .map(([c, n]) => `${n} ${c}`);
  if (unknown) parts.push(`${unknown} cards`);
  return parts.join(', ');
}
function fmtOrdered(arr) { return arr.join(', '); }
function readZone(id) {
  const v = $(id).value.trim();
  if (!v) return { known: [], unknown: 0 };
  const r = parseCardList(v.replace(/\bunknown\b/gi, 'cards'));
  if (!r) throw new Error(`Could not read "${v}"`);
  return { known: r.cards, unknown: r.hidden };
}

function selectedKingdom() {
  return [...document.querySelectorAll('#kingdom input:checked')].map(i => i.value);
}

// Kingdom ticks are remembered per game (from the log's "Game #N" line).
function gameKey() {
  const m = $('logInput').value.match(/Game #(\d+)/);
  return m ? 'dominion-advisor-kingdom-' + m[1] : null;
}
function saveKingdom() {
  const k = gameKey();
  if (k) localStorage.setItem(k, JSON.stringify(selectedKingdom()));
}
function storedKingdom() {
  const k = gameKey();
  try { return k ? JSON.parse(localStorage.getItem(k) || '[]') : []; } catch { return []; }
}
function applyKingdomPaste() {
  const names = new Set(kingdomFromText($('kingdomPaste').value));
  for (const i of document.querySelectorAll('#kingdom input')) if (names.has(i.value)) i.checked = true;
  updateKingdomCount();
  saveKingdom();
}

function renderKingdom(seen) {
  const box = $('kingdom');
  const prev = new Set([...selectedKingdom(), ...storedKingdom()]);
  box.innerHTML = '';
  for (const c of KINGDOM_CARDS) {
    const l = document.createElement('label');
    const i = document.createElement('input');
    i.type = 'checkbox'; i.value = c; i.checked = seen.includes(c) || prev.has(c);
    i.onchange = () => { updateKingdomCount(); saveKingdom(); };
    l.append(i, document.createTextNode(`${c} ($${CARDS[c].cost})`));
    if (seen.includes(c)) l.classList.add('seen');
    box.append(l);
  }
  updateKingdomCount();
}
function updateKingdomCount() {
  const n = selectedKingdom().length;
  $('kingdomCount').textContent = `${n}/10 selected`;
  $('kingdomCount').style.color = n === 10 ? '' : 'var(--warn)';
}

function currentMe() { return $('meSelect').value; }

function fillPosition() {
  const me = currentMe();
  const pl = parsed.players.find(p => p.name === me);
  $('zHand').value = fmt(pl.hand.known, pl.hand.unknown);
  $('zDeck').value = fmt(pl.deck.known, pl.deck.unknown);
  $('zTop').value = fmtOrdered(pl.deckTop);
  $('zDiscard').value = fmt(pl.discard.known, pl.discard.unknown);
  $('zPlay').value = fmt(pl.play.known, pl.play.unknown);
  const snap = toSnapshot(parsed, selectedKingdom(), me);
  const t = snap.myTurn;
  $('tPhase').value = t.phase === 'buy' ? 'buy' : 'action';
  $('tActions').value = t.actions; $('tBuys').value = t.buys; $('tCoins').value = t.coins;
  const cur = parsed.order[snap.current];
  $('turnInfo').textContent = cur === me
    ? `Your turn (turn ${pl.turns || 1}).`
    : `It is ${cur}'s turn. Advice is for your next turn, with ${cur}'s turn simulated first.`;
  renderOpponents(me);
}

function renderOpponents(me) {
  const box = $('opp');
  box.innerHTML = '';
  for (const p of parsed.players) {
    if (p.name === me) continue;
    const h = document.createElement('div');
    h.className = 'opp';
    const owned = fmt(Object.entries(p.owned).flatMap(([c, n]) => Array(n).fill(c)));
    let html = `<h4>${esc(p.name)}</h4><div class="muted">Deck: ${esc(owned)}</div><table><thead><tr><th>Turn</th><th>$</th><th>Bought</th></tr></thead><tbody>`;
    for (const o of p.observations) {
      html += `<tr><td>${o.turn}</td><td>${o.coins}</td><td>${o.bought.length ? o.bought.map(c => `<span class="pill">${esc(c)}</span>`).join('') : '<span class="muted">nothing</span>'}</td></tr>`;
    }
    html += '</tbody></table>';
    h.innerHTML = html;
    box.append(h);
  }
  $('oppSection').classList.remove('hidden');
}

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function buildSnapshot() {
  const me = currentMe();
  const overrides = {
    phase: $('tPhase').value,
    actions: +$('tActions').value || 0,
    buys: Math.max(1, +$('tBuys').value || 1),
    coins: +$('tCoins').value || 0,
  };
  const snap = toSnapshot(parsed, selectedKingdom(), me, overrides);
  const sp = snap.players[snap.me];
  sp.hand = readZone('zHand');
  sp.deck = readZone('zDeck');
  sp.deckTop = readZone('zTop').known;
  sp.discard = readZone('zDiscard');
  sp.play = readZone('zPlay');
  // Owned must cover every card listed in the zones.
  const known = {};
  for (const z of [sp.hand, sp.deck, sp.discard, sp.play]) for (const c of z.known) known[c] = (known[c] || 0) + 1;
  for (const c of sp.deckTop) known[c] = (known[c] || 0) + 1;
  for (const [c, n] of Object.entries(known)) sp.owned[c] = Math.max(sp.owned[c] || 0, n);
  return snap;
}

function renderOdds(snap) {
  const odds = nextHandOdds(snap, 3000);
  const sp = snap.players[snap.me];
  const inDeck = {};
  for (const c of [...sp.deck.known, ...sp.deckTop]) inDeck[c] = (inDeck[c] || 0) + 1;
  const tb = $('odds').querySelector('tbody');
  tb.innerHTML = odds.map(o => `<tr><td>${esc(o.card)}</td><td>${inDeck[o.card] || 0}</td><td>${(o.p * 100).toFixed(0)}%</td></tr>`).join('');
  $('oddsSection').classList.remove('hidden');
}

function doParse() {
  const text = $('logInput').value;
  localStorage.setItem('dominion-advisor-log', text);
  try {
    parsed = parseLog(text);
  } catch (e) {
    $('parseStatus').textContent = 'Could not read the log: ' + e.message;
    return;
  }
  if (!parsed.order.length) {
    $('parseStatus').textContent = 'No players found. The log should include the "starts with" lines from the start of the game.';
    return;
  }
  const sel = $('meSelect');
  const prevMe = localStorage.getItem('dominion-advisor-me');
  sel.innerHTML = parsed.order.map(n => `<option>${esc(n)}</option>`).join('');
  sel.value = parsed.order.includes(prevMe) ? prevMe : parsed.me;
  renderKingdom(parsed.kingdom);
  if ($('kingdomPaste').value.trim()) applyKingdomPaste(); else saveKingdom();
  fillPosition();
  $('warnings').textContent = parsed.warnings.length
    ? 'Tracking warnings (check the zones below):\n' + [...new Set(parsed.warnings)].slice(0, 6).join('\n') : '';
  $('parseStatus').textContent = `Read ${parsed.order.length} players, turn ${parsed.turnNumber}.`;
  $('setupSection').classList.remove('hidden');
  $('analyzeSection').classList.remove('hidden');
  try { renderOdds(buildSnapshot()); } catch (e) { /* zones invalid */ }
}

function renderResults(summary, done) {
  const rows = summary.rows;
  const best = rows[0];
  const tb = $('results').querySelector('tbody');
  tb.innerHTML = rows.map((r, i) => {
    const pct = (r.win * 100);
    return `<tr class="${i === 0 ? 'best' : ''}"><td>${esc(r.label)}</td>
      <td class="bar"><div class="barwrap"><div class="barbg"><div class="barfg" style="width:${pct.toFixed(1)}%"></div></div>${pct.toFixed(1)}% <span class="muted">±${(r.winSE * 196).toFixed(1)}</span></div></td>
      <td>${r.margin >= 0 ? '+' : ''}${r.margin.toFixed(1)}</td><td>${r.n}</td></tr>`;
  }).join('');
  $('results').classList.remove('hidden');
  const rec = $('recommendation');
  if (best) {
    const second = rows[1];
    const close = second && Math.abs(best.win - second.win) < 1.96 * Math.hypot(best.winSE, second.winSE);
    const head = summary.kind === 'buy' ? `With $${summary.coins} and ${summary.buys} buy${summary.buys > 1 ? 's' : ''}: ` : '';
    rec.innerHTML = `${head}<b>${esc(best.label)}</b> (${(best.win * 100).toFixed(1)}% win chance)` +
      (close ? `<div class="muted">Too close to call against "${esc(second.label)}"; give it more time for a firmer answer.</div>` : '');
    rec.classList.remove('hidden');
  }
  $('runStatus').textContent = `${summary.rollouts} simulated games per move${done ? '' : '…'}`;
}

function run() {
  let snap;
  try { snap = buildSnapshot(); } catch (e) { $('runStatus').textContent = e.message; return; }
  if (selectedKingdom().length !== 10) $('runStatus').textContent = 'Note: kingdom has ' + selectedKingdom().length + ' cards ticked.';
  renderOdds(snap);
  if (worker) worker.terminate();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  $('runBtn').disabled = true; $('stopBtn').disabled = false;
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'error') {
      $('runStatus').textContent = 'Error: ' + m.message.split('\n')[0];
      console.error(m.message);
      finish();
      return;
    }
    renderResults(m.summary, m.type === 'done');
    if (m.type === 'done') finish();
  };
  worker.postMessage({ type: 'analyze', snapshot: snap, timeMs: +$('timeSel').value });
}
function finish() { $('runBtn').disabled = false; $('stopBtn').disabled = true; }

$('parseBtn').onclick = doParse;
$('clearBtn').onclick = () => { $('logInput').value = ''; localStorage.removeItem('dominion-advisor-log'); };
$('runBtn').onclick = run;
$('kingdomPaste').oninput = applyKingdomPaste;
$('stopBtn').onclick = () => worker && worker.postMessage({ type: 'stop' });
$('meSelect').onchange = () => { localStorage.setItem('dominion-advisor-me', currentMe()); fillPosition(); try { renderOdds(buildSnapshot()); } catch (e) {} };

const saved = localStorage.getItem('dominion-advisor-log');
if (saved) { $('logInput').value = saved; doParse(); }
