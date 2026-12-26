# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-26

### Added

- mark the mystery song on the card after the reveal
- mystery song, hidden until the first full card
- odds page counts blanks from the playlist a set was made from
- music bingo odds page, clean export, fixed footer
- music bingo: export playlists, generate cards, local page to print and check bingo
- Apple Music search links in missing.csv, library-dupes report; fix song matching with padded names; warn that streamed songs can leave with playlists

### Fixed

- New game picks a new mystery song
- Check card with an empty number asks for one
- library-dupes and restore work on an empty library
- back up empty playlists instead of failing; name the playlist when a backup read fails
- keep progress on one line for long playlist names; drop unused .env.example

### Changed

- link the Medium article; Sync Library brought playlists back within fifteen minutes
- move library-dupes next to usage; warn that Sync Library can bring deleted playlists back
- README with usage; ignore playlist backups
