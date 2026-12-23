#!/usr/bin/env node
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  CACHE_DIR,
  cacheKey,
  copyIfRequested,
  downloadToFile,
  extFromMimeOrUrl,
  readCacheMeta,
  showInTerminal,
  writeCacheMeta,
  type MediaResult,
} from "./utils.ts";
import {
  searchOpenverse,
  searchPexels,
  searchUnsplash,
  searchWikimedia,
  searchWikipedia,
} from "./providers/photos.ts";
import {
  buildPollinationsUrl,
  generateFalFluxSchnell,
  type DrawStyle,
  type SizePreset,
} from "./providers/fal.ts";
import { renderSvg } from "./providers/svg.ts";
import {
  CONFIG_PATH,
  closeViewport,
  getViewportStatus,
  moveViewport,
  resolveViewportOptions,
  showInViewport,
  updateSavedViewportConfig,
  type ViewportConfig,
} from "./viewport.ts";

const HELP = `media — fast photo retrieval, drawing generation, SVG rendering, and positioned macOS viewport

Usage:
  media photo <query> [options]     Fetch a real photo (Wikipedia/Openverse/Wikimedia, or --gen)
  media draw <prompt> [options]     Generate a free drawing/illustration (Pollinations.ai, or fal.ai if FAL_KEY set)
  media svg [file|-] [options]      Render SVG (file or stdin) to PNG locally via rsvg-convert
  media view <file> [options]       Display an existing image in the positioned macOS viewport
  media viewport <action> [opts]    Manage viewport placement/sizing (config | move | save | status | close)

Common options:
  -o, --out <path>        Save/copy result to a specific file path
  --view, --open          Display image in the reusable, non-focus-stealing macOS viewport
  --place <preset>        Viewport placement: top-left|top-right|bottom-left|bottom-right|left-half|right-half|top-half|bottom-half|center
  --viewport-size <WxH>   Viewport size in px or % (e.g. 480x360, 30%x36%, auto)
  --rect <x,y,w,h>        Explicit viewport bounds from top-left (px or %, or WxH+X+Y)
  --margin <px>           Screen edge margin for presets (default: 16)
  --screen <n>            Target display index (0-based)
  --no-float              Do not keep viewport floating above other windows
  --opacity <0.1-1.0>     Viewport window opacity (default: 1.0)
  --show                  Render image inline in the terminal via chafa (written to stderr)
  --cols <n>              Terminal width in columns for --show (default: 60)
  --json                  Output structured JSON metadata instead of just the file path
  --no-cache              Bypass local cache (~/.cache/media-cli)
  --url-only              Print image URL without downloading (photo/draw)
  -h, --help              Show this help

Photo options:
  --source <src>          auto | wikipedia | openverse | wikimedia | pexels | unsplash | gen (default: auto)
  --gen                   Shortcut for --source gen (photorealistic FLUX.1 Schnell)
  --width <px>            Target thumbnail width for Wikimedia (default: 1280)
  --index <n>             Pick the Nth search result (0-based, default: 0)

Draw options:
  --style <style>         sketch | lineart | watercolor | cartoon | diagram | none (default: sketch)
  --size <preset>         square | square_hd | landscape | portrait | wide (default: square_hd)
  --fast                  Use 512px (square) for fastest generation
  --provider <p>          auto | pollinations | fal (default: auto — free Pollinations.ai unless FAL_KEY is set)
  --seed <n>              Optional seed for reproducibility

SVG options:
  --width <px>            Output width in pixels
  --height <px>           Output height in pixels
  --bg <color>            Background color (e.g. white, #ffffff)
  --format <fmt>          png | svg (default: png)

Viewport actions ('media viewport <action>'):
  config [opts]           Show or save default placement/sizing in ~/.config/media-cli/config.json (--reset to restore defaults)
  move [opts]             Reposition/resize the open viewport immediately (add --save to persist as default)
  save                    Capture the open viewport's current dragged/resized bounds and save as default
  status                  Print current viewport state and window geometry
  close                   Close the viewport window

Environment variables:
  FAL_KEY                 Optional: use fal.ai FLUX.1 Schnell for 'draw' and 'photo --gen'
  PEXELS_API_KEY          Optional: enables Pexels in 'photo'
  UNSPLASH_ACCESS_KEY     Optional: enables Unsplash in 'photo'
  MEDIA_CACHE_DIR         Optional: override cache directory
  MEDIA_VIEWPORT_PLACE    Optional: default viewport placement preset
  MEDIA_VIEWPORT_SIZE     Optional: default viewport size (e.g. 30%x36%, 480x360)
  MEDIA_VIEWPORT_RECT     Optional: default explicit viewport bounds (x,y,w,h)
`;

