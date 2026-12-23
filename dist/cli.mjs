#!/usr/bin/env node

// src/cli.ts
import { join as join4 } from "node:path";
import { parseArgs } from "node:util";

// src/utils.ts
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
var CACHE_DIR = process.env.MEDIA_CACHE_DIR || join(homedir(), ".cache", "media-cli");
function ensureDir(dir) {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}
function cacheKey(parts) {
  const normalized = JSON.stringify(Object.keys(parts).sort().reduce((acc, k) => {
    if (parts[k] !== undefined)
      acc[k] = parts[k];
    return acc;
  }, {}));
  return createHash("sha256").update(normalized).digest("hex").slice(0, 20);
}
function readCacheMeta(key) {
  const metaPath = join(CACHE_DIR, `${key}.json`);
  if (!existsSync(metaPath))
    return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    if (meta.path && existsSync(meta.path)) {
      return meta;
    }
  } catch {
    return null;
  }
  return null;
}
function writeCacheMeta(key, meta) {
  ensureDir(CACHE_DIR);
  writeFileSync(join(CACHE_DIR, `${key}.json`), JSON.stringify(meta, null, 2));
}
async function downloadToFile(url, destPath, headers) {
  ensureDir(dirname(destPath));
  const res = await fetch(url, {
    headers: {
      "User-Agent": "media-cli/0.1 (local agent tool)",
      ...headers
    }
  });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status} ${res.statusText}): ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(destPath, buf);
  return destPath;
}
function copyIfRequested(srcPath, outPath) {
  if (!outPath)
    return srcPath;
  const absOut = resolve(outPath);
  ensureDir(dirname(absOut));
  if (absOut !== srcPath) {
    copyFileSync(srcPath, absOut);
  }
  return absOut;
}
function extFromMimeOrUrl(mime, url) {
  if (mime) {
    if (mime.includes("png"))
      return "png";
    if (mime.includes("webp"))
      return "webp";
    if (mime.includes("svg"))
      return "svg";
    if (mime.includes("jpeg") || mime.includes("jpg"))
      return "jpg";
  }
  if (url) {
    const clean = url.split("?")[0].toLowerCase();
    if (clean.endsWith(".png"))
      return "png";
    if (clean.endsWith(".webp"))
      return "webp";
    if (clean.endsWith(".svg"))
      return "svg";
  }
  return "jpg";
}
function showInTerminal(filePath, cols = 60) {
  try {
    const colors = process.env.COLORTERM === "truecolor" || process.env.COLORTERM === "24bit" ? "full" : "256";
    const out = execFileSync("chafa", ["--colors", colors, "--size", `${cols}x${Math.round(cols * 0.5)}`, filePath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    process.stderr.write(out);
  } catch (err) {
    throw new Error(`Failed to render inline with chafa (install via 'brew install chafa'): ${err instanceof Error ? err.message : String(err)}`);
  }
}

// src/providers/photos.ts
var USER_AGENT = "media-cli/0.1 (https://github.com/local/media-cli; local CLI agent tool)";
async function searchWikipedia(query, width = 1280, index = 0) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrlimit: String(Math.max(6, index + 4)),
    prop: "pageimages",
    piprop: "thumbnail",
    pithumbsize: String(width),
    format: "json",
    origin: "*"
  });
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT }
  });
  if (!res.ok) {
    throw new Error(`Wikipedia API error: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => (a.index ?? 999) - (b.index ?? 999));
  const valid = [];
  for (const p of pages) {
    const thumb = p.thumbnail;
    if (!thumb?.source)
      continue;
    const cleanUrl = thumb.source.split("?")[0].toLowerCase();
    if (cleanUrl.endsWith(".svg") || cleanUrl.endsWith(".svg.png"))
      continue;
    if (thumb.width && thumb.width < 200)
      continue;
    valid.push({
      url: thumb.source,
      width: thumb.width,
      height: thumb.height,
      mime: cleanUrl.endsWith(".png") ? "image/png" : "image/jpeg",
      source: "wikipedia",
      attribution: p.title ? `Wikipedia: ${p.title}` : "Wikipedia"
    });
  }
  return valid[index] ?? valid[0] ?? null;
}
async function searchOpenverse(query, index = 0) {
  const params = new URLSearchParams({
    q: query,
    page_size: String(Math.max(8, index + 4)),
    category: "photograph"
  });
  const res = await fetch(`https://api.openverse.org/v1/images/?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT }
  });
  if (!res.ok) {
    throw new Error(`Openverse API error: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const valid = (data.results ?? []).filter((r) => Boolean(r.url || r.thumbnail));
  const pick = valid[index] ?? valid[0];
  if (!pick)
    return null;
  const url = pick.url || pick.thumbnail;
  return {
    url,
    width: pick.width,
    height: pick.height,
    source: "openverse",
    attribution: [pick.title, pick.creator ? `by ${pick.creator}` : undefined, pick.license?.toUpperCase()].filter(Boolean).join(" — ")
  };
}
async function searchWikimedia(query, width = 1280, index = 0) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "6",
    gsrlimit: String(Math.max(10, index + 5)),
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(width),
    format: "json",
    origin: "*"
  });
  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT }
  });
  if (!res.ok) {
    throw new Error(`Wikimedia API error: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => (a.index ?? 999) - (b.index ?? 999));
  const valid = [];
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info)
      continue;
    const mime = info.mime ?? "";
    if (!mime.startsWith("image/") || mime.includes("svg") || mime.includes("tiff") || mime.includes("gif")) {
      continue;
    }
    const url = info.thumburl || info.url;
    if (!url)
      continue;
    const w = info.thumbwidth ?? info.width;
    const h = info.thumbheight ?? info.height;
    if (w && w < 200)
      continue;
    const license = info.extmetadata?.LicenseShortName?.value;
    const title = p.title?.replace(/^File:/, "");
    valid.push({
      url,
      width: w,
      height: h,
      mime: info.thumburl ? "image/jpeg" : mime,
      source: "wikimedia",
      attribution: [title, license].filter(Boolean).join(" — ")
    });
  }
  return valid[index] ?? valid[0] ?? null;
}
async function searchPexels(query, index = 0) {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) {
    throw new Error("PEXELS_API_KEY is not set");
  }
  const params = new URLSearchParams({
    query,
    per_page: String(Math.max(5, index + 2))
  });
  const res = await fetch(`https://api.pexels.com/v1/search?${params.toString()}`, {
    headers: { Authorization: apiKey, "User-Agent": USER_AGENT }
  });
  if (!res.ok) {
    throw new Error(`Pexels API error: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const photo = data.photos?.[index] ?? data.photos?.[0];
  if (!photo)
    return null;
  const url = photo.src.large ?? photo.src.large2x ?? photo.src.original;
  if (!url)
    return null;
  return {
    url,
    width: photo.width,
    height: photo.height,
    mime: "image/jpeg",
    source: "pexels",
    attribution: `Photo by ${photo.photographer} on Pexels`
  };
}
async function searchUnsplash(query, index = 0) {
  const apiKey = process.env.UNSPLASH_ACCESS_KEY;
  if (!apiKey) {
    throw new Error("UNSPLASH_ACCESS_KEY is not set");
  }
  const params = new URLSearchParams({
    query,
    per_page: String(Math.max(5, index + 2))
  });
  const res = await fetch(`https://api.unsplash.com/search/photos?${params.toString()}`, {
    headers: { Authorization: `Client-ID ${apiKey}`, "User-Agent": USER_AGENT }
  });
  if (!res.ok) {
    throw new Error(`Unsplash API error: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const photo = data.results?.[index] ?? data.results?.[0];
  if (!photo?.urls?.regular)
    return null;
  return {
    url: photo.urls.regular,
    width: photo.width,
    height: photo.height,
    mime: "image/jpeg",
    source: "unsplash",
    attribution: photo.user?.name ? `Photo by ${photo.user.name} on Unsplash` : "Unsplash"
  };
}

// src/providers/fal.ts
var SIZE_MAP = {
  square: "square",
  square_hd: "square_hd",
  landscape: "landscape_4_3",
  portrait: "portrait_4_3",
  wide: "landscape_16_9"
};
var SIZE_DIMS = {
  square: { width: 512, height: 512 },
  square_hd: { width: 768, height: 768 },
  landscape: { width: 768, height: 576 },
  portrait: { width: 576, height: 768 },
  wide: { width: 896, height: 504 }
};
var STYLE_PROMPTS = {
  sketch: (p) => `Clean hand-drawn ink and pencil sketch of ${p}, crisp lines, minimal shading, isolated on a clean white background`,
  lineart: (p) => `Minimalist black and white line art drawing of ${p}, clean uniform stroke weight, vector-style illustration on pure white background`,
  watercolor: (p) => `Expressive ink and watercolor illustration of ${p}, light wash colors, clean white paper background`,
  cartoon: (p) => `Clean flat editorial cartoon illustration of ${p}, clear outlines, simple color palette, white background`,
  diagram: (p) => `Clean technical illustration of ${p}, crisp lines, clear proportions, uncluttered white background`,
  none: (p) => p
};
function buildGenPrompt(opts) {
  return opts.photo ? `Natural candid photograph of ${opts.prompt}, realistic lighting, sharp focus` : STYLE_PROMPTS[opts.style ?? "sketch"](opts.prompt);
}
function buildPollinationsUrl(opts) {
  const finalPrompt = buildGenPrompt(opts);
  const dims = SIZE_DIMS[opts.size ?? "square_hd"] ?? SIZE_DIMS.square_hd;
  const params = new URLSearchParams({
    width: String(dims.width),
    height: String(dims.height),
    nologo: "true"
  });
  if (opts.seed !== undefined) {
    params.set("seed", String(opts.seed));
  }
  const encoded = encodeURIComponent(finalPrompt);
  return {
    url: `https://image.pollinations.ai/prompt/${encoded}?${params.toString()}`,
    width: dims.width,
    height: dims.height
  };
}
async function generateFalFluxSchnell(opts) {
  const falKey = process.env.FAL_KEY;
  if (!falKey) {
    throw new Error("FAL_KEY is not set. Export FAL_KEY=<your-fal-api-key> (or omit --provider fal to use free Pollinations.ai).");
  }
  const finalPrompt = buildGenPrompt(opts);
  const imageSize = SIZE_MAP[opts.size ?? "square_hd"] ?? "square_hd";
  const body = {
    prompt: finalPrompt,
    image_size: imageSize,
    num_inference_steps: opts.steps ?? 4,
    num_images: 1,
    output_format: opts.format ?? "png",
    enable_safety_checker: true
  };
  if (opts.seed !== undefined) {
    body.seed = opts.seed;
  }
  const res = await fetch("https://fal.run/fal-ai/flux/schnell", {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`fal.ai error (${res.status}): ${errText}`);
  }
  const data = await res.json();
  const img = data.images?.[0];
  if (!img?.url) {
    throw new Error("fal.ai returned no images");
  }
  return {
    url: img.url,
    width: img.width,
    height: img.height,
    contentType: img.content_type
  };
}

