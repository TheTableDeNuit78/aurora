import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import {
    clearPlayOnArrival,
    createInlinePlaybackPositionWriter,
    PORTAL_PLAYBACK_POSITIONS,
    portalStartSeconds,
    readPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import {
    type DownloadItem,
    DownloadsService,
    SettingsStore,
} from '@iptvnator/services';
import type {
    PlayerContentInfo,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    getSeriesPlaybackNavigation,
    type SeriesEpisodeMetadata,
    formatSeriesEpisodeLabel,
} from '@iptvnator/ui/playback';
import { DownloadLibraryNavigationService } from '../download-library-navigation.service';
import type { OfflineDetailItem } from './download-offline-detail.presentation';
import type {
    DownloadOfflineEpisode,
    DownloadOfflineSeason,
} from './download-offline-detail.viewmodel';

interface OfflinePlaybackInputs {
    readonly title: () => string;
    readonly posterUrl: () => string | undefined;
    readonly seasons: () => readonly DownloadOfflineSeason[];
}

/**
 * Idea 130: a downloaded film or episode in the app's own player, on its
 * offline sheet: it goes on where it was left, online or not, and is marked
 * watched by the same rows. Nothing is asked of the provider.
 */
@Injectable()
export class DownloadOfflinePlaybackService {
    private readonly downloads = inject(DownloadsService);
    private readonly settings = inject(SettingsStore);
    private readonly catalogue = inject(DownloadLibraryNavigationService);
    private readonly positions = inject(PORTAL_PLAYBACK_POSITIONS, {
        optional: true,
    });
    private inputs: OfflinePlaybackInputs | null = null;
    /** Only the newest click plays, once its file and its position are read. */
    private starts = 0;

    readonly playback = signal<ResolvedPortalPlayback | null>(null);
    private readonly playing = signal<OfflineDetailItem | null>(null);
    /** From the click alone: another key mid-film would lose the choices. */
    readonly sessionKey = computed(() => {
        const item = this.playing();
        return item ? sessionKeyOf(item) : '';
    });
    private readonly writer = createInlinePlaybackPositionWriter({
        playback: this.playback,
        save: (playlistId, position) =>
            void this.positions?.savePlaybackPosition(playlistId, position),
    });

    /** The episode playing and those around it, as the sheet lists them. */
    private readonly around = computed(() => {
        const id = this.playing()?.id;
        const season = this.inputs
            ?.seasons()
            .find(({ episodes }) =>
                episodes.some(({ item }) => item.id === id)
            );
        const index =
            season?.episodes.findIndex(({ item }) => item.id === id) ?? -1;
        if (!season || index < 0) return null;
        const episode = season.episodes[index];
        return {
            seasonKey: String(season.seasonNumber),
            seasonNumber: season.seasonNumber ?? 0,
            episodeNumber: episode.episodeNumber ?? 0,
            episode,
            previous: follows(season.episodes[index - 1], episode),
            next: follows(episode, season.episodes[index + 1], true),
        };
    });
    readonly navigation = computed(() =>
        getSeriesPlaybackNavigation(
            this.around(),
            this.settings.seriesAutoplay?.() !== false
        )
    );
    readonly episodeMetadata = computed((): SeriesEpisodeMetadata | null => {
        const around = this.around();
        const item = this.playing();
        if (!around || !item) return null;
        const { episodeNumber, seasonNumber } = around;
        return {
            episodeNumber,
            label: formatSeriesEpisodeLabel(seasonNumber, episodeNumber),
            seasonNumber,
            title: around.episode.episodeMetadata?.title ?? item.title,
        };
    });

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            this.starts += 1;
            this.writer.flush();
            this.writer.reset();
        });
    }

    bind(inputs: OfflinePlaybackInputs): void {
        this.inputs = inputs;
    }

    async play(
        item: OfflineDetailItem
    ): Promise<{ success: boolean; error?: string }> {
        const start = ++this.starts;
        const contentInfo = contentInfoOf(item);
        // Read while the file opens: the film never waits for it alone.
        const sheet = contentInfo && this.sheetUrlOf(item);
        const opened = await this.downloads.openDownloadHere(
            item.filePath ?? ''
        );
        if (!opened.url) return { error: opened.error, success: false };
        const saved =
            contentInfo &&
            (await this.positions
                ?.getPlaybackPosition(
                    item.playlistId,
                    item.xtreamId,
                    contentInfo.contentType
                )
                .catch(() => null));
        const sheetUrl = await sheet;
        if (start !== this.starts) return { success: true };
        // The one being replaced keeps where it was left.
        this.writer.flush();
        this.writer.reset();
        this.playing.set(item);
        this.playback.set({
            localFile: item.filePath,
            sheetUrl,
            streamUrl: opened.url,
            title: this.inputs?.title() || item.title,
            thumbnail: this.inputs?.posterUrl() ?? null,
            startTime: portalStartSeconds(saved),
            ...(contentInfo ? { contentInfo } : {}),
            ...(saved?.durationSeconds
                ? { knownDurationSeconds: saved.durationSeconds }
                : {}),
        });
        return { success: true };
    }

    /**
     * Idea 174: its sheet in the catalogue, where the phone that takes the
     * film goes on; this page is the PC's alone. A Stalker sheet needs more
     * than its address: null, its film stays here.
     */
    private async sheetUrlOf(item: OfflineDetailItem): Promise<string | null> {
        const target = await this.catalogue
            .resolveProviderTarget(item as DownloadItem)
            .catch(() => null);
        return target?.link[1] === 'xtreams' ? target.link.join('/') : null;
    }

    /** A function of its own: the player's `hearTime` is handed it. */
    readonly timeUpdate = (event: {
        currentTime: number;
        duration: number;
    }): void => {
        this.writer.handleTimeUpdate(event);
    };

    /** What plays next by itself, when the setting allows it. */
    ended(): OfflineDetailItem | null {
        this.writer.flush();
        const next = this.around()?.next;
        return next && this.navigation()?.autoplayEnabled ? next.item : null;
    }

    neighbour(side: 'next' | 'previous'): OfflineDetailItem | null {
        return this.around()?.[side]?.item ?? null;
    }

    close(): void {
        this.starts += 1;
        this.writer.flush();
        this.playback.set(null);
        this.playing.set(null);
        this.writer.reset();
    }
}

