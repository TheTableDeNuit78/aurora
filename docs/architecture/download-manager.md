# Download Manager Architecture

The download manager is a desktop-only feature that layers a curated queue,
progress tracking, storage configuration, and playback controls on top of the
existing Xtream (`libs/portal/xtream`) + Stalker (`libs/portal/stalker`) portal
views. Backend work is handled in the Electron process while the Angular
renderer exposes the global `/workspace/downloads` page, source-scoped route
variants, contextual buttons, and theme-aware styling.

## Xtream archive downloads

The desktop Xtream Live TV programme dialog offers **Download programme (TS)**
for completed, available catch-up programmes in both timeline and list views.
The host captures the playlist, channel and original programme timestamps before
resolving the existing timeshift URL (including the panel timezone). A channel
change while the dialog is open invalidates its action. Downloading does not
select the programme or change playback. Collection views retain archive URL
copying; archive downloads are initially exposed through Xtream Live TV only.
M3U, Stalker and PWA archive downloads and HLS assembly are outside this
feature, and nothing records a broadcast (see "No live-TV recordings" below).

`EpgArchiveDownloadService` submits the resolved URL and the playlist's playback
header allowlist to the existing desktop queue. Pending submission suppression
is per programme identity, so slow resolution does not discard a different
programme's request. HLS URLs are refused explicitly;
the backend also checks the response type and every 188-byte MPEG-TS packet.
No transcoder or media helper is required. The file always uses `.ts`.

The `catchup` download type stores `programme_start` and JSON metadata containing
channel name, start/stop Unix seconds and the known archive expiry. Its unique
identity is `(playlist_id, xtream_id, programme_start)`; movies and episodes keep
their existing identity. `download-schema.ts` widens the SQLite CHECK in a
transaction after older additive migrations, preserving row IDs, files, headers,
resume state and metadata. It also replaces the former global unique index with
separate catch-up and non-catch-up indexes.

Only ended programmes can be enqueued. Known expiry is checked on enqueue,
retry, resume, missing-file recovery and when the queued transfer starts.
Pause keeps its owned partial file, but **resume/retry restarts from byte zero**,
without Range, If-Range, or automatic reconnect append. The queue explains this.
Before truncating, `download-catchup-output.ts` rejects symlinks and hardlinks,
opens without truncation (with O_NOFOLLOW where available), checks descriptor
identity against lstat, then truncates and writes through that same descriptor.
An absent partial is created exclusively, so a replaced path cannot redirect writes.
The task retains that descriptor's device/inode identity through promotion:
`download-catchup-finalize.ts` verifies the source and published file, rejects a
replaced partial, and copies from the verified descriptor on filesystems without
hardlinks. Existing destination files are never overwritten. Cleanup atomically
moves the public pathname into a private temporary directory before checking its
identity and removing it. A captured replacement is restored with no-clobber
linking; if restoration is unavailable or the original pathname is occupied,
the file is retained in `.iptvnator-cleanup-*/entry` and its recovery location
is logged. Cleanup never recursively deletes a nonempty quarantine. This closes
the predictable-path check/unlink window; it does not isolate files from
same-user processes that deliberately enter the private temporary directory.
Active failure and cancellation use the same captured transfer identity; a
partial that was never safely opened is preserved instead of being deleted.
`download_archive_finalizations` is a write-ahead SQLite journal keyed by download
ID (cascade-deleted with the download). It records the path, size, source identity
and expected final identity **before hardlink promotion**, or before the first
byte is written to an exclusively created copy destination. Thus even a completed
unknown-length file has durable proof before the completion-status write. Startup
requires that proof and a matching regular file, identity and size to recover an
archive; termination before promotion leaves the verified partial paused. An
owned incomplete copy is removed by journal identity before the source resumes. The
journal also makes startup partial cleanup identity-aware. A journaled partial
whose identity changed is preserved and detached from the failed row; Retry
reserves a fresh path instead of adopting or truncating it. The journal remains with
completed archives until they are removed. An explicitly restarted transfer
carries the journaled source identity to output opening and checks
it against the opened descriptor. Only then does it replace the previous proof,
before truncation or writes, replacing the old finalization proof with a
transfer-phase journal containing the newly opened identity. That identity
survives pause, failure and restart without claiming the file is complete. A
rejected replacement is detached from the failed row without deletion, so Retry
reserves a new path. Retained catch-up paths without any durable proof are also
preserved and redirected to a fresh reservation. On a final-path collision,
archives never relocate a retained partial: only a verified owned partial is
discarded before reserving a new filename, because archive retries restart at zero. The transfer proof is upgraded to finalization proof only
after validated EOF. Process-local proof allows immediate
recovery after a transient completion DB error without waiting for a restart.
Fallback copying observes pause/cancel between bounded 64 KiB reads/writes and
before publication completes. Interruption removes only the owned copy and
leaves the source for the runtime pause/cancel handler. Once publication identity
and size pass the final check, the task synchronously enters completion commit
before awaited partial cleanup and the SQLite completion write. Pause/cancel then
return false without setting flags; a command is never accepted and subsequently
overwritten by completion. Remove rejects this committing row before partial
cleanup or deletion, and Clear completed skips it, preserving the cascading
journal until completion finishes. Remove waits for an accepted active archive
cancellation to settle before reading/deleting its row; queued archives are
canceled first, and a concurrent new runtime attempt blocks removal. A settled
archive still marked downloading after a failed status write also retries
journal cleanup before row deletion. Remove/Clear preserve a final file whose
journaled device/inode/creation-time identity and full size prove completed promotion, even when completion
status writes failed and its stored status is stale. Repeat submissions, Retry
and Resume restore such a journal-proven completion in place before any new
transfer or ownership reset, before expiry, provider DNS and new-folder checks
that apply only to another remote transfer; retained cleanup failures keep their
journal. Remove, Clear completed and missing-file
re-download and repeated programme submissions use journal-backed private
capture for archive partial cleanup;
unknown or replaced entries are preserved. Ownership reads device/inode as BigInt and journals decimal strings without
losing 64-bit Windows file references, alongside a positive file creation timestamp, so inode reuse after unlink cannot
bless a new entry; proofs lacking creation time remain untrusted. Fresh
reservations capture this identity from their exclusive creation descriptor and
commit it together with the downloads row path/name in one SQLite transaction
before the HTTP wait. A committed reservation is therefore recoverable even if
the process exits before transfer setup. Existing partials without matching expected
ownership are never truncated, including before the first response. Before capture, a synchronous SQLite
write records `partialCleanupPath` (or `finalCleanupPath` for failed promotion)
in the existing ownership proof. Active cancellation/failure, promotion and
startup recovery use the same journal-backed cleanup as manual actions. Cancel,
failure and removal of an unfinished attempt also clean its journaled final target;
removing a completed row preserves its media. Retry cleans an incomplete owned
final before reserving a destination. A failed
unlink or replacement restoration keeps that durable pointer and blocks journal
deletion/replacement. Later cleanup retries no-clobber restoration of captured
foreign entries; an occupied public path or unsupported hardlinks preserves both
the capture and its journal for recovery. Even after a foreign entry is restored,
its private recovery copy is never automatically unlinked: another process could
remove the public link first. Remove/Clear return a structured recovery path and open a persistent, localized
dialog with the full path, Copy recovery path and manual recovery instructions.
Copy keeps the dialog open, including on clipboard failure; Close dismisses it.
After the user recovers it and explicitly removes that private copy, cleanup may release the
journal. Ordinary owned-file cleanup remains automatic. Remove/Clear, Retry/Resume and fresh
reservations retry identity-verified cleanup, including after restart and on
filesystems without hardlinks. Cleanup remains synchronous after the
runtime guard, so a completion transition cannot interleave with unlink.
Missing archive re-downloads claim a fresh reservation instead of inheriting the
completed file's identity.
If the initial reservation journal write fails, persistence is retried once
before journal-backed cleanup. If SQLite remains unavailable, the empty
reservation stays at its public path; no unjournaled entry is relocated. An
empty fallback-copy target whose final proof cannot commit is likewise preserved.
A kill between exclusive reservation/copy-file creation and its identity journal
commit, or persistent SQLite failure before that commit, can leave an unowned
**empty** destination: no bytes are written before the commit.
Recovery preserves that file rather than guessing ownership; Retry uses a
numbered free destination. SQLite and filesystem creation cannot commit
atomically, and portable rename cannot guarantee no-clobber publication on the
filesystems that need this fallback. This bounded orphan is preferred to deleting
or overwriting an unrelated file.
Cancellation of queued/paused archives uses the same journal-backed cleanup as
Remove; unproven or replaced entries, including symlinks, are preserved.
A retained archive cannot use the VOD byte-count completion shortcut. Transfers
have a 30-second idle timeout and a total deadline of twice programme duration
plus ten minutes, capped at 24 hours. Transfers also stop at the smallest of a
100 Mbit/s budget for the programme duration plus one minute, 64 GiB, and
half of the initial available space after subtracting a 1 GiB reserve (reserving a second
copy for filesystems without hardlinks). The retained partial is safely truncated
through its verified descriptor before computing this budget, so Resume/Retry
can reuse its released space. Known Content-Length values above
that budget are rejected before writing; unknown-length responses are counted
before forwarding chunks. Free space is rechecked every 16 MiB to account for
other disk activity, and copy headroom is checked again against the final byte
count after the output stream closes, including short tails below that interval. These safety limits apply to TS archives only. Failure never promotes the partial to the
library, and errors omit credential-bearing URLs.

