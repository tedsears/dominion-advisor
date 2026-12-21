import { HeuristicPolicy as Base } from '../../js/policy.js';
import { cost } from '../../js/cards.js';
export { Base, cost };
export const cnt = (g, p, c) => g.owned(p).filter(x => x === c).length;
export function greenOrNull(g, p, coins) {
  const prov = g.supply.Province;
  if (coins >= 8 && g.supply.Province > 0) return 'Province';
  if (coins >= 5 && prov <= 4 && g.supply.Duchy > 0) return 'Duchy';
  if (coins >= 2 && prov <= 2 && g.supply.Estate > 0) return 'Estate';
  return null;
}
// Try a priority list of [card, condition] at maxCost.
export function firstOf(g, list, maxCost) {
  for (const [c, ok] of list) if (g.supply[c] > 0 && cost(c) <= maxCost && (ok === undefined || ok)) return c;
  return null;
}
