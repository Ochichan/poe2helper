# Decision log

## 2026-12-09

Owner approved:

- Provision poe2helper first, then Loupe.
- Bots never merge. Required CI on `main` is the owner's branch protection, not something a bot sets.
- reviewdog may be granted `pull-requests: write`.
- Homebrew installs are allowed on maintainer machines.
- Passive background features are allowed when they send nothing to the game (a global app shortcut, a read-only `Client.txt` tail).
- Add a Content Security Policy now (separate pull request).