interface EmitOpts {
  json?: boolean;
  show?: boolean;
  cols?: number;
  view?: boolean;
  viewport?: Partial<ViewportConfig>;
  title?: string;
}

function extractViewportOverrides(values: Record<string, string | boolean | undefined>, allowSizeFlag = false): Partial<ViewportConfig> {
  const overrides: Partial<ViewportConfig> = {};
  if (typeof values.place === "string") overrides.place = values.place;
  if (typeof values["viewport-size"] === "string") overrides.size = values["viewport-size"];
  else if (allowSizeFlag && typeof values.size === "string") overrides.size = values.size;
  if (typeof values.rect === "string") overrides.rect = values.rect;
  if (typeof values.margin === "string") overrides.margin = Number(values.margin);
  if (typeof values.screen === "string") overrides.screen = Number(values.screen);
  if (typeof values.opacity === "string") overrides.opacity = Number(values.opacity);
  if (values["no-float"] === true) overrides.float = false;
  else if (values.float === true) overrides.float = true;
  return overrides;
}

const COMMON_VIEWPORT_OPTIONS = {
  view: { type: "boolean", default: false },
  open: { type: "boolean", default: false },
  place: { type: "string" },
  "viewport-size": { type: "string" },
  rect: { type: "string" },
  margin: { type: "string" },
  screen: { type: "string" },
  float: { type: "boolean" },
  "no-float": { type: "boolean", default: false },
  opacity: { type: "string" },
} as const;

async function emit(result: MediaResult, opts: EmitOpts): Promise<void> {
  if (opts.show) {
    showInTerminal(result.path, opts.cols ?? 60);
  }
  if (opts.view) {
    await showInViewport(result.path, opts.viewport, opts.title);
  }
  if (opts.json) {
    console.log(JSON.stringify(result));
  } else {
    console.log(result.path);
  }
}

