import {
  diffBackupSnapshots,
  exportSnapshotToCsv,
  exportTracksToM3u8,
} from "./exporters";
import { computeSnapshotChecksum, harvestSpotifyLibrary } from "./harvester";
import type { ArchivedTrack, LibraryBackupSnapshot } from "./types";

async function buildInitialSeedSnapshots(): Promise<LibraryBackupSnapshot[]> {
  const baseTracks: ArchivedTrack[] = [
    {
      uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
      id: "4uLU6hMCjMI75M1A2tKUQC",
      name: "Distributed Log Prelude",
      artists: ["Quorum Ensemble"],
      album: "Term 01",
      durationMs: 214_000,
      addedAt: "2026-02-10T14:20:00Z",
      isrc: "USJMJ2600101",
    },
    {
      uri: "spotify:track:7GhIk7Il098yCjg4BQjzvb",
      id: "7GhIk7Il098yCjg4BQjzvb",
      name: "Merkle Tree Nocturne",
      artists: ["Hash Chain", "Leaf Node"],
      album: "Immutable Roots",
      durationMs: 198_000,
      addedAt: "2026-03-04T09:15:00Z",
      isrc: "USJMJ2600102",
    },
    {
      uri: "spotify:track:2TpxZ7JUBn3uw46aR7qd6V",
      id: "2TpxZ7JUBn3uw46aR7qd6V",
      name: "Epoll Readiness Loop",
      artists: ["Kernel Ring"],
      album: "Non-Blocking I/O",
      durationMs: 245_000,
      addedAt: "2026-04-12T18:00:00Z",
      isrc: "USJMJ2600103",
    },
  ];

  const playlists = [
    {
      id: "pl_arch_01",
      name: "Architecture Coding Flow",
      description: "Instrumental focus tracks",
      public: true,
      snapshotId: "snap_v1",
      tracks: [baseTracks[0]!, baseTracks[1]!],
    },
    {
      id: "pl_rust_02",
      name: "Rust Systems Sprint",
      description: "High-tempo builds",
      public: false,
      snapshotId: "snap_v1",
      tracks: [baseTracks[2]!],
    },
  ];

  const hash = await computeSnapshotChecksum("jinto_jmjlabs", baseTracks, playlists);
  return [
    {
      schemaVersion: 1,
      exportedAt: "2026-11-01T10:00:00.000Z",
      accountId: "jinto_jmjlabs",
      checksumSha256: hash,
      likedTracks: baseTracks,
      playlists,
    },
  ];
}

