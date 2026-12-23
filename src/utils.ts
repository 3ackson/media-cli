import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const CACHE_DIR = process.env.MEDIA_CACHE_DIR || join(homedir(), ".cache", "media-cli");

export interface MediaResult {
  path: string;
  source: string;
  cached: boolean;
  url?: string;
  width?: number;
  height?: number;
  attribution?: string;
  ms: number;
}

export function ensureDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function cacheKey(parts: Record<string, unknown>): string {
  const normalized = JSON.stringify(
    Object.keys(parts)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        if (parts[k] !== undefined) acc[k] = parts[k];
        return acc;
      }, {})
  );
  return createHash("sha256").update(normalized).digest("hex").slice(0, 20);
}

export function readCacheMeta(key: string): (Omit<MediaResult, "cached" | "ms">) | null {
  const metaPath = join(CACHE_DIR, `${key}.json`);
  if (!existsSync(metaPath)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Omit<MediaResult, "cached" | "ms">;
    if (meta.path && existsSync(meta.path)) {
      return meta;
    }
  } catch {
    return null;
  }
  return null;
}

export function writeCacheMeta(key: string, meta: Omit<MediaResult, "cached" | "ms">): void {
  ensureDir(CACHE_DIR);
  writeFileSync(join(CACHE_DIR, `${key}.json`), JSON.stringify(meta, null, 2));
}

export async function downloadToFile(
  url: string,
  destPath: string,
  headers?: Record<string, string>
): Promise<string> {
  ensureDir(dirname(destPath));
  const res = await fetch(url, {
    headers: {
      "User-Agent": "media-cli/0.1 (local agent tool)",
      ...headers,
    },
  });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status} ${res.statusText}): ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(destPath, buf);
  return destPath;
}

export function copyIfRequested(srcPath: string, outPath?: string): string {
  if (!outPath) return srcPath;
  const absOut = resolve(outPath);
  ensureDir(dirname(absOut));
  if (absOut !== srcPath) {
    copyFileSync(srcPath, absOut);
  }
  return absOut;
}

export function extFromMimeOrUrl(mime?: string, url?: string): string {
  if (mime) {
    if (mime.includes("png")) return "png";
    if (mime.includes("webp")) return "webp";
    if (mime.includes("svg")) return "svg";
    if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  }
  if (url) {
    const clean = url.split("?")[0].toLowerCase();
    if (clean.endsWith(".png")) return "png";
    if (clean.endsWith(".webp")) return "webp";
    if (clean.endsWith(".svg")) return "svg";
  }
  return "jpg";
}

export function showInTerminal(filePath: string, cols = 60): void {
  try {
    const colors = process.env.COLORTERM === "truecolor" || process.env.COLORTERM === "24bit" ? "full" : "256";
    const out = execFileSync(
      "chafa",
      ["--colors", colors, "--size", `${cols}x${Math.round(cols * 0.5)}`, filePath],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    process.stderr.write(out);
  } catch (err) {
    throw new Error(
      `Failed to render inline with chafa (install via 'brew install chafa'): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}