async function cmdPhoto(rawArgs: string[]): Promise<void> {
  const start = Date.now();
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      show: { type: "boolean", default: false },
      cols: { type: "string", default: "60" },
      json: { type: "boolean", default: false },
      "no-cache": { type: "boolean", default: false },
      "url-only": { type: "boolean", default: false },
      source: { type: "string", default: "auto" },
      gen: { type: "boolean", default: false },
      width: { type: "string", default: "1280" },
      index: { type: "string", default: "0" },
      size: { type: "string", default: "landscape" },
      help: { type: "boolean", short: "h", default: false },
      ...COMMON_VIEWPORT_OPTIONS,
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(positionals.length === 0 && !values.help ? 1 : 0);
  }

  const query = positionals.join(" ").trim();
  const source = values.gen ? "gen" : (values.source ?? "auto");
  const width = Number(values.width) || 1280;
  const index = Number(values.index) || 0;
  const size = (values.size ?? "landscape") as SizePreset;
  const emitOpts: EmitOpts = {
    json: !!values.json,
    show: !!values.show,
    cols: Number(values.cols) || 60,
    view: !!(values.view || values.open),
    viewport: extractViewportOverrides(values),
    title: query,
  };

  const key = cacheKey({ cmd: "photo", query, source, width, index, size });
  if (!values["no-cache"] && !values["url-only"]) {
    const cached = readCacheMeta(key);
    if (cached) {
      const finalPath = copyIfRequested(cached.path, values.out);
      await emit({ ...cached, path: finalPath, cached: true, ms: Date.now() - start }, emitOpts);
      return;
    }
  }

  if (source === "gen") {
    const useFal = Boolean(process.env.FAL_KEY);
    const gen = useFal
      ? await generateFalFluxSchnell({ prompt: query, photo: true, size, format: "jpeg" })
      : { ...buildPollinationsUrl({ prompt: query, photo: true, size }), contentType: "image/jpeg" };
    if (values["url-only"]) {
      console.log(gen.url);
      return;
    }
    const ext = extFromMimeOrUrl(gen.contentType, gen.url);
    const cachePath = join(CACHE_DIR, `${key}.${ext}`);
    await downloadToFile(gen.url, cachePath);
    const meta = {
      path: cachePath,
      source: useFal ? "fal:flux-schnell" : "pollinations",
      url: gen.url,
      width: gen.width,
      height: gen.height,
    };
    writeCacheMeta(key, meta);
    const finalPath = copyIfRequested(cachePath, values.out);
    await emit({ ...meta, path: finalPath, cached: false, ms: Date.now() - start }, emitOpts);
    return;
  }

  let candidate = null;
  if (source === "pexels") {
    candidate = await searchPexels(query, index);
  } else if (source === "unsplash") {
    candidate = await searchUnsplash(query, index);
  } else if (source === "wikipedia") {
    candidate = await searchWikipedia(query, width, index);
  } else if (source === "openverse") {
    candidate = await searchOpenverse(query, index);
  } else if (source === "wikimedia") {
    candidate = await searchWikimedia(query, width, index);
  } else {
    // auto: Pexels/Unsplash if configured -> Wikipedia -> Openverse -> Wikimedia -> fal.ai fallback
    if (process.env.PEXELS_API_KEY) {
      candidate = await searchPexels(query, index).catch(() => null);
    }
    if (!candidate && process.env.UNSPLASH_ACCESS_KEY) {
      candidate = await searchUnsplash(query, index).catch(() => null);
    }
    if (!candidate) {
      candidate = await searchWikipedia(query, width, index).catch(() => null);
    }
    if (!candidate) {
      candidate = await searchOpenverse(query, index).catch(() => null);
    }
    if (!candidate) {
      candidate = await searchWikimedia(query, width, index).catch(() => null);
    }
  }

  if (!candidate) {
    if (source === "auto" && process.env.FAL_KEY) {
      const gen = await generateFalFluxSchnell({ prompt: query, photo: true, size, format: "jpeg" });
      if (values["url-only"]) {
        console.log(gen.url);
        return;
      }
      const cachePath = join(CACHE_DIR, `${key}.jpg`);
      await downloadToFile(gen.url, cachePath);
      const meta = {
        path: cachePath,
        source: "fal:flux-schnell",
        url: gen.url,
        width: gen.width,
        height: gen.height,
      };
      writeCacheMeta(key, meta);
      const finalPath = copyIfRequested(cachePath, values.out);
      await emit({ ...meta, path: finalPath, cached: false, ms: Date.now() - start }, emitOpts);
      return;
    }
    throw new Error(`No photo found for "${query}". Try --gen to generate one via fal.ai.`);
  }

  if (values["url-only"]) {
    console.log(candidate.url);
    return;
  }

  const ext = extFromMimeOrUrl(candidate.mime, candidate.url);
  const cachePath = join(CACHE_DIR, `${key}.${ext}`);
  await downloadToFile(candidate.url, cachePath);
  const meta = {
    path: cachePath,
    source: candidate.source,
    url: candidate.url,
    width: candidate.width,
    height: candidate.height,
    attribution: candidate.attribution,
  };
  writeCacheMeta(key, meta);
  const finalPath = copyIfRequested(cachePath, values.out);
  await emit({ ...meta, path: finalPath, cached: false, ms: Date.now() - start }, emitOpts);
}