async function bootstrap(): Promise<void> {
  const snapshots = await buildInitialSeedSnapshots();
  let activeSnapIdx = 0;

  const tokenInput = document.getElementById("token-input") as HTMLInputElement | null;
  const harvestBtn = document.getElementById("harvest-btn");
  const importInput = document.getElementById("import-json-input") as HTMLInputElement | null;
  const exportJsonBtn = document.getElementById("export-json-btn");
  const exportCsvBtn = document.getElementById("export-csv-btn");
  const exportM3uBtn = document.getElementById("export-m3u-btn");
  const simulateDriftBtn = document.getElementById("simulate-drift-btn");

  const snapsList = document.getElementById("snapshots-list");
  const diffOutput = document.getElementById("diff-output");
  const colSelect = document.getElementById("collection-select") as HTMLSelectElement | null;
  const filterInput = document.getElementById("track-filter") as HTMLInputElement | null;
  const tbody = document.getElementById("archive-tbody");

  const syncCollectionOptions = (): void => {
    const snap = snapshots[activeSnapIdx]!;
    if (!colSelect) return;
    const prevVal = colSelect.value;
    colSelect.innerHTML = [
      `<option value="__liked__">Liked Songs (${snap.likedTracks.length})</option>`,
      ...snap.playlists.map(
        (p) => `<option value="${p.id}">Playlist: ${p.name} (${p.tracks.length})</option>`
      ),
    ].join("");
    if (Array.from(colSelect.options).some((o) => o.value === prevVal)) {
      colSelect.value = prevVal;
    }
  };

  const getSelectedTracks = (): { title: string; tracks: ArchivedTrack[] } => {
    const snap = snapshots[activeSnapIdx]!;
    const val = colSelect?.value ?? "__liked__";
    if (val === "__liked__") {
      return { title: "Liked Songs", tracks: snap.likedTracks };
    }
    const pl = snap.playlists.find((p) => p.id === val);
    return { title: pl?.name ?? "Playlist", tracks: pl?.tracks ?? [] };
  };

  const renderAll = (): void => {
    const snap = snapshots[activeSnapIdx]!;
    const setTxt = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setTxt("m-account", snap.accountId);
    setTxt("m-liked", String(snap.likedTracks.length));
    setTxt("m-playlists", String(snap.playlists.length));
    setTxt("m-hash", `${snap.checksumSha256.slice(0, 14)}…`);

    if (snapsList) {
      snapsList.innerHTML = snapshots
        .map(
          (s, idx) => `<div class="snap-row ${idx === activeSnapIdx ? "active" : ""}" data-snap="${idx}">
            <div>Snapshot #${idx + 1} &middot; ${s.exportedAt.slice(0, 19).replace("T", " ")}</div>
            <div style="color:var(--muted)">${s.likedTracks.length} liked &middot; ${s.playlists.length} playlists</div>
          </div>`
        )
        .join("");
    }

    if (diffOutput) {
      if (snapshots.length < 2 || activeSnapIdx === 0) {
        diffOutput.innerHTML = `<span style="color:var(--muted)">Select Snapshot #2+ (or click Simulate Catalog Drift) to inspect incremental added/delisted track diffs against the previous backup.</span>`;
      } else {
        const prevSnap = snapshots[activeSnapIdx - 1]!;
        const diff = diffBackupSnapshots(prevSnap, snap);
        const lines: string[] = [
          `<strong>Diff vs Snapshot #${activeSnapIdx}:</strong>`,
          `<div class="diff-add">+ ${diff.totalAddedTracks} tracks added</div>`,
          `<div class="diff-rem">- ${diff.totalRemovedTracks} tracks delisted/removed</div>`,
        ];
        for (const t of diff.likedAdded) {
          lines.push(`<div class="diff-add">+ [Liked] ${t.name}</div>`);
        }
        for (const t of diff.likedRemoved) {
          lines.push(`<div class="diff-rem">- [Liked] ${t.name}</div>`);
        }
        for (const pd of diff.playlistDiffs) {
          if (pd.status !== "UNCHANGED") {
            lines.push(`<div>• ${pd.playlistName}: ${pd.status} (+${pd.addedTracks.length} / -${pd.removedTracks.length})</div>`);
          }
        }
        diffOutput.innerHTML = lines.join("");
      }
    }

    const { tracks } = getSelectedTracks();
    const q = (filterInput?.value ?? "").trim().toLowerCase();
    const filtered = q
      ? tracks.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.artists.some((a) => a.toLowerCase().includes(q)) ||
            (t.isrc ?? "").toLowerCase().includes(q)
        )
      : tracks;

    if (tbody) {
      tbody.innerHTML = filtered
        .map(
          (t) => `<tr>
            <td><strong>${t.name.replace(/</g, "&lt;")}</strong></td>
            <td>${t.artists.join(", ").replace(/</g, "&lt;")}</td>
            <td>${t.album.replace(/</g, "&lt;")}</td>
            <td>${t.isrc ?? "--"}</td>
            <td>${t.addedAt.slice(0, 10)}</td>
          </tr>`
        )
        .join("");
    }
  };

  simulateDriftBtn?.addEventListener("click", async () => {
    const base = structuredClone(snapshots[snapshots.length - 1]!);
    base.likedTracks.shift();
    const freshTrack: ArchivedTrack = {
      uri: `spotify:track:new_${Date.now()}`,
      id: `new_${Date.now()}`,
      name: "Zero-Allocation Arena",
      artists: ["Bump Pointer"],
      album: "Region Memory",
      durationMs: 186_000,
      addedAt: new Date().toISOString(),
      isrc: "USJMJ2600999",
    };
    base.likedTracks.push(freshTrack);
    if (base.playlists[0]) {
      base.playlists[0].tracks.push(freshTrack);
    }
    base.exportedAt = new Date().toISOString();
    base.checksumSha256 = await computeSnapshotChecksum(
      base.accountId,
      base.likedTracks,
      base.playlists
    );
    snapshots.push(base);
    activeSnapIdx = snapshots.length - 1;
    syncCollectionOptions();
    renderAll();
  });

  harvestBtn?.addEventListener("click", async () => {
    const token = tokenInput?.value.trim() ?? "";
    if (!token) {
      simulateDriftBtn?.click();
      return;
    }
    try {
      const harvested = await harvestSpotifyLibrary({ accessToken: token });
      snapshots.push(harvested);
      activeSnapIdx = snapshots.length - 1;
      syncCollectionOptions();
      renderAll();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Spotify API harvest failed");
    }
  });

  snapsList?.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-snap]");
    if (!row || row.dataset.snap === undefined) return;
    activeSnapIdx = Number(row.dataset.snap);
    syncCollectionOptions();
    renderAll();
  });

  colSelect?.addEventListener("change", renderAll);
  filterInput?.addEventListener("input", renderAll);

  importInput?.addEventListener("change", async () => {
    const f = importInput.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text()) as LibraryBackupSnapshot;
      if (parsed && Array.isArray(parsed.likedTracks) && Array.isArray(parsed.playlists)) {
        snapshots.push(parsed);
        activeSnapIdx = snapshots.length - 1;
        syncCollectionOptions();
        renderAll();
      }
    } catch {
      alert("Invalid backup JSON file");
    }
    importInput.value = "";
  });

  const downloadBlob = (content: string, mime: string, ext: string): void => {
    const snap = snapshots[activeSnapIdx]!;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type: mime }));
    a.download = `spotify-backup-${snap.accountId}-${Date.now()}.${ext}`;
    a.click();
  };

  exportJsonBtn?.addEventListener("click", () => {
    downloadBlob(JSON.stringify(snapshots[activeSnapIdx], null, 2), "application/json", "json");
  });

  exportCsvBtn?.addEventListener("click", () => {
    downloadBlob(exportSnapshotToCsv(snapshots[activeSnapIdx]!), "text/csv;charset=utf-8", "csv");
  });

  exportM3uBtn?.addEventListener("click", () => {
    const sel = getSelectedTracks();
    downloadBlob(exportTracksToM3u8(sel.title, sel.tracks), "audio/x-mpegurl;charset=utf-8", "m3u8");
  });

  syncCollectionOptions();
  renderAll();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  void bootstrap();
}
