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
### Changed
- `export` cleans song and album titles ("(2015 Remastered)", "(Deluxe Edition)", "(feat. ...)") with the card generator's rules.
- Check bingo: "New game" sits next to the card set (was below the song list), shows how many ticks it clears, and is greyed out when there is nothing to clear.
- Replacing a card set also clears that set's ticks, so a new set never starts with the last game's songs marked.
- Clean titles drops a space before `?` and `!` ("Why ?" becomes "Why?"), and is on by default in the UI.
### Deprecated
### Removed
### Fixed
### Security