// src/providers/svg.ts
import { execFileSync as execFileSync2 } from "node:child_process";
import { readFileSync as readFileSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join2 } from "node:path";
function renderSvg(opts) {
  const start = Date.now();
  const svgContent = !opts.inputPath || opts.inputPath === "-" ? readFileSync2(0, "utf8") : readFileSync2(opts.inputPath, "utf8");
  if (!svgContent.trim()) {
    throw new Error("Empty SVG input");
  }
  const format = opts.format ?? "png";
  const key = cacheKey({
    cmd: "svg",
    svg: svgContent,
    width: opts.width,
    height: opts.height,
    format,
    background: opts.background
  });
  ensureDir(CACHE_DIR);
  const svgPath = join2(CACHE_DIR, `${key}.svg`);
  writeFileSync2(svgPath, svgContent, "utf8");
  if (format === "svg") {
    const finalPath2 = copyIfRequested(svgPath, opts.outPath);
    return {
      path: finalPath2,
      source: "svg",
      cached: false,
      ms: Date.now() - start
    };
  }
  const pngPath = join2(CACHE_DIR, `${key}.png`);
  const args = [];
  if (opts.width)
    args.push("-w", String(opts.width));
  if (opts.height)
    args.push("-h", String(opts.height));
  if (opts.background)
    args.push("-b", opts.background);
  args.push("-o", pngPath, svgPath);
  try {
    execFileSync2("rsvg-convert", args, { stdio: "pipe" });
  } catch (err) {
    throw new Error(`Failed to rasterize SVG with rsvg-convert (install via 'brew install librsvg'): ${err instanceof Error ? err.message : String(err)}`);
  }
  const finalPath = copyIfRequested(pngPath, opts.outPath);
  return {
    path: finalPath,
    source: "svg",
    cached: false,
    width: opts.width,
    height: opts.height,
    ms: Date.now() - start
  };
}

