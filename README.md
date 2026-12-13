# 128.computer community

Songs made in [128.computer](https://128.computer) and Strudel, chosen by the maintainers. The community page shows only what a maintainer has picked: nothing is listed because someone sent it.

- **Listen:** [128.computer/community](https://128.computer/community)
- **Suggest a song** (yours or someone else's): [open a suggestion](../../issues/new?template=suggest.yml). A link, who made it, and one line on why.
- **Report a song:** [open an issue](../../issues/new?template=report.yml).
- **Report a security problem:** [SECURITY.md](SECURITY.md).

## How a song gets on the page

1. **Picks.** Most songs stay where they are, in their maker's public GitHub repository. A maintainer adds a file to [`picks/`](picks/) that points at the song (or a folder of songs) and pins it to one commit. The maker does nothing. Later changes upstream show up as a pull request here, and only go live once a maintainer merges it.
2. **Copied songs.** Someone without a public repository can send their song as a pull request into [`songs/`](songs/). It's listed only once a maintainer has reviewed and merged it. See [CONTRIBUTING.md](CONTRIBUTING.md).

[`featured.json`](featured.json) holds the maintainers' highlights, in display order. [`reserved.json`](reserved.json) lists names the studio's own library already uses.

## How it fits together

| Piece | Where |
|---|---|
| Copied songs | `songs/<slug>/` on `main` |
| Picks | `picks/<id>.json`, each pinned to a commit of a public repository |
| Highlights and reserved names | `featured.json`, `reserved.json` |
| Checks on every pull request | [`check.yml`](.github/workflows/check.yml) runs [`scripts/check.mjs`](scripts/check.mjs) on copied songs and on picks at their pinned commit |
| The list the site reads | `index.json` on the [`index`](../../tree/index) branch, rebuilt after each merge by [`index.yml`](.github/workflows/index.yml) |
| Updates to picks | [`bump.yml`](.github/workflows/bump.yml) opens a pull request per pick once a week when its repository has moved on |
| Housekeeping | [`close-failed.yml`](.github/workflows/close-failed.yml) closes outside pull requests that fail the checks; [`stale-suggestions.yml`](.github/workflows/stale-suggestions.yml) closes suggestions after 30 quiet days |
| Audio | Served by GitHub (`raw.githubusercontent.com`, or jsDelivr) from this repository, or from a pick's own repository at its pinned commit |

128.computer reads this repository, and the picked repositories at their pinned commits, and nothing more.

To run the checks and tests locally (Node 20 or later, nothing to install): `node scripts/check.mjs . --all` and `node --test test/`.

Songs here are shared under [CC BY-SA 4.0](LICENSE). Sending a pull request means you agree to share yours that way.