Completion means clean HTTP EOF, matching Content-Length when supplied, and
valid nonempty TS packet framing. **It does not verify media duration or the
provider's programme boundaries.** A provider can return a shorter valid clip
with clean EOF; this version cannot identify that without demuxing duration.
Unknown-length responses show indeterminate progress until EOF.

Completed archive cards appear under All with programme title, channel and
broadcast date. Clicking a card plays the local file through the download action;
it does not navigate to a movie or series detail route. Files and metadata remain
available after restart and after the source archive expires.

## Backend responsibilities

- **Queue control (`apps/electron-backend/src/app/events/database/download-runtime.ts`)**
  `DownloadTask` mirrors a row of the shared `downloads` table (type `Download` in `libs/shared/database/src/lib/schema.ts`) plus transient cancel/pause/progress helpers (shared task types live in `download-task.ts`). Request validation and row creation live in `download-requests.ts`, retry/resume flows in `download-resume-requests.ts`, removal/terminal cleanup in
  `download-removal-requests.ts`, while `downloads.events.ts` stays focused on IPC registration. `enqueueDownload()` pushes the task onto `downloadQueue` and triggers `processQueue()`. `processQueue()` keeps one active download, updates the row to `downloading`, and calls `startDownload()`. The byte transfer itself lives in `download-transfer.ts`, finalization and retained-partial persistence in `download-finalize.ts` (ordinary file promotion in `download-file-finalize.ts`, archive completion in
  `download-catchup-completion.ts`, proven completion recovery in `download-catchup-recover-completion.ts`, target reservation in `download-runtime-reservation.ts`), cancellation/pause persistence in `download-runtime-persistence.ts`, and the renderer update broadcast in `download-broadcast.ts`.
- **Taskbar icon (idea 197, `download-icon.ts`)**
  Every broadcast also tells the icon of the main window. It fills once for the downloads asked for together (`download-icon-progress.ts`), each for the same share, since their sizes are not known before they start; yellow when they are paused, red when one failed and nothing runs any more, until the window regains focus. Rows paused or failed before this launch are left out. Windows drops the bar with the icon when the window hides, so it is drawn again at each `show`. The icon near the clock says the same: Windows draws no bar there, so `tray-progress.ts` draws it on the picture itself, at the size Windows shows, and the text under the mouse gives the true percentage.
- **Range-aware transfer (`download-transfer.ts`)**
  The transfer streams the response through the backend's validated Axios redirect helper instead of `electron-dl`, and always requests `Accept-Encoding: identity`: Range offsets, totals, and the persisted `.part` must describe the same representation, and Axios's transparent gzip/brotli decoding would put decoded bytes on disk while every counter speaks encoded bytes. Headers (user agent, referer, origin) are persisted in `request_headers` and re-applied through the same allowlist when read back on retry/resume. Fresh Xtream movie and series-episode downloads propagate the playlist's configured headers, using its User-Agent when present and otherwise sharing the provider-compatible `XTREAM_CLIENT_USER_AGENT` used by Xtream API requests and stream probes. Retry, resume, and missing-file recovery resolve the owning playlist type and add that fallback to legacy Xtream rows without a stored User-Agent; known Stalker rows are left unchanged. Download rows deliberately outlive individually deleted playlists, so a headerless legacy row whose source no longer exists receives the same IPTV-player fallback because its original provider type cannot be recovered. Active pause/cancel operations abort the current request with `AbortController`; pause keeps the partial file and cancel removes it. Resume checks the existing `.part` size (rejecting anything that is not a regular file, so a symlink planted while paused is never followed). The first response's strong `ETag` (or `Last-Modified`) is persisted in `resume_validator`; a partial carrying that validator resumes with `Range: bytes=<offset>-` plus `If-Range`, so the server itself proves the entity is unchanged. A retained partial **without** a validator resumes through overlap verification instead (`download-overlap.ts`): the `Range` request rewinds by up to 256 KiB (`OVERLAP_VERIFICATION_BYTES`) and a transform stream compares that replayed window byte-for-byte against the partial's tail before anything is appended — a self-made validator for the many Xtream panels that send neither header. A mismatching overlap truncates the `.part` and restarts the transfer from byte zero (`OverlapMismatchError`); a partial smaller than the overlap window is verified in full from byte zero over a plain request and appended to — never rewritten in place, so a reconnect that dies early can only grow the file. Success requires the verifier to have consumed its ENTIRE window: a response that ends inside the overlap is an ordinary retained interruption when the stream died early, but a response that delivered its complete AUTHORITATIVE total inside the window — whether it then closed cleanly or reset — proves the remote entity shrank and restarts from scratch; the old suffix is never finalized as a completed file. An HTTP 416 answer to a resume request is classified by `classifyRangeNotSatisfiable()`: it COMPLETES only an exact-EOF request with identity proof (`If-Range`-backed, or the EOF probe that follows a fully verified overlap replay) whose stated `bytes */N` equals the partial — a bare length match on a rewound request proves nothing about whose bytes are on disk; it RESTARTS only when a STATED total proves the entity shrank — the total sits below a rewound request's first byte, or at it (the rewound range beginning exactly at the new EOF), or below the partial at an exact-EOF request; every length-less, ambiguous, or contradictory 416 RETAINS the partial, and none of these paths ever reaches generic cleanup. A validator promoted by a complete overlap match survives mid-append failures too: the promotion also runs on the error path, and retained-failure and pause persistence write `resume_validator` from the task, so later attempts resume via `If-Range` instead of replaying the window — without this, a server whose per-connection cap barely exceeds the window would stall out on sub-threshold progress. A verify-append attempt promotes the response's `ETag`/`Last-Modified` onto the row only after the complete overlap matched; until then the retained bytes are unproven and blessing them with a validator would let the next resume `If-Range`-append onto a foreign prefix. The response's TOTAL stays equally uncommitted (task and row) until the overlap matched — a persisted total equal to the unverified partial's size would let the completed-partial shortcut finalize unproven bytes after a pause, crash, or retained failure. Retained-interruption persistence keeps the live task in sync with the row (a stale falsified total would make the next reconnect's resume-offset guard reject the partial). Overlap replay re-counts bytes from the rewound offset, so reported progress is floored at the partial's retained size whenever the transfer appends — a response that ends inside the overlap can never move displayed progress backwards. A `206 Partial Content` answer must start at the requested offset (`Content-Range` is verified) before bytes are appended; any other 2xx answer — the server ignoring `Range`, or `If-Range` detecting that the remote file changed — restarts the transfer from byte zero over the same `.part` instead of failing the download.