// src/viewport.ts
import { spawn } from "node:child_process";
import { existsSync as existsSync2, readFileSync as readFileSync3, realpathSync, writeFileSync as writeFileSync3 } from "node:fs";
import { createConnection } from "node:net";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname2, join as join3, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";
var CONFIG_PATH = process.env.MEDIA_CONFIG_PATH || join3(homedir2(), ".config", "media-cli", "config.json");
var VIEWPORT_SOCKET_PATH = join3(CACHE_DIR, "viewport.sock");
var DEFAULT_VIEWPORT_CONFIG = {
  place: "top-right",
  size: "auto",
  margin: 16,
  float: true,
  opacity: 1
};
function readConfigFile() {
  if (!existsSync2(CONFIG_PATH))
    return {};
  try {
    return JSON.parse(readFileSync3(CONFIG_PATH, "utf8"));
  } catch {
    return {};
  }
}
function writeConfigFile(cfg) {
  ensureDir(dirname2(CONFIG_PATH));
  writeFileSync3(CONFIG_PATH, JSON.stringify(cfg, null, 2) + `
`);
}
function getSavedViewportConfig() {
  return readConfigFile().viewport ?? {};
}
function updateSavedViewportConfig(patch, opts) {
  const file = readConfigFile();
  if (opts?.reset) {
    file.viewport = { ...DEFAULT_VIEWPORT_CONFIG };
    writeConfigFile(file);
    return file.viewport;
  }
  const next = {
    ...DEFAULT_VIEWPORT_CONFIG,
    ...file.viewport ?? {}
  };
  if (patch.rect !== undefined) {
    next.rect = patch.rect;
  } else if (patch.place !== undefined || patch.size !== undefined) {
    delete next.rect;
  }
  if (patch.place !== undefined)
    next.place = patch.place;
  if (patch.size !== undefined)
    next.size = patch.size;
  if (patch.margin !== undefined)
    next.margin = patch.margin;
  if (patch.float !== undefined)
    next.float = patch.float;
  if (patch.screen !== undefined)
    next.screen = patch.screen;
  if (patch.opacity !== undefined)
    next.opacity = patch.opacity;
  file.viewport = next;
  writeConfigFile(file);
  return next;
}
function parseEnvBool(val) {
  if (val === undefined)
    return;
  const lower = val.trim().toLowerCase();
  if (lower === "1" || lower === "true" || lower === "yes")
    return true;
  if (lower === "0" || lower === "false" || lower === "no")
    return false;
  return;
}
function resolveViewportOptions(overrides = {}) {
  const saved = getSavedViewportConfig();
  const envCfg = {
    place: process.env.MEDIA_VIEWPORT_PLACE,
    size: process.env.MEDIA_VIEWPORT_SIZE,
    rect: process.env.MEDIA_VIEWPORT_RECT,
    margin: process.env.MEDIA_VIEWPORT_MARGIN !== undefined ? Number(process.env.MEDIA_VIEWPORT_MARGIN) : undefined,
    float: parseEnvBool(process.env.MEDIA_VIEWPORT_FLOAT),
    screen: process.env.MEDIA_VIEWPORT_SCREEN !== undefined ? Number(process.env.MEDIA_VIEWPORT_SCREEN) : undefined,
    opacity: process.env.MEDIA_VIEWPORT_OPACITY !== undefined ? Number(process.env.MEDIA_VIEWPORT_OPACITY) : undefined
  };
  const merged = {
    ...DEFAULT_VIEWPORT_CONFIG,
    ...saved
  };
  if (envCfg.rect) {
    merged.rect = envCfg.rect;
  } else if (envCfg.place || envCfg.size) {
    delete merged.rect;
  }
  if (envCfg.place)
    merged.place = envCfg.place;
  if (envCfg.size)
    merged.size = envCfg.size;
  if (envCfg.margin !== undefined && !Number.isNaN(envCfg.margin))
    merged.margin = envCfg.margin;
  if (envCfg.float !== undefined)
    merged.float = envCfg.float;
  if (envCfg.screen !== undefined && !Number.isNaN(envCfg.screen))
    merged.screen = envCfg.screen;
  if (envCfg.opacity !== undefined && !Number.isNaN(envCfg.opacity))
    merged.opacity = envCfg.opacity;
  if (overrides.rect !== undefined) {
    merged.rect = overrides.rect;
  } else if (overrides.place !== undefined || overrides.size !== undefined) {
    delete merged.rect;
  }
  if (overrides.place !== undefined)
    merged.place = overrides.place;
  if (overrides.size !== undefined)
    merged.size = overrides.size;
  if (overrides.margin !== undefined && !Number.isNaN(overrides.margin))
    merged.margin = overrides.margin;
  if (overrides.float !== undefined)
    merged.float = overrides.float;
  if (overrides.screen !== undefined && !Number.isNaN(overrides.screen))
    merged.screen = overrides.screen;
  if (overrides.opacity !== undefined && !Number.isNaN(overrides.opacity))
    merged.opacity = overrides.opacity;
  return merged;
}
function getHelperBinaryPath() {
  const selfPath = realpathSync(fileURLToPath(import.meta.url));
  const dir = dirname2(selfPath);
  const candidates = [
    join3(dir, "media-viewport"),
    resolve2(dir, "..", "dist", "media-viewport")
  ];
  for (const candidate of candidates) {
    if (existsSync2(candidate))
      return candidate;
  }
  throw new Error(`Native viewport helper not found. Rebuild with 'npm run build' in the media-cli repo.`);
}
function sendRawSocketCommand(cmd, timeoutMs = 1500) {
  return new Promise((resolvePromise, rejectPromise) => {
    const socket = createConnection(VIEWPORT_SOCKET_PATH);
    let settled = false;
    let buf = "";
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        rejectPromise(new Error("Viewport socket timed out"));
      }
    }, timeoutMs);
    socket.on("connect", () => {
      socket.write(JSON.stringify(cmd) + `
`);
    });
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf(`
`);
      if (nl !== -1 && !settled) {
        settled = true;
        clearTimeout(timer);
        socket.end();
        try {
          resolvePromise(JSON.parse(buf.slice(0, nl)));
        } catch (err) {
          rejectPromise(err);
        }
      }
    });
    socket.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectPromise(err);
      }
    });
    socket.on("close", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (buf.trim()) {
          try {
            resolvePromise(JSON.parse(buf.trim()));
            return;
          } catch {}
        }
        rejectPromise(new Error("Viewport socket closed without response"));
      }
    });
  });
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function ensureMacOS() {
  if (process.platform !== "darwin") {
    throw new Error("The native positioned viewport is currently supported on macOS only.");
  }
}
async function showInViewport(filePath, overrides = {}, title) {
  ensureMacOS();
  const absPath = resolve2(filePath);
  if (!existsSync2(absPath)) {
    throw new Error(`Image file not found: ${absPath}`);
  }
  const cfg = resolveViewportOptions(overrides);
  const cmd = {
    action: "show",
    path: absPath,
    title,
    place: cfg.place,
    size: cfg.size,
    rect: cfg.rect,
    margin: cfg.margin,
    float: cfg.float,
    screen: cfg.screen,
    opacity: cfg.opacity
  };
  try {
    const res = await sendRawSocketCommand(cmd);
    if (!res.ok) {
      throw new Error(res.error || "Viewport command failed");
    }
    return res;
  } catch {}
  ensureDir(CACHE_DIR);
  const helperBin = getHelperBinaryPath();
  const child = spawn(helperBin, ["--socket", VIEWPORT_SOCKET_PATH, "--init-json", JSON.stringify(cmd)], {
    detached: true,
    stdio: "ignore"
  });
  child.unref();
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    await sleep(60);
    try {
      const status = await sendRawSocketCommand({ action: "status" }, 500);
      if (status.ok)
        return status;
    } catch {}
  }
  return { ok: true, open: true, path: absPath };
}
async function getViewportStatus() {
  ensureMacOS();
  try {
    return await sendRawSocketCommand({ action: "status" });
  } catch {
    return { ok: true, open: false };
  }
}
async function moveViewport(overrides) {
  ensureMacOS();
  const cfg = resolveViewportOptions(overrides);
  const cmd = {
    action: "move",
    place: cfg.place,
    size: cfg.size,
    rect: cfg.rect,
    margin: cfg.margin,
    float: cfg.float,
    screen: cfg.screen,
    opacity: cfg.opacity
  };
  try {
    const res = await sendRawSocketCommand(cmd);
    if (!res.ok) {
      throw new Error(res.error || "Failed to move viewport");
    }
    return res;
  } catch (err) {
    throw new Error(`Viewport is not open (open one with 'media view <file>' or '--view'): ${err instanceof Error ? err.message : String(err)}`);
  }
}
async function closeViewport() {
  ensureMacOS();
  try {
    return await sendRawSocketCommand({ action: "close" });
  } catch {
    return { ok: true, open: false };
  }
}

