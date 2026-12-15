import { describe, expect, test } from "bun:test";
import {
  diffBackupSnapshots,
  exportSnapshotToCsv,
  exportTracksToM3u8,
} from "../src/exporters";
import { harvestSpotifyLibrary } from "../src/harvester";

describe("Spotify Cursor Harvester & 429 Rate-Limit Retry Engine", () => {
  test("follows multi-page next cursors, honors 429 Retry-After backoff, and computes SHA-256 snapshot digest", async () => {
    let rateLimitedOnce = false;
    const sleptDurations: number[] = [];

    const mockTransport = async (url: string): Promise<Response> => {
      if (url === "https://api.spotify.com/v1/me") {
        return new Response(JSON.stringify({ id: "arch_user" }), { status: 200 });
      }

      if (url === "https://api.spotify.com/v1/me/tracks?limit=50") {
        if (!rateLimitedOnce) {
          rateLimitedOnce = true;
          return new Response("Rate limit", {
            status: 429,
            headers: { "Retry-After": "2" },
          });
        }
        return new Response(
          JSON.stringify({
            total: 2,
            next: "https://api.spotify.com/v1/me/tracks?offset=1&limit=1",
            items: [
              {
                added_at: "2026-01-01T00:00:00Z",
                track: {
                  id: "t1",
                  uri: "spotify:track:t1",
                  name: 'Track One, "Live"',
                  duration_ms: 180000,
                  artists: [{ name: "Artist A" }],
                  album: { name: "Album 1" },
                  external_ids: { isrc: "ISRC001" },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url === "https://api.spotify.com/v1/me/tracks?offset=1&limit=1") {
        return new Response(
          JSON.stringify({
            total: 2,
            next: null,
            items: [
              {
                added_at: "2026-01-02T00:00:00Z",
                track: {
                  id: "t2",
                  uri: "spotify:track:t2",
                  name: "Track Two",
                  duration_ms: 205000,
                  artists: [{ name: "Artist B" }],
                  album: { name: "Album 2" },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url === "https://api.spotify.com/v1/me/playlists?limit=50") {
        return new Response(
          JSON.stringify({
            total: 1,
            next: null,
            items: [
              {
                id: "pl1",
                name: "Core Focus",
                public: true,
                snapshot_id: "s1",
                tracks: { href: "https://api.spotify.com/v1/playlists/pl1/tracks" },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url === "https://api.spotify.com/v1/playlists/pl1/tracks?limit=100") {
        return new Response(
          JSON.stringify({
            total: 1,
            next: null,
            items: [
              {
                added_at: "2026-01-03T00:00:00Z",
                track: {
                  id: "t1",
                  uri: "spotify:track:t1",
                  name: 'Track One, "Live"',
                  duration_ms: 180000,
                  artists: [{ name: "Artist A" }],
                  album: { name: "Album 1" },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const snapshot = await harvestSpotifyLibrary({
      accessToken: "test_token",
      transport: mockTransport,
      sleep: async (ms) => {
        sleptDurations.push(ms);
      },
      exportedAtIso: "2026-12-01T00:00:00Z",
    });

    expect(sleptDurations).toEqual([2000]);
    expect(snapshot.accountId).toBe("arch_user");
    expect(snapshot.likedTracks).toHaveLength(2);
    expect(snapshot.playlists).toHaveLength(1);
    expect(snapshot.checksumSha256).toHaveLength(64);

    const csv = exportSnapshotToCsv(snapshot);
    expect(csv).toContain('"Track One, ""Live"""');
    expect(csv).toContain("ISRC001");

    const m3u = exportTracksToM3u8("Liked Songs", snapshot.likedTracks);
    expect(m3u).toContain("#EXTM3U");
    expect(m3u).toContain('#EXTINF:180,Artist A - Track One, "Live"');
    expect(m3u).toContain("spotify:track:t1");

    const newer = structuredClone(snapshot);
    newer.likedTracks.shift();
    newer.playlists = [];
    const diff = diffBackupSnapshots(snapshot, newer);
    expect(diff.likedRemoved.map((t) => t.id)).toEqual(["t1"]);
    expect(diff.playlistDiffs[0]?.status).toBe("REMOVED_PLAYLIST");
  });
});
