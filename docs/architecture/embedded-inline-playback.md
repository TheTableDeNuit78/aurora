# Embedded Inline Playback

This document records the current contract for embedded playback in portal detail views.

## Summary

- The HTML5 player is the one player (C318 c, Hugo, 3 Dec 2026: HTML5 alone
  and by default). Video.js, ArtPlayer, the embedded MPV harness and the
  external MPV/VLC launchers left the app; a profile that saved one of them
  plays in the HTML5 player (`isRemovedPlayer` in
  `libs/services/src/lib/settings-store.defaults.ts`).
- Live playback stays inline in dedicated live layouts.
- VOD and series detail playback stays inline on canonical detail, collection,
  favorites, recent, and search surfaces.
- Xtream and Stalker series detail heroes expose a quick-start CTA driven by
  saved episode playback positions.
- Embedded playback UI is always hosted by the current view.
- Browser-player failures are diagnosed client-side and produce ranked,
  user-triggered recovery actions without changing the saved player setting.

## Scope

Inline embedded playback is required for these VOD/series entry points:

- Xtream VOD detail route
- Xtream series detail route
- Stalker VOD detail view
- Stalker series detail view
- unified favorites collection details
- unified recently viewed collection details
- Stalker advanced search result details

Collection/search VOD surfaces that expose embedded playback must host
`ResolvedPortalPlayback` inline state locally.

## Logical Playback Identity

Every inline playback host owns a required, URL-independent
`playbackSessionKey`. Live hosts derive it from the playlist/source and the
current channel identity; an M3U session uses `Channel.id` rather than a mutable
stream or catch-up URL. VOD and series hosts use the route or catalog
content identity, with series episode coordinates. Stalker episode identity
also includes the explicit series mode, normalized parent, exact season key,
season number, and episode number; synthesized episode hashes are not identity.
Mapped episodes retain the original provider command or episode ID for playback
resolution. Recovery ownership never serializes that value into the session
key or retained recovery state; its recovery-ownership use is limited to a
short-lived exact pending-request snapshot/guard that locates the selected
episode and rejects stale or out-of-order completion. This keeps token refreshes
in one logical session while ensuring colliding tracking hashes cannot select a
sibling episode.
After a Stalker episode mounts, the host retains only a frozen structural
identity (source, normalized parent, series mode, exact season key, season and
episode coordinates, and the credential-free session key). Each metadata,
navigation, or autoplay read resolves those coordinates against the current
`mappedSeasons()` value. Same-owner provider or TMDB refreshes therefore update
the mounted episode without changing its session key; if the episode disappears,
or if multiple episodes claim the same structural coordinates, the mounted
commands fail closed. The command/ID-bearing identity never outlives the pending
playback request.
Shared wrappers (`VodDetailsComponent` and `PortalInlinePlayerComponent`) pass
the key unchanged to `WebPlayerViewComponent`.

Hosts invalidate both committed playback and pending resolution when the
canonical owner changes (playlist/source, content, and mode where applicable).
Refreshing data for the same canonical owner preserves the mounted player.
Collection UIDs remain a separate persistence concern; legacy M3U collection
UIDs continue to use stream URLs so saved favorites ordering remains compatible.

Temporary portal URLs, catch-up URLs, headers, DRM data, and alternative source
payloads are transport details and must not change this logical identity. A
content or episode change must produce a different key. The serialized key is
created with `createPlaybackSessionKey()` from `@iptvnator/playback/util` so
delimiter-bearing provider IDs remain unambiguous.

The key is host-owned and stable only for the logical selection represented by
that mounted host. In particular, M3U identity uses the current playlist/source
identity and `Channel.id`; it does not claim durability across a refresh that
replaces either identity. Recovery state contains this credential-free key,
target IDs, generation counters, and a finite VOD resume position. It never
uses a playback URL, headers, DRM configuration, or credentials as identity.

Inline hosts capture this identity before asynchronous playback resolution. A
completion may mount only while the same owner is current; stale completions
and embedded starts without a complete canonical identity are ignored without
replacing an already committed session.

## Two-State Detail Layout (Browse ↔ Watch)

Portal VOD/series detail pages are hosted by the shared
`PortalDetailShellComponent`
(`libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.ts`),
which owns the page scroll container and two layout states:

- **Browse** (`playbackActive=false`): the hero (`ContentHeroComponent`,
  now a natural-height, non-scrolling block) renders poster, title, chips,
  description, credits, and actions. Episodes render below.
- **Watch** (`playbackActive=true`, bound by hosts to
  `inlinePlayback() !== null`): the hero collapses (~300ms CSS morph,
  disabled under `prefers-reduced-motion`), the host-projected
  `[detail-player]` slot renders the inline player at full content width,
  and the shell renders an About block (`ContentAboutComponent`) below the
  `[detail-episodes]` slot so the hero metadata stays reachable.

Contracts:

- Hosts provide hero chips/meta/actions as `*appDetailTags` / `*appDetailMeta` /
  `*appDetailActions` templates; the shell stamps them into the hero and again
  into the About block. Degradation stays "missing → not rendered".
- Provider stand-ins count as missing: `N/A` (any case), a lone `-`, and a
  `0` IMDb/Kinopoisk score are dropped where provider rows are mapped, by
  `readProviderText` / `readProviderRating`
  (`libs/shared/interfaces/src/lib/provider-metadata.util.ts`) — in
  `createStalkerInfo()`, the `vod-details-adapters.ts` normalizers and the
  Xtream store's detail selection. Templates keep plain `@if` guards; do not
  teach them the placeholder list. Widen the list only with evidence of a
  provider sending the new stand-in.
- The shell never wraps the `[detail-player]` slot in a conditional; the
  host's `@if (inlinePlayback())` is the only creator/destroyer of the
  player subtree, so shell state changes cannot recreate the `<video>`.
- The shell's Back, rendered by the workspace header, emits the host-owned
  `backClicked` in browse and watch alike (unless `backAvailable=false`, when
  the shell registers none):
  hosts wire it to their route-level `goBack()`, straight back to the list —
  everything browse offers is also visible in watch, so a two-step unwind
  would be ceremony. Escape alone unwinds one level: in watch it emits
  `closePlayerRequested`, which hosts wire to `closeInlinePlayer()`; in browse
  it emits `backClicked`. Escape respects fullscreen, menus/dialogs, editable
  fields and hidden/inert surfaces, and consumes a handled key so one press
  performs only one action. See
  [Portal Detail Navigation](./portal-detail-navigation.md).
