# media-cli

Fast, zero-dependency CLI (and agent skill) for supplying photos, drawings, and rasterized SVGs.

## Features

- **`media photo <query>`** — Fast real-world photo retrieval via Wikipedia, Openverse, and Wikimedia Commons (no API keys required), plus optional Pexels, Unsplash, and `--gen` (free via Pollinations.ai, or fal.ai if `FAL_KEY` is set).
- **`media draw <prompt>`** — Free sketch/lineart/watercolor/cartoon/diagram generation via Pollinations.ai (no API key required; automatically upgrades to fal.ai FLUX.1 Schnell if `FAL_KEY` is set).
- **`media svg [file|-]`** — Instant local SVG → PNG rasterization via `rsvg-convert`.
- **`media view <file>` / `--view`** — Native macOS floating, non-focus-stealing, reusable single-window viewport with placement presets (`top-right`, `bottom-right`, `right-half`, etc.), custom geometry (`--rect`), and persistent config (`media viewport config|move|save|status|close`).
- **Built-in cache** — Caches by normalized parameter hash in `~/.cache/media-cli` (~1ms on repeat calls).

## Install

```sh
git clone git@github.com:3ackson/media-cli.git
cd media-cli
chmod +x dist/cli.mjs
ln -sf "$(pwd)/dist/cli.mjs" ~/.local/bin/media
```

To rebuild from TypeScript source (requires [Bun](https://bun.sh)):

```sh
npm run build
```

### Install as an Agent Skill

This repo includes [SKILL.md](./SKILL.md) at the root. Symlink it into your agent skills directory:

```sh
ln -sfn "$(pwd)" ~/.gemini/skills/media
ln -sfn "$(pwd)" ~/.claude/skills/media
```

## Usage

```sh
# Fetch a real photo (prints local file path; add --show to render inline via chafa)
media photo "golden retriever" --show
media photo "espresso machine" --source openverse -o espresso.jpg
media photo "cyberpunk diner" --gen

# Generate a drawing (free, no API key required)
media draw "cat riding a bike" --show
media draw "cpu pipeline" --style lineart --fast --json

# Render SVG from stdin to PNG locally (requires librsvg / rsvg-convert)
echo '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><circle cx="100" cy="50" r="40" fill="#111"/></svg>' | media svg -o dot.png
```

## Environment Variables

| Variable | Purpose |
| :--- | :--- |
| `FAL_KEY` | Optional: use fal.ai FLUX.1 Schnell for `media draw` and `media photo --gen` |
| `PEXELS_API_KEY` | Optional: enables Pexels in `media photo` |
| `UNSPLASH_ACCESS_KEY` | Optional: enables Unsplash in `media photo` |
| `MEDIA_CACHE_DIR` | Optional: override cache directory (default `~/.cache/media-cli`) |
