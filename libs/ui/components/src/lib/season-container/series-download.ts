import { computed, inject, type Signal } from '@angular/core';
import {
    SeasonDownloadCoordinator,
    type EpisodeDownloadCandidate,
    type SeasonEpisodeDownloadAdapter,
} from '@iptvnator/portal/shared/data-access';
import {
    batchFileBytes,
    episodeFileBytes,
} from '@iptvnator/portal/shared/util';
import { downloader, injectByteSizeText } from '@iptvnator/services';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { DialogService } from '../confirm-dialog/dialog.service';

export interface SeriesDownloadSources {
    readonly adapter: Signal<SeasonEpisodeDownloadAdapter | null>;
    /** Every season's episodes, by season. */
    readonly seasons?: Signal<Record<string, XtreamSerieEpisode[]>>;
    /** A season whose episodes are not read yet: the series is not known. */
    readonly hasUnloadedSeasons?: Signal<boolean>;
}

export interface SeriesDownloadDeps {
    readonly sources: Signal<SeriesDownloadSources | null>;
    /** The page shows downloads. */
    readonly visible: Signal<boolean>;
    /** Something else holds the list: a batch, a disk action, a load. */
    readonly held: Signal<boolean>;
    readonly queue: (
        candidates: readonly EpisodeDownloadCandidate[]
    ) => Promise<void>;
}

/** « Toute la série (62) », and what it weighs. */
export interface SeriesDownloadOffer {
    /** The episodes left to download. */
    readonly count: number;
    readonly bytes: number | null;
    readonly disabled: boolean;
}

interface SeriesEpisode {
    readonly candidate: EpisodeDownloadCandidate;
    readonly bytes: number | null;
}

/**
 * Idea 141 (Hugo, 23 Dec 2026 at 02:06, #352: « vous faites les idées »): the
 * whole series in one press, its episodes in order, the specials last. It is
 * asked first, with its size and the room left on the disk: a press there may
 * be hundreds of gigabytes. Offered from two seasons up — with one, the
 * season's own row is the series.
 *
 * Built by the season's download presenter, in its injection context.
 */
export class SeriesDownload {
    private readonly coordinator = inject(SeasonDownloadCoordinator);
    private readonly dialog = inject(DialogService);
    private readonly translate = inject(TranslateService);
    private readonly byteSize = injectByteSizeText();

    constructor(private readonly deps: SeriesDownloadDeps) {}

    /**
     * Never reads the downloads' list, which changes twice a second while one
     * runs: a long series has a thousand candidates.
     */
    private readonly episodes = computed<readonly SeriesEpisode[]>(() => {
        const sources = this.deps.visible() ? this.deps.sources() : null;
        const adapter = sources?.adapter();
        const seasons = sources?.seasons?.();
        if (!adapter || !seasons || sources?.hasUnloadedSeasons?.()) return [];
        const keys = Object.keys(seasons)
            .filter((key) => seasons[key]?.length)
            .sort(bySeason);
        if (keys.length < 2) return [];
        // Loops, not `flatMap`: the app compiles with `lib: es2018`.
        const episodes: SeriesEpisode[] = [];
        for (const key of keys) {
            for (const episode of seasons[key]) {
                const candidate = adapter.createCandidate(episode, key);
                if (candidate) {
                    const bytes = episodeFileBytes(episode);
                    episodes.push({ candidate, bytes });
                }
            }
        }
        return episodes;
    });

    /** `null`: no row for the series. */
    readonly offer = computed<SeriesDownloadOffer | null>(() => {
        const episodes = this.episodes();
        if (episodes.length === 0) return null;
        const left = episodes.filter(({ candidate }) =>
            this.coordinator.isEligible(candidate)
        );
        return {
            count: left.length,
            bytes: batchFileBytes(left.map(({ bytes }) => bytes)),
            disabled: left.length === 0 || this.deps.held(),
        };
    });

    /** Asks, then queues; a single episode left goes without a question. */
    async start(): Promise<void> {
        const offer = this.offer();
        if (!offer || offer.disabled) return;
        const candidates = this.episodes().map(({ candidate }) => candidate);
        if (offer.count === 1) return this.deps.queue(candidates);
        const free = await freeDiskBytes();
        await this.dialog.openConfirmDialog({
            title: this.translate.instant('DOWNLOADS.SERIES_ASK.TITLE'),
            message: this.question(offer, free),
            confirmLabel: this.translate.instant('DOWNLOADS.DOWNLOAD'),
            onConfirm: () => void this.deps.queue(candidates),
        });
    }

    private question(
        { count, bytes }: SeriesDownloadOffer,
        free: number | null
    ): string {
        const what =
            bytes === null
                ? this.translate.instant('DOWNLOADS.SERIES_ASK.COUNT', {
                      count,
                  })
                : this.translate.instant('DOWNLOADS.SERIES_ASK.SIZE', {
                      count,
                      size: this.byteSize(bytes),
                  });
        if (free === null) return what;
        const room = this.translate.instant(
            bytes !== null && bytes > free
                ? 'DOWNLOADS.SERIES_ASK.NO_ROOM'
                : 'DOWNLOADS.SERIES_ASK.ROOM',
            { free: this.byteSize(free) }
        );
        return what + ' ' + room;
    }
}

/** In their order; the specials (season 0) and a nameless one at the end. */
function bySeason(one: string, other: string): number {
    const [a, b] = [one, other].map((key) =>
        Number(key) > 0 ? Number(key) : Number.MAX_SAFE_INTEGER
    );
    return a - b;
}

/** `null` where nothing says it. */
async function freeDiskBytes(): Promise<number | null> {
    try {
        const space = await downloader()?.downloadsDiskSpace?.();
        return typeof space?.freeBytes === 'number' ? space.freeBytes : null;
    } catch {
        return null;
    }
}