- The now-playing bar has one exit of its own: the "Close player" button
  emits `closed` and returns to browse without navigating. It carries no back
  arrow — a second arrow beside the header's, with a different meaning,
  was the duplicate this contract removes.
- Entering watch scrolls the shell to the top; leaving keeps the scroll
  position.

### Inline player stage (theater)

`PortalInlinePlayerComponent`
(`libs/ui/playback/src/lib/portal-inline-player/`) wraps the projected
`WebPlayerViewComponent` in a `.player-shell__viewport` "theater stage".
The stage spans the full content width and is capped at
`min(70vh, 720px)`; on wide-short windows it becomes wider than 16:9. The
player is sized as the largest 16:9 box that fits the stage height and is
centered, so the leftover is always the stage's own black background — never
a stray strip of app surface. This is the YouTube-style letterbox and is the
default behavior for every inline engine.

The surrounding panel uses the app's widget surface and text tokens in both
themes. Its header keeps a single-line, ellipsized title and a labelled copy
icon beside the secondary Close player action. The header keeps its layout
space when it fades after three seconds without mouse activity. Keyboard
focus reveals the header even while idle. Below 600 px of panel width,
actions move below the title. The detail shell aligns the player with the
episode section and separates them by 24 px (16 px below 800 px of pane width).

The ambient fill behind the player left the app (S2-7: no backdrop behind the
player), and its setting too: a saved `playerAmbientMode` is dropped at load
(`RETIRED_SETTINGS`).

### Up Next side rail (series)

For inline **series** playback the stage can trade its centered letterbox for
a Netflix/Plex-style layout: the player docks left and the leftover column
becomes an "Up Next" episode rail (`app-up-next-rail`,
`libs/ui/playback/src/lib/portal-inline-player/up-next-rail.component.ts`).
The rail lists the episodes before the playing one (50 at most), the playing
episode (highlighted, click-inert, the list opens on it), then the rest of its
season and a spillover into the following seasons, with per-episode
watch-progress bars from playback positions, drawn in the player's
`--pc-progress` like the dock's Up next card.

It is the fullscreen episode panel's list: the same frame (`--app-dialog-*`)
and the same rows, whose rules both sheets take from
`fullscreen-episode-panel/_episode-row.scss` and whose content both builders
take from `buildEpisodeRow()`. Only the code differs, « S01E02 » above the name
instead of « E02 » beside it: the rail crosses seasons and is 320 to 440px
wide. `up-next-rail.look.spec.ts` compares the two compiled sheets.

- Data flow: the hosts (Xtream `SerialDetailsComponent`, Stalker
  `StalkerSeriesViewComponent`) build the entries with
  `buildUpNextRailItems()` (`up-next-rail.util.ts`) from their
  season→episodes map, the inline episode state, the playback-position
  map and the series' name (the sheet's and the provider's, taken off each
  episode's `name`; `title` stays the provider's), and pass them into `PortalInlinePlayerComponent` via the
  `upNextEpisodes` input. Selection comes back through
  `upNextEpisodeSelected`, carrying the host's raw episode object, and is
  routed into the host's existing episode-play flow — the same path the
  season container uses.
- Width gating: a ResizeObserver on `.player-shell__viewport` feeds the
  component's `stageSize` with the stage's **border-box** size, and the gate
  computes the width the rail would actually receive — stage minus the docked
  layout's padding, minus the 16:9 player sized to the remaining height, minus
  the flex gap (`RAIL_STAGE_PADDING` / `RAIL_STAGE_GAP`, kept in sync with the
  stylesheet). The rail docks in only when that is ≥ 320px
  (`UP_NEXT_RAIL_MIN_WIDTH`). Measuring the border box matters: the docked
  modifier adds padding to the same element being observed, so a content-box
  measurement would change the input the moment the rail appears and could
  oscillate around the threshold. On near-16:9 or taller windows the rail
  auto-hides and the centered theater stage above remains.
- Lazy Stalker seasons: Ministra VOD-series seasons carry no episodes until
  their tab is opened, so `StalkerSeriesViewComponent` prefetches the season
  after the playing one while inline playback is active — otherwise the rail's
  next-season spillover would silently stop at the current season's end. The
  prefetch is claimed synchronously and answered seasons (including genuinely
  empty ones) are never re-requested: a failed request leaves `episodes` empty
  with `isLoading` back to false, which would otherwise re-run the effect that
  issued it and loop. A _failed_ request releases the claim but is pinned to
  the episode that triggered it, so a transient portal error retries on the
  next playback change instead of either looping or giving up permanently.
- Gating: the `playerUpNextRail` setting (Settings → Playback, **default
  on**); the rail also requires `contentInfo.contentType === 'episode'` and
  non-live playback, so movies and live channels always keep the centered
  stage.
- Layering: the rail is an opaque panel rendered on top of the stage, whose
  black background shows in the flexible gap between the docked player and
  the rail on very wide stages.
- Fullscreen: the rail cannot show over a fullscreen video, so the same
  host offers the whole series — season tabs plus the selected season's
  episodes — as the slide-in side panel of the player's fullscreen surface.
  `PortalInlinePlayerComponent` provides `FULLSCREEN_CHANNEL_PANEL` for the
  nested view from the hosts' `seriesEpisodes` / `episodePlaybackPositions` /
  `seasonLoadStates` inputs, an episode picked there travels the same
  `upNextEpisodeSelected` output as a rail click, and a season tab picked
  there travels `episodePanelSeasonSelected` into the host's
  `onSeasonSelected`. Contract: "Fullscreen episode panel" in
  `docs/architecture/player-controls-contract.md`.

