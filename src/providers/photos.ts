export interface PhotoCandidate {
  url: string;
  width?: number;
  height?: number;
  mime?: string;
  source: "wikipedia" | "openverse" | "wikimedia" | "pexels" | "unsplash";
  attribution?: string;
}

const USER_AGENT = "media-cli/0.1 (https://github.com/local/media-cli; local CLI agent tool)";

export async function searchWikipedia(query: string, width = 1280, index = 0): Promise<PhotoCandidate | null> {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrlimit: String(Math.max(6, index + 4)),
    prop: "pageimages",
    piprop: "thumbnail",
    pithumbsize: String(width),
    format: "json",
    origin: "*",
  });

  const res = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Wikipedia API error: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          index?: number;
          title?: string;
          thumbnail?: { source?: string; width?: number; height?: number };
        }
      >;
    };
  };

  const pages = Object.values(data.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 999) - (b.index ?? 999)
  );

  const valid: PhotoCandidate[] = [];
  for (const p of pages) {
    const thumb = p.thumbnail;
    if (!thumb?.source) continue;
    const cleanUrl = thumb.source.split("?")[0].toLowerCase();
    if (cleanUrl.endsWith(".svg") || cleanUrl.endsWith(".svg.png")) continue;
    if (thumb.width && thumb.width < 200) continue;
    valid.push({
      url: thumb.source,
      width: thumb.width,
      height: thumb.height,
      mime: cleanUrl.endsWith(".png") ? "image/png" : "image/jpeg",
      source: "wikipedia",
      attribution: p.title ? `Wikipedia: ${p.title}` : "Wikipedia",
    });
  }

  return valid[index] ?? valid[0] ?? null;
}

export async function searchOpenverse(query: string, index = 0): Promise<PhotoCandidate | null> {
  const params = new URLSearchParams({
    q: query,
    page_size: String(Math.max(8, index + 4)),
    category: "photograph",
  });

  const res = await fetch(`https://api.openverse.org/v1/images/?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Openverse API error: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as {
    results?: Array<{
      url?: string;
      thumbnail?: string;
      width?: number;
      height?: number;
      title?: string;
      creator?: string;
      license?: string;
      provider?: string;
    }>;
  };

  const valid = (data.results ?? []).filter((r) => Boolean(r.url || r.thumbnail));
  const pick = valid[index] ?? valid[0];
  if (!pick) return null;
  const url = pick.url || pick.thumbnail!;
  return {
    url,
    width: pick.width,
    height: pick.height,
    source: "openverse",
    attribution: [pick.title, pick.creator ? `by ${pick.creator}` : undefined, pick.license?.toUpperCase()]
      .filter(Boolean)
      .join(" — "),
  };
}

export async function searchWikimedia(query: string, width = 1280, index = 0): Promise<PhotoCandidate | null> {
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
    origin: "*",
  });

  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Wikimedia API error: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          index?: number;
          title?: string;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            width?: number;
            height?: number;
            thumbwidth?: number;
            thumbheight?: number;
            mime?: string;
            extmetadata?: {
              Artist?: { value?: string };
              LicenseShortName?: { value?: string };
            };
          }>;
        }
      >;
    };
  };

  const pages = Object.values(data.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 999) - (b.index ?? 999)
  );

  const valid: PhotoCandidate[] = [];
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info) continue;
    const mime = info.mime ?? "";
    if (!mime.startsWith("image/") || mime.includes("svg") || mime.includes("tiff") || mime.includes("gif")) {
      continue;
    }
    const url = info.thumburl || info.url;
    if (!url) continue;
    const w = info.thumbwidth ?? info.width;
    const h = info.thumbheight ?? info.height;
    if (w && w < 200) continue;

    const license = info.extmetadata?.LicenseShortName?.value;
    const title = p.title?.replace(/^File:/, "");
    valid.push({
      url,
      width: w,
      height: h,
      mime: info.thumburl ? "image/jpeg" : mime,
      source: "wikimedia",
      attribution: [title, license].filter(Boolean).join(" — "),
    });
  }

  return valid[index] ?? valid[0] ?? null;
}

export async function searchPexels(query: string, index = 0): Promise<PhotoCandidate | null> {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) {
    throw new Error("PEXELS_API_KEY is not set");
  }
  const params = new URLSearchParams({
    query,
    per_page: String(Math.max(5, index + 2)),
  });
  const res = await fetch(`https://api.pexels.com/v1/search?${params.toString()}`, {
    headers: { Authorization: apiKey, "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Pexels API error: ${res.status} ${res.statusText}`);
  }
  const data = (await res.json()) as {
    photos?: Array<{
      width: number;
      height: number;
      photographer: string;
      src: { large2x?: string; large?: string; original?: string };
    }>;
  };
  const photo = data.photos?.[index] ?? data.photos?.[0];
  if (!photo) return null;
  const url = photo.src.large ?? photo.src.large2x ?? photo.src.original;
  if (!url) return null;
  return {
    url,
    width: photo.width,
    height: photo.height,
    mime: "image/jpeg",
    source: "pexels",
    attribution: `Photo by ${photo.photographer} on Pexels`,
  };
}

export async function searchUnsplash(query: string, index = 0): Promise<PhotoCandidate | null> {
  const apiKey = process.env.UNSPLASH_ACCESS_KEY;
  if (!apiKey) {
    throw new Error("UNSPLASH_ACCESS_KEY is not set");
  }
  const params = new URLSearchParams({
    query,
    per_page: String(Math.max(5, index + 2)),
  });
  const res = await fetch(`https://api.unsplash.com/search/photos?${params.toString()}`, {
    headers: { Authorization: `Client-ID ${apiKey}`, "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Unsplash API error: ${res.status} ${res.statusText}`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      width: number;
      height: number;
      user?: { name?: string };
      urls?: { regular?: string; full?: string };
    }>;
  };
  const photo = data.results?.[index] ?? data.results?.[0];
  if (!photo?.urls?.regular) return null;
  return {
    url: photo.urls.regular,
    width: photo.width,
    height: photo.height,
    mime: "image/jpeg",
    source: "unsplash",
    attribution: photo.user?.name ? `Photo by ${photo.user.name} on Unsplash` : "Unsplash",
  };
}
