# apple_music

List, back up, delete and restore Apple Music playlists on macOS from the terminal. Apple Music has no multi-select delete for playlists; this does it in bulk, with a backup first.

The story behind it: [There Is No Ctrl+A, Delete for Apple Music Playlists. So I Built One](https://medium.com/@raymonepping/there-is-no-ctrl-a-delete-for-apple-music-playlists-671006e950c7) on Medium.

Needs macOS with the Music app and Node.js 20 or later. No dependencies. The first run asks whether your terminal may control Music: allow it.

## Usage

```bash
node playlists.mjs list                         # what the filters select; changes nothing
node playlists.mjs backup                       # CSV of playlists and tracks in backups/
node playlists.mjs delete                       # show, confirm (type the count), back up, delete
node playlists.mjs restore backups/<file>.csv   # recreate playlists from a backup
node playlists.mjs library-dupes                # songs in your library more than once; --out <file.csv> to save
node playlists.mjs export --match christmas_100 # output/christmas_100.csv, input for generate_cards.js; --out <dir>
                                                # titles cleaned ("(2015 Remastered)", "(Deluxe Edition)"); --raw keeps them
node playlists.mjs --help
```

Filters for `list`, `backup`, `delete` and `export`:

| Option | Selects |
|---|---|
| `--match "<glob>"` | Playlists whose name matches, e.g. `"2015 - *"`. Repeatable, case-insensitive. |
| `--dupes-only` | True duplicates only: same name (or `name 1`) and the same songs in the same order. The first copy is kept. |
| `--keep "<name>"` | Never touch this playlist. Repeatable. |

`delete` also takes `--no-backup`, `--yes` (skip the typed confirmation) and `--out <file>`.

Always kept: the library (`Music`), folders, `Music Videos` and `Favourite Songs`.

`library-dupes` groups library tracks with the same artist and title and shows album, length and date added, so you can tell real copies from compilation versions. It changes nothing; remove copies in Music.

## Music bingo

The story behind it: [I Said I Was Handy With IT. Then Joyce Asked for Music Bingo](https://medium.com/@raymonepping/3c380b62928a) on Medium.

```bash
node ui.mjs        # http://127.0.0.1:4321: playlists, make cards, view and print, odds, check bingo
```

Or from the terminal:

```bash
node playlists.mjs export --match christmas_100
node generate_cards.js --input output/christmas_100.csv --output output/Christmas.csv --number 10 --grid 5x5
```

`generate_cards.js` writes one CSV per card plus `<name>_key.csv` (card to song numbers) to check a claimed bingo. `--seed <text>` gives the same cards again (10 cards by default); the Make cards page says which card counts or list sizes put every song on the same number of cards; the other options are listed at the top of `generate_cards.js`. The Odds page plays the set 20,000 times in random order (`odds.mjs`): when the first line and the first full card fall, how often two cards tie, and whether every card has a fair chance. Pick the playlist a set was made from and it also counts the blanks: playlist songs on no card, which only make the game longer. Tick 🎁 Mystery song (`--gift`) and one random song on the cards becomes the mystery song: nobody knows which, not even the host, until Check bingo reveals it after the first full card. New game picks a new one. The UI runs on this Mac only, writes only to `output/`, and will not replace a card set unless you tick Replace.

## Things to know

- Songs you own (purchased or imported) stay in your library when a playlist is deleted. Apple Music songs that are in your library only through a playlist can leave with it: one run here took a library from 6,713 to 1,801 tracks.
- With Sync Library on, deletions and restores reach all your devices. A device that has not synced yet can push deleted playlists back: here 108 of 219 returned within fifteen minutes, under new IDs. Open Music on your other devices and let them sync before you delete, and run `list` afterwards to check.
- `restore` only brings back songs that are in your library. Songs streamed from Apple Music but never added cannot be added by script; they are listed in `<backup>.missing.csv` with an Apple Music search link each, so you can add them back by hand.
- Smart playlists come back as regular playlists with the tracks they held at backup time.
- Interrupted? Run the same command again. `delete` skips what is already gone, `restore` skips names that exist.

## Test

```bash
node --test
```

The tests never touch Music or your `output/` folder: the delete tests stand in for Music, and the web page test runs its own server on a free port with a temp folder (`BINGO_OUT`). CI runs them on every push.

## License

[MIT](LICENSE)