Season navigation inside `SeasonContainerComponent` uses season tabs
(`SeasonTabsComponent`; a dropdown beyond 6 seasons) instead of the old
seasons-grid + "Back to seasons" level. A season is auto-selected
(inline-playing episode's season → most recently updated in-progress
episode's season → earliest season with unwatched episodes → latest
non-empty season; Stalker lazy-VOD series with unhydrated seasons pin
the fallback to the first season still to load or holding episodes
(`unloadedSeasonKeys`: a season the portal answered empty is passed over)
because a pending season's watched state is unknown,
and the empty→loaded positions flip caused by the session's own watched
toggles never re-resolves the selection). Extras (season 0, by the
episodes' season or, unloaded, the key: `isExtrasSeason`) steer none of
the last three while the series' other seasons hold, or may still hold,
episodes, as with its next episode, so the page does not open on Specials;
only a playing extra opens its season. The
auto-selection emits `seasonSelected`,
so host lazy-load/enrichment hooks (Stalker VOD-series episode fetch,
TMDB season fetch, Xtream `enrichSelectedSerialSeason`) fire on open
without a click. Switching tabs never stops playback; a "back to playing
episode" chip appears when the playing episode is outside the opened
season. Season descriptions come from `get_series_info` seasons (Xtream)
or `TmdbEnrichmentService.getSeason` (Stalker).

The season picker carries no artwork: chips up to four seasons, a menu
button with "N episodes · M watched" rows from five. The selected season's
synopsis sits under the header, offset to the episode number column, only
when it is non-empty and does not repeat the series description. The season
posters (`seasonPosters` input, keyed like `seasonDescriptions`; TMDB season
poster first, provider `seasons[].cover_big` next — see "Season/Episode
Enrichment" in `tmdb-metadata-enrichment.md`) are not drawn on the detail
page; the container only uses them to recognise an episode still that is the
season cover again. The hero poster never follows the season.
The fullscreen episode panel shows the same poster as a compact season
strip (poster, season name, episode count — `PORTALS.EPISODE_COUNT_ONE` /
`PORTALS.EPISODE_COUNT_OTHER`) above its season tabs, under the
same gates, from `PortalInlinePlayerComponent.seasonPosters` through
`buildFullscreenEpisodePanelSeasons`.

`SeasonTabsComponent` draws both forms of the picker, on the detail page and
in the fullscreen episode panel. Up to four seasons the tabs are the kit's
segmented control (`role="tablist"` on the track only; the "back to playing
episode" chip sits beside it). From five, the kit's toolbar picker (a small
secondary button with a chevron) opens a `mat-menu` of radio rows. Neither
form draws season artwork.

### Manual watched toggle for movies

Movies carry the same manual "watched" affordance as episodes, in the
detail action row of both portals: Xtream renders an icon square after
Favorite (`vod-details-watched.service.ts`), Stalker a labelled button
inside the shared `app-vod-details` component, wired by the routed
catalog detail and by the collection inline detail (Favorites / Recent).
Both hosts delegate to `createVodWatchedToggle()` in
`@iptvnator/portal/shared/util`:

- **Marking** writes a full-progress `vod` position row — the same shape
  playback leaves behind, so catalog badges, the dashboard and the
  Play/Resume rule need no new state. The duration is the stored row's
  (real), else the provider's `duration_secs` (Xtream), else 1 s: Stalker
  VOD details state no runtime, and "position === duration" is what
  "watched" means, whatever the number.
- **Unmarking** deletes the row, which also forgets the resume point —
  the trade the episode toggle already makes.
- Both writes use the rejecting `savePlaybackPositionOrThrow` /
  `clearPlaybackPositionOrThrow` boundary. The row on screen changes at the
  click, since the database may be busy for seconds (an import, a search);
  a refused write gives the row back and reports. "Marked as watched" is
  said only once the write is confirmed. A catalog card does the same
  through `XtreamStore.showFilmPosition`; it follows the click on the Xtream
  sheet too, and goes back on a refused write even once the sheet is left.
- The toggle is **disabled while the movie plays** (inline player mounted, or
  a start of this content still pending): the player
  persists its position every ~15 s and would overwrite a just-written
  row, silently flipping the movie back.
- It acts on the **route copy's row only**. Positions are keyed by
  (playlist, stream), so a pinned multi-source alternative keeps its own
  state, exactly as playback would leave it.
- A completion that lands **after navigation** (`stillCurrent`) still
  refreshes the playlist's catalog positions (the write did land), but
  neither patches the new page's row nor shows its snackbar.
- A watched copy shows **Play**, never "Resume 1:32:00" from its final
  seconds — `app-vod-details` folds `isWatched` into `hasPlaybackPosition`,
  which Xtream's route already did through its 90% rule.

Catalog cards derive their corner badge from one shared `PortalWatchState`
(`unwatched` / `in-progress` / `watched`, `portal-watch-state.ts`): both
facades map a movie's position through `watchStateFromProgressPercent` /
`resolvePortalWatchState` (`PORTAL_WATCHED_PROGRESS_PERCENT`, 90%, shared
with the Resume rule and the dashboard's Continue Watching rail),
and a series through `resolvePortalSeriesWatchState`, which reports at
most `in-progress` — the list payload never carries the episode total, so
"every episode watched" is not decidable there.

The season header carries a season-level watched toggle next to
"Download season" (`season-watch-toggle.util.ts` builds the request:
marking touches only unwatched episodes so real durations survive;
a fully watched season flips the action to unwatch-all). The container
emits one `seasonPlaybackToggleRequested` and the host persists it:
Xtream through `SerialDetailsSeasonWatchService` and the batch IPC
(`DB_SAVE_PLAYBACK_POSITIONS_BATCH` / `DB_CLEAR_PLAYBACK_POSITIONS_BATCH`,
one SQLite transaction; the PWA data source rewrites its localStorage
blob once), Stalker as synchronous per-episode enqueues through the
existing position-mutation queue (its rows change once written) so
legacy-row reconciliation still runs
and the queue coalesces to a single reload; partial failures surface a
direction-specific "{{count}} marked/unmarked · {{failed}} failed"
snackbar. On the Xtream side an episode, a season or a series changes on
screen at the click (`SerialDetailsPlaybackPositionState.click`, laid over
the saved rows until its write is over, whatever is read meanwhile), and is
given back when the write is refused; the page's writes go one at a time,
so the last click has the last word.
A stale batch completion is discarded on the Xtream side: the
host captures the playlist/series identity before awaiting and, when
navigation changed it, skips both the rendered-state mutation and the
feedback snackbar (episode ids collide across playlists and the
contextless message would read as being about the new page; the DB write
itself carries its own playlistId). Stalker gates its snackbars on the
same captured playlist/series identity. After any Xtream toggle
(single or batch) the host refreshes `XtreamStore.loadAllPositions` —
the catalog reads series-progress badges from the store, which otherwise
loads positions once per playlist — unless the playlist changed
meanwhile. The host reports busy-state back through the
`seasonWatchBatchRunning` input.

A series-level counterpart lives in a `⋮` menu at the end of the same
header row (`SeasonWatchPresenter` in `libs/ui/components` owns the state
math for both scopes, which keeps the container component under the
max-lines cap).
`buildSeriesWatchToggleRequest` flattens every LOADED season with the same
mark/unmark semantics, and the direction is always the one the label
advertised (`markWatched: !seriesFullyWatched()`), never re-inferred from
data at persist time. Hosts route the request through the same machinery
as the season toggle — Xtream via the scope-parameterized
`SerialDetailsSeasonWatchService.handle(..., scope)`, Stalker via
`StalkerSeriesWatchToggleService` and its `runStalkerWatchToggleBatch`
core — sharing the busy flag, the ownership guards, and the catalog-badge
refresh. Stalker lazy-VOD is the
special case: unopened seasons have empty episode lists, so the container
reports them through the `hasUnloadedSeasons` input (blocks the
"fully watched" verdict and switches the label to its countless variant),
and may emit an EMPTY mark request when every loaded episode is watched.
The Stalker host then hydrates the missing seasons sequentially through
`loadEpisodesForSeason` (aborting silently on navigation, and aborting
with zero writes plus the series failure snackbar if any season fails to
load). A season the portal ANSWERS for with zero episodes becomes
loaded-and-empty (`VodSeriesSeasonVm.episodesLoaded`), not pending —
`episodes.length === 0` alone would keep it counted as unloaded forever,
locking the label countless and re-fetching it on every series toggle.
Only a well-formed empty array earns that trust: `fetchVodSeriesEpisodes`
rejects a malformed envelope or an answer whose rows contain no
recognizable episode, so those fail the load instead of masquerading as
an empty season. `loadEpisodesForSeason` is single-flight per season — a
tab click, the spillover prefetch, the quick-start recursion, and the
series-toggle hydration join one in-flight request instead of
duplicating it (a second request's failure could abort a toggle whose
original request succeeded).
The host synchronously re-runs the position reconcile
(`StalkerSeriesPositionsService.applyReconciledSeriesPositions` — the
effect-fed maps only update on
the next change-detection tick, and enqueuing against stale maps would
miss the hydrated episodes' legacy rows), rebuilds the request from the
now-complete seasons keeping the captured direction, and reports an
honest count-0 success if hydration reveals nothing left to mark.

## Components

Shared detail layout shell:

- `/Users/4gray/Code/iptvnator/libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.ts`

Shared inline player shell:

- `/Users/4gray/Code/iptvnator/libs/ui/playback/src/lib/portal-inline-player/portal-inline-player.component.ts`

Xtream detail hosts:

- `/Users/4gray/Code/iptvnator/libs/portal/xtream/feature/src/lib/vod-details/vod-details-route.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/xtream/feature/src/lib/serial-details/serial-details.component.ts`

Stalker detail hosts:

- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-catalog-detail/stalker-catalog-detail.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-series-view/stalker-series-view.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-collection-detail.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-search/stalker-search.component.ts`

Embedded playback does not have a fallback dialog path.

Diagnostics, recovery policy, and recovery UI:

- `/Users/4gray/Code/iptvnator/libs/playback/util/src/index.ts`
- `/Users/4gray/Code/iptvnator/libs/ui/playback/src/lib/web-player-view/web-player-view.component.ts`

## Playback Decision Rule

When a detail view starts playback:

1. Resolve or construct a typed playback payload.
2. Render the inline player inside the current detail view.

The detail or collection/search host owns inline state. Nothing is handed to
an external player: MPV and VLC left the app (C318 c), and with them the
"Open in external player" menu row and its forced-launch rules.

## Pending Starts Are Owner-Scoped

A start still resolving holds the actions of its own title only: another
title shown by the reused page is not blocked by it. Movie hosts track starts
with `createPendingPlaybackStart` (`@iptvnator/portal/shared/util`): only the
latest start may clear the flag, and `isPendingFor(owner)` answers for one
owner. The Stalker movie hosts, whose starts wait on a portal round trip,
also `retire(owner)` when the selection leaves it, so a start that never
settles does not keep the flag set on a return to the same title. A movie's
"Reset progress" is scoped the same way. A series page runs one watched or
reset batch at a time, whichever series is shown; the Stalker page also
holds episode starts until that batch settles.

Provider contracts: [Stalker pending starts](./stalker-portal.md#pending-starts)
and the Xtream movie page's
[restart and reset](./vod-multi-source.md#menu-restart-and-reset-follow-the-primary-button).

## Series Quick Start CTA

Xtream and Stalker series detail views share the quick-start decision helper in
`libs/portal/shared/util/src/lib/series-quick-start.ts`, built on
`getSeriesNextUp` (`series-next-up.ts`), which the dashboard's Continue
Watching rail also follows. The helper flattens the loaded season/episode map,
sorts seasons and episodes in natural order, and returns the hero CTA state.

Current contract:

- the CTA shows the action label plus a compact episode target such as
  `S01E02 · Episode title`
- if the newest activity is an episode left unfinished, resume it with its
  saved offset (recency reads SQLite `updated_at`, UTC without a zone, as UTC;
  both hosts date the rows they write themselves with
  `stampPlaybackPositionNow`, so the episode just played ranks newest)
- if the newest episode entry was launched with no progress saved yet, target
  it with `Play episode N` instead of falling back to the first episode
- otherwise play the first unwatched episode after the episode watched last,
  as Plex's On Deck and Jellyfin's Next Up do: an earlier episode skipped or
  left unfinished is passed over, and a next episode started before resumes
- extras (season 0) stand apart when the series has other seasons: they never
  come next, are never resumed from here (not even one left unfinished) and
  never keep the series from completing; after only extras were played the
  CTA plays the first episode of the run. A series filed under season 0 alone
  has them as its run
- if watched episodes end at a season boundary, play the first episode of the
  next loaded season
- when no unwatched episode follows the one watched last, offer the first one
  skipped before it (never an extra); with none left, render a disabled
  completed state
- with nothing played yet, play the first episode of the run in season order

The click path must continue through each detail host's normal episode playback
method so recent-item updates, resume offsets, and playback-position saving
keep the same behavior as manual episode clicks.

## Series Inline Episode Continuation

Xtream and Stalker series detail views own current-episode state and pass a
`SeriesPlaybackNavigation` payload through `PortalInlinePlayerComponent` and
`WebPlayerViewComponent` to the active embedded player.

Current contract:

- The HTML5 player emits `playbackEnded` only for real media EOF/`ended`
  events.
- Teardown, replacement, manual close, player reload, idle state, and playback
  errors must not emit `playbackEnded`.
- Series previous/next controls render only when the series navigation payload is
  present. Movies, live streams, radio streams, and non-series VOD must not show
  those buttons.
- The shared navigation payload contains `canPrevious`, `canNext`, and
  `autoplayEnabled`. Player controls disable previous on the first episode of
  the series and next on its last one.
- Settings → Playback → Automatically play the next episode controls inline
  series autoplay for Xtream and Stalker. The setting defaults to on for new
  and existing profiles. On `playbackEnded`, the portal detail host advances
  when autoplay is enabled and `canNext` is true.
  The manual Previous and Next actions are available with either setting.
- Autoplay and Next go from a season's last episode to the first one of the next
  loaded season that has any; Previous goes back the same way
  (`episodesAround`). When the season in between is missing (1, then 3), only
  Next goes there: the end of the episode starts nothing. Extras (season 0) stand apart: they neither follow a
  season nor lead to one. Autoplay and Next never lazy-load a season
  themselves: the Up Next rail's prefetch, above, has the next one ready.
- Previous switches directly to the previous episode. It does not implement a
  restart-threshold behavior.

## Codec And Container Diagnostics

The shared `WebPlayerViewComponent` is the central browser-player viewport for
M3U, Xtream, and Stalker inline playback, including live streams opened from
favorites and recently viewed collections.

HTML5 is the one player. `WebPlayerViewComponent` reads it from the live
`SettingsStore` signal (`Settings.player`, HTML5 as the default), not from a
mount-time storage snapshot. No host names a player and no recovery card offers
another one (3R-LECTEUR-UNIQUE-MACHINERIE-MORTE-F4).

It reports native media errors, hls.js errors, Shaka errors, mpegts.js errors,
and HLS manifest codec metadata into the DOM-free classifiers exported by
`@iptvnator/playback/util`.

The canonical recovery flow is:

```text
engine public error
  -> sanitized PlaybackDiagnostic (@iptvnator/playback/util)
  -> recommendPlaybackRecovery(context)
  -> ranked maximum-three action model
  -> WebPlayerView session-local user action
```

Engine adapters own public-event collection and sanitation. The playback
utility owns diagnostic contracts, evidence classification, source/engine
mapping, capability contracts, and the pure recommendation policy.
`WebPlayerViewComponent` owns only the current session state and execution of a
user-selected action. Diagnostic producers do not decide which player to show,
and the recommendation policy does not inspect Angular, the DOM, settings,
storage, or Electron globals.

The diagnostics remain client-only:

- no ffprobe or server-side probing
- no extra manifest fetch beyond the active player

Supported diagnostic codes are:

- `unsupported-container`
- `unsupported-codec`
- `media-decode-error`
- `network-error`
- `browser-access-error`
- `drm-or-encryption`
- `unknown-playback-error`

Native `MediaError` code 4 alone is not codec evidence. A source with a known
browser-incompatible container remains `unsupported-container`; otherwise, a
code 4 error without stronger evidence is `unknown-playback-error`. A source
this app already read earlier in the session is the exception: its container is
one the browser reads, so a code 4 there is `network-error` (fetching it again
failed). An HTTP status reported by hls.js, Shaka or mpegts.js is
`network-error` too and is shown: it is server/network evidence, not decoding
evidence.

HLS.js errors cross one shared sanitizer boundary before the player can emit a
diagnostic. The boundary retains only allowlisted engine `type` and
`details` identifiers, the final fatal/recoverable disposition, a stage derived
from exact details (`manifest`, `level`, `segment`, `key`, `media`, or
`unknown`), a structured failure kind, and a validated `response.code`.
Recoverable events return no terminal diagnostic. Exact codec, decrypt/key
system, network/timeout/HTTP, and media/mux evidence select the corresponding
diagnostic; insufficient evidence stays `unknown-playback-error`.

HLS.js does not expose a reliable structured CORS, mixed-content, CSP, or
private-network-access cause. Status zero and generic fetch failures therefore
remain network/unknown evidence instead of becoming browser-access guesses.
Error URLs, request context and headers, loader/network objects, response
URL/text/body, error messages, reasons, and arbitrary provider payloads are
neither retained nor rendered. Technical details show only the sanitized stage,
failure, engine type/details, disposition, and HTTP status. The active playback
URL remains available to the pre-existing retry and copy workflows; it is not
copied from the HLS error payload into the evidence or technical details. HLS startup development logs are event-only:
they do not include provider-supplied channel names or source URLs.

Shaka Player `5.2.22` errors cross a separate structured boundary before the
player's DASH session emits a diagnostic. Version-locked tests assert
the installed Shaka version plus the public `Severity`, `Category`, and selected
online-playback `Code` values used by the boundary. Evidence retains only
validated severity/category/code, the lifecycle disposition, an exact
code-derived stage and failure kind, and a validated HTTP status. A direct
`Network.BAD_HTTP_STATUS` may expose `data[1]` as the status; the same status is
accepted from the documented nested networking error for
`Drm.LICENSE_REQUEST_FAILED` and
`Drm.SERVER_CERTIFICATE_REQUEST_FAILED`. For direct network errors, the
public request type also identifies the stage: `BAD_HTTP_STATUS.data[4]`,
`HTTP_ERROR.data[2]`, or `TIMEOUT.data[1]`. Only MANIFEST, SEGMENT and LICENSE
are mapped, with their numeric values checked against the installed Shaka
contract. Other types and malformed slots remain unknown; request URLs, bodies
and headers are never inspected to guess the stage.

A recoverable Shaka `error` event does not become a terminal playback
diagnostic because the engine continues its retry/recovery lifecycle. A
critical event is terminal. A rejected `Player.load()` is also terminal even
when its last networking error still carries recoverable severity, because the
load lifecycle has ended; the structured evidence preserves both facts as
`severity=recoverable` and `disposition=terminal`. Unknown event severity does
not prove terminal failure and is ignored. Exact public code/category pairs may
classify network, DRM/encryption, manifest/parsing, or media/decode failures.
Ambiguous evidence stays `unknown-playback-error`: in particular, the Manifest
category alone is not container incompatibility, and Shaka messages never infer
CORS, codec, DRM, container, or stage. The public critical
`STREAMING_ENGINE_STARTUP_INVALID_STATE` code remains exact evidence while its
stage and failure stay unknown because the code does not identify a user-facing
media cause. Public DASH text-parser codes are also retained exactly; their
`TEXT` category proves the parser subsystem, but not a safe manifest, segment,
or media cause, so stage and failure remain unknown.

A failed public `Player.isBrowserSupported()` preflight is not a Shaka error
and therefore retains fully unknown technical evidence instead of being
mislabelled as an unsupported container. The app adds only the exact,
enumerated `PlaybackRuntimeSupport.ShakaBrowserUnsupported` marker to that
otherwise unknown diagnostic. This Shaka/DASH runtime-preflight marker is the
sole unknown-code exception: it offers another source first, then Retry. No
case offers another player (3R-LECTEURS-HTML5-SEUL-F5, Hugo, 3 Dec 2026: the
HTML5 player alone stays). Generic unknown diagnostics remain Retry first, then
another source.

Shaka messages, URLs, headers, request/response bodies, credentials,
license/key payloads, and arbitrary `error.data` objects are neither retained
nor rendered. Structured error details show only sanitized stage, failure, severity,
category, code, disposition, and optional HTTP status. Unsupported playlist
DRM uses a fixed safe description rather than echoing provider license
configuration. A recognized configured license type can add only its
allowlisted display name.

`network-error` is reserved for provider/network loading failures. Engines that expose concrete browser security evidence, such as CORS, mixed content, Content Security Policy, or private-network-access blocks, use `browser-access-error` so the UI can explain that the browser player was blocked before playback reached decoding.

mpegts.js `1.8.2` errors cross one shared structured boundary before the player
emits a diagnostic. Version-locked tests compare
the installed public `ErrorTypes` and `ErrorDetails` exports with the accepted
contract. Evidence retains only an exact type/detail pair, terminal
disposition, a pair-derived stage and failure, and a validated HTTP 4xx/5xx
status from the top-level `info.code` slot of
`NetworkError + HttpStatusCodeInvalid`.

Exact public pairs classify HTTP/timeout/exception as network failures,
`FormatUnsupported` as an unsupported container, `CodecUnsupported` as an
unsupported codec, and `FormatError`/`MediaMSEError` as media failures.
`UnrecoverableEarlyEof` is a truncated stream (9b) and so a network failure:
mpegts.js has already exhausted its internal finite-source early-EOF recovery,
and the network or the provider ended the stream, so it offers Retry first,
then another source — never another engine or player. Mismatched or
unknown pairs fail closed to `unknown-playback-error`.

Arbitrary `info`, messages, URLs, headers, bodies, credentials, and provider
objects are neither retained nor rendered. A generic `Exception` does not
prove CORS, mixed content, CSP, or private-network access, so mpegts.js no
longer creates `browser-access-error` from message text. HTTP and other network
failures do not claim another decoder will fix the provider response; they
offer Retry first, as a truncated stream does. Container, codec, format, and
MediaSource failures offer another source first, then Retry.

The diagnostic surface covers the inline player viewport when playback fails,
with a compact warning badge, one primary recommendation, at most two secondary
recommendations, and always-available Copy URL and Technical details utilities.
An alternative-source recommendation consumes one of those three slots even
when its bounded source list renders several rows. Technical details contain
the diagnostic code, reporting player/source, detected container/MIME,
video/audio codecs, native browser error fields, and sanitized structured HLS,
Shaka, and mpegts.js evidence. HLS manifest codec metadata
also drives a concise browser-support hint for codecs that Chromium/Electron
commonly cannot decode inline, such as HEVC, AC-3, E-AC-3, DTS, and MPEG-2
video.

The panel's host is a size container over the player, so its spacing, its
narrow-width rules and a compact layout for players up to 560px tall all
follow the player box rather than the window. The M3U inline player above its
EPG panel is about 400px tall in a 720px window; there the whole surface fits,
including each offer's hint and the utilities. A shorter player scrolls the
surface from its top. The surface is centred, opaque and always dark, in
Aurora's colours: an offer is one button, a pill (violet for the first) with
its hint under it, and its label wraps instead of being ellipsized, because a
translated action can be wider than the pill. « Diagnostic copied » has a line
of its own, kept free, so nothing moves when it is said.
`apps/electron-backend-e2e/src/playback-diagnostic-layout.e2e.ts` writes every
locale's labels and texts into the surface and fails on any truncated label,
clipped content, off-centre surface or button in another typeface.

URL extension metadata is filtered before diagnostics and player selection use it. Web script extensions such as `.php` are not shown as stream containers; explicit media query metadata such as `extension=ts` or `format=m3u8` is preferred when present.

The HTML5 player chooses its source engine from one URL rule,
`resolvePlaybackUrlSourceKind()` in `@iptvnator/playback/util`, which maps the
normalized media extension to `dash` (`mpd`), `hls` (`m3u8`/`m3u`), `mpegts`
(`ts`, `m2ts`, and extension-less proxy/script URLs) or `native` (every other
container: `mkv`, `webm`, `mp4`, `avi`, `mov`, `m4v`, audio files). hls.js
therefore only ever receives HLS manifests; it used to be handed every unlisted
container and raised a manifest error over media Chromium plays by itself. For
the `native` kind the player appends one `<source>` whose `video/mp4` MIME hint
is set only for MP4-family files, since a hint the browser's `canPlayType()`
rejects makes it skip the source (`resolveNativeSourceMimeType()`).

MKV sources are attempted through Chromium's native Matroska path, for `.mkv`
URLs and explicit query metadata such as `extension=mkv` or `container=mkv`,
without a MIME hint. This is container support rather than a universal codec
guarantee: native source or decode failures still produce a diagnostic, which
offers another source first, then Retry.

Portal VOD and episode payloads with `contentInfo` are treated as non-live by
the inline players unless `isLive` is explicitly set. If Chromium leaves the
underlying MediaSource duration at `Infinity` for a finite TS VOD, the shared
controls read the duration from the finite end of the `seekable`, then
`buffered` range (`WebVideoSourceControlsBridge.readDuration()`). This removes
the misleading `LIVE` control state without changing stream decoding or
diagnostics.

### Source metadata in diagnostics

The existing technical-details list has localized failure-stage and declared-DRM
rows. Unknown stages are omitted from the dedicated row and remain visible as
`unknown` in raw structured details. These rows do not change the original
failure classification or recovery ranking.

`ShakaManifestMetadata` observes the active Shaka networking engine's existing
MANIFEST responses through a public response filter. It reads only DASH
`AdaptationSet`/`Representation` codec attributes and `ContentProtection`
scheme IDs, before licensing can fail. Inspection is bounded to 2 MiB and
bounded element/codec counts. Non-DASH, malformed, DTD-bearing and oversized
XML is ignored; the response is never changed, and an inspection failure never
fails playback. No internal Shaka manifest API or extra fetch is used.

Only known Widevine, PlayReady, ClearKey and FairPlay identifiers are retained.
Generic CENC/common PSSH does not prove a particular DRM system. Configuration
may also supply a known system name, including ClearKey; these are source facts,
not proof that EME initialized or that a license is usable. No manifest body,
key ID, key, license URL, header or arbitrary provider string enters the added
metadata. Each observer belongs to one engine, unregisters on teardown and
ignores late callbacks; switching channels cannot reuse the previous evidence.

Fatal HLS errors retain the current hls.js level codec metadata, and MPEG-TS
errors read the current engine's `mediaInfo`. DASH lists the advertised
manifest codecs, which may include alternative renditions, rather than claiming
they were successfully decoded. All added codec values pass a bounded
identifier allowlist. An unrecognized or unavailable codec is omitted. Metadata
does not itself trigger a failure or prove that a browser supports a codec.

### Evidence-backed summaries and support reports

The shared diagnostic panel refines its description only from owned evidence:
`drm-configuration-unsupported` marks an app-rejected DRM configuration; Shaka
6001 means the requested DRM configuration is unavailable (including denied
permission or unsupported features, not proof that a particular CDM is absent).
Shaka 6007, 6008 and 6012 distinguish license acquisition failure, a rejected
license response and missing license-server configuration. An owned license
network request also identifies acquisition failure. Confirmed segment requests
with HTTP 401/403 report access refusal, without asserting token expiry. Source
DRM names and arbitrary messages never select these explanations. Existing
classification, recovery ranking and generic descriptions remain the fallback.

**Copy diagnostics** writes a versioned JSON report to the local clipboard on
explicit activation. The report allowlists app version, coarse OS/runtime,
player/engine, diagnostic and numeric error codes, stage, HTTP status, container,
codec identifiers and declared DRM names. Unknown values are omitted or marked
unknown. It never serializes the diagnostic object, raw user agent, URL, title,
provider message, headers, credentials, key IDs or licenses. It issues no network
request and sends nothing to support automatically. The independent **Copy URL**
action still copies the original stream URL and may include access credentials.
Copy success/failure is announced accessibly; changing diagnostics refreshes the
report and clears the prior result. The report contains source facts, not proof
that a license, codec or stream is playable.

## Recovery Recommendation Policy

Recommendations change playback paths only when structured evidence supports
that conclusion. A different skin over the same engine family is not a distinct
recovery target.

Since C318 c the HTML5 player is the one inline engine: HLS plays through
hls.js, MPEG-TS through mpegts.js, DASH through Shaka, and native media through
the browser, all inside HTML5. No source path therefore has a distinct built-in
recommendation. The capability matrix is still validated: unknown source or
engine-family facts, or an unusable matrix, fail closed as described below.

The pure policy builds the following order, drops the alternative source when
no other source exists, and returns at most three actions (a guard: no case
builds more than two). No case offers another player: since C318 c the HTML5
player is the one inline engine, and External MPV/VLC are never offered
(3R-LECTEURS-HTML5-SEUL-F5, HTML5 alone); the view re-ranks nothing. The
first surviving action is primary and later actions are secondary.

| Sanitized evidence                        | Candidate order             |
| ----------------------------------------- | --------------------------- |
| Stream cut mid-way (9b)                   | Retry -> Alternative source |
| HTTP, timeout, or generic network failure | Retry -> Alternative source |
| Generic unknown playback error            | Retry -> Alternative source |
| Exact Shaka browser-unsupported preflight | Alternative source -> Retry |
| Browser access/CORS/CSP-class failure     | Alternative source -> Retry |
| Unsupported codec or container            | Alternative source -> Retry |
| Media/decode/engine processing failure    | Alternative source -> Retry |
| DRM/encryption failure                    | Alternative source          |

Network and generic unknown evidence fail closed: they never claim that
changing a decoder will repair the provider response. The exact app-owned
Shaka browser-unsupported runtime-preflight marker above is the only
unknown-code exception. Contradictory or incomplete capability facts (an
unusable capability list) fail closed to Retry, then an available alternative
source — for player-oriented, Shaka-preflight and cut-stream failures too; a
DRM failure still gets the alternative source alone, since retrying lifts no
encryption.
No case ranks another player (3R-LECTEURS-HTML5-SEUL-F5, Hugo, 3 Dec 2026: the
HTML5 player alone stays), in Electron as in the PWA.

## Recovery Session Lifecycle And Privacy

Each mounted `WebPlayerViewComponent` owns one in-memory recovery session for
its required `playbackSessionKey`. Retry and an alternative source for the same
logical content keep the key. A different channel,
movie, or exact episode changes the key and synchronously clears the diagnostic
and the handoff position. Destroying the
component also ends the session; the same key in a later component is a new
session. Applying a different source under the same key, including another
catch-up programme, clears only the VOD handoff position.

On a terminal failure, the current binding is accepted only when both its
generation and inline target still match. The sanitized diagnostic is stored
and its recommendations are built. The
`PlaybackBinding` contains exactly `{ generation, target }`. Changes to the
playback URL, headers, DRM, live/VOD mode, target, or reload generation are
instead correlated with a fieldless opaque `Symbol` application token. Source
applications also advance a second fieldless source-revision `Symbol` that
resets the VOD handoff position; Retry leaves that revision stable. None of these ownership objects embed source material, and
recovery ownership state never stores URLs, headers, DRM keys, error payloads,
or credentials. Each rendered application captures the
nullable binding, both opaque tokens, and its live/VOD flag. A time update can
change the resume position only while that exact capture still owns the current
application, so a replaced source cannot repopulate cleared handoff state.

A separate fieldless intent token invalidates on each new source, target, or
reload intent. The application effect synchronizes the content session before
tracking that intent, so a new session's reset is incorporated into one
application instead of scheduling a duplicate Electron header handoff.
Each application start clears both the diagnostic owner and backing signal,
making the prior diagnostic neither retained nor actionable before asynchronous
header setup completes. False or rejected current handoffs leave it clear, and
a stale success, false result, or rejection cannot erase a newer owned
diagnostic or mutate the newer application state.

Retry detaches the diagnostic and reloads the player. It receives the latest
finite VOD position as a best-effort resume point; live playback starts at the
live edge.

No recommendation mutates `Settings.player` or another persisted setting.
Recovery recommendations never auto-switch a player or source and do not
replace the separate source-owner auto-failover feature. The narrow Xtream
live Auto format contract is separate: a source owner may supply one advertised
TS transport to the same web player on an initial terminal HTTP failure. It
never chooses another engine, and its pending callback waits for the old
transport's render teardown. See [Initial Auto HLS failure](./xtream-portal-compatibility.md#initial-auto-hls-failure)
for eligibility and session ownership. Overrides,
resume handoff, and diagnostics are session-local: there is no persistent
history, cross-session learning, correlation, or telemetry.

Only allowlisted public engine evidence crosses the structured sanitizers.
Provider/engine messages, request and response objects, arbitrary `error.data`
or `info`, bodies, URLs copied from error payloads, headers, DRM material, and
credentials do not enter recommendation evidence or recovery ownership state.
The active playback URL remains available only through the pre-existing
playback metadata needed by Retry and Copy URL.

## Typed Playback Payload

Shared playback payloads live in:

- `/Users/4gray/Code/iptvnator/libs/shared/interfaces/src/lib/portal-playback.interface.ts`

Types introduced:

- `PlayerContentInfo`
- `ResolvedPortalPlayback`

These provide a single shape for:

- `streamUrl`
- `title`
- optional thumbnail and resume start time
- playback-position metadata
- optional request headers (`headers`, `userAgent`, `referer`, `origin`)

## Xtream Behavior

Xtream detail views already own canonical routes, so they construct playback locally and host it inline.

Behavior to preserve:

- resume/playback position continues saving from `timeUpdate`
- back navigation clears inline playback with the route
- favorites, recent, and search still route into canonical Xtream detail screens before playback

## Stalker Behavior

Stalker previously resolved playback and opened UI in the same method.

Current contract:

- `resolveVodPlayback(...)` returns a `ResolvedPortalPlayback`
- collection, search, and canonical detail views use the resolver directly
  and host the result inline

This keeps:

- inline/store-state detail navigation intact
- series and VOD-as-series support intact

## Recently Viewed Confirmation

Selecting or resolving an item is not watching it. A channel, movie or series
becomes a recently viewed item — and with it the dashboard hero — only once
its stream has really played, so a stream that fails straight away never
reaches history.

- Writers do not persist on selection. They hand the write to
  `PlaybackHistoryGate` (`@iptvnator/playback/data-access`) with
  `defer(target, commit)`, where the target is what the playback will be
  known by: the host's `playbackSessionKey` (M3U) and/or stream URLs. The Stalker resolver defers
  by the resolved (possibly temporary) link; the persisted row still stores
  the portal `cmd`, never that link. Writers capture the item and its
  playlist when they defer, so navigating meanwhile cannot misfile it; an
  Xtream write confirmed after a switch to another playlist is saved to its
  own playlist without reloading the store's recent list, which belongs to
  the other playlist by then.
- Matching: a write deferred with a session key is confirmed only by that
  same key — the same URL in two playlists must not let playback in one
  record a failed attempt in the other. Writes
  without one (portal resolvers) match any confirmation of their stream URL.
  The global live tab defers with its own playlist-scoped session key, which
  also survives a switch to catch-up.
- `WebPlayerViewComponent` confirms its `playbackSessionKey`, `streamUrl`
  and `playback.streamUrl` once the owned engine's reported position has
  advanced by 2 seconds while playing (`PlaybackProgressConfirmation`).
  Engines report `playing` (not paused, not seeking) with each time update,
  so seeks of paused media do not count; neither do steps above 3 seconds
  (seeks, a resume jump, live-edge catch-up), stalls or backwards jumps. A
  report of a new stream never adds to the progress of the previous one; an
  engine or format swap of the same stream keeps its progress. The radio
  `AudioPlayerComponent` confirms the same way (with the host's session key
  when given).
- A confirmation commits every write matching it, once. Unconfirmed writes
  are bounded (oldest dropped) and simply never commit. The global live tab
  moves a confirmed row to the top of an open Recently Viewed list even if
  another row was selected meanwhile.
- A committed write updates the source while the item keeps playing. Hosts
  must not hand the player a new but identical playback for it: the M3U
  host's `embeddedPlayback` also reads the playlist meta, so it is compared
  by value — a new object would remount the engine and restart the stream.

## Playback Position Saving

The old dialog path saved playback positions from inside the removed Xtream
player dialog.

The new contract is:

- inline detail hosts listen to `timeUpdate`
- each host throttles saves
- each host persists via existing playback-position infrastructure

This avoids coupling inline UI state to a global dialog.

## Future Migration Rule

If a non-detail surface needs embedded playback:

- give that surface a canonical inline host
- switch it to `ResolvedPortalPlayback`
- keep portal-specific navigation in that host

The preferred direction is view-owned inline playback, not a larger dialog manager.
