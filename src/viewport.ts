import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE_DIR, ensureDir } from "./utils.ts";

export const CONFIG_PATH =
  process.env.MEDIA_CONFIG_PATH || join(homedir(), ".config", "media-cli", "config.json");

export const VIEWPORT_SOCKET_PATH = join(CACHE_DIR, "viewport.sock");

export const VALID_PLACES = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-half",
  "right-half",
  "top-half",
  "bottom-half",
  "center",
  "tl",
  "tr",
  "bl",
  "br",
  "lh",
  "rh",
  "th",
  "bh",
  "left",
  "right",
  "top",
  "bottom",
  "c",
] as const;

export interface ViewportConfig {
  place?: string;
  size?: string;
  rect?: string;
  margin?: number;
  float?: boolean;
  screen?: number;
  opacity?: number;
}

export interface MediaConfigFile {
  viewport?: ViewportConfig;
}

export interface ViewportCommand {
  action: "show" | "move" | "status" | "close";
  path?: string;
  title?: string;
  place?: string;
  size?: string;
  rect?: string;
  margin?: number;
  float?: boolean;
  screen?: number;
  opacity?: number;
}

export interface ViewportResponse {
  ok: boolean;
  error?: string;
  open?: boolean;
  path?: string;
  screen?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rect?: string;
  float?: boolean;
  opacity?: number;
  pid?: number;
}

export const DEFAULT_VIEWPORT_CONFIG: Required<Pick<ViewportConfig, "place" | "size" | "margin" | "float" | "opacity">> = {
  place: "top-right",
  size: "auto",
  margin: 16,
  float: true,
  opacity: 1.0,
};

export function readConfigFile(): MediaConfigFile {
  if (!existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as MediaConfigFile;
  } catch {
    return {};
  }
}

export function writeConfigFile(cfg: MediaConfigFile): void {
  ensureDir(dirname(CONFIG_PATH));
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n");
}

export function getSavedViewportConfig(): ViewportConfig {
  return readConfigFile().viewport ?? {};
}

export function updateSavedViewportConfig(patch: Partial<ViewportConfig>, opts?: { reset?: boolean }): ViewportConfig {
  const file = readConfigFile();
  if (opts?.reset) {
    file.viewport = { ...DEFAULT_VIEWPORT_CONFIG };
    writeConfigFile(file);
    return file.viewport;
  }

  const next: ViewportConfig = {
    ...DEFAULT_VIEWPORT_CONFIG,
    ...(file.viewport ?? {}),
  };

  if (patch.rect !== undefined) {
    next.rect = patch.rect;
  } else if (patch.place !== undefined || patch.size !== undefined) {
    // Switching to a placement preset or size clears a pinned rect so the preset takes effect
    delete next.rect;
  }

  if (patch.place !== undefined) next.place = patch.place;
  if (patch.size !== undefined) next.size = patch.size;
  if (patch.margin !== undefined) next.margin = patch.margin;
  if (patch.float !== undefined) next.float = patch.float;
  if (patch.screen !== undefined) next.screen = patch.screen;
  if (patch.opacity !== undefined) next.opacity = patch.opacity;

  file.viewport = next;
  writeConfigFile(file);
  return next;
}

function parseEnvBool(val?: string): boolean | undefined {
  if (val === undefined) return undefined;
  const lower = val.trim().toLowerCase();
  if (lower === "1" || lower === "true" || lower === "yes") return true;
  if (lower === "0" || lower === "false" || lower === "no") return false;
  return undefined;
}

export function resolveViewportOptions(overrides: Partial<ViewportConfig> = {}): ViewportConfig {
  const saved = getSavedViewportConfig();
  const envCfg: ViewportConfig = {
    place: process.env.MEDIA_VIEWPORT_PLACE,
    size: process.env.MEDIA_VIEWPORT_SIZE,
    rect: process.env.MEDIA_VIEWPORT_RECT,
    margin: process.env.MEDIA_VIEWPORT_MARGIN !== undefined ? Number(process.env.MEDIA_VIEWPORT_MARGIN) : undefined,
    float: parseEnvBool(process.env.MEDIA_VIEWPORT_FLOAT),
    screen: process.env.MEDIA_VIEWPORT_SCREEN !== undefined ? Number(process.env.MEDIA_VIEWPORT_SCREEN) : undefined,
    opacity: process.env.MEDIA_VIEWPORT_OPACITY !== undefined ? Number(process.env.MEDIA_VIEWPORT_OPACITY) : undefined,
  };

  const merged: ViewportConfig = {
    ...DEFAULT_VIEWPORT_CONFIG,
    ...saved,
  };

  // Apply env overrides
  if (envCfg.rect) {
    merged.rect = envCfg.rect;
  } else if (envCfg.place || envCfg.size) {
    delete merged.rect;
  }
  if (envCfg.place) merged.place = envCfg.place;
  if (envCfg.size) merged.size = envCfg.size;
  if (envCfg.margin !== undefined && !Number.isNaN(envCfg.margin)) merged.margin = envCfg.margin;
  if (envCfg.float !== undefined) merged.float = envCfg.float;
  if (envCfg.screen !== undefined && !Number.isNaN(envCfg.screen)) merged.screen = envCfg.screen;
  if (envCfg.opacity !== undefined && !Number.isNaN(envCfg.opacity)) merged.opacity = envCfg.opacity;

  // Apply CLI overrides
  if (overrides.rect !== undefined) {
    merged.rect = overrides.rect;
  } else if (overrides.place !== undefined || overrides.size !== undefined) {
    delete merged.rect;
  }
  if (overrides.place !== undefined) merged.place = overrides.place;
  if (overrides.size !== undefined) merged.size = overrides.size;
  if (overrides.margin !== undefined && !Number.isNaN(overrides.margin)) merged.margin = overrides.margin;
  if (overrides.float !== undefined) merged.float = overrides.float;
  if (overrides.screen !== undefined && !Number.isNaN(overrides.screen)) merged.screen = overrides.screen;
  if (overrides.opacity !== undefined && !Number.isNaN(overrides.opacity)) merged.opacity = overrides.opacity;

  return merged;
}

