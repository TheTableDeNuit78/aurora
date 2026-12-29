import { Injectable, signal } from '@angular/core';

/** Where the series followed are kept, on this computer. */
export const NEW_EPISODES_STORAGE_KEY = 'aurora-new-episodes';
/** Far more series than anyone goes on with; the newest kept. */
export const NEW_EPISODES_LIMIT = 500;

/** An episode's place in its series. */
export interface EpisodePlace {
    readonly season: number;
    readonly number: number;
}

/** What the provider added to a series he started: its first new episode. */
export interface NewEpisodeArrival extends EpisodePlace {
    readonly at: number;
    /** The series, as the catalog writes it. */
    readonly title: string;
    /** How many came at once. */
    readonly count: number;
}

/** A series he started, and what is known of it since the last update. */
export interface FollowedSeries {
    readonly playlistId: string;
    readonly seriesId: number;
    /** The change date the catalog gave last, in epoch seconds. */
    readonly changed: number;
    /** Its last episode when its sheet was read last. */
    readonly last?: EpisodePlace;
    readonly arrived?: NewEpisodeArrival;
    /** The message was shown: the card alone still says it. */
    readonly said?: boolean;
}

/**
 * Idea 76 (« Nouvel épisode » for the series he watches): the change date of
 * each series he started, so that an update asks the provider again only for
 * those that moved, and the episode that came. In the renderer, beside the
 * searches he waits for (`WaitedSearchesService`): the update and the Home
 * page both live there. In no backup: a new PC writes the dates again at its
 * first update.
 */
@Injectable({ providedIn: 'root' })
export class NewEpisodesService {
    private readonly rows = signal<readonly FollowedSeries[]>(readStored());
    readonly series = this.rows.asReadonly();

    find(playlistId: string, seriesId: number): FollowedSeries | undefined {
        return this.rows().find(
            (row) => row.playlistId === playlistId && row.seriesId === seriesId
        );
    }

    /** What an update learned of a series; an arrival replaces the one before. */
    follow(row: FollowedSeries): void {
        this.write([
            row,
            ...this.rows().filter(
                (item) =>
                    item.playlistId !== row.playlistId ||
                    item.seriesId !== row.seriesId
            ),
        ]);
    }

    /** The account's series no longer started (history emptied) are let go. */
    keepOnly(playlistId: string, started: ReadonlySet<number>): void {
        const kept = this.rows().filter(
            (row) => row.playlistId !== playlistId || started.has(row.seriesId)
        );
        if (kept.length < this.rows().length) this.write(kept);
    }

    /** The arrivals no message said yet. */
    unsaid(): readonly FollowedSeries[] {
        return this.rows().filter((row) => row.arrived && !row.said);
    }

    /**
     * Their message is on screen: never said again, the card keeps it. Told
     * by the arrival itself: a series read again meanwhile has a new row, and
     * a newer episode is still to be said.
     */
    markSaid(series: readonly FollowedSeries[]): void {
        const shown = new Set(series.map(({ arrived }) => arrived));
        const isShown = ({ arrived }: FollowedSeries) =>
            arrived !== undefined && shown.has(arrived);
        if (!this.unsaid().some(isShown)) return;
        this.write(
            this.rows().map((row) =>
                isShown(row) ? { ...row, said: true } : row
            )
        );
    }

    private write(rows: readonly FollowedSeries[]): void {
        const kept = rows.slice(0, NEW_EPISODES_LIMIT);
        this.rows.set(kept);
        try {
            localStorage.setItem(
                NEW_EPISODES_STORAGE_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // A storage that refuses keeps them for this session only.
        }
    }
}

function isPlace(value: unknown): value is EpisodePlace {
    const place = value as Partial<EpisodePlace> | null | undefined;
    return (
        typeof place?.season === 'number' && typeof place.number === 'number'
    );
}

function isArrival(value: unknown): value is NewEpisodeArrival {
    const arrival = value as Partial<NewEpisodeArrival> | null | undefined;
    return (
        typeof arrival?.at === 'number' &&
        typeof arrival.title === 'string' &&
        typeof arrival.count === 'number' &&
        isPlace(arrival)
    );
}

function readOne(value: unknown): FollowedSeries | null {
    const row = value as Partial<FollowedSeries> | null;
    if (
        typeof row?.playlistId !== 'string' ||
        typeof row.seriesId !== 'number' ||
        typeof row.changed !== 'number'
    )
        return null;
    return {
        playlistId: row.playlistId,
        seriesId: row.seriesId,
        changed: row.changed,
        ...(isPlace(row.last) ? { last: row.last } : {}),
        ...(isArrival(row.arrived)
            ? { arrived: row.arrived, said: row.said === true }
            : {}),
    };
}

function readStored(): readonly FollowedSeries[] {
    try {
        const parsed: unknown = JSON.parse(
            localStorage.getItem(NEW_EPISODES_STORAGE_KEY) ?? '[]'
        );
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(readOne)
            .filter((row): row is FollowedSeries => row !== null)
            .slice(0, NEW_EPISODES_LIMIT);
    } catch {
        return [];
    }
}
