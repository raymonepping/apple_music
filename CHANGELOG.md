# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `export` command: a playlist as `output/<playlist>.csv` for the card generator.
- `generate_cards.js`: music bingo cards with balanced songs and limited overlap between cards.
- `ui.mjs`: local web page to export, generate, view and print cards.
- `export --raw`: keep Music's titles as they are.
- Page footer with signature and links, in the style of the Vault labs but made for a party.
- Odds page (`odds.mjs`): simulated games per card set: songs until the first line and full card, ties, and each card's chance to win.
- Odds page reads the playlist a set was made from: songs on a card, blanks (playlist songs on no card), cards per song and the most songs two cards share. Sets made in the UI remember their playlist.
- Make cards: a line under the grid says how the squares fill the list (every song on as many cards, some on one card more, or blanks) and which card counts or list sizes fit evenly.
- Mystery song 🎁 (`--gift`, a tick box on Make cards): one random song on the cards, kept in `<set>_gift.csv` and named by nobody, not the log, the printed cards or the host's screen. Check bingo reveals it, and the cards that have it, after the first full card; click a card number to see that card with the mystery square marked 🎁. New game picks a new mystery song (never the last one), so replaying a set keeps the surprise. The cards are the same with or without it; replacing a set without it removes the old one.
- Tests for the web page's guards (`ui.test.mjs`: only this Mac, only `output/`, JSON-only posts, no replace without Replace, the mystery song stays secret until a card is full) and for delete safety (built-in playlists kept, backup on disk before the first delete, nothing deleted on a failed read, an unwritable backup or no terminal to confirm in), with a stand-in for Music. `BINGO_OUT` points the page at another folder.
- CI runs `node --test` on every push and pull request.
### Changed
- Default is 10 cards (was 12).
- Check bingo: "Check card" with an empty card number asks for a number (it said `No card  in "<set>"`).
- When the squares do not divide evenly over the songs, every card now gets its share of the songs that are on one card more. Before, the last cards got only those songs, shared more with other cards and won less often (100 songs on 10 cards: 8.6% instead of 10%). Such sets come out different for the same seed; sets that divide evenly do not change.
- `export` cleans song and album titles ("(2015 Remastered)", "(Deluxe Edition)", "(feat. ...)") with the card generator's rules.
- Check bingo: "New game" sits next to the card set (was below the song list), shows how many ticks it clears, and is greyed out when there is nothing to clear.
- Replacing a card set also clears that set's ticks, so a new set never starts with the last game's songs marked.
- Clean titles drops a space before `?` and `!` ("Why ?" becomes "Why?"), and is on by default in the UI.
- On a phone the step bar scrolls inside its row instead of widening the page, and the footer ends the page instead of covering a fifth of the screen.
- CONTRIBUTING describes this repository (it was generic template text).
### Deprecated
### Removed
### Fixed
- Accessibility (axe WCAG 2.1 AA, 0 violations on all five pages at 1440 and 390 px): Prev and Next are named by their visible text, and the scrolling tables can be reached and scrolled with the keyboard.
### Security
