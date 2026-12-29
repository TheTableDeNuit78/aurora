import { InjectionToken, Signal } from '@angular/core';
import type { EpgProgram } from '@iptvnator/shared/interfaces';

/**
 * One row of the guide. `id` is the host's ROW id, unique within the current
 * scope (M3U: `<index>:<Channel.id>`, since playlist ids can repeat); it is
 * only ever handed back to the same host (`activate`, search hits).
 */
export interface EpgGuideChannel {
    id: string;
    /** 1-based position inside the current scope; shown in the channel cell. */
    number: number;
    name: string;
    logoUrl: string | null;
    /**
     * Programme lookup key (M3U: tvg-id, else tvg-name, else name). `null`
     * means the host already knows there is no EPG binding, so the guide
     * renders "no programme information" without asking.
     */
    epgKey: string | null;
}

export type EpgGuideScopeKind = 'all' | 'group' | 'favorites';

export interface EpgGuideScope {
    id: string;
    label: string;
    kind: EpgGuideScopeKind;
}

/** A request window. Instants are provider-clock ms (display offset removed). */
export interface EpgGuideWindow {
    readonly channels: readonly EpgGuideChannel[];
    readonly fromMs: number;
    readonly toMs: number;
    readonly signal?: AbortSignal;
}

export interface EpgGuideCatchUp {
    canWatch(channel: EpgGuideChannel, program: EpgProgram): boolean;
    watch(
        channel: EpgGuideChannel,
        program: EpgProgram,
        displayed: readonly EpgGuideChannel[]
    ): void;
    /**
     * Idea 17 (CHOISIES.md:82): whether a programme on air can be played
     * again from its start — begun, not over, its start still in the
     * channel's archive. Absent, or without `startOver`: never offered.
     */
    canStartOver?(channel: EpgGuideChannel, program: EpgProgram): boolean;
    /** Play a programme on air from its start, as `watch` plays a past one. */
    startOver?(
        channel: EpgGuideChannel,
        program: EpgProgram,
        displayed: readonly EpgGuideChannel[]
    ): void;
    /**
     * The button goes down on one of the two: the click is told once it is
     * released, and what it plays can be asked for before.
     */
    ahead?(
        event: PointerEvent,
        channel: EpgGuideChannel,
        program: EpgProgram
    ): void;
}

/**
 * One programme search result. `channelId` is the matching row's
 * `EpgGuideChannel.id` when the host can resolve it (e.g. an exact `epgKey`
 * match) — `null` when the host cannot say which row the hit belongs to, in
 * which case the guide can show the hit but not jump to or highlight a row.
 */
export interface EpgGuideSearchHit {
    channelId: string | null;
    /** Match only the copy that supplied this result when row ids repeat across scopes. */
    channelEpgKey?: string;
    /** Display name for the hit's channel: the playlist row's when resolved, else the guide source's own (e.g. the XMLTV display name). */
    channelName?: string | null;
    program: EpgProgram;
}

export interface EpgGuideSearchUpdate {
    readonly matches: readonly EpgGuideSearchHit[];
    readonly checked: number;
    readonly total: number;
}

/**
 * Everything the guide needs from its host. The host owns scope state,
 * playback and the player; the guide owns rendering, caching and keyboard
 * navigation. Portal hosts implement the same contract with their own EPG
 * feeds (sub-project 2).
 */
export interface EpgGuideSource {
    /** Scope-resolved channels in playlist order (movies excluded by host). */
    readonly channels: Signal<EpgGuideChannel[]>;
    /** Use the position in the displayed playback queue as the channel number. */
    readonly numberByDisplayedOrder?: boolean;
    readonly scopes: Signal<EpgGuideScope[]>;
    readonly scopeId: Signal<string>;
    setScope(id: string): void;
    /** Programmes overlapping the window, keyed by `EpgGuideChannel.id`. */
    loadPrograms(range: EpgGuideWindow): Promise<Map<string, EpgProgram[]>>;
    /**
     * The order the rows asked for and not read yet are wanted in, the list
     * having moved since. A source that reads one channel at a time follows
     * it: it asks for no other, and leaves none out.
     */
    orderPrograms?(channelIds: readonly string[]): void;
    /**
     * What the host already read of a row, there without waiting: drawn with
     * the row itself, and read again behind once `programsExpireAt` is past.
     */
    knownPrograms?(
        channelId: string,
        window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
    ): readonly EpgProgram[] | undefined;
    /**
     * Reads in one go, no provider asked, what the host has of these rows:
     * `knownPrograms` gives it from then on.
     */
    readKnownPrograms?(
        channels: readonly EpgGuideChannel[],
        window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
    ): Promise<void>;
    /** An already fetched schedule for the active row when its own read failed. */
    recoveredPrograms?(
        window: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
    ): readonly EpgProgram[] | null;
    /** Per-stream cache expiry for a successfully loaded row. */
    programsExpireAt?(channelId: string): number;
    /** Per-stream sources publish each row as it arrives. */
    readonly programBatchSize?: number;
    /** Ids with programmes or unknown coverage. A reported null means the check failed. */
    loadCoverage(
        range: EpgGuideWindow,
        reportPrograms?: (
            channelId: string,
            programs: EpgProgram[] | null
        ) => void
    ): Promise<Set<string>>;
    /** Checking every channel requires provider requests, so wait for the filter. */
    readonly deferredCoverage?: boolean;
    /** Source changes that don't change the channel catalogue. */
    readonly revision?: Signal<unknown>;
    /**
     * Moves each time the host set `channels` and `activeChannelId` for a
     * closed guide to wait with: it draws them then, while nobody waits.
     */
    readonly held?: Signal<unknown>;
    /** Whether a copy is still available anywhere in the catalogue. */
    isChannelVisible?(epgKey: string): boolean;
    readonly activeChannelId: Signal<string | null>;
    /**
     * False while the host plays something other than the active channel's
     * live stream (catch-up/archive). The guide then lets the active row be
     * activated again, which is how the host returns to live.
     */
    readonly livePlayback?: Signal<boolean>;
    /** Allow the active row to be selected again, including from Watch Live. */
    canRetuneActive?(watchLive?: boolean): boolean;
    /** Keep a committed row open until the host confirms playback. */
    readonly closeOnPlaybackConfirmation?: boolean;
    /** Switch playback; the guide stays open. */
    activate(
        channelId: string,
        epgKey?: string | null,
        displayed?: readonly EpgGuideChannel[],
        onConfirmed?: () => void
    ): void;
    /** Results identify catalogue entries independently of the selected scope. */
    readonly searchAcrossScopes?: boolean;
    /**
     * Optional programme search; the toolbar hides its field when absent.
     * Asked at each letter: `typed` resolves once the typing pauses, and is
     * waited for before anything long or asked of a provider.
     */
    searchPrograms?(
        query: string,
        signal?: AbortSignal,
        report?: (update: EpgGuideSearchUpdate) => void,
        typed?: Promise<void>
    ): Promise<EpgGuideSearchHit[]>;
    readonly catchUp?: EpgGuideCatchUp;
}

export const EPG_GUIDE_SOURCE = new InjectionToken<EpgGuideSource>(
    'EPG_GUIDE_SOURCE'
);