- **Destination collision policy**
  Existing destination files are never overwritten, inspected, or deleted.
  Before starting a new transfer, the backend atomically reserves a free
  numbered `.part` path while leaving the final destination path absent. The
  selected final `filePath` and `fileName` are persisted before transfer
  begins. When a retained download's recorded destination got occupied while
  it was paused or failed (for example by a file the user created), the
  retained `.part` is renamed aside and finalized to the next free numbered
  destination (`Movie (1).mp4`) instead of resolving the collision by size or
  `unlink()`. Completion creates the final `filePath` from the `.part` without
  overwriting an existing file; cancel and non-recoverable transfer failures
  remove the `.part`, while finalization failures, completed-partial failures,
  and allowlisted network interruptions after bytes reached disk deliberately
  retain it (the row keeps `filePath` so a later retry can finish without
  re-downloading); pause and restart recovery keep partials. A retry resumes
  through If-Range when a validator was stored and through overlap
  verification otherwise. An answer that does not confirm the validator (the
  file from its beginning under another one, or a rest of another size) decides
  nothing: it is closed, and the film is asked again without the validator, so
  that the overlap is compared (`doubtsResumeValidator`). Two servers of one
  provider may date the same film differently: it goes on. The film's known size
  holds until the overlap matched, whatever the answer says of its own. Then a
  file of another size, or that says none, whose bytes do not match or cannot
  be compared, never rewrites the `.part` (`refuseAnotherFile`): the row fails
  with `DOWNLOAD_ANOTHER_FILE` and keeps its bytes, until the right file comes
  back or the row is removed. Only a bigger file of which the `.part` would hold
  less than a tenth starts over. A `206` that starts elsewhere than asked, and
  not at zero, fails the row with its `.part` kept.
  Re-downloading such a failed row from a detail page
  (`DOWNLOADS_START`) goes on with its `.part` like Retry, in the folder that
  holds it (`findBegunFile`). It starts over, the `.part` deleted before the
  row is reset, only for another file (the end of the address: another version),
  a canceled row, or a `.part` missing from a folder that is no longer the
  selected one. When only the account in the address changed, the stored
  validator is dropped, so the overlap verification judges the file.
  The button of the film, or of the episode, says « Retry » there, as on the
  phone, without the size of the whole file.
- **The address follows the account**
  The stored address of a film or an episode holds the server, the user name and
  the password. Saving another one for the account, from its page
  (`DB_UPDATE_PLAYLIST`) or from the phone (`upsertAppPlaylist`), moves the
  addresses that begin with the former account (`moveDownloadAddresses`), so that
  Retry, Resume and missing-file recovery ask the new one. A file served from
  elsewhere, by a direct source or a backup server, keeps its address.
  A download already queued or running holds its address in memory: it reads its
  row again (`followRowAddress`) before each request — its start, a reconnect,
  each look while a film of the account plays — and before a stop or a failure
  is written, so that the validator of the former address is never kept beside
  the new one. The bytes it receives at that moment go on coming.
- **Derived file readiness and recovery**
  `DOWNLOADS_GET_LIST` and `DOWNLOADS_GET` inspect completed destinations on
  every read. Only regular, non-symbolic-link files are reported as available;
  missing paths, directories, symlinks, and inspection errors are reported as
  missing without changing the persisted `completed` transfer status.
  `DOWNLOADS_REDOWNLOAD_MISSING` accepts only the managed row id, rechecks the
  file, and returns a recovered result without network access when it has
  reappeared. Otherwise it conditionally claims the completed row, preserves
  its owned destination, re-applies the stored header allowlist and URL safety
  policy, and enqueues a fresh transfer without overwriting an existing file.
- **Pictures kept on this PC** (idea 138)
  `download-kept-artwork.ts` keeps the poster, the backdrop and the still of
  each completed download in `<userData>/download-artwork`, never in the
  downloads folder: one file per address, named by its sha1. Reading the list
  is the only trigger. The list never waits for the network: each row says the
  pictures already there (`keptImages`, the address to its `file:` URL), and a
  pass ten seconds later fetches the missing ones, one after the other, then
  sends one `DOWNLOADS_UPDATE_EVENT`. One whose site moved (idea 55) is asked
  where it is now (`pictureAddress`), and kept under the name of the address
  the row says. An address refused while online is not asked again before the
  next start. A file no row names any more is erased, on
  the unscoped list only. The renderer draws `keptImage(rows, url) ?? url`; what
  identifies a download or opens its portal page keeps the address.
- **Files moved to another folder, or found again** (idea 145)
  The page only names downloads: the folder and the file come from Windows'
  own dialogs, opened by the main process (`download-relocate.events.ts`).
  `download-relocate-files.ts` moves one lot at a time. Before anything moves
  it writes and removes a folder at the destination, then checks the room for
  the files that change disk, beside the reserve of idea 132. Each move is
  noted first in `<userData>/download-relocations.json`
  (`download-relocate-journal.ts`): a file goes by a rename, or on another
  disk by a `.part` copy compared with the original before it takes its name
  (`download-relocate-copy.ts`); its subtitles follow under the same name; the
  row then points at the new place in one transaction, only if it still says
  `completed` and the old path (`download-relocate-row.ts`); last, the other
  place is emptied. The same step ends a move cut by a crash, at the next
  start and before each new move: the place the row does not name is emptied,
  and nothing is erased without its twin of the same size. After a power cut
  the old file may be gone while the whole copy still has its `.part` name
  (each disk writes its names in its own time): it takes its own name. No file
  at the destination is ever replaced (`Movie (1).mkv`). An old file a player holds
  goes at the next start. `updatedAt` does not change: it chooses the freshest
  sheet of a series.
  `download-find-file.ts` points a missing row at the file chosen, if it is a
  video of the recorded size that no other row claims; the other missing files
  of the same old folder, when they lie beside it under their own name and
  size, are found with it.
- **IPC surface**  
  The backend exposes `DOWNLOADS_*` handlers for list retrieval,
  start/pause/resume/cancel/retry/missing-file recovery/remove operations,
  folder selection/reveal, `DOWNLOADS_RELOCATE_FILES` /
  `DOWNLOADS_STOP_RELOCATION` / `DOWNLOADS_FIND_FILE` with the
  `DOWNLOADS_RELOCATE_PROGRESS` notice (four times a second at most, to the
  page that asked), and the `DOWNLOADS_UPDATE_EVENT` emitter that the
  renderer listens to in order to refresh its signal store.

