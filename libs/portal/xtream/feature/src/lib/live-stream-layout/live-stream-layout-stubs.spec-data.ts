import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
} from '@angular/core';
import {
    EpgItem,
    EpgProgram,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    EpgProgramActivationEvent,
    EpgProgramPress,
    EpgTimelineSummary,
} from '@iptvnator/ui/epg';
import type { PlaybackDiagnosticCode } from '@iptvnator/playback/util';

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-portal-channels-list',
    standalone: true,
    template: '<div data-test-id="portal-channels-list-stub"></div>',
})
export class StubPortalChannelsListComponent {
    readonly sortMode = input<'server' | 'name-asc' | 'name-desc'>('server');
    readonly channelsOverride = input<unknown[] | null>(null);
    readonly searchTermInput = input('');
    readonly fullscreenPanelCopy = input(false);
    readonly revealRequest = input<unknown>(null);
    /** The channel whose start waits (3R-CASE-ROND-SONDE). */
    readonly startingIds = input<ReadonlySet<string> | null>(null);
    readonly filteredChannels = signal<unknown[]>([]);
    readonly playClicked = output<unknown>();
    readonly playbackRequested = output<unknown>();
    /** Another version, from a row's menu (idea 44). */
    readonly versionChosen = output<unknown>();
}

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-grid-list',
    standalone: true,
    template: '<div data-test-id="grid-list-stub"></div>',
})
export class StubGridListComponent {
    /** How many times it was told to open at its top, its page back. */
    openedAtTop = 0;
    openAtTop(): void {
        this.openedAtTop += 1;
    }
    readonly items = input<unknown[]>([]);
    readonly isLoading = input(false);
    readonly isAppending = input(false);
    readonly appendError = input(false);
    readonly searchTerm = input('');
    readonly variant = input<'poster' | 'logo'>('poster');
    readonly type = input<string>();
    /** The old live tiles (T12 D1). */
    readonly auroraTiles = input(false);
    /** One row per channel, the old list view (direct.md § 6 point 5). */
    readonly listRows = input(false);
    /** What the window holds first, then the rest (5-DIRECT-F5). */
    readonly firstScreenFirst = input(false);
    readonly filling = signal(false);
    readonly countryScope = input<readonly object[] | null>(null);
    readonly countryLanguage = input('en');
    /** The tiles' stars (C68 A). */
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    readonly favoriteToggled = output<unknown>();
    /** The channel whose start waits on « Compte plein » (3R-SONDE-ATTENTE-VISIBLE). */
    readonly startingIds = input<ReadonlySet<string> | null>(null);
    /** The programme on air under each tile on screen (C88 A). */
    readonly tilePrograms = input<ReadonlyMap<string, unknown> | null>(null);
    /** Told of the tiles a scroll is passing over. */
    readonly tilesPassing = input<
        ((tiles: readonly Record<string, unknown>[]) => void) | null
    >(null);
    /** Told of the tile about to be opened. */
    readonly tileAboutToOpen = input<
        ((tile: Record<string, unknown>) => void) | null
    >(null);
    /** What a channel really sent when it was watched here (idea 50). */
    readonly seenQuality = input<((id: number) => string | null) | null>(null);
    /** Direct's category names, for the 4K badge (Hugo, 27 Nov 2026). */
    readonly categoryNames = input<ReadonlyMap<string, string> | null>(null);
    /** The version a tile shows, and its menu asked for (idea 44). */
    readonly channelVersion = input<((item: object) => string | null) | null>(
        null
    );
    readonly versionMenuRequested = output<unknown>();
    /** A tile's right click (C704 A). */
    readonly cardMenuRequested = output<unknown>();
    readonly visibleItemsChange = output<Record<string, unknown>[]>();
    readonly itemClicked = output<unknown>();
    readonly retryLoadMore = output<void>();
}

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-web-player-view',
    standalone: true,
    template: '',
})
export class StubWebPlayerViewComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly streamUrl = input('');
    readonly title = input('');
    readonly playback = input<unknown>(null);
    readonly timelineSegments = input<unknown>(null);
    // A tripwire: the real view lost this output (3R-LECTEURS-HTML5-SEUL-F5,
    // U1, with its PlaybackFallbackRequest type) — emitting it must start
    // nothing.
    readonly playbackStarted = output<ResolvedPortalPlayback>();
    readonly playbackFailed = output<PlaybackDiagnosticCode>();
    readonly playbackReconnecting = output<void>();
    readonly accountInUse = input(false);
    readonly anotherVersion = input<(() => boolean) | null>(null);
    readonly hasStartedPlayback = signal(false);
    readonly retryFailedPlayback = jest.fn(() => false);
    readonly pausedByAurora = jest.fn(() => false);
    readonly accountFull = jest.fn(() => false);
}

// Matches both live-panel selectors so the host's timeline ↔ list swap can be
// asserted by tag name; both branches share the identical contract.
@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-epg-timeline, app-epg-list-view',
    standalone: true,
    template: `
        <div class="live-epg-panel-label">{{ summaryLabelKey() }}</div>
        <div class="live-epg-panel-summary">{{ summary()?.title }}</div>
    `,
})
export class StubEpgTimelineComponent {
    readonly programs = input<EpgProgram[]>([]);
    readonly channelName = input('');
    readonly channelLogo = input('');
    readonly sourceLabel = input('');
    readonly archivePlaybackAvailable = input(false);
    readonly archiveDownloadAvailable = input(false);
    readonly archiveContextKey = input<string | null>(null);
    readonly archiveDays = input(0);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly isLivePlayback = input(true);
    readonly loading = input(false);
    readonly selectedDate = input<string | null>(null);
    readonly collapsed = input(false);
    readonly summary = input<EpgTimelineSummary | null>(null);
    readonly summaryLabelKey = input('');
    readonly offsetMinutes = input(0);
    /** The ribbon's alone: the list has none. */
    readonly programPressed = output<EpgProgramPress>();
    readonly programActivated = output<EpgProgramActivationEvent>();
    readonly guideAvailable = input(false);
    readonly openGuide = output<void>();
    readonly returnToLive = output<void>();
    readonly selectedDateChange = output<string>();
    readonly collapsedChange = output<boolean>();
}

export const sampleChannel = {
    xtream_id: 101,
    name: 'Channel 101',
    stream_icon: 'channel-101.png',
    tv_archive: 1,
    tv_archive_duration: 3,
};

/**
 * Another channel than `base`: another stream, and its own name. Under
 * `base`'s name it would be `base`'s twin, which Direct and its guide show
 * once, and which takes over a stopped stream (idea 3).
 */
export function otherChannel<T extends object>(
    base: T,
    xtream_id: number
): T & { xtream_id: number; name: string } {
    return { ...base, xtream_id, name: `Channel ${xtream_id}` };
}
export const playlist = {
    id: 'playlist-1',
    serverUrl: 'http://demo.example',
    username: 'demo',
    password: 'secret',
};

export const HOUR = 3600;
const T0 = Date.parse('2026-04-04T10:00:00.000Z') / 1000;

export function epgItem(
    title: string,
    fromHour: number,
    toHour: number
): EpgItem {
    const start = new Date((T0 + fromHour * HOUR) * 1000).toISOString();
    const stop = new Date((T0 + toHour * HOUR) * 1000).toISOString();
    return {
        id: title,
        epg_id: `epg-${title}`,
        title,
        description: '',
        lang: 'en',
        start,
        stop,
        end: stop,
        channel_id: 'channel-101',
        start_timestamp: String(T0 + fromHour * HOUR),
        stop_timestamp: String(T0 + toHour * HOUR),
    };
}