async function cmdDraw(rawArgs: string[]): Promise<void> {
  const start = Date.now();
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      show: { type: "boolean", default: false },
      cols: { type: "string", default: "60" },
      json: { type: "boolean", default: false },
      "no-cache": { type: "boolean", default: false },
      "url-only": { type: "boolean", default: false },
      style: { type: "string", default: "sketch" },
      size: { type: "string", default: "square_hd" },
      fast: { type: "boolean", default: false },
      provider: { type: "string", default: "auto" },
      seed: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
      ...COMMON_VIEWPORT_OPTIONS,
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(positionals.length === 0 && !values.help ? 1 : 0);
  }

  const prompt = positionals.join(" ").trim();
  const style = (values.style ?? "sketch") as DrawStyle;
  const size = (values.fast ? "square" : values.size ?? "square_hd") as SizePreset;
  const seed = values.seed !== undefined ? Number(values.seed) : undefined;
  const provider =
    values.provider === "fal"
      ? "fal"
      : values.provider === "pollinations"
        ? "pollinations"
        : process.env.FAL_KEY
          ? "fal"
          : "pollinations";
  const emitOpts: EmitOpts = {
    json: !!values.json,
    show: !!values.show,
    cols: Number(values.cols) || 60,
    view: !!(values.view || values.open),
    viewport: extractViewportOverrides(values),
    title: prompt,
  };

  const key = cacheKey({ cmd: "draw", prompt, style, size, seed, provider });
  if (!values["no-cache"] && !values["url-only"]) {
    const cached = readCacheMeta(key);
    if (cached) {
      const finalPath = copyIfRequested(cached.path, values.out);
      await emit({ ...cached, path: finalPath, cached: true, ms: Date.now() - start }, emitOpts);
      return;
    }
  }

  const gen =
    provider === "fal"
      ? await generateFalFluxSchnell({ prompt, style, size, seed, format: "png" })
      : { ...buildPollinationsUrl({ prompt, style, size, seed }), contentType: "image/jpeg" };

  if (values["url-only"]) {
    console.log(gen.url);
    return;
  }

  const ext = extFromMimeOrUrl(gen.contentType, gen.url);
  const cachePath = join(CACHE_DIR, `${key}.${ext}`);
  await downloadToFile(gen.url, cachePath);
  const meta = {
    path: cachePath,
    source: provider === "fal" ? `fal:flux-schnell:${style}` : `pollinations:${style}`,
    url: gen.url,
    width: gen.width,
    height: gen.height,
  };
  writeCacheMeta(key, meta);
  const finalPath = copyIfRequested(cachePath, values.out);
  await emit({ ...meta, path: finalPath, cached: false, ms: Date.now() - start }, emitOpts);
}

async function cmdSvg(rawArgs: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      show: { type: "boolean", default: false },
      cols: { type: "string", default: "60" },
      json: { type: "boolean", default: false },
      width: { type: "string" },
      height: { type: "string" },
      bg: { type: "string" },
      format: { type: "string", default: "png" },
      help: { type: "boolean", short: "h", default: false },
      ...COMMON_VIEWPORT_OPTIONS,
    },
  });

  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }

  const result = renderSvg({
    inputPath: positionals[0],
    outPath: values.out,
    width: values.width ? Number(values.width) : undefined,
    height: values.height ? Number(values.height) : undefined,
    background: values.bg,
    format: (values.format === "svg" ? "svg" : "png"),
  });
  await emit(result, {
    json: !!values.json,
    show: !!values.show,
    cols: Number(values.cols) || 60,
    view: !!(values.view || values.open),
    viewport: extractViewportOverrides(values),
  });
}

