import { inject } from '@angular/core';
import { DownloadsService } from '@iptvnator/services';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import {
    comingFilePath,
    type LocalFilmCopy,
    type PlaybackPositionData,
    type XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';

/** What the series' page lends: where it is, and its own start. */
interface LocalEpisodesPage {
    readonly playlistId: () => string;
    /** This visit of the page: another series is another one. */
    readonly visit: () => unknown;
    /** The episode playing comes from the disk. */
    readonly readsDisk: () => boolean;
    /** Where an episode was left. */
    readonly positionOf: (episodeId: number) => PlaybackPositionData | null;
    /** Its row spins until a start: its own, or a newer one. */
    readonly showStarting: (episode: XtreamSerieEpisode) => void;
    readonly start: (
        episode: XtreamSerieEpisode,
        fromStart: boolean,
        copy: LocalFilmCopy | null
    ) => Promise<void> | void;
}

/**
 * Idea 130: a series' downloaded episodes in its own player, through the same
 * start as the provider's: the same position, « seen » and next episode, and
 * no place taken on the account.
 */
export class SerialDetailsLocalEpisodes {
    private readonly downloads = inject(DownloadsService);
    private readonly pcFilms = inject(PcFilmsService);
    /** Only the newest start plays, once its file is open. */
    private starts = 0;

    constructor(private readonly page: LocalEpisodesPage) {}

    /** The page starts one: a file still opening for an older one is dropped. */
    started(): void {
        this.starts += 1;
    }

    /**
     * On from a downloaded episode, one that is on the disk too plays from it
     * — the next one, or any other picked meanwhile. Idea 131: so does one
     * downloading now, there up to where it goes on from; else the provider's.
     * Idea 137: on the phone, always from its PC's disk when it is there.
     */
    play(
        episode: XtreamSerieEpisode,
        fromStart: boolean
    ): Promise<void> | void {
        const id = Number(episode.id);
        const playlistId = this.page.playlistId();
        const whole = this.page.readsDisk()
            ? this.downloads.getDownloadedFilePath(id, playlistId, 'episode')
            : undefined;
        const file =
            whole ??
            comingFilePath(
                this.downloads.getDownloadByContent(id, playlistId, 'episode'),
                fromStart ? null : this.page.positionOf(id)
            );
        const film = this.pcFilms.find('episode', id, playlistId);
        const copy = file
            ? () => this.openFile(file)
            : film && (() => this.pcFilms.open(film));
        if (!copy) return this.page.start(episode, fromStart, null);
        // The end of one still coming may be asked for first, 2 to 3 s.
        if (!whole) this.page.showStarting(episode);
        return this.playCopy(episode, copy, fromStart).then((here) =>
            here ? undefined : this.page.start(episode, fromStart, null)
        );
    }

    /** `false`: a file gone, or of a format this player does not read. */
    playFile(episode: XtreamSerieEpisode, localFile: string): Promise<boolean> {
        return this.playCopy(episode, () => this.openFile(localFile), false);
    }

    private async playCopy(
        episode: XtreamSerieEpisode,
        open: () => Promise<LocalFilmCopy | null>,
        fromStart: boolean
    ): Promise<boolean> {
        const visit = this.page.visit();
        const mine = ++this.starts;
        const copy = await open();
        // A newer start, or another page: nothing more to open for this one.
        if (mine !== this.starts || visit !== this.page.visit()) return true;
        if (!copy) return false;
        await this.page.start(episode, fromStart, copy);
        return true;
    }

    private async openFile(localFile: string): Promise<LocalFilmCopy | null> {
        const { url } = await this.downloads.openDownloadHere(localFile);
        return url ? { localFile, streamUrl: url } : null;
    }
}