## Renderer architecture

- **Downloads service** (`libs/services/src/lib/downloads.service.ts`)
  `DownloadsService.downloads` is the renderer's authoritative **global** list.
  `loadDownloads()` therefore always invokes the Electron list IPC without its
  legacy optional playlist scope. Route scope, category, and search must never
  replace or narrow that signal. Loads are serialized: at most one list IPC is
  active, and callers arriving during it coalesce behind one trailing refresh.
  Each response therefore commits in request order. A caller assigned to the
  trailing refresh resolves after that refresh settles even when later
  broadcasts queue the following refresh, preventing both stale continuation
  and starvation during frequent progress updates.
  `hasLoadedDownloads` records that the latest attempt completed, including an
  error, while
  `hasAuthoritativeDownloadList` becomes true after a successful request,
  remains true while a later refresh is in flight, and clears only if the
  latest request fails. Series download actions require both loaded and
  authoritative state so a failed refresh cannot restart rows missing from a
  stale or empty renderer snapshot. Before each fresh download or resume the
  service asks the main process for an authorized folder and calls the
  corresponding IPC command. The `onDownloadsUpdate` broadcast triggers a new
  global load.
- **Size before the download, whole series**
  `file-size-estimate.ts` (`@iptvnator/portal/shared/util`) works a file's
  size out from the bitrate and the length its provider gives: a film's button
  says « Télécharger · environ 1,4 Go », an episode's button says it in its
  tooltip, « Toute la saison (10) » and « Toute la série (62) » say it on the
  right. Nothing is asked of the provider: Hugo's refuses to tell a size
  without the file being read (measured on 23 December 2026), and reading takes
  the account's place. Without a bitrate, no size; several files together need
  at least half of theirs. `SeriesDownload`
  (`season-container/series-download.ts`) offers the whole series from two
  seasons up, once every season is read: its episodes in order, the specials
  last, submitted as one season batch after a question that says the total and
  the room left on the disk. It never reads the downloads' list to build its
  candidates, and `indexEpisodeDownloads()` looks each one up among its own
  rows: a thousand episodes stay cheap while a download moves the list.
- **Series season queueing**
  `SeasonDownloadCoordinator` owns synchronous, per-identity pending
  reservations and submits an individual episode or selected-season snapshot
  through `DownloadsService.startDownload()`. Season batches are sequential
  and best-effort: one candidate failing does not stop later candidates. After
  added or stable duplicate submissions, one authoritative list refresh closes
  the pending-to-queued/downloaded handoff, and the coordinator returns
  `added`, `skipped`, and `failed` counts. Xtream and Stalker adapters own
  provider URL, request header, and metadata preparation; the coordinator owns
  only provider-neutral orchestration. When a reserved candidate matches a
  completed-missing row, the coordinator performs one authoritative preflight
  refresh before any provider preparation. If another list request is active,
  the preflight joins the single trailing refresh; later download-update
  broadcasts cannot delay that assigned refresh. Restored files therefore
  become stable skips without requiring a Stalker URL/network request. Both
  providers use normalized `episode.id` as the canonical
  episode `xtreamId`; Stalker `originalCmd` and `originalId` participate only
  in URL resolution. Lazy Stalker VOD downloads use the same
  `StalkerEpisodeResolver` as playback: an episode command or a media-file
  lookup with provider movie/season/episode IDs, never a file ID synthesized
  from the episode ID. The #1844 fix applies to new preparations; existing
  stored URLs and media are not rewritten. An affected old entry must be
  cancelled/removed and downloaded anew from its series, because Retry/Resume
  retains its stored URL. Provider adapters preserve numeric season zero, including
  a fallback season key of `"0"`, so Specials keep distinct `S00` coordinates.
  The exact `(playlistId, contentType, xtreamId)` identity is authoritative.
  Complete `(playlistId, seriesXtreamId, seasonNumber, episodeNumber)`
  coordinates are a legacy episode-compatibility fallback. Stalker also stores
  an `episode_identity_scope` for regular `/series`, embedded VOD `series[]`,
  and lazy Ministra VOD `is_series` origins. A known different scope is a
  different episode owner; an older coordinate row without a provable scope
  fails closed instead of being migrated across modes. Exact canonical legacy
  rows remain authoritative. Other ambiguous or conflicting matches resolve to
  the same explicit renderer conflict state rather than masquerading as a
  missing row, so both the episode action and season count fail closed.
  SQLite `null` and optional `undefined` coordinates both mean that a canonical
  legacy row is incomplete, matching the backend resolver. Renderer-pending,
  queued, downloading, and paused episodes are skipped, as are completed rows
  whose file is available or whose availability is still unknown. Failed,
  canceled, completed-missing, and unambiguous row-less episodes are eligible;
  a completed-missing row is restarted as a fresh download. Before resetting
  such a completed row, `DOWNLOADS_START` asynchronously rechecks its retained
  path in the main process. A restored file returns stable
  `reason: 'already-downloaded'` without mutation; active matches return
  `reason: 'already-in-progress'`. The recheck has a one-second caller deadline
  that starts before shared-slot acquisition; timeout or probe failure leaves
  the row untouched and returns a failed submission, allowing the sequential
  season loop to continue. Completed-file list callers have the same deadline
  and report a timeout as missing for that snapshot. The underlying filesystem
  operation remains coalesced and charged against the four-probe cap until it
  actually settles, so later callers get independent bounded waits without
  duplicating stalled native work. Only `ENOENT` and `ENOTDIR` are authoritative
  absence; permission, I/O, and other probe errors remain unknown, so
  `DOWNLOADS_START` leaves the completed row and file path untouched. Before a
  completed-missing, failed, or canceled row clears its path, the same start IPC
  asynchronously removes any retained `.part`. Cleanup coalesces same-path work
  and allows at most four underlying unlinks. A one-second admission deadline
  rejects queued work before it can mutate the filesystem; once an unlink
  starts, the request awaits its authoritative result so no late side effect can
  race a retry. Permission and I/O failures keep the row's ownership intact,
  while `ENOENT` and `ENOTDIR` safely proceed. The coordinator counts both stable
  duplicate reasons as skipped. There is no batch IPC,
  parallel transfer, or queue reordering: destination authorization, persisted
  header handling, and the backend's one-active-transfer FIFO semantics remain
  unchanged.
- **Pure manager model**
  (`download-manager.viewmodel.ts` and `download-library.viewmodel.ts`)
  derives the current route scope, search/category filtering, queue partitions,
  stable ordering, counts, and tracked byte total without mutating service
  state. `queued`, `downloading`, and `paused` rows form the active surface;
  `failed` and `canceled` rows form the attention surface. A `completed` row
  whose derived file availability is missing also enters attention with a
  dedicated recovery reason; only available completed rows enter the offline
  library. Completed episodes with a valid
  `seriesXtreamId` are grouped by `(playlistId, seriesXtreamId)`, ordered by
  season and episode, and represented by one poster card. Episodes without a
  usable series id remain standalone cards so they never disappear.
