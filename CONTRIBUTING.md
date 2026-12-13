# Sharing a song

## Suggest it

The main way onto the community page is a suggestion. [Open one](../../issues/new?template=suggest.yml) with a link to the song or repository, who made it, and one line on why. It can be your song or someone else's.

If a maintainer picks it, they add it from where it already lives, pinned to a fixed commit, and credit the maker. You don't change anything, and there is nothing to merge on your side. Suggestions with no reply close after 30 days.

Songs in a public repository are easiest to pick. A few things help:

- Put `// @title` and `// @by` lines at the top of each song (and `// @bpm`, `// @genre`, `// @key` if you like). Without them the title comes from the file name.
- One song per `.js` file, or a folder per song with a `song.js` inside (plus `notes.md` and a `cover.webp|png|jpg` if you want).
- Load your own audio from your repository. A pick may only load audio from its own repository at the pinned commit (`raw.githubusercontent.com/<you>/<repo>/<commit>/…` or `cdn.jsdelivr.net/gh/<you>/<repo>@<commit>/…`), from the standard Strudel sample sets, or from 128.computer's packs. Songs that load audio from anywhere else are left out.

## Adding a pick (maintainers)

A pick is a file `picks/<id>.json`. The id is lowercase words joined by hyphens.

One song:

```json
{"repo": "owner/name", "commit": "<40-character sha>", "path": "songs/first.js", "by": "Display name", "note": "Optional line from the curator"}
```

A collection: `path` names a folder (or `""` for the whole repository). Every top-level `*.js` file in it, and every `<folder>/song.js`, is a song. Add `title` and `description` for the collection.

```json
{"repo": "owner/name", "commit": "<40-character sha>", "path": "songs", "by": "Display name", "title": "Night songs", "description": "Optional"}
```

A single-song pick's slug is its id. A collection's songs are `<id>-<file or folder name>`. Slugs must not clash with copied songs, other picks or `reserved.json`; the check says so if they do. Songs in a collection that fail the checks are left out, and the check lists them.

To highlight songs or collections, list their slugs or ids in `featured.json`, in display order.

Every Monday [`bump.yml`](.github/workflows/bump.yml) looks for new commits on each pick's default branch and opens one pull request per pick with the new commit and its check results. Read the upstream changes and listen before merging; close it to stay where you are.

## Send a song as a pull request

For a song that doesn't live in a public repository, you can send it to be copied here. **Nothing is listed until a maintainer reviews and merges it**, and merging is entirely their call. Pull requests from outside the team that fail the checks are closed automatically, with a link to the reason.

Each song is a folder in `songs/`:

```
songs/your-song/
  song.js        the song (required)
  notes.md       liner notes in plain Markdown (optional)
  cover.webp     square cover, png or jpg also fine, up to 1 MB (optional)
  samples/       audio the song plays (optional)
    kick.wav
```

The folder name is the song's address: lowercase words joined by hyphens, not one of the names in `reserved.json` or already used by a pick.

### song.js

A normal 128.computer song, with two header lines it must have:

```js
// @title Your song
// @by your name, with Claude
// @genre House
// @bpm 124
setcpm(124/4)
```

It must only make sound. No `fetch`, no `import`, no `localStorage`, no `document`, no `window.studio`, no `eval`, no encoded strings. The check explains anything it refuses.

### Your own audio

Put it in `samples/` (wav, flac, mp3, ogg or m4a; up to 8 MB a file, 64 files, 30 MB a song) and load it from this repository:

```js
samples({hit: 'hit.wav', vox: 'vox.flac'},
  'https://raw.githubusercontent.com/128-Computer/community/main/songs/your-song/samples/')
```

Standard Strudel sounds (`bd`, `sd`, `piano`, the GitHub sample sets under `tidalcycles/`) Freesound previews (`https://cdn.freesound.org/previews/…`) and 128.computer's own packs (`samples({...}, location.origin + '/packs/room-takes/')`) work as usual. Audio from anywhere else is refused, because it could change after review.

### Send it

1. Fork this repository and add your folder on a branch. Change nothing outside `songs/`.
2. Try it first: open `https://128.computer/gh/<you>/community/<branch>/songs/<your-song>/song.js`.
3. Open a pull request. Fill in the template.
4. **Check songs** runs on every push. If it fails, the pull request is closed with a link to what it found; fix it and open a new one.
5. A maintainer may review it, listen, and merge it. It appears on the community page a minute after merging.

To check locally: `node scripts/check.mjs . --all` (Node 20 or later, nothing to install).

### Changing a song later

Open another pull request that only touches your folder. To take a song down, open one that deletes the folder, or a report issue.
