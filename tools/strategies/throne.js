// Throne Room + Smithy.
import { Base, cnt, greenOrNull, firstOf } from './common.js';
export class HeuristicPolicy extends Base {
  bestGain(g, p, maxCost, purpose, filter) {
    if (purpose !== 'buy') return super.bestGain(g, p, maxCost, purpose, filter);
    const t = cnt(g, p, 'Throne Room'), s = cnt(g, p, 'Smithy');
    const green = greenOrNull(g, p, maxCost);
    if (green && (cnt(g, p, 'Gold') > 0 || g.supply.Province <= 6)) return green;
    return firstOf(g, [['Gold'], ['Smithy', s < 2], ['Throne Room', t < s], ['Silver']], maxCost);
  }
}
