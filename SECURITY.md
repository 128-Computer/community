# Security

Songs are JavaScript. When someone opens a song in 128.computer, its code runs in their browser. That is why every song here, copied or picked, is reviewed before it is listed, and why the checks refuse code that does anything other than make sound.

## Report a problem

If a song, or a way of writing one, gets past the checks and reaches anything other than audio (the page, the browser's storage, the network, the studio, a connected folder), report it privately through [a security advisory](https://github.com/128-Computer/community/security/advisories/new). Don't open a public issue or pull request that shows how.

## What a listed song has been through

1. `scripts/check.mjs` reads the files without running them. It refuses network calls, code loading, storage, page and studio access, encoded text, hidden characters, keys and tokens, and audio from anywhere but the song's own repository and the shared sample sets. Lines that need a careful look are flagged for the reviewer.
2. A maintainer reads the whole song, opens it in the studio, and listens to it.
3. The studio still shows its check before any shared song plays.

The checks run from the main branch, never from the pull request, and with read-only access.

Picks point at someone else's repository, pinned to one full commit SHA, so what was reviewed is what plays. The checks fetch that commit with `git fetch --depth 1` and read its files straight out of git: nothing from it is run, and symlinks, submodules and LFS files are ignored. A newer commit only goes live through a pull request that a maintainer reviews and merges; nothing merges automatically.

Pull requests from outside the team that fail the checks are closed by a workflow that only reads the run's result through the API. It never checks out or runs the pull request.