function getHelperBinaryPath(): string {
  const selfPath = realpathSync(fileURLToPath(import.meta.url));
  const dir = dirname(selfPath);
  const candidates = [
    join(dir, "media-viewport"),
    resolve(dir, "..", "dist", "media-viewport"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Native viewport helper not found. Rebuild with 'npm run build' in the media-cli repo.`
  );
}

function sendRawSocketCommand(cmd: ViewportCommand, timeoutMs = 1500): Promise<ViewportResponse> {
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
      socket.write(JSON.stringify(cmd) + "\n");
    });

    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl !== -1 && !settled) {
        settled = true;
        clearTimeout(timer);
        socket.end();
        try {
          resolvePromise(JSON.parse(buf.slice(0, nl)) as ViewportResponse);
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
            resolvePromise(JSON.parse(buf.trim()) as ViewportResponse);
            return;
          } catch {
            // fall through
          }
        }
        rejectPromise(new Error("Viewport socket closed without response"));
      }
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function ensureMacOS(): void {
  if (process.platform !== "darwin") {
    throw new Error("The native positioned viewport is currently supported on macOS only.");
  }
}

export async function showInViewport(
  filePath: string,
  overrides: Partial<ViewportConfig> = {},
  title?: string
): Promise<ViewportResponse> {
  ensureMacOS();
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    throw new Error(`Image file not found: ${absPath}`);
  }

  const cfg = resolveViewportOptions(overrides);
  const cmd: ViewportCommand = {
    action: "show",
    path: absPath,
    title,
    place: cfg.place,
    size: cfg.size,
    rect: cfg.rect,
    margin: cfg.margin,
    float: cfg.float,
    screen: cfg.screen,
    opacity: cfg.opacity,
  };

  // Try talking to existing viewport daemon first
  try {
    const res = await sendRawSocketCommand(cmd);
    if (!res.ok) {
      throw new Error(res.error || "Viewport command failed");
    }
    return res;
  } catch {
    // Daemon not running yet — spawn detached helper with initial command
  }

  ensureDir(CACHE_DIR);
  const helperBin = getHelperBinaryPath();
  const child = spawn(
    helperBin,
    ["--socket", VIEWPORT_SOCKET_PATH, "--init-json", JSON.stringify(cmd)],
    {
      detached: true,
      stdio: "ignore",
    }
  );
  child.unref();

  // Wait briefly for socket to become ready and fetch status
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    await sleep(60);
    try {
      const status = await sendRawSocketCommand({ action: "status" }, 500);
      if (status.ok) return status;
    } catch {
      // retry until ready
    }
  }

  return { ok: true, open: true, path: absPath };
}

export async function getViewportStatus(): Promise<ViewportResponse> {
  ensureMacOS();
  try {
    return await sendRawSocketCommand({ action: "status" });
  } catch {
    return { ok: true, open: false };
  }
}

export async function moveViewport(overrides: Partial<ViewportConfig>): Promise<ViewportResponse> {
  ensureMacOS();
  const cfg = resolveViewportOptions(overrides);
  const cmd: ViewportCommand = {
    action: "move",
    place: cfg.place,
    size: cfg.size,
    rect: cfg.rect,
    margin: cfg.margin,
    float: cfg.float,
    screen: cfg.screen,
    opacity: cfg.opacity,
  };
  try {
    const res = await sendRawSocketCommand(cmd);
    if (!res.ok) {
      throw new Error(res.error || "Failed to move viewport");
    }
    return res;
  } catch (err) {
    throw new Error(
      `Viewport is not open (open one with 'media view <file>' or '--view'): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

export async function closeViewport(): Promise<ViewportResponse> {
  ensureMacOS();
  try {
    return await sendRawSocketCommand({ action: "close" });
  } catch {
    return { ok: true, open: false };
  }
}
