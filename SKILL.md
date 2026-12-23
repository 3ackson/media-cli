---
name: "media"
description: "Fast, free CLI (`media`) for supplying real photos, generated drawings/illustrations, and rasterized SVGs with zero API keys required. Use whenever you need to fetch a photo of a real object/place/species, generate a quick sketch/illustration, or render an SVG diagram to PNG locally."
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

2. **Freeform drawings & illustrations (free, no API key required):**
   ```sh
   media draw "<prompt>" [--style sketch|lineart|watercolor|cartoon|diagram|none] [--fast] [-o <dest>]
   ```
   - Uses free Pollinations.ai by default (or fal.ai FLUX.1 Schnell if `FAL_KEY` is exported).
   - Defaults to `--style sketch` at `square_hd`. Add `--fast` for 512px (`square`) when speed matters most.
   - Use `--size landscape|portrait|wide|square|square_hd` to match layout needs.

3. **Structured diagrams, charts, or icons (instant, local, free):**
   ```sh
   media svg [file|-] [--width <px>] [--bg white] [-o <dest>]
   ```
   - Pipe raw SVG on stdin (`cat <<'EOF' | media svg --width 800 -o out.png`) to rasterize locally via `rsvg-convert`.
   - Prefer `media svg` over `media draw` whenever exact labels, geometry, or zero latency are required.

4. **Displaying images in a positioned macOS viewport (never blocks the screen or steals focus):**
   - Pass `--view` to `photo`, `draw`, or `svg`, or run `media view <file>` for any local image.
   - Always prefer `--view` / `media view` over `open <file>` (Preview.app) so images appear in a single reusable, non-focus-stealing floating panel at the user's configured screen placement instead of covering their terminal.
   - Override placement or size per call with `--place <preset>` (`top-left`, `top-right`, `bottom-left`, `bottom-right`, `left-half`, `right-half`, `top-half`, `bottom-half`, `center`), `--viewport-size <WxH>` (px or `%`, e.g. `480x360`, `30%x36%`), or `--rect <x,y,w,h>`.
   - Configure or manage the viewport:
     ```sh
     media viewport config --place top-right --size 30%x36%   # save default placement & size
     media viewport config --rect 960,40,480,360              # save explicit pixel/percent bounds
     media viewport move --place bottom-right [--save]        # move open viewport (optionally save)
     media viewport save                                      # save current manually dragged/resized bounds
     media viewport status                                    # inspect current state & bounds
     media viewport close                                     # close the viewport window
     ```

## Useful Flags

- `--view` / `--open` — display the image in the positioned, non-focus-stealing macOS viewport
- `--place <preset>` / `--viewport-size <WxH>` / `--rect <x,y,w,h>` — control viewport placement and sizing
- `--margin <px>` / `--screen <n>` / `--no-float` / `--opacity <0.1-1.0>` — fine-tune viewport window behavior
- `--show` — render the image inline in the terminal via `chafa` (printed to stderr so stdout stays clean)
- `--cols <n>` — terminal width in columns for `--show` (default: `60`)
- `-o, --out <path>` — write/copy directly to a target path
- `--json` — print `{ path, source, url, width, height, attribution, cached, ms }`
- `--url-only` — print remote URL without downloading (`photo` / `draw`)
- `--no-cache` — force a fresh fetch or generation

## Troubleshooting

- If `media` is not found, ensure `~/.local/bin` is on `$PATH` or run `npm run build` in the `media-cli` repo and symlink `dist/cli.mjs` to `~/.local/bin/media`.
