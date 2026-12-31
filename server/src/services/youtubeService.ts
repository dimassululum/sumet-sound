import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config.js';

const execFileAsync = promisify(execFile);

export interface YouTubeMetadata {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationSec: number | null;
}

export interface YouTubeSearchResult {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationText: string;
  durationSec: number | null;
}

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ALLOWED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

// 5-minute in-memory cache for YouTube search results
const searchCache = new Map<string, { expiresAt: number; results: YouTubeSearchResult[] }>();
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 100;

export function extractYouTubeVideoId(rawInput: string): string | null {
  const input = rawInput.trim();
  if (!input) return null;

  if (VIDEO_ID_REGEX.test(input)) {
    return input;
  }

  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) return null;

  let candidate: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    candidate = parsed.pathname.split('/').filter(Boolean)[0] || null;
  } else {
    const vParam = parsed.searchParams.get('v');
    if (vParam) {
      candidate = vParam;
    } else {
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        ['shorts', 'embed', 'live', 'v'].includes(segments[0].toLowerCase())
      ) {
        candidate = segments[1];
      }
    }
  }

  if (candidate && VIDEO_ID_REGEX.test(candidate)) {
    return candidate;
  }
  return null;
}

function parseIso8601Duration(iso: string): number | null {
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  const total = hours * 3600 + mins * 60 + secs;
  return total > 0 ? total : null;
}

function parseClockDuration(raw: string): { durationSec: number | null; normalized: string } {
  const parts = raw
    .trim()
    .split(/[:.]/)
    .map((p) => Number(p));
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return { durationSec: null, normalized: raw };
  }
  if (parts.length === 2) {
    const [m, s] = parts;
    return {
      durationSec: m * 60 + s,
      normalized: `${m}:${String(s).padStart(2, '0')}`,
    };
  }
  const [h, m, s] = parts;
  return {
    durationSec: h * 3600 + m * 60 + s,
    normalized: `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
  };
}

function isLocalIssuerCertError(err: unknown): boolean {
  const code = (err as { cause?: { code?: string }; code?: string })?.cause?.code ||
    (err as { code?: string })?.code;
  return code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' || code === 'SELF_SIGNED_CERT_IN_CHAIN';
}

async function fetchHtmlWithMacFallback(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } catch (err) {
    // On macOS behind corporate SSL inspection proxies, Node's bundled OpenSSL store may miss
    // the macOS Keychain root CA, while macOS curl verifies cleanly against Keychain SecureTransport.
    if (process.platform === 'darwin' && isLocalIssuerCertError(err)) {
      const { stdout } = await execFileAsync(
        'curl',
        [
          '-fsSL',
          '--max-time',
          '8',
          '-A',
          BROWSER_UA,
          '-H',
          'Accept-Language: en-US,en;q=0.9,id;q=0.8',
          url,
        ],
        { maxBuffer: 8 * 1024 * 1024 }
      );
      return stdout;
    }
    throw err;
  }
}

export class YouTubeValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'YouTubeValidationError';
    this.statusCode = statusCode;
  }
}

export async function searchYouTubeVideos(
  rawQuery: string,
  limit = 6
): Promise<YouTubeSearchResult[]> {
  const query = rawQuery.trim().replace(/\s+/g, ' ');
  if (query.length < 2) return [];

  const cacheKey = query.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results.slice(0, limit);
  }

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const html = await fetchHtmlWithMacFallback(searchUrl);

  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match) {
    throw new YouTubeValidationError('Gagal membaca hasil pencarian YouTube.', 502);
  }

  type RawRenderer = {
    videoId?: string;
    title?: { runs?: Array<{ text?: string }>; simpleText?: string };
    ownerText?: { runs?: Array<{ text?: string }> };
    lengthText?: { simpleText?: string };
  };

  const data = JSON.parse(match[1]) as {
    contents?: {
      twoColumnSearchResultsRenderer?: {
        primaryContents?: {
          sectionListRenderer?: {
            contents?: Array<{
              itemSectionRenderer?: {
                contents?: Array<{ videoRenderer?: RawRenderer }>;
              };
            }>;
          };
        };
      };
    };
  };

  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
      ?.contents || [];

  const results: YouTubeSearchResult[] = [];
  const seen = new Set<string>();

  for (const sec of sections) {
    for (const entry of sec?.itemSectionRenderer?.contents || []) {
      const v = entry?.videoRenderer;
      if (!v?.videoId || !VIDEO_ID_REGEX.test(v.videoId) || seen.has(v.videoId)) continue;

      const rawDuration = v.lengthText?.simpleText?.trim();
      // Skip live streams without fixed duration so office queue auto-advances cleanly
      if (!rawDuration) continue;

      const title =
        v.title?.runs?.map((r) => r.text || '').join('').trim() || v.title?.simpleText?.trim();
      if (!title) continue;

      const channelName = v.ownerText?.runs?.[0]?.text?.trim() || 'YouTube';
      const { durationSec, normalized } = parseClockDuration(rawDuration);

      seen.add(v.videoId);
      results.push({
        videoId: v.videoId,
        canonicalUrl: `https://www.youtube.com/watch?v=${v.videoId}`,
        title,
        channelName,
        thumbnailUrl: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        durationText: normalized,
        durationSec,
      });

      if (results.length >= Math.max(limit, 8)) break;
    }
    if (results.length >= Math.max(limit, 8)) break;
  }

  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, {
    expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
    results,
  });

  return results.slice(0, limit);
}

