import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import {
    createInlinePlaybackPositionWriter,
    pcLibraryNeighbour,
    pcLibraryPosition,
    type PcLibraryTitle,
    portalStartSeconds,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { PcLibraryService } from '@iptvnator/services/pc-library';
import {
    type PcLibraryFile,
    pcLibraryLocalFile,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    formatSeriesEpisodeLabel,
    getSeriesPlaybackNavigation,
    type SeriesEpisodeMetadata,
} from '@iptvnator/ui/playback';

interface PcLibraryPlaybackInputs {
    /** The film or the series of the sheet, as the disk has it now. */
    readonly title: () => PcLibraryTitle | null;
    /** What the player writes above the picture. */
    readonly heading: () => string;
    readonly posterUrl: () => string | undefined;
    readonly episodeTitle: (episode: PcLibraryFile) => string | undefined;
}

/**
 * A film or an episode of « Mes fichiers » in the app's own player, on its
 * sheet: it goes on where it was left. It belongs to no account, so its place
 * is the library's, never one of the playback positions.
 */
@Injectable()
export class PcLibraryPlaybackService {
    private readonly library = inject(PcLibraryService);
    private readonly settings = inject(SettingsStore);
    private inputs: PcLibraryPlaybackInputs | null = null;
    /** Only the newest click plays, once its file is open. */
    private starts = 0;

    readonly playback = signal<ResolvedPortalPlayback | null>(null);
    readonly playing = signal<PcLibraryFile | null>(null);
    /**
     * The player keeps what he chose (the sound, the subtitles) under it: the
     * file's address, another at each launch, would lose it. Set by the click
     * alone: another key mid-film would start the player again.
     */
    readonly sessionKey = signal('');
    /** The writer wants an account's title; the player must not see one. */
    private readonly kept = computed((): ResolvedPortalPlayback | null => {
        const playback = this.playback();
        const file = this.playing();
        return playback && file
            ? {
                  ...playback,
                  contentInfo: {
                      contentType: 'vod',
                      contentXtreamId: 0,
                      playlistId: file.id,
                  },
              }
            : null;
    });
    private readonly writer = createInlinePlaybackPositionWriter({
        playback: this.kept,
        save: (id, { durationSeconds, positionSeconds }) =>
            void this.library.savePlace(id, {
                // A film whose length is not known yet: the PC keeps no NaN.
                durationSeconds: Number.isFinite(durationSeconds)
                    ? Number(durationSeconds)
                    : 0,
                positionSeconds,
            }),
    });

    /** The episode playing and those around it, by their numbers. */
    private readonly around = computed(() => {
        const episode = this.playing();
        const title = this.inputs?.title();
        if (episode?.kind !== 'episode' || title?.kind !== 'series') {
            return null;
        }
        const seasonNumber = episode.season ?? 0;
        return {
            episode,
            episodeNumber: episode.episode ?? 0,
            next: readHere(pcLibraryNeighbour(title, episode, 'next')),
            previous: readHere(pcLibraryNeighbour(title, episode, 'previous')),
            seasonKey: String(seasonNumber),
            seasonNumber,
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
        if (!around) return null;
        const { episode, episodeNumber, seasonNumber } = around;
        return {
            episodeNumber,
            label: formatSeriesEpisodeLabel(seasonNumber, episodeNumber),
            seasonNumber,
            title: this.inputs?.episodeTitle(episode) ?? episode.title,
        };
    });

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            this.starts += 1;
            this.writer.flush();
            this.writer.reset();
        });
    }

    bind(inputs: PcLibraryPlaybackInputs): void {
        this.inputs = inputs;
    }

    /** `false`: the file is gone, or its PC does not answer. */
    async play(
        file: PcLibraryFile,
        { fromStart = false } = {}
    ): Promise<boolean> {
        const start = ++this.starts;
        const streamUrl = await this.library.open(file.id);
        // Another click came since: its own answer speaks.
        if (start !== this.starts) return true;
        if (!streamUrl) return false;
        // The one being replaced keeps where it was left, before a place is
        // read: it may be this very file.
        this.writer.flush();
        this.writer.reset();
        const place = this.placeOf(file);
        this.playing.set(file);
        this.sessionKey.set(this.keyOf(file));
        this.playback.set({
            // Without an account's title, the player would take it for a channel.
            isLive: false,
            localFile: pcLibraryLocalFile(file.id),
            // No other device opens this sheet on its own.
            sheetUrl: null,
            startTime: fromStart
                ? 0
                : portalStartSeconds(pcLibraryPosition(place)),
            streamUrl,
            thumbnail: this.inputs?.posterUrl() ?? null,
            title: this.inputs?.heading() || file.title,
            // 1 of 1: marked watched by hand, its length was never known.
            ...(place && place.durationSeconds > 1
                ? { knownDurationSeconds: place.durationSeconds }
                : {}),
        });
        return true;
    }

    /** A function of its own: the player's `hearTime` is handed it. */
    readonly timeUpdate = (event: {
        currentTime: number;
        duration: number;
    }): void => {
        this.writer.handleTimeUpdate(event);
    };

    /** What plays next by itself, when the setting allows it. */
    ended(): PcLibraryFile | null {
        this.writer.flush();
        const next = this.around()?.next;
        return next && this.navigation()?.autoplayEnabled ? next : null;
    }

    neighbour(side: 'next' | 'previous'): PcLibraryFile | null {
        return this.around()?.[side] ?? null;
    }

    close(): void {
        this.starts += 1;
        this.writer.flush();
        this.playback.set(null);
        this.playing.set(null);
        this.sessionKey.set('');
        this.writer.reset();
    }

    /** The episodes of a series share theirs, as those of an account do. */
    private keyOf({ episode, id, kind, season }: PcLibraryFile): string {
        const own = { contentId: id, sourceId: 'pc-library' };
        return createPlaybackSessionKey(
            kind === 'episode'
                ? {
                      ...own,
                      kind,
                      episodeNumber: episode,
                      seasonNumber: season,
                      seriesId: this.inputs?.title()?.key,
                  }
                : { ...own, kind: 'vod' }
        );
    }

    /** The library's own, ahead of the card the click came from. */
    private placeOf(file: PcLibraryFile): PcLibraryFile['place'] {
        const known = this.library
            .contents()
            ?.files.find(({ id }) => id === file.id);
        return (known ?? file).place;
    }
}

/** The player goes to no episode that only the system's player reads. */
function readHere(file: PcLibraryFile | null): PcLibraryFile | null {
    return file?.playsHere ? file : null;
}