- **Downloads workspace** (`libs/portal/downloads/feature`)
  keeps orchestration in `DownloadsComponent`, async mutations in the
  component-scoped `DownloadManagerActionsService`, source-route resolution in
  `DownloadLibraryNavigationService`, and rendering in the presentational
  `DownloadQueueComponent`, `DownloadLibraryComponent`, and
  `DownloadedSeriesDialogComponent`. Presentational children emit typed
  `DownloadItemAction` values and do not inject the download service, router,
  dialogs, or snackbars.
  The fixed header and filter row sit above one vertical scroll owner. The
  « On disk » tab (`DownloadDiskTabComponent`) holds the total, the title
  filter, « Posters / List », « Rescan » and the kind pills;
  `DownloadLibraryComponent`, below them, only shows the space bar and the
  posters. The queue's bordered panel wraps only the row list. Queue rows
  expose exactly one visible primary action — pause, resume, or retry — while
  cancel, copy-URL, and remove live in the row's overflow menu, so two
  adjacent destructive icons never compete. Completed movies
  and grouped series reuse the portal's canonical content grid as compact
  poster cards borrowed from the dashboard-rail card language: a type badge
  and an always-visible ⋮ trigger sit on the artwork, the title and series
  facts sit below it, and Play / Show in folder / Copy URL / Remove live in
  that overflow menu. File size is not repeated on the card; it belongs to the
  focused offline detail. Both completed
  cards and their loading skeleton consume the global
  `--cover-grid-min-width` / `--cover-gap` tokens, so the Small, Medium, and
  Large cover preference behaves like it does elsewhere in the app. All
  surfaces use the existing `--app-*` and Material system tokens. Ready cards
  do not repeat an Offline badge; source provenance is available at the top of
  their overflow menus. Header and recovery actions use the shared
  `app-controls` secondary buttons; queue and downloaded-episode actions use
  square ghost buttons. Filters and offline season tabs use the kit's
  segmented track and preserve their pressed/tab keyboard semantics. The global
  workspace download shortcut displays the service's active count, while the
  page badge and filter counts reflect the current route scope.
- **Honest interactions**
  Every asynchronous item command owns a pending id until the IPC result
  settles, preventing duplicate dispatch without optimistically changing a
  status. Service failures surface through the established snackbar path.
  Removing a completed entry explicitly says the finalized media file remains
  on disk. Removing a paused, failed, or canceled entry says retained partial
  data is deleted. “Clear finished” communicates both outcomes and preserves
  playlist scope when the page is opened under a source route. VOD and episode
  detail views continue to render a paused download as an active Resume button
  (`DownloadsService.isPaused()` / `resumeDownloadByContent()`). Pressed, it
  reads as waiting its turn (`isResuming()`) until the list is read after
  the engine's answer, the listed status untouched; a refusal is said. Artwork and
  titles on every completed card — movie, grouped series, and standalone
  episode alike — open the focused offline detail for that download; the
  explicit Play command in the poster's overflow menu opens it too, and plays
  at once (idea 130, below). A legacy standalone episode without a usable
  series id
  resolves to a single-episode offline detail built from its own row.
  Missing completed rows show `File missing` under Needs attention with
  « Find the file… » and `Download again`; Play and Show in folder are
  withheld. « Move to… » sits in the ⋮ of a poster (a series: all its files)
  and beside the ticked rows of the list. `DownloadRelocationService` lives for
  the whole app, so a copy to another disk is still shown, with « Stop », when
  the page is opened again; a move on one disk is instant and shows no strip.
  A file-action race
  that returns `File not found` refreshes the authoritative list and returns
  the user from focused details to the manager.

## Played in the app (idea 130)

- A finished film or episode plays in the app's own player, where it was left,
  and is marked watched by the same position rows as online. The formats
  Chromium does not open (`playsInApp`, `local-film.util.ts`) and replays
  stay with the system's player, which « Open in Windows » also reaches: the
  film's « ⋯ », the offline rows, the player's error card.
- `DOWNLOADS_OPEN_FILE_HERE` refuses what `DOWNLOADS_PLAY_FILE` refuses, then
  answers an address of this PC: `http://127.0.0.1:<port>/film/<token>/film.<ext>`
  (`local-film.server.ts`). It listens on the loopback interface alone, serves
  only the files opened that way, one 144-bit token per file, by `GET` and
  `HEAD` with `Range`. An `http:` address rather than `file:`: the sound relay
  and the film's subtitles read it as they read the provider's. A film moved or
  found again (idea 145) keeps its address (`follow`, from `pointRowAt`).
- `DOWNLOADS_VIDEO_SIZE` answers the size of a film's picture, read in its file
  (`audioRelay.inspectDetails`), or `null`. It refuses what
  `DOWNLOADS_PLAY_FILE` refuses, and a list of addresses (`.m3u8`, `.mpd`):
  to read one is to read the stream it names. The offline detail of a film
  says its quality from it, and offers his provider's better copy as the sheet
  of « Mes fichiers » does (`pc-library-better-quality.service.ts`).
- `ResolvedPortalPlayback.localFile` says a playback reads the disk: a failure
  then asks nothing of the provider, and the error card offers Windows instead
  of « Copy URL ». `isLocalFilmUrl` keeps it out of « no connection ».
- Three hosts: the film's sheet (`playLocalCopy`), the series' sheet
  (`playDownloaded`: the next episode comes from the disk while it is there,
  from the provider after), and the offline detail
  (`download-offline-playback.service.ts`: the next one by its number only, an
  episode that is not on the disk is never skipped). The Downloads page, the
  offline rail of Home and a film's sheet without its detail open the offline
  detail with `playOnArrival`.
- The offline detail writes positions, not « Recently viewed ». It gives the
  player the session key of the title's own sheet (`sessionKey`), so the sound,
  the subtitles, the speed and the format chosen on either serve both, the next
  episode and the next launch; never the file's address, which changes with each
  file and each launch.

## Played while it downloads (idea 131)

- « Play » on the sheet of a film, or of an episode, downloading now reads the
  file being written: one place on the account, and the download goes on
  (`comingFilePath`, `local-film.util.ts`). The provider's address serves it
  as before — the download then pauses — when its size is not known, when the
  player does not read its format, when the place it goes on from is not on
  the disk yet, when its end cannot be had first, or when another copy is
  pinned.
- `DOWNLOADS_OPEN_FILE_HERE` asks `comingFilmOf` (`download-coming.ts`)
  first. Most `.mkv`, and some `.mp4`, end with the index the player jumps
  by, which it wants before the first picture. `filmIndexAt`
  (`download-film-index.ts`) reads where it is in the first bytes: the
  `SeekHead` of Matroska, the `mdat` box of an MP4.
- When it is still to come, `askFilmEnd` (`download-film-end.ts`) has the
  download close its own connection, ask for the film's end (32 MB at most,
  kept in memory until the film is whole), then go on where it was: one
  connection at a time, the account asked again before each. A closed
  connection keeps its place (`letGo`, as a slowed one); an end refused or cut
  follows the ordinary reconnects. It takes 2 to 3 s, during which the film's
  button says « Opening… » and the episode's row spins; past 15 s, or when the
  server cannot resume, the provider serves the film.
- `local-film.server.ts` says the whole size at once, gives what is there,
  then waits for the next bytes rather than ending. The file stays open under
  the player when the download gives it its own name. The answer is cut, never
  mixed, once the download is cancelled, begun again from its first byte, or
  ends shorter than said.
- `PLAYER_COMING_FILM`, provided by both sheets from the download's row, gives
  the bar its lighter part (what is on the disk) and the round its words, at
  any wait that lasts: « The rest is on its way… », or that the download has
  stopped (paused or failed). Such a wait is never taken for a failure
  (`mayStall`), and the error card offers Windows once the film is whole.

## « Download » in the player's bar (idea 146)

