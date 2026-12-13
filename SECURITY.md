# Security

Songs are JavaScript. When someone opens a song in 128.computer, its code runs in their browser. That is why every song here is reviewed before it is merged, and why the checks refuse code that does anything other than make sound.

## Report a problem

If a song, or a way of writing one, gets past the checks and reaches anything other than audio (the page, the browser's storage, the network, the studio, a connected folder), report it privately through [a security advisory](https://github.com/128-Computer/community/security/advisories/new). Don't open a public issue or pull request that shows how.

## What a merged song has been through

1. `scripts/check.mjs` reads the files without running them. It refuses network calls, code loading, storage, page and studio access, encoded text, hidden characters, keys and tokens, and audio from outside this repository. Lines that need a careful look are flagged for the reviewer.
2. A maintainer reads the whole song, opens it in the studio, and listens to it.
3. The studio still shows its check before any shared song plays.

The checks run from the main branch, never from the pull request, and with read-only access.
