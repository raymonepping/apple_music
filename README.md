# apple_music

List, back up, delete and restore Apple Music playlists on macOS from the terminal. Apple Music has no multi-select delete for playlists; this does it in bulk, with a backup first.

Needs macOS with the Music app and Node.js 20 or later. No dependencies. The first run asks whether your terminal may control Music: allow it.

## Usage

```bash
node playlists.mjs list                         # what the filters select; changes nothing
node playlists.mjs backup                       # CSV of playlists and tracks in backups/
node playlists.mjs delete                       # show, confirm (type the count), back up, delete
node playlists.mjs restore backups/<file>.csv   # recreate playlists from a backup
node playlists.mjs --help
```

Filters for `list`, `backup` and `delete`:

| Option | Selects |
|---|---|
| `--match "<glob>"` | Playlists whose name matches, e.g. `"2015 - *"`. Repeatable, case-insensitive. |
| `--dupes-only` | True duplicates only: same name (or `name 1`) and the same songs in the same order. The first copy is kept. |
| `--keep "<name>"` | Never touch this playlist. Repeatable. |

`delete` also takes `--no-backup`, `--yes` (skip the typed confirmation) and `--out <file>`.

Always kept: the library (`Music`), folders, `Music Videos` and `Favourite Songs`.

## Things to know

- Deleting a playlist never deletes songs from your library.
- With Sync Library on, deletions and restores reach all your devices.
- `restore` only brings back songs that are in your library. Songs streamed from Apple Music but never added cannot be added by script; they are listed in `<backup>.missing.csv` so you can find them by hand.
- Smart playlists come back as regular playlists with the tracks they held at backup time.
- Interrupted? Run the same command again. `delete` skips what is already gone, `restore` skips names that exist.

## Test

```bash
node --test
```

## License

[MIT](LICENSE)
