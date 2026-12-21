// Village/Smithy/Lab engine: draw + villages, then Gold/Province.
import { Base, cnt, greenOrNull, firstOf } from './common.js';
export class HeuristicPolicy extends Base {
  bestGain(g, p, maxCost, purpose, filter) {
    if (purpose !== 'buy') return super.bestGain(g, p, maxCost, purpose, filter);
    const v = cnt(g, p, 'Village') + cnt(g, p, 'Festival'), s = cnt(g, p, 'Smithy'), lab = cnt(g, p, 'Laboratory');
    const gold = cnt(g, p, 'Gold');
    const green = (s + lab >= 4 || gold >= 2) ? greenOrNull(g, p, maxCost) : null;
    if (green) return green;
    return firstOf(g, [
      ['Gold', s + lab >= 3], ['Laboratory'], ['Smithy', s < v + 1 && s < 4], ['Festival', v < s],
      ['Village', v < s], ['Gold'], ['Smithy', s < 2], ['Silver'],
    ], maxCost);
  }
}