/**
 * The episode right after the other, by its number: an episode that is not on
 * the disk is never skipped without a word.
 */
function follows(
    before: DownloadOfflineEpisode | undefined,
    after: DownloadOfflineEpisode | undefined,
    wantsAfter = false
): DownloadOfflineEpisode | null {
    if (!before || !after) return null;
    const next =
        before.episodeNumber !== null &&
        after.episodeNumber === before.episodeNumber + 1;
    if (!next) return null;
    return wantsAfter ? after : before;
}

/**
 * The player keeps what he chose (the sound, the subtitles, the speed, the
 * format) under it: the key of the title's sheet on its account, so a choice
 * made on either serves both, and the next episode. The file's address would
 * lose it: each file has its own, another at each launch. A replay has the
 * number of its channel, which a film of the account may have too.
 */
function sessionKeyOf(item: OfflineDetailItem): string {
    const own = { contentId: item.xtreamId, sourceId: item.playlistId };
    return createPlaybackSessionKey(
        item.contentType === 'episode'
            ? {
                  ...own,
                  kind: 'episode',
                  episodeNumber: item.episodeNumber,
                  seasonNumber: item.seasonNumber,
                  seriesId: item.seriesXtreamId,
              }
            : {
                  ...own,
                  kind: 'vod',
                  contentId: item.catchup
                      ? `${item.xtreamId}@${item.catchup.startTimestamp}`
                      : item.xtreamId,
              }
    );
}

/** A replay keeps no position: none is written for it online either. */
function contentInfoOf(item: OfflineDetailItem): PlayerContentInfo | null {
    const { contentType, playlistId, xtreamId } = item;
    if (contentType === 'vod') {
        return { contentType, contentXtreamId: xtreamId, playlistId };
    }
    if (contentType !== 'episode' || item.seriesXtreamId == null) return null;
    return {
        contentType,
        contentXtreamId: xtreamId,
        episodeNumber: item.episodeNumber,
        playlistId,
        seasonNumber: item.seasonNumber,
        seriesXtreamId: item.seriesXtreamId,
    };
}

/**
 * « Lire » pressed on the Downloads page or on Home, which have no player: the
 * sheet they open plays by itself, once, when its row is there.
 */
export function playOfflineOnArrival<T>(
    ready: () => T | null | undefined,
    play: (item: T) => void
): void {
    let asked = readPlayOnArrival(
        inject(Router).currentNavigation?.()?.extras.state ?? history.state
    );
    effect(() => {
        const item = ready();
        if (!asked || !item) return;
        asked = false;
        clearPlayOnArrival();
        untracked(() => play(item));
    });
}
