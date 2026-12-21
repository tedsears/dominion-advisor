// Offline arena: heuristic policy A vs B on random Base kingdoms.
// usage: node tools/arena.mjs <policyA.js> <policyB.js> [games=4000] [seed=1] [Card,Card: always in the kingdom]
import { Game, mulberry32, shuffle } from '../js/engine.js';
import { KINGDOM_CARDS, initialSupply } from '../js/cards.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [aPath, bPath, nArg, seedArg, withArg] = process.argv.slice(2);
const WITH = withArg ? withArg.split(',') : [];
const load = async p => (await import(pathToFileURL(path.resolve(p)).href)).HeuristicPolicy;
const A = await load(aPath), B = await load(bPath);
const N = +nArg || 4000;
const rng = mulberry32(+seedArg || 1);

let aWins = 0, games = 0, turns = 0;
for (let i = 0; i < N; i++) {
  const kingdom = [...WITH, ...shuffle(KINGDOM_CARDS.filter(c => !WITH.includes(c)), rng).slice(0, 10 - WITH.length)];
  const r = mulberry32((rng() * 2 ** 32) >>> 0);
  const start = () => { const d = shuffle([...Array(7).fill('Copper'), ...Array(3).fill('Estate')], r); return { deck: d, hand: [], discard: [], play: [], aside: [] }; };
  const aFirst = i % 2 === 0;
  const pols = aFirst ? [new A({ rng: r }), new B({ rng: r })] : [new B({ rng: r }), new A({ rng: r })];
  const g = new Game({ players: [start(), start()], supply: initialSupply(kingdom, 2), rng: r, policies: pols });
  g.pilesInGame = Object.keys(g.supply);
  for (const p of [0, 1]) g.draw(p, 5);
  g.runToEnd(80);
  const res = g.result(aFirst ? 0 : 1);
  aWins += res.win; games++; turns += g.turnCounts[0];
}
const p = aWins / games, se = Math.sqrt(p * (1 - p) / games);
console.log(`A wins ${(p * 100).toFixed(1)}% ± ${(se * 196).toFixed(1)} over ${games} games (avg ${(turns / games).toFixed(1)} turns)`);
