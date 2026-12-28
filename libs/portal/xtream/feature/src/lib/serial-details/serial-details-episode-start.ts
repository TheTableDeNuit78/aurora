import { computed, signal } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

/**
 * An episode on its way, from the click to its first picture: what its row
 * shows meanwhile, and what waits for that picture.
 */
export class SerialDetailsEpisodeStart {
    /**
     * 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the episode whose start waits —
     * on « Compte plein »'s answer, then on its first picture, or on the end
     * of its file while it downloads (idea 131) — spinning on
     * its row, as a channel does in Direct (3R-CASE-ROND-SONDE). A start that
     * asks nothing (this app already reads from the account) shows none, as
     * a zap in Direct: its player takes it in the same tick.
     */
    readonly episodeId = signal<number | null>(null);
    /** The start that owns the mark: a newer one, « Annuler » or leaving drop it. */
    private owner: object | null = null;
    /** Its playback, once « Compte plein » let it through: its first picture ends the mark. */
    private marked: ResolvedPortalPlayback | null = null;
    /** The playback whose first picture has not come yet. */
    private readonly awaited = signal<ResolvedPortalPlayback | null>(null);
    /**
     * From an episode's start to its first picture, its failure or its end:
     * the rows the window does not show wait for it
     * (5-ACCUEIL-REPRENDRE-UN-EPISODE-AU-MENU-233MS-F4). A start that asks
     * nothing has no mark above, and is awaited all the same. So is the one
     * the page was opened for, before it goes: read late, the series'
     * positions let up to 60 rows come first (GitHub run 52214263861).
     */
    readonly pictureAwaited = computed(
        () =>
            this.episodeId() !== null ||
            this.awaited() !== null ||
            this.askedOnArrival()
    );

    constructor(private readonly askedOnArrival: () => boolean) {}

    /** Its row spins until what this returns — its own mark, not a newer one's. */
    show(episodeId: number, mark: object): () => void {
        this.drop();
        this.owner = mark;
        this.episodeId.set(episodeId);
        return () => {
            if (this.owner === mark && !this.marked) this.drop();
        };
    }

    /** What was asked for this mark failed: a newer start's own stays. */
    dropOwn(mark: object): void {
        if (this.owner === mark) this.drop();
    }

    /** Whether « Compte plein » just let this mark's start through; any other start drops the mark. */
    keeps(answered: object | null): boolean {
        const kept = answered !== null && answered === this.owner;
        if (!kept) this.drop();
        return kept;
    }

    /** The player takes this playback: its first picture is awaited, and ends the mark it kept. */
    plays(playback: ResolvedPortalPlayback, keepsMark: boolean): void {
        this.awaited.set(playback);
        if (keepsMark) this.marked = playback;
    }

    /** Still the newest start, its player not closed. */
    awaits(playback: ResolvedPortalPlayback): boolean {
        return playback === this.awaited();
    }

    /** Its first picture; the late one of the episode before ends nothing. */
    pictureCame(playback: ResolvedPortalPlayback): void {
        if (playback === this.marked) this.drop();
        if (playback === this.awaited()) this.awaited.set(null);
    }

    /**
     * A failure before the first picture: nothing more starts, the mark goes.
     * The late one of the episode before ends nothing either.
     */
    failed(playback: ResolvedPortalPlayback | null): void {
        if (this.marked === playback) this.drop();
        if (playback === this.awaited()) this.awaited.set(null);
    }

    /** The player closes: nothing is awaited any more. */
    end(): void {
        this.drop();
        this.awaited.set(null);
    }

    private drop(): void {
        this.owner = null;
        this.marked = null;
        this.episodeId.set(null);
    }
}