// src/cli.ts
var HELP = `media — fast photo retrieval, drawing generation, SVG rendering, and positioned macOS viewport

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
function extractViewportOverrides(values, allowSizeFlag = false) {
  const overrides = {};
  if (typeof values.place === "string")
    overrides.place = values.place;
  if (typeof values["viewport-size"] === "string")
    overrides.size = values["viewport-size"];
  else if (allowSizeFlag && typeof values.size === "string")
    overrides.size = values.size;
  if (typeof values.rect === "string")
    overrides.rect = values.rect;
  if (typeof values.margin === "string")
    overrides.margin = Number(values.margin);
  if (typeof values.screen === "string")
    overrides.screen = Number(values.screen);
  if (typeof values.opacity === "string")
    overrides.opacity = Number(values.opacity);
  if (values["no-float"] === true)
    overrides.float = false;
  else if (values.float === true)
    overrides.float = true;
  return overrides;
}
var COMMON_VIEWPORT_OPTIONS = {
  view: { type: "boolean", default: false },
  open: { type: "boolean", default: false },
  place: { type: "string" },
  "viewport-size": { type: "string" },
  rect: { type: "string" },
  margin: { type: "string" },
  screen: { type: "string" },
  float: { type: "boolean" },
  "no-float": { type: "boolean", default: false },
  opacity: { type: "string" }
};
async function emit(result, opts) {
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
async function cmdPhoto(rawArgs) {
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
      ...COMMON_VIEWPORT_OPTIONS
    }
  });
  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(positionals.length === 0 && !values.help ? 1 : 0);
  }
  const query = positionals.join(" ").trim();
  const source = values.gen ? "gen" : values.source ?? "auto";
  const width = Number(values.width) || 1280;
  const index = Number(values.index) || 0;
  const size = values.size ?? "landscape";
  const emitOpts = {
    json: !!values.json,
    show: !!values.show,
    cols: Number(values.cols) || 60,
    view: !!(values.view || values.open),
    viewport: extractViewportOverrides(values),
    title: query
  };
  const key = cacheKey({ cmd: "photo", query, source, width, index, size });
  if (!values["no-cache"] && !values["url-only"]) {
    const cached = readCacheMeta(key);
    if (cached) {
      const finalPath2 = copyIfRequested(cached.path, values.out);
      await emit({ ...cached, path: finalPath2, cached: true, ms: Date.now() - start }, emitOpts);
      return;
    }
  }
  if (source === "gen") {
    const useFal = Boolean(process.env.FAL_KEY);
    const gen = useFal ? await generateFalFluxSchnell({ prompt: query, photo: true, size, format: "jpeg" }) : { ...buildPollinationsUrl({ prompt: query, photo: true, size }), contentType: "image/jpeg" };
    if (values["url-only"]) {
      console.log(gen.url);
      return;
    }
    const ext2 = extFromMimeOrUrl(gen.contentType, gen.url);
    const cachePath2 = join4(CACHE_DIR, `${key}.${ext2}`);
    await downloadToFile(gen.url, cachePath2);
    const meta2 = {
      path: cachePath2,
      source: useFal ? "fal:flux-schnell" : "pollinations",
      url: gen.url,
      width: gen.width,
      height: gen.height
    };
    writeCacheMeta(key, meta2);
    const finalPath2 = copyIfRequested(cachePath2, values.out);
    await emit({ ...meta2, path: finalPath2, cached: false, ms: Date.now() - start }, emitOpts);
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
      const cachePath2 = join4(CACHE_DIR, `${key}.jpg`);
      await downloadToFile(gen.url, cachePath2);
      const meta2 = {
        path: cachePath2,
        source: "fal:flux-schnell",
        url: gen.url,
        width: gen.width,
        height: gen.height
      };
      writeCacheMeta(key, meta2);
      const finalPath2 = copyIfRequested(cachePath2, values.out);
      await emit({ ...meta2, path: finalPath2, cached: false, ms: Date.now() - start }, emitOpts);
      return;
    }
    throw new Error(`No photo found for "${query}". Try --gen to generate one via fal.ai.`);
  }
  if (values["url-only"]) {
    console.log(candidate.url);
    return;
  }
  const ext = extFromMimeOrUrl(candidate.mime, candidate.url);
  const cachePath = join4(CACHE_DIR, `${key}.${ext}`);
  await downloadToFile(candidate.url, cachePath);
  const meta = {
    path: cachePath,
    source: candidate.source,
    url: candidate.url,
    width: candidate.width,
    height: candidate.height,
    attribution: candidate.attribution
  };
  writeCacheMeta(key, meta);
  const finalPath = copyIfRequested(cachePath, values.out);
  await emit({ ...meta, path: finalPath, cached: false, ms: Date.now() - start }, emitOpts);
}
async function cmdDraw(rawArgs) {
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
      ...COMMON_VIEWPORT_OPTIONS
    }
  });
  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(positionals.length === 0 && !values.help ? 1 : 0);
  }
  const prompt = positionals.join(" ").trim();
  const style = values.style ?? "sketch";
  const size = values.fast ? "square" : values.size ?? "square_hd";
  const seed = values.seed !== undefined ? Number(values.seed) : undefined;
  const provider = values.provider === "fal" ? "fal" : values.provider === "pollinations" ? "pollinations" : process.env.FAL_KEY ? "fal" : "pollinations";
  const emitOpts = {
    json: !!values.json,
    show: !!values.show,
    cols: Number(values.cols) || 60,
    view: !!(values.view || values.open),
    viewport: extractViewportOverrides(values),
    title: prompt
  };
  const key = cacheKey({ cmd: "draw", prompt, style, size, seed, provider });
  if (!values["no-cache"] && !values["url-only"]) {
    const cached = readCacheMeta(key);
    if (cached) {
      const finalPath2 = copyIfRequested(cached.path, values.out);
      await emit({ ...cached, path: finalPath2, cached: true, ms: Date.now() - start }, emitOpts);
      return;
    }
  }
  const gen = provider === "fal" ? await generateFalFluxSchnell({ prompt, style, size, seed, format: "png" }) : { ...buildPollinationsUrl({ prompt, style, size, seed }), contentType: "image/jpeg" };
  if (values["url-only"]) {
    console.log(gen.url);
    return;
  }
  const ext = extFromMimeOrUrl(gen.contentType, gen.url);
  const cachePath = join4(CACHE_DIR, `${key}.${ext}`);
  await downloadToFile(gen.url, cachePath);
  const meta = {
    path: cachePath,
    source: provider === "fal" ? `fal:flux-schnell:${style}` : `pollinations:${style}`,
    url: gen.url,
    width: gen.width,
    height: gen.height
  };
  writeCacheMeta(key, meta);
  const finalPath = copyIfRequested(cachePath, values.out);
  await emit({ ...meta, path: finalPath, cached: false, ms: Date.now() - start }, emitOpts);
}
async function cmdSvg(rawArgs) {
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
      ...COMMON_VIEWPORT_OPTIONS
    }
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
    format: values.format === "svg" ? "svg" : "png"
  });
  await emit(result, {
    json: !!values.json,
    show: !!values.show,
    cols: Number(values.cols) || 60,
    view: !!(values.view || values.open),
    viewport: extractViewportOverrides(values)
  });
}
async function cmdView(rawArgs) {
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      size: { type: "string" },
      title: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      ...COMMON_VIEWPORT_OPTIONS
    }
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
async function cmdViewport(rawArgs) {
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
      help: { type: "boolean", short: "h", default: false }
    }
  });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  if (action === "config") {
    const patch = extractViewportOverrides(values, true);
    const hasChanges = Object.keys(patch).length > 0 || values.reset;
    const cfg = hasChanges ? updateSavedViewportConfig(patch, { reset: values.reset }) : resolveViewportOptions();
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
      opacity: status.opacity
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
      console.log(`Viewport: open (${status.rect}, screen ${status.screen ?? 0}, float=${status.float}, pid=${status.pid})
Image: ${status.path ?? "(none)"}`);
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
  console.error(`Unknown viewport action: ${action}
Expected: config | move | save | status | close`);
  process.exit(1);
}
async function main() {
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
    console.error(`Unknown command: ${subcmd}
Run 'media --help' for usage.`);
    process.exit(1);
  }
}
main().catch((err) => {
  console.error(`media: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
