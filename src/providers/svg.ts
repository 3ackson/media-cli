import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE_DIR, cacheKey, copyIfRequested, ensureDir, type MediaResult } from "../utils.ts";

export interface SvgOptions {
  inputPath?: string;
  outPath?: string;
  width?: number;
  height?: number;
  format?: "png" | "svg";
  background?: string;
}

export function renderSvg(opts: SvgOptions): MediaResult {
  const start = Date.now();
  const svgContent =
    !opts.inputPath || opts.inputPath === "-"
      ? readFileSync(0, "utf8")
      : readFileSync(opts.inputPath, "utf8");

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
    background: opts.background,
  });

  ensureDir(CACHE_DIR);
  const svgPath = join(CACHE_DIR, `${key}.svg`);
  writeFileSync(svgPath, svgContent, "utf8");

  if (format === "svg") {
    const finalPath = copyIfRequested(svgPath, opts.outPath);
    return {
      path: finalPath,
      source: "svg",
      cached: false,
      ms: Date.now() - start,
    };
  }

  const pngPath = join(CACHE_DIR, `${key}.png`);
  const args: string[] = [];
  if (opts.width) args.push("-w", String(opts.width));
  if (opts.height) args.push("-h", String(opts.height));
  if (opts.background) args.push("-b", opts.background);
  args.push("-o", pngPath, svgPath);

  try {
    execFileSync("rsvg-convert", args, { stdio: "pipe" });
  } catch (err) {
    throw new Error(
      `Failed to rasterize SVG with rsvg-convert (install via 'brew install librsvg'): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const finalPath = copyIfRequested(pngPath, opts.outPath);
  return {
    path: finalPath,
    source: "svg",
    cached: false,
    width: opts.width,
    height: opts.height,
    ms: Date.now() - start,
  };
}
