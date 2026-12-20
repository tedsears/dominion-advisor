// Dominion Base set (2nd edition) card data.
// Static bonuses: cards, actions, buys, coins. Special effects live in engine.js.

export const CARDS = {
  Copper: { cost: 0, types: ['Treasure'], coin: 1 },
  Silver: { cost: 3, types: ['Treasure'], coin: 2 },
  Gold: { cost: 6, types: ['Treasure'], coin: 3 },
  Estate: { cost: 2, types: ['Victory'], vp: 1 },
  Duchy: { cost: 5, types: ['Victory'], vp: 3 },
  Province: { cost: 8, types: ['Victory'], vp: 6 },
  Curse: { cost: 0, types: ['Curse'], vp: -1 },

  Artisan: { cost: 6, types: ['Action'] },
  Bandit: { cost: 5, types: ['Action', 'Attack'] },
  Bureaucrat: { cost: 4, types: ['Action', 'Attack'] },
  Cellar: { cost: 2, types: ['Action'], actions: 1 },
  Chapel: { cost: 2, types: ['Action'] },
  'Council Room': { cost: 5, types: ['Action'], cards: 4, buys: 1 },
  Festival: { cost: 5, types: ['Action'], actions: 2, buys: 1, coins: 2 },
  Gardens: { cost: 4, types: ['Victory'] },
  Harbinger: { cost: 3, types: ['Action'], cards: 1, actions: 1 },
  Laboratory: { cost: 5, types: ['Action'], cards: 2, actions: 1 },
  Library: { cost: 5, types: ['Action'] },
  Market: { cost: 5, types: ['Action'], cards: 1, actions: 1, buys: 1, coins: 1 },
  Merchant: { cost: 3, types: ['Action'], cards: 1, actions: 1 },
  Militia: { cost: 4, types: ['Action', 'Attack'], coins: 2 },
  Mine: { cost: 5, types: ['Action'] },
  Moat: { cost: 2, types: ['Action', 'Reaction'], cards: 2 },
  Moneylender: { cost: 4, types: ['Action'] },
  Poacher: { cost: 4, types: ['Action'], cards: 1, actions: 1, coins: 1 },
  Remodel: { cost: 4, types: ['Action'] },
  Sentry: { cost: 5, types: ['Action'], cards: 1, actions: 1 },
  Smithy: { cost: 4, types: ['Action'], cards: 3 },
  'Throne Room': { cost: 4, types: ['Action'] },
  Vassal: { cost: 3, types: ['Action'], coins: 2 },
  Village: { cost: 3, types: ['Action'], cards: 1, actions: 2 },
  Witch: { cost: 5, types: ['Action', 'Attack'], cards: 2 },
  Workshop: { cost: 3, types: ['Action'] },
};

export const BASE_SUPPLY = ['Copper', 'Silver', 'Gold', 'Estate', 'Duchy', 'Province', 'Curse'];
export const KINGDOM_CARDS = Object.keys(CARDS).filter(c => !BASE_SUPPLY.includes(c)).sort();

const PLURAL_OVERRIDES = {
  Duchy: 'Duchies', Library: 'Libraries', Laboratory: 'Laboratories', Smithy: 'Smithies',
  Sentry: 'Sentries', Witch: 'Witches', Gardens: 'Gardens',
};
export function plural(name) {
  if (PLURAL_OVERRIDES[name]) return PLURAL_OVERRIDES[name];
  return name + 's';
}

// Lookup from singular or plural (case-insensitive) to card name.
export const NAME_LOOKUP = (() => {
  const m = new Map();
  for (const c of Object.keys(CARDS)) {
    m.set(c.toLowerCase(), c);
    m.set(plural(c).toLowerCase(), c);
  }
  return m;
})();

export const is = (card, type) => !!CARDS[card] && CARDS[card].types.includes(type);
export const isAction = c => is(c, 'Action');
export const isTreasure = c => is(c, 'Treasure');
export const isVictory = c => is(c, 'Victory');
export const cost = c => CARDS[c].cost;
export const isTerminal = c => isAction(c) && !(CARDS[c].actions > 0);

export function initialSupply(kingdom, numPlayers) {
  const victory = numPlayers <= 2 ? 8 : 12;
  const s = {
    Copper: 60 - 7 * numPlayers,
    Silver: 40,
    Gold: 30,
    Estate: victory,
    Duchy: victory,
    Province: numPlayers <= 2 ? 8 : numPlayers === 5 ? 15 : numPlayers >= 6 ? 18 : 12,
    Curse: 10 * Math.max(1, numPlayers - 1),
  };
  for (const k of kingdom) s[k] = isVictory(k) ? victory : 10;
  return s;
}
