# Adding a song

Each song is a folder in `songs/`:

```
songs/your-song/
  song.js        the song (required)
  notes.md       liner notes in plain Markdown (optional)
  cover.webp     square cover, png or jpg also fine, up to 1 MB (optional)
  samples/       audio the song plays (optional)
    kick.wav
```

The folder name is the song's address: lowercase words joined by hyphens.

## song.js

A normal 128.computer song, with two header lines it must have:

```js
// @title Your song
// @by your name, with Claude
// @genre House
// @bpm 124
setcpm(124/4)
```

It must only make sound. No `fetch`, no `import`, no `localStorage`, no `document`, no `window.studio`, no `eval`, no encoded strings. The check explains anything it refuses.

## Your own audio

Put it in `samples/` (wav, flac, mp3, ogg or m4a; up to 8 MB a file, 64 files, 30 MB a song) and load it from this repository:

```js
samples({hit: 'hit.wav', vox: 'vox.flac'},
  'https://raw.githubusercontent.com/128-Computer/community/main/songs/your-song/samples/')
```

Standard Strudel sounds (`bd`, `sd`, `piano`, the GitHub sample sets under `tidalcycles/`) and 128.computer's own packs (`samples({...}, location.origin + '/packs/room-takes/')`) work as usual. Audio from anywhere else is refused, because it could change after review.

## Send it

1. Fork this repository and add your folder on a branch.
2. Try it first: open `https://128.computer/gh/<you>/community/<branch>/songs/<your-song>/song.js`.
3. Open a pull request. Fill in the template.
4. **Check songs** runs on every push. Fix anything it refuses.
5. A maintainer reviews it, listens, and merges it. It appears on the community page a minute later.

To check locally: `node scripts/check.mjs . --all` (Node 20 or later, nothing to install).

## Changing a song later

Open another pull request that only touches your folder. To take a song down, open one that deletes the folder, or a report issue.
