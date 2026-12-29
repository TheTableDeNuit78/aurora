import { computed, inject, InjectionToken, type Signal } from '@angular/core';
import { PlayerComingFilmComponent } from './player-coming-film.component';
import { PlayerDownloadGlyphComponent } from './player-download-glyph.component';

/**
 * Where the download of what plays is: `none`, « Télécharger » asks for it;
 * `paused` by hand, the same press goes on with it; `waiting` for its turn, or
 * for the player to give the account's place back; `coming`; `done`.
 */
export type PlayerDownloadState =
    'none' | 'paused' | 'waiting' | 'coming' | 'done';

/**
 * Idea 146: « Télécharger » in the player's bar, in fullscreen too — this
 * film, or this episode, without leaving it. A film's or a series' sheet
 * provides this, the way it provides `PLAYER_COMING_FILM`: the live, a replay
 * or a host without downloads shows no button.
 */
export interface PlayerDownload {
    /** `null`: nothing to keep here, no button. */
    readonly state: Signal<PlayerDownloadState | null>;
    /** How much of it is there; `null` while its size is not known. */
    readonly percent: Signal<number | null>;
    /** Asks for it, or goes on with it. */
    readonly press: () => void;
}

export const PLAYER_DOWNLOAD = new InjectionToken<PlayerDownload>(
    'PLAYER_DOWNLOAD'
);

const LABEL_KEYS: Readonly<Record<PlayerDownloadState, string>> = {
    none: 'EMBEDDED_MPV.PLAYER.DOWNLOAD',
    paused: 'EMBEDDED_MPV.PLAYER.DOWNLOAD_RESUME',
    waiting: 'EMBEDDED_MPV.PLAYER.DOWNLOAD_WAITS',
    coming: 'EMBEDDED_MPV.PLAYER.DOWNLOAD_COMING',
    done: 'EMBEDDED_MPV.PLAYER.DOWNLOAD_DONE',
};

/**
 * The bar's side of it. It never cancels: one stray click would lose hours of
 * a file; the sheet and the Downloads page ask first.
 */
export class ControlsDownload {
    private readonly host = inject(PLAYER_DOWNLOAD, { optional: true });
    readonly state = computed(() => this.host?.state() ?? null);
    readonly percent = computed(() =>
        this.state() === 'coming' ? (this.host?.percent() ?? null) : null
    );
    readonly labelKey = computed(() => {
        const state = this.state() ?? 'none';
        return state === 'coming' && this.percent() !== null
            ? 'EMBEDDED_MPV.PLAYER.DOWNLOAD_COMING_PERCENT'
            : LABEL_KEYS[state];
    });
    readonly canPress = computed(() => {
        const state = this.state();
        return state === 'none' || state === 'paused';
    });

    press(): void {
        if (this.canPress()) this.host?.press();
    }
}

/** What the bar draws of a film on the disk: its rest coming, its button. */
export const PLAYER_DISK_PARTS = [
    PlayerComingFilmComponent,
    PlayerDownloadGlyphComponent,
] as const;