- The sheets of a film and of a series provide `PLAYER_DOWNLOAD`
  (`playerDownloadOf`, `sheet-player-download.ts`): the bar, in fullscreen too,
  keeps the film or the episode that plays — never the one its season's list
  is on. The live, a replay, the offline sheet, the phone and a provider-only
  page provide none, or say `null`: no button.
- Its states: `none`, pressed to ask for it; `paused` by hand, pressed to go
  on; `waiting`, `coming` with its ring, `done`, which are read and not
  pressed. It never cancels: the sheet and the Downloads page ask first.
- On a plan with no room beside the film, the hold of C226 b pauses the new
  row and starts it 3 s after the player is closed (`pausedForPlayback`): the
  button says `waiting`, never « Resume ».
- The engine does not count on the page for it. The page says what its players
  read (`hostedServerPcStops`, the third argument while a download runs, whose
  address may be the film's own); the phone's comes with its stops.
  `streamsReading` keeps those places out of what a download may take: just
  after an episode follows another, the account counts one stream and one has
  just stopped, and the download would have cut the episode playing.

## Watched on the phone (idea 137)

- The page the PC serves to its phone lists the PC's finished films and
  episodes (`PcFilmsService`, `@iptvnator/services/pc-films`): a row of the
  Home, a chip on their sheets. The sheet's own « Play » takes that copy; when
  it does not open, the provider's.
- Nothing is pushed nor kept: `GET /v1/aurora/pc-films` asks the PC there and
  then, over the sound relay's channel (`films`, `film`). The PC leaves out a
  file gone from the disk, a format its player does not read, an account its
  server does not hold and a title gone from the catalog (it has no sheet).
- `POST …/:id` opens one; the phone reads it at `…/stream/<token>/film.<ext>`,
  jumps included, from the address that opened it only. Its path on the PC's
  disk never leaves the PC.
- The sound relay and the probe are given the film's address on the PC in
  place of the phone's (`HostedPcFilms.link`): their routers do not know of it.
- A PC that stops sending it is named (`pcSilent`), never the provider.

## Asked from the phone (idea 143)

- On that same page, a film's « Télécharger » and the line of an episode's
  « ⋯ » are the PC's (`PcDownloadsService`): ask, pause, go on. The sheet
  says how far it is, every 3 s while something comes down, a sheet shows it
  and the page is looked at.
- `GET /v1/aurora/pc-downloads` lists what is on its way or failed; `POST`
  sends what the PC's own button would, or a press. The PC answers there and
  then, or the phone says it does not: nothing waits anywhere.
- `doPcDownload` calls the functions of the PC's own buttons, with the PC's
  folder. It takes only an address of the account itself (its server or one
  of its others, its name, its password, a film or an episode): a phone cannot
  have the PC fetch anything else. A title whose provider gives a direct
  address of its own is therefore refused.
- A finished film is read among the PC's before it leaves this list, so that
  its button does not come back in between.

## Focused offline details

- Ready movies and grouped series open a local-focused detail view rather than
  a provider catalog page. A movie exposes local Play and Show in folder. A
  series projects only completed episode rows whose finalized files are still
  available, grouped into seasons; every episode Play and Show in folder action
  targets that row's local file. The provider's other seasons and episodes are
  deliberately absent from this view.
- That view is drawn as the sheet it stands for. Its buttons are the sheets'
  own `app-detail-action-button` and `app-vod-more-menu`; its seasons and its
  episode rows take the values of `season-tabs.component.scss`
  (`look="text"`) and `episode-item.component.scss` (a list row), which
  `download-offline-detail.look.spec.ts` compares. A row shows the episode's
  stored still, else the series poster, else its number: each is the file kept
  on this PC when there is one, else its address on the Internet, and one that
  fails gives way to the next.
- `View in portal` resolves an exact category/item route for Xtream. For
  Stalker it accepts a matching recently-viewed snapshot only when its raw
  movie/regular-series/VOD-series markers agree with the download type, so
  overlapping movie and series ids cannot select the wrong item. An exact
  numeric category stored in the download snapshot wins over the recent
  collection's virtual `vod`/`series` category. Without a matching recent
  shape, only a movie with that exact numeric category can form a
  metadata-only target; episodes and legacy movies without one leave the
  handoff unavailable. The normal provider detail opens in one-shot
  `provider-only` presentation: provider content and playback remain available
  when that host resolves them, while local, Offline, and download actions are
  hidden.
- A completed row that is no longer locally available is never rendered as a
  ready offline detail. Direct or stale detail URLs return to the manager; if
  navigation fails, the detail shell shows the missing-file error with Back and
  Retry. Invalid or removed download ids render a focused not-found state.
- Movie and episode downloads capture a versioned, display-only metadata
  snapshot at start time from the already-rendered Xtream or Stalker detail,
  including any TMDB fields already present. The snapshot keeps provider
  identity/category separately from presentation metadata and lets the offline
  view render even when the source portal is unavailable.
- A grouped series selects its newest valid parent snapshot, then fills only
  missing parent metadata from older valid member snapshots. Newer values,
  per-episode metadata, language, and freshness identity remain authoritative.
  Each episode row still uses its own stored episode metadata. Flat Stalker
  collections retain `episode.seasonUnknown` in the version-1 JSON snapshot:
  labels omit the internal season number and offline details use the unknown
  season group. A flagged member makes the whole collection's season grouping
  unknown, including legacy downloads without the flag. Stored numeric identity
  coordinates remain unchanged. Resolve this presentation state before search
  and status filtering so hidden members cannot restore invented seasons.
- Legacy rows and sparse, stale, or wrong-language snapshots are backfilled
  when focused details open: row metadata supplies a safe local fallback,
  provider data is merged when it can be resolved, and opt-in TMDB enrichment
  uses the same app language and merge rules as provider details. Successful
  refreshes persist to the representative row; transient failures keep safe
  improvements without falsely marking the snapshot fresh, and concurrent
  refreshes are request-ordered so only the latest generation may write.
- Snapshot artwork accepts only safe HTTP(S) image URLs. Renderer normalization
  and main-process persistence independently reject credential-shaped path and
  query keys, including `username`, so provider credentials cannot be cached in
  offline metadata.

## Global API surface

- **Preload + types**  
  `apps/electron-backend/src/app/api/main.preload.ts` wires every download IPC command plus the `onDownloadsUpdate` listener to `window.electron`. The shared `ElectronBridgeApi` contract in `libs/shared/interfaces/src/lib/electron-api.interface.ts` owns the download and playback-position method types; `global.d.ts` and `apps/web/src/typings.d.ts` reference that contract instead of redeclaring the bridge.

## Routing and navigation

- The global workspace is `/workspace/downloads`. Source-scoped variants are
  available under both portal flavors:
  `/workspace/xtreams/:id/downloads` and
  `/workspace/stalker/:id/downloads`. All three routes render the same global
  store; the `:id` routes derive a view-only playlist scope.
- Each scope exposes the same focused child route:
  `/workspace/downloads/:downloadId`,
  `/workspace/xtreams/:id/downloads/:downloadId`, and
  `/workspace/stalker/:id/downloads/:downloadId`. The workspace shell treats
  all three as focused content: route search is disabled and the context panel
  is `none`, so provider categories are not shown beside a local-only item.
- The manager persists its selected All/Movies/Series/In progress filter in
  the current route query with `replaceUrl`. Opening a focused item then keeps
  that exact scoped URL as its validated return target, so Back restores the
  manager's scope, search query, filter, and browser-history position.
- Downloads navigation is data-driven: `libs/portal/shared/util/src/lib/navigation/portal-rail-links.ts` emits a `downloads` section link (`path: [...root, 'downloads']`) for both portals, so they reuse the same download page.

## Queuing, persistence, and UX notes

- Every download row writes to the shared `downloads` table with statuses (`queued`, `downloading`, `paused`, `completed`, `failed`, `canceled`) plus metadata such as `bytesDownloaded`, `totalBytes`, `errorMessage`, `requestHeaders`, `resumeValidator`, the offline-detail metadata snapshot, and Xtream identifiers. Downloads are locally owned records rather than playlist children: deleting a source retains its rows and local files, keeps them visible in the global library, and disables provider handoff until that source exists again. Startup rebuilds older tables that still carry the playlist foreign key, while additive columns use the idempotent column migrations.
- Download-list and focused-detail reads verify completed files with asynchronous `lstat` probes in the main process. One shared probe queue permits at most four filesystem calls at once and coalesces only in-flight checks for the same path; it does not cache completed results, so external file deletion is visible on the next refresh without letting frequent progress broadcasts block Electron's main thread.
- Play and Reveal use the same bounded asynchronous probes. Only proven absence refuses the action; a timeout or filesystem error remains unknown and lets the native shell try. Play also refuses unsupported media extensions in legacy rows, without removing their database records or files.
- Ordinary VOD downloads use a 30-second request timeout and a separate 30-second body-inactivity watchdog that resets as bytes arrive. Pipeline backpressure suspends the body timer until reading resumes, so slow destination writes do not count as provider inactivity. A body timeout retains partial bytes and follows the existing bounded reconnect path; a progressing movie has no total-duration deadline.
- On startup, `download-recovery.ts` converts stale `downloading` rows with a non-empty `.part` file to `paused`, converts stale `queued` rows to `paused` while keeping any retained `.part` (a resumed download waiting behind an active one persists as `queued` with its partial), and marks stale `downloading` rows without recoverable partial bytes as `failed`.
- Queue cancellation removes a queued task or records an active cancellation request and aborts the request when available. Pausing follows the same abort path but persists `paused` and keeps the `.part`. Retries reuse the same database entry: a failed row with a retained `filePath` resumes its `.part` through HTTP Range, otherwise the retry starts from zero. Resume appends to the existing `.part` through HTTP Range with `If-Range` validation when a validator is stored, and through 256 KiB overlap verification when none is.
- A `.part` that cannot be deleted (locked, permission denied) never loses its database path: cancel persists `canceled` while retaining `filePath` for later cleanup, and `DOWNLOADS_REMOVE` keeps the row and answers `success: false` (surfaced as a snackbar) so retrying the remove re-attempts the deletion once the lock is released.
- Resume claims the row atomically (`paused` → `queued` as a conditional update) and the runtime queue rejects duplicate ids, so two rapid Resume clicks racing the status refresh can never produce two transfers for the same download.
- A response that ends cleanly before the advertised representation size (for example a proxy that caps each response) is never committed as completed: the transfer fails with `Transfer ended before the advertised size` while retaining the `.part` and `filePath`, so a retry continues via Range from where it stopped.
- An allowlisted network failure retains ANY nonempty `.part`: since overlap verification owns resume correctness, the next attempt can safely prove, resume, or restart over whatever was retained — deleting bytes is the only unrecoverable outcome, so retention needs no total, validator, or range evidence. A total the bytes on disk have falsified is persisted as unknown, never as the falsified value. The failed row exposes a stable `DOWNLOAD_NETWORK_INTERRUPTED (<code>)` message without a URL; Retry continues through the same resume validation. Only non-network errors, empty fresh failures, and a partial that shrank mid-attempt keep the generic failure path.
- The runtime reconnects interrupted transfers on its own (`download-reconnect.ts`, wrapping the transfer in `startDownload`): a recoverable interruption or clean short response triggers an automatic reconnect (after 1 s when the server ended its answer cleanly or this app relaunched a slow connection, after 5 s when the connection was cut or refused), because servers that cap each connection at N bytes or seconds — common Xtream anti-download throttling — would otherwise demand a manual Retry click per ~130 MB slice. The loop is structurally bounded: an attempt must end at least 64 KiB past the previous attempt to reset the stall budget, and three consecutive attempts without that progress surface the last interruption as the ordinary retained failure. Restarts are an EXPLICIT signal, never byte inference: the transfer layer increments `task.transferRestarts` whenever it rewrites the `.part` from byte zero (overlap mismatch, shrunk entity, HTTP 416, or a server that ignored `Range`), and the loop opens a fresh progress epoch on that signal — clean stall budget, no baseline — because a rebuilt file that happens to land near the previous attempt's byte count is indistinguishable from a stall by byte comparison alone. Only two restarts are tolerated per transfer, or an always-restarting server would reset the budget forever; an unsignalled byte regression is an ordinary stall. Cancel and pause are re-checked around every reconnect. A reconnect attempt that fails before any response (for example `ECONNREFUSED` against a rebooting panel) is converted into the same retained interruption instead of falling into the generic partial-deleting failure path, so an automatic reconnect can never destroy a multi-gigabyte partial the user did not touch. Total handling separates authority from information: the response's own total is the ONLY thing that authorizes completion. An indeterminate range's advertised end (`bytes X-Y/*` → Y+1) flags short delivery, and an indeterminate range that ends cleanly at Y stays incomplete too — reaching Y proves only that the selected range was delivered, so the transfer reconnects from the new offset instead of finalizing; only a response with no range and no total keeps the clean-EOF completion contract of unknown-length HTTP. A reset after the final byte of an AUTHORITATIVE total (overlap proven, totals in agreement) completes the transfer instead of resuming at EOF into a 416-truncate loop; a total carried forward from an earlier response is informational only — it can flag a short transfer, is dropped once the bytes on disk falsify it OR once an indeterminate range can even REACH it (strictly-below guard — settled to unknown on every exit path, clean deliveries and mid-stream pauses included, keeping row and live task consistent), and never authorizes finalization. A verified replay of an indeterminate range that appends nothing arms a one-shot EOF probe: the next attempt requests the byte after the partial outright, so a compliant `416` with `bytes */N` can confirm completion — the ordinary rewound request can never observe it; a probe answered with more data is retired unappended (no overlap proof at that offset) and ordinary rewound verification resumes; a 416 WITHOUT a confirming length answered to ANY request starting at the partial's exact end — the EOF probe and every validator-backed resume alike — is inconclusive, since a request at the entity's true end always collects one and the length is optional: the partial is retained rather than restarted, and only a stated total BELOW the partial proves the entity shrank. Only a fresh or restarted transfer drops the carried total entirely, since it described a discarded file. When no total was ever known, a retained failure persists `totalBytes` as null rather than fabricating one from the byte count — a fabricated total equal to the partial's size would let Retry's completed-partial shortcut finalize an unverified partial without a request; only a finalization failure after a COMPLETE transfer records its byte count as the total, which is what lets its Retry finalize the proven partial directly.
- While he plays a game (idea 148; `services/game/`, `download-game.ts`), no
  download starts and the running one steps aside, as for one put first; the
  rows say `DOWNLOAD_WAITS_FOR_GAME` and the queue goes on by itself at the
  end. Three go on: the one put first meanwhile, the film watched while it
  downloads, and one its server cannot resume. The accounts' daily update, the
  hourly look at the guide, the French-sound listening, the sound tracks, the
  series backdrops, the weekly check of the base and the downloads' notices
  wait too (`whenGameOver`). A game is a program Windows knows as one
  (`GameConfigStore`, in the registry), one from a store's folder that fills
  the screen, or one that has the screen for itself; it lasts while its program
  runs, five minutes at most once left. Windows is asked through koffi, from
  the first question on, then every 5 s. On Windows only; the setting
  `waitDuringGames` turns it off.
- The account's place (`download-place.ts`). A provider keeps the newest
  connection of an account and cuts the older one. A download starts, and goes
  on 5 s after a cut, whoever is on the account, and asks nothing: it may cut
  them, which is Hugo's choice for the downloads alone (24 Dec 2026). It waits
  only for what he watches himself, here, on his phone or in the other app a
  sheet opens (`streams-let-go.ts`, `streamsReading`; that app holds its place
  until it is closed, its film over or three minutes in pause): `player_api.php`
  then says how many
  places the plan has, and while his films hold them all nothing is opened, the
  row is `queued` with `DOWNLOAD_WAITS_FOR_PLACE`, the queue does not go on, and
  it looks again every 30 s. Without an answer, or with one that says nothing
  of the account, his film is not risked: it waits; a plan that does not say
  its places never makes a download wait. The 5 s after a cut leave the phone
  the time to say that its film is what cut the download; meanwhile the row is
  `queued`, so that a film he starts asks « Compte plein » instead of taking
  the place of whoever cut it for the download's. A download leaves its place at its last byte; one the provider
  cut or refused notes it lost (`noteDownloadStop`), for « Compte plein », which
  still asks before a film. A connection this app relaunched because it was
  slow, still receiving, is no cut. An archive without an announced size that
  ends before it is whole counts as cut; a cut that falls between two packets
  cannot be told from its end.
- Retained `filePath`s recorded in the database stay usable after the user switches download folders — resume/retry of a retained row does not re-require the folder to be the current selection. Fresh downloads still authorize against the currently selected folder.
- Startup recovery recognizes a finalization that crashed between creating the final file and committing the row (`downloading` row, no partial, final file present with the recorded size) and marks it `completed` instead of failing it and orphaning the file.
- Pause/resume is covered end to end by `apps/electron-backend-e2e/src/downloads.e2e.ts`: a throttled Range-capable mock server verifies the paused `.part` on disk, the `Range`/`If-Range` resume request, and byte-exact assembly of the final file. Automatic reconnects are covered by `apps/electron-backend-e2e/src/download-reliability.e2e.ts`: a validator-carrying interrupting server must complete without a manual Retry via `Range`/`If-Range`, and a validator-less interrupting server must complete through the rewound overlap-verification `Range` request. Both fixtures hold the response until the test observes the exact prefix in the `.part` file, then reset the connection. A timer after the server write does not prove the prefix reached disk and makes exact resume-offset assertions nondeterministic across platforms.
- Disk room (idea 132, `download-disk-space.ts`). Once the answer states its
  size, and before the `.part` is opened, what is still to come must fit
  beside a reserve (512 MiB, or 2 % of a small disk: the app's own database is
  usually on the same one). During the transfer the free space is read every
  2 s, and under half the reserve the answer is stopped before the disk itself
  is full. In both cases, and when the disk refuses a write for want of room,
  the row becomes `paused` rather than `failed`, its bytes and validator kept;
  its `errorMessage` is `DOWNLOAD_WAITS_FOR_SPACE (<free bytes needed>)`
  (`download-space-wait.ts`), so the wait outlives a restart without a column
  of its own, and a pause by hand ends it. A disk that refuses with room to
  spare (a quota, a failing disk) keeps the retained failure: resumed on its
  own, it would fail in a loop. A disk that cannot tell its free space refuses
  nothing. A film over 4 GB on a FAT32 disk is refused before its first byte
  (`DOWNLOAD_TOO_LARGE_FOR_DISK`): the empty `.part` is given that size for a
  moment, and the disk itself says no.
- The renderer resumes those rows, never the engine, which does not know
  whether a film is playing: started then, a download would take the only place
  of a one-connection plan and cut the film. `DownloadWatch` (loaded by
  `DownloadWaits` with the first waiting row, not at startup) asks `DOWNLOADS_DISK_SPACE` every 20 s
  and when the window regains focus, skips its turn while
  `DownloadPlaceService.taken` is set by `PlaybackDownloadPauseService`, and
  resumes the rows whose disk has the room again, in queue order. The same call
  gives the free space shown beside the download folder. Replay (catch-up)
  downloads keep their own rule: they always restart from the beginning.
- A failure that may pass (idea 136, `download-retries.ts`): connection cut,
  provider out of reach or refusing for now. The same `DownloadWatch` retries
  the row after 1, 5, 30 then 120 minutes, never while a film plays nor without
  a network, and at once when the network comes back. A try that brought the
  file further than it ever was starts the count again; after four that did
  not, the row waits for a click. Only what fails while the app runs counts:
  the first list read holds the failures of earlier sessions. Never retried: a
  film the provider no longer has (404, 410), its message in place of the film,
  a disk failure, an archive. The times live in memory
  (`DownloadsService.retryTimes`), not in the database. The list says the
  reason and the time, a reason it does not know as a plain failure with the
  engine's own words in the tooltip, and « Tout réessayer » (from two failed
  rows) goes through each row's own retry.
