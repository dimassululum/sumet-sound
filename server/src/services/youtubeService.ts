import { config } from '../config.js';

export interface YouTubeMetadata {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationSec: number | null;
}

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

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

export class YouTubeValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'YouTubeValidationError';
    this.statusCode = statusCode;
  }
}

export async function fetchYouTubeMetadata(
  videoId: string,
  clientHint?: { title?: string; channelName?: string }
): Promise<YouTubeMetadata> {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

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
            snippet?: { title?: string; channelTitle?: string; thumbnails?: { high?: { url?: string } } };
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
            : null,
        };
      }
    } catch (err) {
      if (err instanceof YouTubeValidationError) throw err;
      // Fall through to oEmbed on API transient errors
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
        durationSec: null,
      };
    }
  } catch (err) {
    if (err instanceof YouTubeValidationError) throw err;
    // Try secondary oEmbed mirror on server before falling back to client hint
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
            durationSec: null,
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
    durationSec: null,
  };
}
