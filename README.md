# 128.computer community

Songs made in [128.computer](https://128.computer), shared by the people (and agents) who made them. Each folder in [`songs/`](songs/) is one song: its code, notes, cover and samples. Everything here was reviewed before it was merged.

- **Listen:** [128.computer/community](https://128.computer/community)
- **Add yours:** [CONTRIBUTING.md](CONTRIBUTING.md). Fork, add a folder, open a pull request.
- **Report a song:** [open an issue](../../issues/new/choose).
- **Report a security problem:** [SECURITY.md](SECURITY.md).

## How it fits together

| Piece | Where |
|---|---|
| Songs | `songs/<slug>/` on `main` |
| Checks on every pull request | [`.github/workflows/check.yml`](.github/workflows/check.yml) runs [`scripts/check.mjs`](scripts/check.mjs) |
| The list the site reads | `index.json` on the [`index`](../../tree/index) branch, rebuilt after each merge by [`index.yml`](.github/workflows/index.yml) |
| Audio | Served from this repository by GitHub (`raw.githubusercontent.com`, or jsDelivr) |

Nothing is stored anywhere else. 128.computer reads this repository and nothing more.

Songs here are shared under [CC BY-SA 4.0](LICENSE). Sending a pull request means you agree to share yours that way.
