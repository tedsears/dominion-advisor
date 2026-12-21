// Library + Festival.
import { Base, cnt, greenOrNull, firstOf } from './common.js';
export class HeuristicPolicy extends Base {
  bestGain(g, p, maxCost, purpose, filter) {
    if (purpose !== 'buy') return super.bestGain(g, p, maxCost, purpose, filter);
    const l = cnt(g, p, 'Library'), f = cnt(g, p, 'Festival');
    const green = (l + f >= 5 || cnt(g, p, 'Gold') >= 1) ? greenOrNull(g, p, maxCost) : null;
    if (green) return green;
    return firstOf(g, [['Library', l < 1 || l <= f / 2], ['Gold'], ['Festival', f < 2 * l + 1], ['Library', l < 3], ['Silver']], maxCost);
  }
}
