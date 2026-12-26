# Contributing

Issues and pull requests are welcome. This is a small tool with one maintainer.

1. Fork the repository and branch from `main`.
2. Keep to the style of the file you change: plain Node.js, no dependencies.
3. Add or update a test for what you change, and run `node --test`. CI runs the same on every push and pull request.
4. Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`).
5. Open a pull request against `main` saying what changed and why.

Test fixtures are synthetic ("Artist 1", "Song 1"): never commit a real playlist export, backup or card set. `output/`, `input/` and `backups/` are git-ignored for that reason.

Never commit secrets: a gitleaks workflow scans every push. Report a security problem privately through the repository's Security tab, not in a public issue.
