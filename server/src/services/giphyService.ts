import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config.js';

const execFileAsync = promisify(execFile);

export interface GiphyGifItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
  width: number;
  height: number;
}

export class GiphyServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'GiphyServiceError';
    this.statusCode = statusCode;
  }
}

interface CacheEntry {
  expiresAt: number;
  items: GiphyGifItem[];
}

const trendingCache: { entry: CacheEntry | null } = { entry: null };
const searchCache = new Map<string, CacheEntry>();

const TRENDING_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SEARCH_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SEARCH_CACHE_MAX = 100;

function isLocalIssuerCertError(err: unknown): boolean {
  const code =
    (err as { cause?: { code?: string }; code?: string })?.cause?.code ||
    (err as { code?: string })?.code;
  return code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' || code === 'SELF_SIGNED_CERT_IN_CHAIN';
}

async function fetchJsonWithMacFallback(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.status === 401 || res.status === 403) {
      throw new GiphyServiceError('GIPHY API Key tidak valid.', 502);
    }
    if (res.status === 429) {
      throw new GiphyServiceError('Limit pencarian GIPHY sementara tercapai. Coba sebentar lagi.', 429);
    }
    if (!res.ok) {
      throw new GiphyServiceError(`GIPHY error (${res.status}).`, 502);
    }
    return await res.json();
  } catch (err) {
    if (err instanceof GiphyServiceError) throw err;
    if (process.platform === 'darwin' && isLocalIssuerCertError(err)) {
      const { stdout } = await execFileAsync('curl', ['-fsSL', '--max-time', '8', url], {
        maxBuffer: 4 * 1024 * 1024,
      });
      return JSON.parse(stdout);
    }
    throw new GiphyServiceError('Gagal menghubungi GIPHY. Coba lagi sebentar.', 502);
  }
}

type RawGiphyResponse = {
  data?: Array<{
    id?: string;
    title?: string;
    images?: {
      fixed_width_small?: { url?: string; webp?: string; width?: string; height?: string };
      fixed_width?: { url?: string; webp?: string; width?: string; height?: string };
      downsized_medium?: { url?: string; webp?: string; width?: string; height?: string };
    };
  }>;
};

function mapGiphyItems(raw: RawGiphyResponse): GiphyGifItem[] {
  const out: GiphyGifItem[] = [];
  for (const item of raw.data || []) {
    if (!item.id) continue;
    const preview = item.images?.fixed_width_small || item.images?.fixed_width;
    const full = item.images?.fixed_width || item.images?.downsized_medium || preview;
    const previewUrl = preview?.webp || preview?.url;
    const url = full?.url || full?.webp;
    if (!previewUrl || !url) continue;

    out.push({
      id: item.id,
      title: (item.title || 'GIF').trim(),
      previewUrl,
      url,
      width: Number(full?.width || 200),
      height: Number(full?.height || 150),
    });
  }
  return out;
}

export async function fetchGiphyGifs(rawQuery?: string): Promise<GiphyGifItem[]> {
  if (!config.giphyApiKey) {
    throw new GiphyServiceError(
      'Fitur GIF belum diaktifkan (GIPHY_API_KEY belum diisi di .env).',
      503
    );
  }

  const query = (rawQuery || '').trim().replace(/\s+/g, ' ');
  const now = Date.now();

  if (!query) {
    if (trendingCache.entry && trendingCache.entry.expiresAt > now) {
      return trendingCache.entry.items;
    }
    const url = `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(
      config.giphyApiKey
    )}&limit=18&rating=pg-13`;
    const data = (await fetchJsonWithMacFallback(url)) as RawGiphyResponse;
    const items = mapGiphyItems(data);
    trendingCache.entry = { expiresAt: now + TRENDING_TTL_MS, items };
    return items;
  }

  const cacheKey = query.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.items;
  }

  const url = `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(
    config.giphyApiKey
  )}&q=${encodeURIComponent(query)}&limit=18&rating=pg-13&lang=en`;
  const data = (await fetchJsonWithMacFallback(url)) as RawGiphyResponse;
  const items = mapGiphyItems(data);

  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest) searchCache.delete(oldest);
  }
  searchCache.set(cacheKey, { expiresAt: now + SEARCH_TTL_MS, items });
  return items;
}
