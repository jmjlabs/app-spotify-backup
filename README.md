# app-spotify-backup

Rate-limit-resilient Spotify library archiver, incremental snapshot differ, and multi-format playlist exporter (`JSON`, Extended `M3U8`, RFC 4180 `CSV`) built with strict TypeScript and Bun, featuring cursor-paginated collection draining, `429 Retry-After` backoff, ISRC preservation, and SHA-256 snapshot integrity hashing.

Live Demo: `https://jmjlabs.github.io/app-spotify-backup/`

---

## System Intention & Functional Specification

The engineering goal of `app-spotify-backup` is to protect music libraries against silent streaming-catalog delistings and account lockouts by producing verifiable, vendor-neutral archive snapshots:

1. **Cursor-Paginated Full Library Harvester (`src/harvester.ts`):** Drains `/v1/me`, `/v1/me/tracks?limit=50`, `/v1/me/playlists?limit=50`, and per-playlist `/tracks?limit=100` cursor chains (`page.next`) while preserving International Standard Recording Codes (**ISRC**) so tracks remain recoverable across streaming services even if platform-specific IDs change.
2. **HTTP `429 Retry-After` & `5xx` Exponential Backoff:** Inspects `Retry-After` response headers on `429 Too Many Requests` and applies bounded exponential backoff on transient `5xx` upstream errors, plus visited-cursor cycle detection.
3. **Canonical SHA-256 Snapshot Integrity & Incremental Drift Differ (`src/exporters.ts`):** Computes a canonical SHA-256 digest over account playlists and track URIs and compares any two historical snapshots (`diffBackupSnapshots`) to surface newly added tracks, deleted playlists, and silently delisted songs.
4. **Multi-Format Vendor-Neutral Exports (`JSON`, `CSV`, `M3U8`):** Exports lossless schema-versioned `.json` archives, RFC 4180 `.csv` spreadsheets (escaping embedded quotes/commas/newlines), and Extended `.m3u8` (`#EXTM3U` / `#EXTINF`) playlists compatible with VLC, Navidrome, and local DJ decks.

---

## Architecture & Data Flow

```text
+-------------------------------------------------------------------------+
|     Spotify Web API v1 (/me, /me/tracks, /me/playlists, /tracks)        |
+------------------------------------+------------------------------------+
                                     | 429 Retry-After + Cursor Drain
                                     v
+-------------------------------------------------------------------------+
|               Harvester & Normalizer (src/harvester.ts)                 |
|  - Filters null/unplayable tombstones & extracts ISRC external_ids      |
|  - Computes canonical SHA-256 library content checksum                  |
+-----------------+------------------+------------------+-----------------+
                  |                                     |
                  v                                     v
+-----------------------------------+  +----------------------------------+
|  Snapshot Differ (exporters.ts)   |  |  Portable Serializers            |
| - Added / Delisted track delta    |  | - Schema-v1 JSON                 |
| - Playlist status classification  |  | - RFC 4180 CSV & Extended M3U8   |
+-----------------------------------+  +----------------------------------+
```

---

## Module Responsibilities

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Types & Schemas** | `src/types.ts` | `ArchivedTrack` (with ISRC), `ArchivedPlaylist`, `LibraryBackupSnapshot`, and `LibraryDiffReport`. |
| **Paginated Harvester** | `src/harvester.ts` | `fetchWithRateLimitRetry` (`429`/`5xx` handler), cycle-guarded `drainPaginatedEndpoint`, and SHA-256 checksummer. |
| **Exporters & Differ** | `src/exporters.ts` | RFC 4180 CSV serializer, `#EXTM3U` / `#EXTINF` generator, and pairwise snapshot drift differ. |
| **Vault Inspector UI** | `src/main.ts`, `public/*` | Interactive archive table, ISRC search filter, catalog-drift simulator, snapshot diff viewer, and 1-click JSON/CSV/M3U8 downloads. |

---

## Design Decisions & Trade-offs

1. **Preserving `ISRC` Codes Alongside Spotify `track:uri` Identifiers**
   - *Decision:* Extract `track.external_ids.isrc` into every `ArchivedTrack` row and CSV export.
   - *Trade-off:* Adds 12 ASCII bytes per track while turning a platform-locked URI dump into a universal recording archive that can be matched deterministically across Apple Music, Tidal, MusicBrainz, or local FLAC libraries.
2. **Injected `HttpTransport` & `SleepFn` Dependencies in Harvester**
   - *Decision:* Pass `transport` and `sleep` functions as optional parameters rather than hardcoding global `fetch` and `setTimeout`.
   - *Trade-off:* Allows `429 Retry-After: 2` backoff logic and multi-page pagination draining to be tested deterministically in `1 ms` without real network calls or 2-second test sleeps.

---

## Time & Space Complexity

| Operation | Time Complexity | Space Complexity | Notes |
| :--- | :---: | :---: | :--- |
| Full Library Harvest | $O(T + P)$ HTTP items | $O(T)$ | $T =$ total saved/playlist tracks across $P$ playlists. |
| Pairwise Snapshot Diff | $O(T_1 + T_2)$ | $O(T_1 + T_2)$ | Hash-set URI membership diff across snapshots. |
| CSV / M3U8 Serialization | $O(T)$ | $O(T)$ | Single linear formatting pass. |

---

## Edge Cases Handled

- **Null Track Tombstones in Deleted Local/Podcast Items:** Spotify's playlist items API returns `{ added_at: "...", track: null }` when an episode or local file vanishes; `normalizeTrackWrap` filters null tracks safely without crashing the harvest.
- **RFC 4180 Quotes & Commas in Song Titles (`Track One, "Live"`):** `escapeCsvCell` doubles interior quotes (`""`) and wraps fields containing `,`, `"`, ``, or `
` so spreadsheet imports never shift columns.
- **Infinite Pagination Cursor Loops:** `visitedUrls` tracks every seen `next` URL in `drainPaginatedEndpoint` and aborts immediately if a malformed proxy repeats a page URL.

---

## Usage & Verification Commands

```bash
# Install dependencies
bun install

# Typecheck & lint strict TypeScript
make lint

# Run 429 Retry-After pagination, RFC 4180 CSV, M3U8, and snapshot diff tests
make test

# Build production static bundle into ./dist
make build

# Preview backup vault locally
make serve
```

---

## Key Engineering Learnings

- **`429 Retry-After` Discipline Prevents Cascading Bans:** Blindly retrying `429` responses with fixed 100 ms intervals triggers longer API lockouts; parsing the server's `Retry-After` integer seconds header respects upstream token-bucket windows cleanly.
- **Canonical Checksums Detect Silent Streaming Delistings:** Comparing `checksumSha256` across weekly snapshots immediately flags whether any track vanished from a curated playlist without requiring row-by-row inspection until a mismatch occurs.

---

## License

MIT License © 2026 Jinto Josan / jmjlabs
