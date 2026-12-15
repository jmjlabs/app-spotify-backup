export interface ArchivedTrack {
  uri: string;
  id: string;
  name: string;
  artists: string[];
  album: string;
  durationMs: number;
  addedAt: string; // ISO-8601
  isrc: string | null;
}

export interface ArchivedPlaylist {
  id: string;
  name: string;
  description: string;
  public: boolean;
  snapshotId: string;
  tracks: ArchivedTrack[];
}

export interface LibraryBackupSnapshot {
  schemaVersion: 1;
  exportedAt: string;
  accountId: string;
  checksumSha256: string;
  likedTracks: ArchivedTrack[];
  playlists: ArchivedPlaylist[];
}

export interface PlaylistDiffSummary {
  playlistId: string;
  playlistName: string;
  status: "UNCHANGED" | "ADDED_PLAYLIST" | "REMOVED_PLAYLIST" | "MODIFIED";
  addedTracks: ArchivedTrack[];
  removedTracks: ArchivedTrack[];
}

export interface LibraryDiffReport {
  likedAdded: ArchivedTrack[];
  likedRemoved: ArchivedTrack[];
  playlistDiffs: PlaylistDiffSummary[];
  totalAddedTracks: number;
  totalRemovedTracks: number;
}
