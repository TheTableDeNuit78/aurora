# Workspace Shell

## Startup recovery and desktop menus

Source inventory readiness gates library views, but never sign-in or any
`/workspace/settings` section. A failed source read offers Retry, Open settings
and, in the desktop app, Open the menu. The richer recovery
controls load only on failure; native
fallback Retry and Open settings buttons remain usable if that chunk cannot load.
Recovery actions and their native fallback follow the shared application button kit.

Desktop Settings (`Ctrl+,`) registers its router action immediately; it
also works when the richer recovery chunk cannot load. Router
navigation preserves the unsaved-settings guard.
Route navigation and native close requests share the settings confirmation
through the save or discard, so competing exits produce one dialog and one
decision.
The native menu holds File, Edit (with Settings), View and Window, and no
update check: Aurora has no updater. Its bar stays hidden under the window's
title bar (`hideNativeMenuBar`, `services/native-title-bar.ts`); the menu stays
set, so its shortcuts work, and the startup recovery screen opens it as a popup.
Its labels are in Aurora's language, French (`installApplicationMenu`), each
missing one falling back to English.
The View menu omits native reload commands: Ctrl+R would reload the
renderer and interrupt playback. The shortcut that opened Recent on those
keys left the app (3R-ENLEVER-CTRL-R-F4), so they do nothing; F5 reloads the
page on its screen.

Settings remain browsable while sources are pending or unavailable. A notice
offers a retry; backup and XMLTV source actions that require the
library are disabled. Ordinary preferences stay available,
subject to their existing runtime capabilities. `startup-recovery.e2e.ts`
exercises screen and native-menu recovery through a real Electron source-read
failure, including light/dark rendering.

This document records the current workspace-first shell contract. It is the
stable replacement for the older UI refactor summary.

Related:

- [Workspace Dashboard](./workspace-dashboard.md)

## Summary

- `/workspace` is the primary app surface.
- `WorkspaceShellComponent` owns the persistent frame: rail, header, optional
  context panel, content outlet, and external playback footer.
- Descendant workspace pages inherit `layout = 'workspace'` from the
  `/workspace` root route.
- Provider route trees now bootstrap through route-scoped session providers
  instead of nested provider shell components.

Core implementation:

1. `apps/web/src/app/app.routes.ts`
2. `libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.ts`
3. `libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.html`
4. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell.facade.ts`
5. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-route-state.service.ts`
6. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-search.service.ts`
7. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-search-sync.service.ts`
8. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-header.service.ts`
9. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-xtream-import.service.ts`
10. `libs/portal/shared/util/src/lib/navigation/portal-route.utils.ts`
11. `libs/portal/shared/util/src/lib/navigation/portal-rail-links.ts`
12. `libs/portal/shared/ui/src/lib/navigation/portal-rail-links.component.ts`

## Route Contract

Current workspace routes:

1. `/` -> `/workspace`
2. `/workspace` -> functional redirect `workspaceEntryRedirect`
   (`WorkspaceStartupPreferencesService.resolveInitialWorkspacePath()`;
   `/workspace/dashboard` by default, `/workspace/sources` when the dashboard
   is disabled, or the last restorable route under
   `StartupBehavior.RestoreLastView` — `dashboard` itself is guarded by
   `dashboardAccessGuard`)
3. `/workspace/dashboard`
4. `/workspace/sources`
5. `/workspace/playlists/:id/:view` (plus `favorites` and `recent` siblings)
6. `/workspace/global-favorites`
7. `/workspace/global-recent`
8. `/workspace/search`
9. `/workspace/downloads`
10. `/workspace/settings/:section` (`/workspace/settings` redirects to
    `general`; the settings context panel links each section page; sections:
    `general`, `playback`, `epg`, `dashboard`, `tmdb`,
    `backup`, `reset`, `about`; the old `parental` URL opens `general` like
    any unknown section — Aurora has no parental lock)
11. `/workspace/xtreams/:id/...`
12. `/workspace/stalker/:id/...`

Compatibility redirect:

1. `/settings` -> `/workspace/settings`

Provider route integration:

1. Every routed view renders inside the workspace shell (the only top-level
   paths outside `/workspace` are redirects), so views keep no standalone
   layout branches: the shell header owns search and Back (the playlist
   switcher left with C215 a, 29 Nov 2026).
2. Xtream and Stalker parent routes attach route-scoped session providers that
   bootstrap the active playlist, sync provider section state, and clean up
   provider-local state when the route is destroyed.
3. Xtream route bootstrap is DB-first for already imported Electron playlists:
   if the requested section has persisted categories and content, the route
   hydrates from SQLite even when the portal status probe reports unavailable,
   expired, or inactive. Fresh/no-cache Xtream routes still use the status probe
   to block remote imports before the loading overlay starts.
4. Workspace routes no longer rely on nested provider shell components for
   hidden local chrome.

## Shell Structure

The shell is intentionally split into four persistent regions:

1. Top bar (`app-workspace-shell-rail`, `.app-rail`): the old Aurora's
   single bar (Hugo, 17 Nov 2026 at 14:09), left to right:

    1. The « Aurora » brand, a link to the dashboard.
    2. The screens as tabs, written while they fit, the rest folded under
       « ⋯ »; « Comptes » is pinned after them and never folds (Hugo, 3 Dec
       2026 at 11:47). The routed global-search view left the app (R3,
       C215 a, 29 Nov 2026): search happens inside an account.
    3. The header (below), projected after the screens.
    4. « ⋯ » (`rail-more`), a disclosure of links: the screens that do not
       fit, Downloads with its count, and « Playlists M3U » while M3U shows
       ([hidden until switched on](m3u-playlist-module.md#hidden-until-switched-on)).
       Not drawn when it would be empty (in a wide window, M3U hidden). No account
       switcher, no « Add source » (C206 a, C215 a), no keyboard shortcuts.
    5. In [server storage mode](pwa-self-hosted.md#server-storage-mode) a
       server status round: its dot shows online, offline or sign-in
       needed, and it opens Settings → Server.
    6. The Settings round.

    On a phone the bar names a titled screen (« ‹ Favoris ») and the
    screens move to `app-workspace-shell-bottom-bar`.

2. Header (`app-workspace-shell-header`, inside the bar):
    1. Back: the current page's registered Back, else browser history while
       an in-app previous page exists, else nothing; a pill just under the
       bar. The mouse Back button, Alt+← and the Electron window
       gestures run it. See [Header Back](#header-back).
    2. Route-aware search: the magnifier, its field unfolding to its left.
    3. The live page's sidebar toggle and the route-specific shortcut.
3. Main body:
    1. Optional left context panel.
    2. Main router outlet content. In server storage mode an offline banner
       with Retry takes the first row of `.workspace-content-frame`, above
       the scroller, so full-height pages keep their height.
4. Optional footer:
    1. External playback session bar when a docked session is visible.

The app-wide source connection warning has its own row outside the shell.
Electron places it below the workspace to clear the window controls, and the
workspace fills the remaining height so both navigation footers stay visible.
The browser places the warning above its route. In Settings, section groups
scroll independently above the pinned About link.

### Content surface corner

`main.workspace-content` (the scroller) sits in `.workspace-content-frame`.
The frame carries the surface's 16px top-left radius and its shadow and never
clips; the scroller clips to a rectangle and is a stacking context; a 16px
corner piece on the frame paints the notch in the body colour. The radius used
to sit on the scroller, which made Blink clip every composited effect inside it
(the rail chevrons' and hero controls' `backdrop-filter`, running transform
animations, isolated groups) through a mask layer synthesized per effect: its
shader path for rounded clips needs four equal radii on macOS and a
translation-only transform between the clip and the effect, and the fallback
mask is the size of the whole clipped area, about 24 MB of tile memory at 2x
on a 16" display. A dozen of them took the dashboard past Chromium's 512 MB
tile budget (`tile memory limits exceeded`, blank tiles while scrolling).
`apps/electron-backend-e2e/src/compositing.e2e.ts` guards it: no
drawing layer without an owner node and without a compositing reason (a
synthesized mask, unlike any content layer) may span half the content area,
and the dashboard's backdrop-filtered controls must really be composited, so
the check cannot pass on a page with nothing to clip (the movie detail's flat
actions have none).

### Layout slides

When a route change adds or removes the context panel, the content frame
moves by the panel's width (323 px on desktop), and when Back or the phone
drawer toggle appears or leaves, the header controls after it move by the
slot's width (44 px). Both happen in the frame that swaps the page, so they
used to be one jump: a layout shift of 0.233 in the open-source journey,
0.222 of it the content frame (see
[performance journeys](./performance-journeys.md#j2-open-source-open-a-source-to-a-browsable-list)).

`LayoutSlideDirective` (`workspace-shell/layout-slide.directive.ts`) turns
these jumps into a 180 ms slide, the duration of the context panel's own
width transition. The new layout applies at once; each target starts
translated back to the position it had and animates its transform to none
(FLIP), so nothing waits for the animation and Chromium records no layout
shift for a transform. The shell's `.workspace-body` slides
`.workspace-content-frame` when `showContextPanel` changes; the header slides
the drawer toggle, the search (field or page magnifier) and the action group
when its leading navigation (Back, drawer toggle) changes.

1. **Previous positions.** `offsetLeft` values, which ignore transforms, are
   recorded after every render in which the slide key or the record key
   changed (the header's record key covers the other inputs that move its
   controls: settings route, no playlists) and
   when the host or a target resizes (window resize, a context panel folding
   or being dragged wider). A slide therefore starts where the target was
   last laid out, and a target that has no recorded position or did not move
   is left alone.
2. **The uncovered strip.** The frame is narrower beside the panel than
   without it, so the side it moves away from would show the body colour
   during the slide. While a slide runs the target carries
   `layout-slide-active` and the uncovered widths as `--layout-slide-start`
   and `--layout-slide-end`; the frame's stylesheet extends the content
   surface over that strip with an `::after` below the scroller.
3. **Back fades in** over the same 180 ms, so the control still sliding away
   from its slot does not draw over the arrow.
4. **Reduced motion.** Under `prefers-reduced-motion` there is no animation:
   the jump (and its layout shift) remains.
5. **Compositing.** While it runs, each slid target is its own composited
   layer (`ActiveTransformAnimation`): the frame at its width plus the
   covered strip (1220×664 CSS pixels at 1280×720), the header controls a
   few small ones. No synthesized clip mask appears, because no ancestor of
   the frame clips with a radius ([content surface
   corner](#content-surface-corner)), and the layers go away when the slide
   ends: `perf:compositing` reads the same layer and mask counts on every
   route as before the slides (#1895).
6. **Not covered.** A slide does not change what the route renders. Going
   back from a portal to the dashboard used to lay the new dashboard out
   below the old page before the old page left, a shift a slide cannot
   hide. That was the route swap, fixed at its cause (see
   [Route swaps](#route-swaps)).

`WorkspaceShellComponent` binds only to `WorkspaceShellFacade`. The facade is
kept as a thin template-facing API and delegates ownership to component-scoped
services:

1. `WorkspaceShellRouteStateService` owns current route parsing, rail links,
   context-panel state, dashboard startup preference, and playlist source
   signals.
2. `WorkspaceShellSearchService` owns the route-aware header search capability
   and public search actions.
3. `WorkspaceShellSearchSyncService` owns the search query signals, debounced
   application, provider-store synchronization, and query-param sync.
   Query-only replacements preserve the current entry's validated
   `collectionViewState` (content tab and playlist scope), so Back/Forward
   retain the collection view. Router bookkeeping and one-shot detail
   handoffs are not copied into the replacement.
4. `WorkspaceShellHeaderService` owns playlist title/subtitle, account/info
   actions, and refresh action state. It has no clear action: clearing
   recently viewed or favorites belongs to the collection page.
5. `WorkspaceShellXtreamImportService` owns the loading screen
   (`aurora-loading-screen`) and the bar's ring of an Xtream import or
   refresh. Only an account's first import (`isFirstImport` in the Xtream
   store: none of its enabled catalogs ever finished) covers a page that waits
   for its content, once it outlasts `AURORA_LOADING_SCREEN_DELAY_MS` (450 ms),
   at once for an account added in this session. A session that has only read
   the saved catalog (`loading-cached`, `isImporting` still false) never
   covers the window, however long it takes: each page shows its own wait, and
   the rest of the app stays open.

    Any other work leaves the pages free (idea 111). `workRing` says it in the
    bar, 450 ms after it starts and until as long after its end, so that a
    refresh's preparation and the import that follows are one ring: with the
    import's percentage, its click opens the loading screen over any page
    (`openLoadingScreen()`); an update in place has no percentage and only
    turns. The day's update at launch stays silent. Such an import starts with
    the open page's type, looked up again at each turn
    (`with-content.feature.ts`), where a first import keeps the order its
    screen lists, each next list downloaded while the one before is written.
    A full refresh sends the import statuses back to `idle`
    before it imports again: `SourceActivityService.markCatalogEmptied()`
    remembers for the session that the account had a catalog.

    A phone held upright has its own sheet (`aurora-loading-screen-phone.scss`),
    loaded after the PC's. The screen offers to stop the import on the PC and
    in the phone app (`canCancelXtreamImport`), never in a browser.

When adding shell behavior, prefer placing it in the service that owns the
nearest existing state. Keep `WorkspaceShellFacade` as a stable re-export layer
for the template unless the template contract itself intentionally changes.

### Route swaps

The router's activation runs in one task, outside change detection:
deactivation destroys the old routed view, then activation creates the new
one and inserts its host element into `main.workspace-content` at once.
`WorkspaceShellRouteStateService.currentUrl` is set on `NavigationEnd`, which
the router emits synchronously after activation, so the shell's state does
not lag the outlet. The shell re-renders (the context panel leaves, the
content frame slides) in the next change detection. With event coalescing
that runs in the next `requestAnimationFrame`, before that frame paints.

The app does not provide `provideAnimations()`. Nothing uses
`@angular/animations` triggers (Material animates with CSS), and that
package's renderer queues every DOM removal until the end of the next change
detection, while insertions apply at once. Leaving a portal section for the
dashboard therefore inserted the dashboard below the still-present portal
page, and the old page left only in the coalesced tick. In between, Chromium
laid out the document with both pages, the dashboard at y=720 in a 720 px
window, and scored the swap as one layout shift: 0.337 at 1280 px, 0.394 at
900 px, 0.723 at 420 px (measured with a `layout-shift` observer in the
`electron-performance` build). With the default DOM renderer the old page is
removed in the same microtask, before the new one is inserted, and the swap
records no shift. `app.config.spec.ts` keeps the animations renderer out, and
`workspace-route-swap.e2e.ts` asserts that no mutation checkpoint holds both
pages and that neither the dashboard nor the content pane shifts.

Destroy hooks therefore run with the view's DOM already detached; the
[UI guidelines](./iptvnator-ui-guidelines.md) ("No animations module") say
how hooks record geometry and focus instead.

Do not add `provideAnimations()` or `provideAnimationsAsync()` back; animate
with CSS. A leave animation (`animate.leave` included) delays its element's
removal in the same way, so a routed page must not carry one.

## Header Back

The header's leading slot is the workspace's one page-level Back. Pages do not
render an arrow of their own: they register a `WorkspaceBackTarget`
(`@iptvnator/portal/shared/util`) with `WorkspaceBackNavigationService`
(`@iptvnator/portal/shared/data-access`), normally through
`registerWorkspaceBack()`, which registers for the calling component's
lifetime while its optional `available` predicate holds. The newest
registration wins, and each release removes only its own target. The button
(`data-test-id="workspace-header-back"`) never scrolls and has Electron
`no-drag` hit testing. A target supplies its
label (else the translated "Back"), whether Escape on the page runs it, and
`run()`.

| Page                                        | Registered by                                                                             | Back runs                                                                                                                                        | ≤640 px                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| Portal, collection and offline details      | `PortalDetailShellComponent` while `backAvailable()`                                      | the host's `backClicked`                                                                                                                         | replaces the drawer toggle |
| Xtream and Stalker Discover and actor pages | `DiscoverViewComponent`, `ActorViewComponent`                                             | the route's history Back; parent: the catalog section Discover lists (`vod` for movies, `series` for TV), the portal's default section for actor | (no drawer)                |
| In-portal search, Xtream and Stalker        | `SearchLayoutComponent` while `backAvailable()` and no inline detail replaces the results | history Back; parent: the portal's default section                                                                                               | (no drawer)                |

The settings register no target: they open on a summary whose pills lead to
every section, with no side panel (mock-up of 17 Nov 2026), so the history
fallback below applies. The settings context panel that registered one was
never shown once that mock-up landed, and is gone (C508 A).

Detail-page semantics (Escape, browse and watch) are in
[Portal Detail Navigation](./portal-detail-navigation.md#detail-scroll-and-focus).

**History fallback.** Without a registration, the header shows Back while the
previous history entry is an in-app one, and runs `Location.back()`. The
service reads that from the Navigation API: the previous entry must be
same-document (`NavigationHistoryEntry.sameDocument`), so the router pushed it
after this document loaded. Entries from before a reload or from another page
of the origin never count, and the fallback can neither leave nor reload the
app. `currententrychange` keeps it current through pushes, replacements,
traversals and guard-cancelled Back navigations that the router rewrites.
Without the Navigation API (older Safari and Firefox, jsdom) there is no
fallback; registered pages are unaffected. The fallback reads "Back" and
advertises no Escape, because no page handles one for it. Pages that set
`backAvailable=false`, such as M3U details, therefore show it too when they
were reached by navigation.

**Parent fallback.** "Parent" in the table above: a registered page whose
Back is history Back calls `WorkspaceBackNavigationService.back(resolveParent)`
instead of `Location.back()`. It runs `Location.back()` while the previous
entry is an in-app one, by the same Navigation API test as the history
fallback. Without the API (older Safari and Firefox) the router's history
depth decides (`trackRouterHistoryDepth`): the document's first navigation is
depth 0, a push adds one, a replacement keeps it and a traversal restores the
depth recorded for its entry. The lazy workspace shell creates the service
after the first navigation began, so the tracker adopts the router's current
or last navigation: a first one is depth 0, a later one leaves the depth
unknown. A traversal to an entry from before a reload
leaves the depth unknown and keeps `Location.back()`, which then has a
previous entry. Otherwise the page opened
the session (a deep link, a reload or a restored view), where
`Location.back()` does nothing in Electron and leaves the app in a browser.
The service then navigates to the page's parent with `replaceUrl`, so history
Back cannot return to the page just left; with nothing in-app before it, the
parent shows no history fallback. The resolver returns a URL or router commands, may be asynchronous, and
returns null when the page knows no parent, which keeps `Location.back()`.
Starting another navigation while the parent resolves discards that pending
Back action, so a delayed lookup cannot replace the newer page.
Portal pages build their parent with `workspacePortalCommands()`
(`@iptvnator/portal/shared/util`) from the route's `:id`; without a section,
the portal route's `redirectTo` picks the default section within the same
navigation, so the replacement still applies. Detail pages keep their own
return logic (`backClicked`).

When there is nowhere to go, the slot is empty rather than a disabled arrow.
Sessions often start on a page that never navigates (an M3U playlist or live
TV), where a disabled arrow would stay for the whole session. When Back first
appears or leaves, which happens only at the start of the history and together
with a route change, the controls after it slide by the slot's width instead
of jumping (see [Layout slides](#layout-slides)).
There is no Forward button: Stalker inline details are store state, not
history entries, so Forward would skip them.

**Platform gestures.** The mouse Back button, Alt+← (Cmd+[ in a browser on a
Mac) and, in Electron, the window's `app-command` `browser-backward` (mouse Back buttons
and the Browser Back key) run the same action as the header button, through
`WorkspaceBackGesturesService` (shell-provided). Each gesture has one of
three results (`WorkspaceBackGestureResult`):

- `back`: the header has a target and nothing sits above the page, so
  `WorkspaceBackNavigationService.goBack()` runs. "Above the page" is document
  fullscreen (a fullscreen player), an open phone context drawer, a showing
  CDK backdrop, or a visible `[role="dialog"]`, `[role="alertdialog"]` or
  `[role="menu"]` outside hidden, `inert` or `aria-hidden` subtrees.
- `blocked`: something sits above the page. Nothing navigates, and the
  gesture is still swallowed, because browser Back would navigate under the
  dialog (which then closes) or out of the fullscreen player.
- `none`: the header has no Back. The gesture stays the browser's: in the PWA
  it may leave the app, as browser Back does.

Unless the result is `none`, the browser's default is prevented (the mouse
press on `mouseup` and `auxclick`, listened to in the capture phase), so the
browser cannot take a second history step. In Electron the mouse Back button
is prevented even then: Electron's Chromium steps through history on an
unprevented press itself, also to entries from before a reload, which reloads
the app.

- **Chord.** `isWorkspaceBackShortcut()` matches it, on a Mac also by the
  `BracketLeft` key position for layouts that type `[` with Option.
  `WorkspaceKeyboardShortcutsService` handles it in a capture-phase document
  listener and stops a chord that runs Back there, so a focused carousel, tab
  list, guide or player does not also read it as a plain arrow; a blocked
  chord is prevented but still reaches the dialog or menu. It is ignored
  while typing (Alt and Option arrows edit text). A held chord runs Back
  once: its repeats follow its first press until a key is released, so after
  a press that ran Back they are swallowed even when the page it reached has
  no Back left, and the browser cannot step on them.
- **Electron.** `attachWindowBackGestures()`
  (`apps/electron-backend/src/app/services/window-back-gestures.ts`) forwards
  that window command over the main → renderer push channel
  `WINDOW:BACK_REQUESTED` with its source (`app-command`); the preload's
  `onWindowBackRequested` passes only that value on. The renderer subscribes
  only when `RuntimeCapabilitiesService.supportsWindowBackGestures` reports
  the subscription, so an older preload forwards nothing. `browser-forward`
  is not forwarded.
- **One press, two events.** In Electron a mouse Back press also reaches the
  window as `app-command`, with the release, and before or after the renderer
  sees the button. Whichever half comes first runs Back and the other is
  consumed. A command that arrives while the button is down belongs to that
  press however long it is held; otherwise a command and a press (or a press
  and a command) within `BACK_PRESS_TWIN_MS` (500 ms) of each other pair. Each
  press pairs once, so two quick presses still go back twice, and the chord
  never pairs.

Electron E2E `back-gestures.e2e.ts` drives each gesture (the mouse through
CDP's `back` button, the window command emitted on the `BrowserWindow`) and
checks that each goes back one history entry, a paired press goes back once
(also when held), Forward does nothing, and the gestures wait while typing
(the chord) or with a dialog open. Web E2E `workspace-header-back.e2e.ts`
checks that the mouse Back button and the chord step once in the browser.

**Phone width.** `phoneDrawerToggle` sets how Back shares the leading slot with
the context drawer toggle. `replace` (the default) takes the toggle's slot: a
detail page's drawer belongs to the list that Back returns to. `beside` keeps
both: the settings drawer holds the page's own sections. `yield` hides Back
while the toggle shows: the history fallback must not cost a category list its
only way into the drawer. The platform gestures above and browser Back still
work there.

**Left in place.** These controls stay inside their surface on purpose:

1. The downloads offline detail's error states keep their labelled "Back to
   Downloads" button (beside Retry when the redirect failed). It is the error
   state's recovery action, not page chrome; the header shows the same Back.
2. Back controls internal to a surface, which leave a panel rather than the
   page: the alternative-sources panel inside the VOD "…" menu.
3. The M3U player sidebar's Home button, which renders only outside the
   workspace shell.

## Context Panel Rules

The shell decides which secondary panel to show from the current route:

1. Xtream category sections (`live`, `vod`, `series`)
    1. `WorkspaceContextPanelComponent`
2. Stalker category sections (`itv`, `radio`, `vod`, `series`)
    1. `WorkspaceContextPanelComponent`

Every other page takes the whole width: the settings (C508 A), the downloads
(C527 A), « Comptes » and « Playlists M3U » (C577 B) lost their columns.

The context panel is part of the shell contract. New workspace-level routes
should explicitly decide whether they need one rather than adding local
sidebars inside feature pages.

Xtream and Stalker category panels preserve provider/server category order by
default. The panel header exposes a sort menu next to category search with
`Server sorting`, `A-Z`, and `Z-A`; when alphabetical sorting is active,
synthetic "all categories" entries stay pinned before sorted provider
categories. Search and sort render disabled while the categories load (beside
the disabled Manage categories button), so the header row has its final width
under the skeleton instead of growing by two buttons when the list arrives;
they are hidden only once a load ended with no categories.

On live sections the category panel can be folded away independently of the
channels list; the folded panel is reachable as a popover from the channels
header through the `LIVE_CATEGORIES_POPOVER` token the shell provides. The
three nested levels, their affordances and persistence are specified in
`iptvnator-ui-guidelines.md` ("Collapsible Live Sidebar").

A category click in a LIVE section (Xtream `live`, Stalker `itv` and `radio`)
changes only the selected category: the live layouts keep playback separate
from the browsed category, so the handler must not clear it — the channel the user
is watching keeps playing while the sidebar re-filters (Xtream: #936; Stalker:
`onStalkerCategoryClicked` returns before `clearSelectedItem()`). VOD and
series category clicks do drop the open detail (`setSelectedItem(null)` /
`clearSelectedItem()`) because they navigate to a list route.

Xtream `/live` and `/live/:categoryId` share one URL-matched route definition.
Changing or clearing a category from a deep link (including Recently Added)
keeps the live layout and embedded player mounted, rather than reopening the
channel. The matcher retains `categoryId` for existing consumers.
Shell category-route detection reads consumed URL segments and parameters,
not a literal route configuration path.

The channel header offers **Show playing channel** when browsing excludes the
active channel. It returns to that category and focuses the row without
restarting playback; channel up/down retains captured playback order. See the
[queue and reveal contract](./live-channel-return.md).

## Search And Navigation Rules

Search is shell-owned and route-aware:

1. On settings routes, searches the settings themselves (see
   [Settings search](#settings-search)).
2. Enabled on sources routes.
3. `/workspace/search`, the routed global-search view, left the app (R3,
   C215 a, 29 Nov 2026). Its old address leads to the open Xtream or Stalker
   account's search page, the `q` term kept, or to the dashboard when no such
   account is open (`resolveGlobalSearchAddress` in
   `apps/web/src/app/app.routes.ts`). `Ctrl/Cmd+F` in Electron focuses and
   selects the header search input of the page open; it no longer navigates.
4. Enabled for supported Xtream and Stalker content/search views.
5. Placeholder text and search handling vary by provider and section.
6. Input changes are debounced (`SEARCH_INPUT_DEBOUNCE_MS`) before
   route/store updates are applied — except where the app answers from what it
   already holds: Films, Séries and Direct of an Xtream account, and its
   Recherche on the PC (its database). Those follow each letter at once; only
   the URL waits for the typing to pause.
7. An account's search page (`/workspace/xtreams/:id/search`,
   `/workspace/stalker/:id/search`) uses the header input as its field
   (C218 a, lent through `CATALOG_LIST_SEARCH`) and writes the term to the
   `q` query parameter, so history/back-forward behavior matches the rest of
   the workspace. Enter with nothing typed shows « Avant même de taper »
   (`SearchBeforeTypingComponent`): the last searches, what was begun, what
   starts tonight on the favourite channels, and one door per family.
8. The URL is authoritative for the search box only when it carries search
   intent. `WorkspaceShellSearchSyncService` re-reads `q` on every
   `NavigationEnd`, but an **app-initiated** navigation that stays on the same
   page and carries the term already applied is always ignored — whether or
   not a debounce is still pending. Otherwise a page writing an unrelated
   query param (a downloads filter chip, a refresh bump) or the router echoing
   back our own trimmed `q` would reset the box to the applied term, eating
   everything typed since: the whole word while the first keystroke is still
   debouncing, or a just-typed trailing space once the debounce has fired
   ("Bein " would snap to "Bein" and typing on would yield "BeinSports").
   Applied terms are always stored trimmed (`applySearchQuery` and
   `setSearchState` both trim), so the echoed `q` compares directly; the box
   keeps exactly what the user typed. Pages are free to write their own query
   params while the user types; they must not assume the shell will re-apply
   the search afterwards.
9. Browser history overrides that guard. The exemption is keyed on
   `Navigation.trigger === 'imperative'`, so back/forward always re-applies
   what the history entry carries, even mid-typing.
10. Applying a term explicitly supersedes a queued one. `applySearchQuery()`
    cancels any pending debounce, so the Enter key committing a trimmed term
    cannot be overwritten a moment later by the untrimmed keystroke still
    waiting behind it.
11. Xtream and Stalker category scopes are cleared by clicking the selected
    sidebar category again (`clearCategoryScope`); the header shows no scope
    (C61 1 B, 18 Nov 2026). The click merges the current input into the
    destination URL, including text still waiting for the search debounce, and
    returns to all items in the current section. Scope-only navigation uses transient router `info` to keep
    raw whitespace, newer keystrokes and the pending debounce. URL writes wait
    for that navigation to settle so a debounce cannot supersede it. Debounce
    completion also reconciles `q` when the input returns to the already applied
    term; `q` stays trimmed and history remains authoritative. During live playback the
    all-channel sidebar stays available after clearing an empty search, without
    remounting the player.
    Clearing an empty input removes `q` while preserving other
    query parameters. Live playback remains selected; VOD and series details
    close when returning to the list.

Rail navigation is also shell-owned:

1. Workspace-global entries are static.
2. Provider entries come from `buildPortalRailLinks(...)`.
3. On dashboard, sources, settings, global favorites, and global recent, the
   shell falls back to the currently selected playlist so provider
   navigation remains available even outside a provider route.

There is no command palette and no Ctrl/Cmd+K: it left the app
(3R-PALETTE-CTRL-K-SUPPRIMER-F1, Hugo, 14 Dec 2026, C546), each of its
commands having its door in the app — the bar's tabs and ⚙ (dashboard,
sections, favorites, history, downloads, settings, sources), the « Add »
buttons (an account's poster, « Playlists M3U », the welcome screen), the
bar's « Sources » tab (account info) and its poster's « Prepare » and
« Edit » (refresh, details), the toolbar's « Refresh » of Movies, Series and
Live TV, a playlist's row on « M3U playlists », the header's guide button, the
collection page's « Clear », and the Settings page's own search field.
Header shortcut actions carry no palette metadata; collection pages register
no view command.

### Settings search

Settings rows are searchable from the header search on `/workspace/settings`.

1. The index is `SETTINGS_SEARCH_ENTRIES` in
   `libs/workspace/shell/util/src/lib/settings-search/`, published through the
   `@iptvnator/workspace/shell/util/settings-search` sub-entrypoint. Eager
   code imports the main shell util barrel, so the index stays out of it and
   ships only in lazy chunks (the initial-bytes ratchet enforces this).
2. Each entry names its section, title and description translation keys,
   untranslated synonyms (`keywords`), runtime `requires`, and an optional
   `fallbackId`. The French words people type are apart, one line per row
   (`settings-search-words-fr.ts`); the registry spec refuses a row without
   them. Section definitions (`SETTINGS_SECTION_DEFINITIONS`) are the
   single source for the settings navigation too.
3. Every titled `.setting-item` in the section templates carries
   `data-setting-id`. `settings-search-registry.spec.ts` fails when a row, id,
   title key or description key drifts from the index, so a new settings row
   must be added to the index in the same change.
4. `SettingsSearchService.search()` matches the translated title and
   description of the current language plus the keywords; every query token
   must match (AND), and a label prefix outranks a word start, which outranks
   an inner match. Small words ("le", "de", "the") are left out while another
   is typed, a plural also finds its singular, and a query that finds nothing
   is read again with one letter wrong forgiven (two from eight letters). Rows
   whose `requires` the runtime lacks are never returned.
5. Settings routes use `local-filter` search mode, so the term lives in `q`.
   While `q` is set, the settings page shows ranked results in place of the
   section page and the settings context panel shows per-section match
   counts, muting sections without matches. The search box is shown on
   settings even when no playlist exists.
6. Choosing a result or pressing `Enter` in the header search (best match)
   calls `SettingsRevealService.reveal()` (the shell reads that small service
   alone, through `@iptvnator/workspace/shell/util/settings-reveal`; the index
   gives it the best match once the settings page is loaded): it navigates
   to the section page without `q` (which clears the box) and the page
   scrolls to, focuses, and briefly highlights the row once the form is
   hydrated. A row hidden by the current form state falls back to its
   `fallbackId`, the control that makes it appear. A reveal must win over the
   typed term: `WorkspaceShellSearchSyncService` drops a keystroke still
   waiting for its debounce through `onReveal()`, and Enter does not apply
   the term first, because either `q` sync navigation would supersede the
   reveal navigation. Keyboard users keep a `:focus-visible` ring on the row
   after the highlight fades.
7. `Ctrl/Cmd+F` on settings is left to the settings page: the shell does not
   act on it there (`workspace-shell.component.ts`, defect #20).

The workspace's own keyboard shortcuts are shell-owned:

1. `WorkspaceKeyboardShortcutsService` is provided by `WorkspaceShellComponent`.
   It owns the workspace-scoped `document:keydown` listener for `F11` and
   `F5`, and a capture-phase one for the Back chord (see
   [Header Back](#header-back)).
2. `libs/portal/shared/util/src/lib/keyboard-shortcuts.ts` matches the chords;
   `player-keys.ts` beside it holds the players' keys, the same for everyone.
3. The app shows no list of its shortcuts and offers no choice of keys (Hugo,
   18 Dec 2026 at 23:19; `tools/testing/aurora-without-shortcuts-window.test.mjs`):
   `docs/keyboard-shortcuts.md` is the one list. Add a new custom shortcut
   there with its handler, never native browser or editor behavior such as
   `Tab`.

## Window Chrome And Custom Title Bar

Windows, the only system Aurora is built for (C571 A), draws the window's
title bar and its buttons itself (choice C50 A, 17 Nov 2026;
`services/native-title-bar.ts`): the window asks for no title bar option, and
the renderer draws no window button nor keeps room for any. The bars IPTVnator
made for macOS (the traffic lights over the rail) and for Linux (the drawn
buttons, `app-window-controls`), with their IPC channels, left the app on
19 Dec 2026.

Fullscreen (`WINDOW:TOGGLE_FULLSCREEN`, in
`libs/shared/interfaces/src/lib/ipc-commands.ts`; its handler in
`apps/electron-backend/src/app/events/window.events.ts`, resolved from the
sender WebContents) toggles OS-level fullscreen (`setFullScreen`) and reports
the requested state. Because the transition is asynchronous —
`isFullScreen()` reports the old value until it lands, and on Windows even
while the matching event fires — a toggle must never be decided against the
getter. Every native fullscreen request goes through the tracker in
`apps/electron-backend/src/app/services/native-fullscreen-transitions.ts`
(the F11 toggle AND the startup fallback below). It keeps its own per-window
fullscreen state, seeded from the getter once at window creation
(`trackNativeFullScreen` in `initMainWindow`, while no transition can be in
flight) and fed afterwards only by the `enter`/`leave-full-screen` events,
which also cover transitions the app did not request. A toggle is decided
against the pending target while a transition is in flight, else against that
tracked state: two quick presses are an enter-then-exit, not two enters, and
F11 during the startup animation leaves fullscreen instead of asking for it
again. The tracker observes and never issues a request on its own. The pending
record is the LATEST requested target: an event landing on it clears it, an
event landing on the other state (an earlier request of a burst landed first;
ours is still queued) leaves it in place so the next press still follows the
user's latest intent, and a record older than
`FULLSCREEN_TRANSITION_TIMEOUT_MS` (2 s) is ignored. Events cannot say which
request they belong to, so any automatic "repeat the target" on a mismatch is
indistinguishable from reversing the user's own action and is deliberately not
done: should a queued request ever be dropped, the record expires, the
event-fed state takes over and the next press corrects the window.

The renderer binds the toggle to **F11** in
`WorkspaceKeyboardShortcutsService` (deliberately not gated by
`isTypingInInput` — it must work from any focus, because it is the only exit
from a fullscreen launch, where the title bar is hidden) and skips the key
while `document.fullscreenElement` is set, since the player's own `F` / `Esc`
own HTML fullscreen and F11 must not yank OS fullscreen out from under it. The
native View menu keeps its fullscreen action, but does not register its F11
accelerator; the renderer owns that guarded key. Without a bridge (PWA) F11 is
left to the browser.

Startup window mode (`Settings.startupWindowMode`, issue #1455):

1. `normal` (default) / `maximized` / `fullscreen`, chosen in Settings →
   General ("Window on startup"). Electron only — the select renders only
   when `RuntimeCapabilitiesService.supportsStartupWindowMode` sees both
   `updateSettings` and `toggleFullScreenWindow` on the bridge, so the mode
   is never offered without its F11 exit.
2. Settings live in the renderer's IndexedDB, which the main process cannot
   read at window creation, so the `SETTINGS_UPDATE` handler mirrors the
   value into electron-conf (`STARTUP_WINDOW_MODE`, the same pattern as the
   frame-copy flag) and `initMainWindow` reads it synchronously. A change
   therefore applies on the next launch. Both sides normalize through
   `normalizeStartupWindowMode`, so junk never reaches the config file or
   the window options.
3. `fullscreen` is the `BrowserWindow` constructor option: the window is
   created hidden and enters fullscreen before its first paint. The first
   show repeats the request right after `show()` only while
   `isFullScreen()` is still false — never unconditionally, or a window that
   honoured the option would animate a second toggle. The
   saved normal bounds are restored when the top edge is inside a connected
   display's work area and the bounds overlap that area by at least 100 px in
   each dimension. Otherwise the window starts centered on the primary display.
   The close handler persists `getNormalBounds()`. `maximized` calls
   `maximize()` right before the
   first `show()`, never earlier: `maximize()` on a hidden window shows it,
   and a blank window would flash. That first show happens at
   `ready-to-show` or the main frame's `did-finish-load`, whichever comes
   first (`services/main-window-first-show.ts`): a hidden window does not
   always get the frame its first paint needs (IPTVnator measured it under
   X11), and `ready-to-show` alone left it off screen, the splash's
   animation frame waiting. At `did-finish-load` the inline
   splash is parsed, and the window's `backgroundColor` is the splash colour
   (`MAIN_WINDOW_BACKGROUND_COLOR`, keep it in sync with `#initial-splash`
   in `apps/web/src/index.html`), so showing before the first paint does
   not flash.
4. `Aurora.exe --fullscreen` (read via `app.commandLine.hasSwitch`, so it can
   sit anywhere in argv; the playlist-path extractor already skips every
   `-`-prefixed argument) forces `fullscreen` for that launch only and is
   never persisted. Resolution lives in
   `apps/electron-backend/src/app/services/startup-window-mode.ts`. The
   switch is consumed by the first window (`launchFullscreenSwitchConsumed`
   in `App`): one re-created later through the same `initMainWindow` must
   follow the stored setting only. A second-instance launch carrying the switch is
   ignored — the window already exists.
5. Deliberately not offered: kiosk mode (removes the exit path) and
   "remember last state" (bounds persistence stores normal bounds only; an
   explicit choice is clearer). Regression coverage: `app.spec.ts`
   ("startup window mode"), `settings.events.spec.ts`,
   `window.events.spec.ts`, and the startup-window-mode cases in
   `settings.e2e.ts`.

No app zoom (Hugo, 18 Dec 2026 at 23:19; `tools/testing/aurora-without-app-zoom.test.mjs`):
no chord, no bridge method, no kept level, and no `zoomIn`/`zoomOut`/`resetZoom`
role in the application menu, since each role brings its own keys. A
`ZOOM_LEVEL` an older version kept is never read. Without a bridge (PWA) the
browser keeps its own zoom. Regression coverage: `aurora-sans-zoom.e2e.ts`.

Reloading the renderer on an in-app route:

1. The packaged renderer is `dist/apps/web/index.html` over `file://` and
   Angular routes by path (no hash strategy), so once the user is on a
   section the document URL is `file:///…/web/workspace/sources` — a path
   with no file behind it. A reload of that URL fails with
   `ERR_FILE_NOT_FOUND` (-6) or is cancelled outright, depending on who
   starts it. Two user-reachable triggers: F5 (`handleReloadShortcut` in
   `WorkspaceKeyboardShortcutsService`)
   and the settings unsaved-changes guard, which calls
   `window.location.reload()` after the user confirms a reload intent on
   `/workspace/settings/<section>`. Dev mode (`http://localhost:4200`) never
   shows either — the dev server serves the index for every path.
2. Both legs live in `services/renderer-reload-fallback.ts` and end in the
   same `restoreRendererRoute`: load the packaged index with the routed
   URL's route — its path relative to the renderer root plus query and
   fragment (`resolveRoutedRendererUrl`) — in the `restoreRoute` query
   parameter.
    - A main-process reload (`webContents.reload()`, DevTools) fires no `will-navigate`, so it cannot be redirected up
      front: it fails, Chromium commits `chrome-error://chromewebdata/`
      and `app-root` stays empty until the app restarts.
      `attachRendererReloadFallback` recovers it after the fact from the
      main-frame `did-fail-load` with `ERR_FILE_NOT_FOUND`
      (`resolveReloadedRendererRoute`); other error codes, subframes and
      non-`file:` URLs are left alone. The recovery load is deferred to
      the error page's `dom-ready` and never issued from inside
      `did-fail-load`: a `loadFile` started while Chromium is still
      committing the error page yields a document that never receives
      animation frames — the splash stays, nothing paints, while
      `document.visibilityState` still says `visible` — and the same load
      after `dom-ready` paints normally (Electron emits `did-fail-load`
      before that `dom-ready`). A cross-document navigation starting in
      between withdraws the pending recovery, so a stale `dom-ready` can
      never re-load the index over a newer navigation.
    - A renderer-initiated reload (`location.reload()`, the settings
      guard) does fire `will-navigate`, where the routed URL is not the
      trusted index and `handleRendererNavigation` would cancel it —
      silently, so the confirmed reload simply never happened. The handler
      now recognizes a routed renderer URL and sends it straight to the
      index with its route, with no failed load in between; every other
      untrusted navigation is still blocked (external URLs still open in
      the browser).
      A failed `index.html` itself is never re-requested (it would loop):
      `resolveRoutedRendererUrl` rejects the index, and the recovery load
      carries `index.html` as its path, so a second failure cannot recurse.
3. The renderer consumes the parameter before Angular bootstraps:
   `apps/web/src/main.ts` calls `resolveRestoredRendererRoute`
   (`libs/shared/interfaces/src/lib/renderer-reload-route.util.ts`, which
   also owns the parameter name) and installs the result with
   `history.replaceState`, so the router's initial navigation lands on the
   route the user was on. The route is resolved against `document.baseURI`
   (the packaged `<base href="./">`, i.e. the renderer directory — the same
   prefix Angular strips from `location.pathname`), and anything that would
   leave that directory (an absolute URL, another scheme, a `..` escape)
   is dropped with only the parameter removed, so the app boots at its
   default route instead of following an arbitrary target.
   The lazy collection's `setupCollectionViewStateSync` saves tab/scope on
   `pagehide` in a single session-storage handoff containing the exact current
   URL and validated `collectionViewState` fields. Its listener is removed
   when the collection unmounts. Only an actual restore request loads
   `prepareRendererReload` (`apps/web/src/renderer-reload.ts`), awaited before
   Angular bootstraps; ordinary startup never loads collection recovery or
   its portal dependencies. Bootstrap consumes the handoff once, only
   for a matching recovered `file://` URL, and validates the fields again.
   It never restores Router bookkeeping, inline detail or playback/handoff
   commands. Unavailable storage still permits URL recovery; a missing source
   follows the collection's existing all-playlists/empty-state fallback.
   Browser/PWA routing is unchanged. This is reload recovery, not startup
   preference or general collection persistence.
4. The main-process close guard treats the recovery like any full navigation
   (`did-navigate` disarms it).
5. Regression coverage: `renderer-reload.e2e.ts` reloads from the main
   process (`webContents.reload()`, the menu role) on Sources and from the
   renderer (`window.location.reload()`, the settings guard) on a settings
   section and asserts a NEW document is rendered on the same route with
   the parameter gone (`renderer-reload.support.ts` marks the old document,
   since the URL alone is identical before and after). Unit coverage:
   `renderer-reload-fallback.spec.ts`, `renderer-reload-route.util.spec.ts`,
   `app.spec.ts` ("renderer reload recovery"), `renderer-reload.spec.ts`.
   `navigation-context.e2e.ts` additionally checks Favorites/Recent tab and
   scope through both reload paths, a new document, subsequent Back/Forward,
   an offline source and a removed source.

Toolchain notes for the Electron 43 baseline:

1. `better-sqlite3` remains pinned exactly so native dependency updates happen
   deliberately with database-worker, packaging, and Electron E2E validation.
   Version 13 uses Node-API and ships its supported platform binaries in the
   package. It must not be listed in pnpm's `onlyBuiltDependencies`: forcing an
   implicit `node-gyp rebuild` bypasses those binaries and makes installation
   depend on the host compiler toolchain. The old `node-abi` override belonged
   to v12's removed `prebuild-install` path and is no longer required.
2. Local development supports **Node 22.23.4–22.x or 24.22.1–24.x**, declared in
   `engines` as `^22.23.4 || ^24.22.1`. Use `.nvmrc` (currently 24.22.1) for
   development and CI. These floors include the October 2026 Node security
   fixes. Angular 22 supports both LTS lines and requires
   TypeScript `>=6.0 <6.1`. `electron-builder` 26.15.7 also pulls `@electron/rebuild` 4,
   which requires Node 22.12 or newer, and the root `postinstall` runs
   `install-app-deps` on every `pnpm install`.
3. Update Electron, the native database, packaging, the EPG parser and the
   version-locked Shaka/mpegts one at a time, never in a grouped update, so
   their dedicated package, worker, playback, and diagnostic-contract
   validation cannot be hidden by an unrelated change.
4. Electron 42 and newer download their development binary on the first
   Electron command instead of during package `postinstall`, so `electron`
   must not remain in pnpm's `onlyBuiltDependencies` allowlist. The first local
   `pnpm run serve:backend` can include a one-time download; use `pnpm exec
electron --version` to prewarm it before an offline run.

## Unsaved settings and app updates

Aurora ships no updater (Hugo, 16 Nov 2026), and IPTVnator's install-and-restart
path left as dead code (C531 A, 3R-CODE-MORT-MAJ-DEBRANCHEES-F1): its install
service, its notification card, its About action and the updater's stand-down
of `SettingsUnloadGuardService`. The guard now answers only the exits the
router never sees — closing the window, quitting the app and reloading the
page — with the same Save/Discard/Stay decision, and nothing can suspend it
(`settings-unload-guard.service.spec.ts`).

## Maintenance Guidance

Use this document as the source of truth when changing workspace shell behavior.

1. New top-level user destinations should default to child routes under
   `/workspace`.
2. Shared provider navigation logic belongs in portal-shared util/UI libraries,
   not duplicated inside the shell.
3. If a provider route changes how playlist/session bootstrap works, update the
   route-session provider and shell-facing route contract together.
4. When adding a non-native keyboard shortcut, add it to
   `docs/keyboard-shortcuts.md` and to the closest behavior test.
5. Historical migration notes, cleanup lists, and one-off refactor steps should
   stay out of this file; track them in issues or PR notes instead.