async function cmdView(rawArgs: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      size: { type: "string" },
      title: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      ...COMMON_VIEWPORT_OPTIONS,
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(positionals.length === 0 && !values.help ? 1 : 0);
  }

  const filePath = positionals[0];
  const overrides = extractViewportOverrides(values, true);
  const res = await showInViewport(filePath, overrides, values.title);
  if (values.json) {
    console.log(JSON.stringify(res));
  } else {
    console.log(res.path ?? filePath);
  }
}

async function cmdViewport(rawArgs: string[]): Promise<void> {
  const [action, ...rest] = rawArgs;
  if (!action || action === "-h" || action === "--help") {
    console.log(HELP);
    process.exit(0);
  }

  const { values } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      place: { type: "string" },
      size: { type: "string" },
      "viewport-size": { type: "string" },
      rect: { type: "string" },
      margin: { type: "string" },
      screen: { type: "string" },
      float: { type: "boolean" },
      "no-float": { type: "boolean", default: false },
      opacity: { type: "string" },
      reset: { type: "boolean", default: false },
      save: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }

  if (action === "config") {
    const patch = extractViewportOverrides(values, true);
    const hasChanges = Object.keys(patch).length > 0 || values.reset;
    const cfg = hasChanges
      ? updateSavedViewportConfig(patch, { reset: values.reset })
      : resolveViewportOptions();

    if (values.json) {
      console.log(JSON.stringify({ configPath: CONFIG_PATH, viewport: cfg }));
    } else {
      console.log(`Config (${CONFIG_PATH}):`);
      console.log(JSON.stringify(cfg, null, 2));
    }
    return;
  }

  if (action === "move") {
    const overrides = extractViewportOverrides(values, true);
    const res = await moveViewport(overrides);
    if (values.save) {
      updateSavedViewportConfig(overrides);
    }
    if (values.json) {
      console.log(JSON.stringify(res));
    } else {
      console.log(`Viewport moved to ${res.rect} (screen ${res.screen ?? 0})`);
    }
    return;
  }

  if (action === "save") {
    const status = await getViewportStatus();
    if (!status.open || !status.rect) {
      throw new Error("Viewport is not open. Open an image with 'media view <file>' first, position it, then run 'media viewport save'.");
    }
    const saved = updateSavedViewportConfig({
      rect: status.rect,
      screen: status.screen,
      float: status.float,
      opacity: status.opacity,
    });
    if (values.json) {
      console.log(JSON.stringify({ configPath: CONFIG_PATH, viewport: saved }));
    } else {
      console.log(`Saved current viewport bounds (${status.rect}, screen ${status.screen ?? 0}) to ${CONFIG_PATH}`);
    }
    return;
  }

  if (action === "status") {
    const status = await getViewportStatus();
    if (values.json) {
      console.log(JSON.stringify(status));
    } else if (!status.open) {
      console.log("Viewport: closed");
    } else {
      console.log(
        `Viewport: open (${status.rect}, screen ${status.screen ?? 0}, float=${status.float}, pid=${status.pid})\nImage: ${status.path ?? "(none)"}`
      );
    }
    return;
  }

  if (action === "close") {
    const res = await closeViewport();
    if (values.json) {
      console.log(JSON.stringify(res));
    } else {
      console.log("Viewport closed.");
    }
    return;
  }

  console.error(`Unknown viewport action: ${action}\nExpected: config | move | save | status | close`);
  process.exit(1);
}

async function main(): Promise<void> {
  const [subcmd, ...rest] = process.argv.slice(2);
  if (!subcmd || subcmd === "-h" || subcmd === "--help") {
    console.log(HELP);
    process.exit(0);
  }

  if (subcmd === "photo") {
    await cmdPhoto(rest);
  } else if (subcmd === "draw") {
    await cmdDraw(rest);
  } else if (subcmd === "svg") {
    await cmdSvg(rest);
  } else if (subcmd === "view") {
    await cmdView(rest);
  } else if (subcmd === "viewport") {
    await cmdViewport(rest);
  } else {
    console.error(`Unknown command: ${subcmd}\nRun 'media --help' for usage.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`media: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