- When Aurora is not in front of him, Windows says the end of the queue (idea
  150, `apps/web/src/app/download-notices.ts`, loaded after the launch): one
  notification two seconds after nothing runs any more, or once the account's
  place holds the rest back. It names what is done (« Regarder », « Voir »,
  « Ouvrir le dossier ») and what failed (« Réessayer »). Not said: what was
  over before this launch, a row of a restored list, a failure that still has a
  try coming (idea 136). What ends before he comes back joins the next one,
  which replaces it. The page decides, as it knows the retries and how a file
  is played; the main process (`waited-arrival-notices.ts`) shows it, never in
  front of him nor under the E2E, and brings the window back only for a button
  that needs it. No setting of its own: Windows has one for each app.
- The OS downloads path is always authorized. A custom folder becomes
  authorized only after native folder selection, and the main process persists
  that selection under Electron `userData`. Renderer settings may display the
  path, but they are not trusted as authorization.
- The manager's search and All/Movies/Series/In progress filters affect visible
  queue and library entities only. The tracked-byte summary deliberately
  ignores search/category filtering while honoring route scope, so hiding a
  card never makes its disk footprint appear to vanish.

## No live-TV recordings

Aurora records no broadcast (C125, Hugo, 24 Nov 2026: the recordings leave
the app entirely). The main process has no recording tracker, no startup
repair of recording rows, no guide-scheduled captures and no `RECORDINGS_*`
IPC any more, and the preload offers none of them; the embedded MPV player,
whose doc said the same, left the app afterwards (C318 c). The `recordings`
table stays in the SQLite schema (C127 a). Files already recorded stay on
disk: nothing deletes them.

The manager shows nothing of the recordings: no « Enregistrements » chip,
queue, library, empty page or detail, and its chips and badge count the
downloads alone. An old `?filter=recording` address reads like any
unknown filter — the downloads under All — and the old recording detail
route leads back to the manager. No recordings service is left in
`libs/services`, and the runtime capabilities offer no recordings switch:
the renderer has nothing to ask the preload about recordings.

Keeping the backend queue, IPC handlers, shared schema, and renderer signals
synchronized minimizes drift between platform rules and the UI. Future work
might cover queue reordering, bulk pause/cancel actions, or playback
analytics.
