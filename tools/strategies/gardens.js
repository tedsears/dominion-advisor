// Workshop/Gardens rush.
import { Base, cnt, firstOf } from './common.js';
export class HeuristicPolicy extends Base {
  bestGain(g, p, maxCost, purpose, filter) {
    const pick = firstOf(g, [
      ['Workshop', cnt(g, p, 'Workshop') < 8 && g.supply.Gardens > 4], ['Gardens'], ['Estate', g.supply.Gardens === 0 || cnt(g, p, 'Workshop') >= 8],
      ['Workshop'], ['Estate'], ['Copper'],
    ], maxCost);
    if (pick && (!filter || filter(pick))) return pick;
    return super.bestGain(g, p, maxCost, purpose, filter);
  }
  chooseAction(g, p, playable) { return playable.includes('Workshop') ? 'Workshop' : super.chooseAction(g, p, playable); }
}
