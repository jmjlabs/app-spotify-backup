import type {
  ArchivedPlaylist,
  ArchivedTrack,
  LibraryBackupSnapshot,
  LibraryDiffReport,
  PlaylistDiffSummary,
} from "./types";

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportSnapshotToCsv(snapshot: LibraryBackupSnapshot): string {
  const header = [
    "collection_type",
    "playlist_name",
    "track_uri",
    "track_name",
    "artists",
    "album",
    "duration_ms",
    "isrc",
    "added_at",
  ].join(",");

  const rows: string[] = [header];

  const pushTrack = (colType: string, plName: string, t: ArchivedTrack): void => {
    rows.push(
      [
        escapeCsvCell(colType),
        escapeCsvCell(plName),
        escapeCsvCell(t.uri),
        escapeCsvCell(t.name),
        escapeCsvCell(t.artists.join("; ")),
        escapeCsvCell(t.album),
        String(t.durationMs),
        escapeCsvCell(t.isrc ?? ""),
        escapeCsvCell(t.addedAt),
      ].join(",")
    );
  };

  for (const t of snapshot.likedTracks) {
    pushTrack("liked_songs", "Liked Songs", t);
  }
  for (const pl of snapshot.playlists) {
    for (const t of pl.tracks) {
      pushTrack("playlist", pl.name, t);
    }
  }

  return rows.join("\r\n") + "\r\n";
}

export function exportTracksToM3u8(
  playlistTitle: string,
  tracks: ReadonlyArray<ArchivedTrack>
): string {
  const lines: string[] = [
    "#EXTM3U",
    `#PLAYLIST:${playlistTitle.replace(/\r?\n/g, " ").trim()}`,
  ];

  for (const t of tracks) {
    const durationSec = Math.max(1, Math.round(t.durationMs / 1000));
    const display = `${t.artists.join(", ") || "Unknown Artist"} - ${t.name}`.replace(
      /\r?\n/g,
      " "
    );
    lines.push(`#EXTINF:${durationSec},${display}`, t.uri);
  }

  return lines.join("\n") + "\n";
}

function diffTrackLists(
  older: ReadonlyArray<ArchivedTrack>,
  newer: ReadonlyArray<ArchivedTrack>
): { added: ArchivedTrack[]; removed: ArchivedTrack[] } {
  const oldUris = new Set(older.map((t) => t.uri));
  const newUris = new Set(newer.map((t) => t.uri));

  const added = newer.filter((t) => !oldUris.has(t.uri));
  const removed = older.filter((t) => !newUris.has(t.uri));
  return { added, removed };
}

export function diffBackupSnapshots(
  older: LibraryBackupSnapshot,
  newer: LibraryBackupSnapshot
): LibraryDiffReport {
  const liked = diffTrackLists(older.likedTracks, newer.likedTracks);
  const oldPlMap = new Map<string, ArchivedPlaylist>(older.playlists.map((p) => [p.id, p]));
  const newPlMap = new Map<string, ArchivedPlaylist>(newer.playlists.map((p) => [p.id, p]));

  const playlistDiffs: PlaylistDiffSummary[] = [];
  let totalAdded = liked.added.length;
  let totalRemoved = liked.removed.length;

  for (const [id, newPl] of newPlMap.entries()) {
    const oldPl = oldPlMap.get(id);
    if (!oldPl) {
      totalAdded += newPl.tracks.length;
      playlistDiffs.push({
        playlistId: id,
        playlistName: newPl.name,
        status: "ADDED_PLAYLIST",
        addedTracks: [...newPl.tracks],
        removedTracks: [],
      });
      continue;
    }

    const d = diffTrackLists(oldPl.tracks, newPl.tracks);
    totalAdded += d.added.length;
    totalRemoved += d.removed.length;
    playlistDiffs.push({
      playlistId: id,
      playlistName: newPl.name,
      status: d.added.length === 0 && d.removed.length === 0 ? "UNCHANGED" : "MODIFIED",
      addedTracks: d.added,
      removedTracks: d.removed,
    });
  }

  for (const [id, oldPl] of oldPlMap.entries()) {
    if (!newPlMap.has(id)) {
      totalRemoved += oldPl.tracks.length;
      playlistDiffs.push({
        playlistId: id,
        playlistName: oldPl.name,
        status: "REMOVED_PLAYLIST",
        addedTracks: [],
        removedTracks: [...oldPl.tracks],
      });
    }
  }

  return {
    likedAdded: liked.added,
    likedRemoved: liked.removed,
    playlistDiffs,
    totalAddedTracks: totalAdded,
    totalRemovedTracks: totalRemoved,
  };
}