export async function fetchYouTubeMetadata(
  videoId: string,
  clientHint?: { title?: string; channelName?: string; durationSec?: number | null }
): Promise<YouTubeMetadata> {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const hintDuration =
    typeof clientHint?.durationSec === 'number' &&
    Number.isFinite(clientHint.durationSec) &&
    clientHint.durationSec > 0
      ? Math.round(clientHint.durationSec)
      : null;

  // Optional: Use YouTube Data API v3 when key is configured
  if (config.youtubeApiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=${encodeURIComponent(
        videoId
      )}&key=${encodeURIComponent(config.youtubeApiKey)}`;
      const res = await fetch(apiUrl, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              channelTitle?: string;
              thumbnails?: { high?: { url?: string } };
            };
            contentDetails?: { duration?: string };
            status?: { embeddable?: boolean; privacyStatus?: string };
          }>;
        };
        const item = data.items?.[0];
        if (!item) {
          throw new YouTubeValidationError('Video YouTube tidak ditemukan atau sudah dihapus.', 404);
        }
        if (item.status?.embeddable === false) {
          throw new YouTubeValidationError(
            'Video ini diblokir untuk diputar di luar YouTube (embed dinonaktifkan). Coba cari versi Lyrics/Audio lainnya.',
            422
          );
        }
        return {
          videoId,
          canonicalUrl,
          title: item.snippet?.title?.trim() || `YouTube Video (${videoId})`,
          channelName: item.snippet?.channelTitle?.trim() || 'YouTube',
          thumbnailUrl: item.snippet?.thumbnails?.high?.url || defaultThumb,
          durationSec: item.contentDetails?.duration
            ? parseIso8601Duration(item.contentDetails.duration)
            : hintDuration,
        };
      }
    } catch (err) {
      if (err instanceof YouTubeValidationError) throw err;
    }
  }

  // Zero-config default: YouTube oEmbed endpoint
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      canonicalUrl
    )}&format=json`;
    const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(6000) });

    if (res.status === 401 || res.status === 403) {
      throw new YouTubeValidationError(
        'Video ini bersifat privat atau tidak mengizinkan pemutaran embed. Coba link versi lainnya.',
        422
      );
    }
    if (res.status === 404 || res.status === 400) {
      throw new YouTubeValidationError('Video YouTube tidak ditemukan atau URL tidak valid.', 404);
    }

    if (res.ok) {
      const data = (await res.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return {
        videoId,
        canonicalUrl,
        title: data.title?.trim() || `YouTube Video (${videoId})`,
        channelName: data.author_name?.trim() || 'YouTube',
        thumbnailUrl: data.thumbnail_url || defaultThumb,
        durationSec: hintDuration,
      };
    }
  } catch (err) {
    if (err instanceof YouTubeValidationError) throw err;
    try {
      const noembedRes = await fetch(
        `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (noembedRes.ok) {
        const data = (await noembedRes.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
          error?: string;
        };
        if (!data.error && data.title) {
          return {
            videoId,
            canonicalUrl,
            title: data.title.trim(),
            channelName: data.author_name?.trim() || 'YouTube',
            thumbnailUrl: data.thumbnail_url || defaultThumb,
            durationSec: hintDuration,
          };
        }
      }
    } catch {
      // Fall through to client hint or ID fallback
    }
    console.warn(`[YouTube] oEmbed fetch unreachable for ${videoId}, using fallback metadata.`);
  }

  return {
    videoId,
    canonicalUrl,
    title: clientHint?.title?.trim().slice(0, 200) || `YouTube Video (${videoId})`,
    channelName: clientHint?.channelName?.trim().slice(0, 100) || 'YouTube',
    thumbnailUrl: defaultThumb,
    durationSec: hintDuration,
  };
}
