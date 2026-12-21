# Dominion Advisor

Monte Carlo move advice for Dominion (Base set, 2nd edition) from a [dominion.games](https://dominion.games) game log.

**Use it:** open the GitHub Pages site, paste the game log, tick the 10 kingdom cards, and press **Find best move**.

## What it does

- Replays the log to track every player's cards and zones (hand, draw pile, discard, play), including cards known to be on top of your deck.
- Shows what is left in your draw pile and the chance of each card being in your next hand.
- For each candidate move (which Action to play next, or what to buy), plays thousands of games to the end with random deals consistent with what you know, and ranks moves by win chance and average VP margin.
- Opponents are simulated by copying the buys they were seen making with similar money at a similar stage of the game.

## Limits

- Base set 2nd edition cards only.
- Sub-choices inside a card (Chapel trashes, Remodel gains, Sentry) are made by the built-in bot.
- Advice is one decision at a time; re-paste the log after each move.

## Development

Plain ES modules, no build step. `npm test` runs the parser and search tests with Node 18+.
Serve locally with `python3 -m http.server` and open http://localhost:8000.

## Auto-play against the site's bots

`autoplay.html` gives a bookmarklet that runs the advisor on the dominion.games game page and makes the moves itself. It acts only in unrated games where every opponent is a built-in bot, and pauses for any choice it doesn't know how to make. The site's terms ban bots, so it is for bot games only and at your own risk.
