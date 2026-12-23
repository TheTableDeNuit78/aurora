# Live channel return and playback order

How the live views of Xtream and Stalker remember the list a channel was played
from, so channel up/down and the **Show playing channel** action follow what the
user saw.

Related architecture docs:

- [Stalker Portal Architecture](./stalker-portal.md)
- [Workspace Shell](./workspace-shell.md)

## Playback queue

Xtream and Stalker live views keep a component-owned playback queue through
`LiveChannelPlaybackQueue` in `portal-shared-data-access`. Explicit selection
captures the actual displayed order, including search/sort and a fullscreen
panel's own filter. Channel up/down (the player's ⏮ / ⏭ and the media keys,
`controls-media-keys.ts` in `@iptvnator/ui/playback`) uses that
queue while category or search browsing remains independent.
The Xtream programme guide numbers its visible rows in the same order after
applying its channel and EPG filters.
In Xtream, up or down returns from an archive to the same channel's live
stream if it is the only channel in the queue.
Xtream history handoffs from Recently Added capture the
eligible destination category in the selected channel sort order; an unrelated
previous category/query does not define that queue. Explicit All Items clicks
still capture their displayed list. An archive started from the programme
guide captures the guide’s displayed order once its URL resolves. Same-channel
replay preserves the current queue. Source/type changes and view destruction
discard it; ITV and radio never share an owner.

Stalker captures before asynchronous URL resolution and commits only the winning
successful request. Paged lists extend the queue only as more rows arrive for
the original category and search scope. They do not fetch a global catalog for
channel up/down. Xtream excludes removed streams and hidden or removed
categories from eligible queue entries.

## Show playing channel

A conditional **Show playing channel** icon in the channel header appears when
the playing channel is absent from the browsed results and its category remains
accessible. Xtream checks the exact category copy of the playing stream.
It clears `q` and the store query, returns to that category, expands
the sidebar, then scrolls and focuses the playing row. It never starts playback
or changes the playback/session/catchup identity. A collapsed sidebar first uses
its existing restore action. Removed categories are not recreated or unhidden.
Stalker reuses the already-resolved playing item as a temporary normal row when
it lies beyond loaded provider pages. This row is deduplicated once it arrives
in provider results and discarded on browsing or playback changes; returning
never crawls the catalog. Raw provider rows alone extend the playback queue.

## What a channel really sends

Xtream's Direct says « 1080p · 50 i/s » on the tile, the row and the list entry
of a channel watched on this device, whatever its name claims (idea 50).
`observeSeenPicture` (`@iptvnator/ui/playback`) reads the size on the `<video>`
and the images per second on two agreeing series of 24 frames
(`requestVideoFrameCallback`), then stops; `live-seen-quality.ts` gives it to the
stream that really plays, a version or a twin included, never to a replay; and
`XtreamSeenQualityService` keeps it in `localStorage`, by account and channel, the
last 2,000 watched. No stream is ever opened for it, and an interlaced channel
reads « 1080p »: the browser does not tell.

## Shared helpers

- File: `libs/portal/shared/util/src/lib/remote-channel-navigation.ts`

Functions:

- `getAdjacentChannelItem(...)`: wraps around on boundaries for up/down; used
  by the M3U player (PageUp / PageDown, ⏮ / ⏭ and the media keys), the Xtream live
  view and the Stalker live navigation
- `getChannelItemByNumber(...)`: 1-based number to list item mapping; used by
  the M3U player when the user types a channel number

- File: `libs/portal/shared/util/src/lib/favorites-channel-sort.ts`

`deriveVisibleFavoriteChannels(...)` computes the search-filtered,
mode-conditionally sorted list a collection surface renders. The global
favorites list and the collection channel rows (`unified-live-channel-rows.ts`)
both call it, so a surface's order can never diverge from its rendered rows.

## History

This contract lived in IPTVnator's remote-control architecture document. The
desktop remote control (its phone page, its HTTP server and its settings
section) was removed from the app; channel up/down, the playback queue and the
return to the playing channel stayed.
