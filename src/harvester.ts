import type { ArchivedPlaylist, ArchivedTrack, LibraryBackupSnapshot } from "./types";

export type HttpTransport = (url: string, init: RequestInit) => Promise<Response>;
export type SleepFn = (ms: number) => Promise<void>;

interface SpotifyPaginatedPage<T> {
  items: T[];
  next: string | null;
  total: number;
}

export async function computeSnapshotChecksum(
  accountId: string,
  likedTracks: ReadonlyArray<ArchivedTrack>,
  playlists: ReadonlyArray<ArchivedPlaylist>
): Promise<string> {
  const canonical = JSON.stringify({
    accountId,
    liked: likedTracks.map((t) => t.uri),
    playlists: playlists.map((p) => ({
      id: p.id,
      name: p.name,
      uris: p.tracks.map((t) => t.uri),
    })),
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function fetchWithRateLimitRetry<T>(
  url: string,
  accessToken: string,
  transport: HttpTransport = (u, i) => fetch(u, i),
  sleep: SleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  maxRetries = 4
): Promise<T> {
  let attempt = 0;

  while (true) {
    const res = await transport(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });

    if (res.ok) {
      return (await res.json()) as T;
    }

    if (res.status === 429 && attempt < maxRetries) {
      const retryHeader = Number.parseFloat(res.headers.get("Retry-After") ?? "1");
      const waitMs = Math.max(100, Math.round((Number.isFinite(retryHeader) ? retryHeader : 1) * 1000));
      attempt += 1;
      await sleep(waitMs);
      continue;
    }

    if (res.status >= 500 && res.status < 600 && attempt < maxRetries) {
      const backoffMs = 250 * 2 ** attempt;
      attempt += 1;
      await sleep(backoffMs);
      continue;
    }

    throw new Error(`Spotify API error HTTP ${res.status} on ${url}`);
  }
}

export async function drainPaginatedEndpoint<T>(
  initialUrl: string,
  accessToken: string,
  transport?: HttpTransport,
  sleep?: SleepFn
): Promise<T[]> {
  const collected: T[] = [];
  let cursorUrl: string | null = initialUrl;
  const visitedUrls = new Set<string>();

  while (cursorUrl) {
    if (visitedUrls.has(cursorUrl)) {
      throw new Error(`Pagination cycle detected at ${cursorUrl}`);
    }
    visitedUrls.add(cursorUrl);

    const page: SpotifyPaginatedPage<T> = await fetchWithRateLimitRetry<SpotifyPaginatedPage<T>>(
      cursorUrl,
      accessToken,
      transport,
      sleep
    );
    for (const item of page.items) {
      if (item !== null && item !== undefined) {
        collected.push(item);
      }
    }
    cursorUrl = page.next;
  }

  return collected;
}

interface RawSpotifyTrackWrap {
  added_at?: string;
  track: {
    id: string | null;
    uri: string;
    name: string;
    duration_ms: number;
    artists?: Array<{ name: string }>;
    album?: { name: string };
    external_ids?: { isrc?: string };
  } | null;
}

function normalizeTrackWrap(wrap: RawSpotifyTrackWrap): ArchivedTrack | null {
  const t = wrap.track;
  if (!t || !t.uri) return null;
  return {
    uri: t.uri,
    id: t.id ?? t.uri,
    name: t.name || "Unknown Track",
    artists: (t.artists ?? []).map((a) => a.name).filter((n) => n.length > 0),
    album: t.album?.name ?? "Unknown Album",
    durationMs: t.duration_ms ?? 0,
    addedAt: wrap.added_at ?? "1970-01-01T00:00:00Z",
    isrc: t.external_ids?.isrc ?? null,
  };
}

export async function harvestSpotifyLibrary(params: {
  accessToken: string;
  transport?: HttpTransport;
  sleep?: SleepFn;
  exportedAtIso?: string;
}): Promise<LibraryBackupSnapshot> {
  const { accessToken, transport, sleep } = params;

  const profile = await fetchWithRateLimitRetry<{ id: string }>(
    "https://api.spotify.com/v1/me",
    accessToken,
    transport,
    sleep
  );

  const rawSaved = await drainPaginatedEndpoint<RawSpotifyTrackWrap>(
    "https://api.spotify.com/v1/me/tracks?limit=50",
    accessToken,
    transport,
    sleep
  );
  const likedTracks = rawSaved
    .map(normalizeTrackWrap)
    .filter((t): t is ArchivedTrack => t !== null);

  interface RawPlaylistMeta {
    id: string;
    name: string;
    description?: string;
    public?: boolean;
    snapshot_id?: string;
    tracks: { href: string };
  }

  const rawPlaylists = await drainPaginatedEndpoint<RawPlaylistMeta>(
    "https://api.spotify.com/v1/me/playlists?limit=50",
    accessToken,
    transport,
    sleep
  );

  const playlists: ArchivedPlaylist[] = [];
  for (const pl of rawPlaylists) {
    const rawItems = await drainPaginatedEndpoint<RawSpotifyTrackWrap>(
      `${pl.tracks.href}?limit=100`,
      accessToken,
      transport,
      sleep
    );
    const tracks = rawItems
      .map(normalizeTrackWrap)
      .filter((t): t is ArchivedTrack => t !== null);

    playlists.push({
      id: pl.id,
      name: pl.name,
      description: pl.description ?? "",
      public: Boolean(pl.public),
      snapshotId: pl.snapshot_id ?? "",
      tracks,
    });
  }

  const checksumSha256 = await computeSnapshotChecksum(profile.id, likedTracks, playlists);

  return {
    schemaVersion: 1,
    exportedAt: params.exportedAtIso ?? new Date().toISOString(),
    accountId: profile.id,
    checksumSha256,
    likedTracks,
    playlists,
  };
}
