---
name: "media"
description: "Fast CLI (`media`) for supplying real photos, generated drawings/illustrations, and rasterized SVGs. Use whenever you need to fetch a photo of a real object/place/species, generate a quick sketch/illustration via fal.ai FLUX.1 Schnell, or render an SVG diagram to PNG locally."
---

# Media CLI (`media`)

Use the `media` CLI on `$PATH` to supply images quickly. By default it prints the absolute local file path to stdout and caches results in `~/.cache/media-cli`.

## Choosing the Right Subcommand

1. **Real-world photos (fastest, free, <1.5s cold / ~1ms cached):**
   ```sh
   media photo "<query>" [-o <dest>] [--json]
   ```
   - `auto` tries Pexels/Unsplash (if keyed) → Wikipedia (best for named objects, animals, landmarks) → Openverse (best for general scenes) → Wikimedia Commons → fal.ai fallback (if `FAL_KEY` is set).
   - Use `--source openverse` for lifestyle/scene photos, `--source wikipedia` for canonical encyclopedia subjects, or `--index 1` for an alternate result.
   - Use `--gen` to force photorealistic generation via fal.ai FLUX.1 Schnell.

2. **Freeform drawings & illustrations (~1–2s, requires `FAL_KEY`):**
   ```sh
   media draw "<prompt>" [--style sketch|lineart|watercolor|cartoon|diagram|none] [--fast] [-o <dest>]
   ```
   - Defaults to `--style sketch` at `square_hd`. Add `--fast` for 512px (`square`) when speed matters most.
   - Use `--size landscape|portrait|wide|square|square_hd` to match layout needs.

3. **Structured diagrams, charts, or icons (instant, local, free):**
   ```sh
   media svg [file|-] [--width <px>] [--bg white] [-o <dest>]
   ```
   - Pipe raw SVG on stdin (`cat <<'EOF' | media svg --width 800 -o out.png`) to rasterize locally via `rsvg-convert`.
   - Prefer `media svg` over `media draw` whenever exact labels, geometry, or zero latency are required.

## Useful Flags

- `--show` — render the image inline in the terminal via `chafa` (printed to stderr so stdout stays clean)
- `--cols <n>` — terminal width in columns for `--show` (default: `60`)
- `-o, --out <path>` — write/copy directly to a target path
- `--json` — print `{ path, source, url, width, height, attribution, cached, ms }`
- `--url-only` — print remote URL without downloading (`photo` / `draw`)
- `--no-cache` — force a fresh fetch or generation

## Troubleshooting

- If `media` is not found, ensure `~/.local/bin` is on `$PATH` or run `npm run build` in the `media-cli` repo and symlink `dist/cli.mjs` to `~/.local/bin/media`.
- If `media draw` or `media photo --gen` fails with missing `FAL_KEY`, inform the user that `FAL_KEY` must be exported.
