import { inject, Injectable, signal } from '@angular/core';
import type {
    PhoneAppFilm,
    SourceServerRequest,
} from '@iptvnator/shared/interfaces';
import {
    parseAuroraPlayingFilm,
    parseTakenPcFilm,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import { LIVE_PC_FILM, LIVE_PC_FILM_EVENT } from './live-pc-film.token';
import { askPc, TV_PC_AWAY } from './pc-request';
import { onSourceVerified } from './source-sync/source-authorization';
import { sourceConnection } from './source-sync/source-connection';

const request = (what: SourceServerRequest) =>
    import('./source-sync/source-api').then((api) =>
        api.requestSourceServer(what)
    );

/** The PC says its film closed a second after its place in it: both here. */
const NEWS_MS = 3_000;

/** Several changes at once: told once. */
function onBackupNews(listener: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
        timer ??= setTimeout(() => {
            timer = undefined;
            listener();
        }, NEWS_MS);
    };
    window.addEventListener(LIVE_PC_FILM_EVENT, heard);
    return () => {
        clearTimeout(timer);
        window.removeEventListener(LIVE_PC_FILM_EVENT, heard);
    };
}

/**
 * Idea 174, the phone's side: the film its PC plays (« Sur ton PC »), and
 * « Continuer ici ». Only on the phone's page joined to its PC, or in the
 * phone's app, by his backup (`LIVE_PC_FILM`) — never on the PC, nor in a page
 * joined to nothing.
 */
@Injectable({ providedIn: 'root' })
export class PcPlayingFilmService {
    private readonly backup = inject(LIVE_PC_FILM);
    /** Known before the app starts (`prepareSourceConnection` in main.ts). */
    readonly available =
        this.backup !== null ||
        (typeof window !== 'undefined' &&
            !window.electron &&
            !!sourceConnection()?.instanceId);
    /** {@link onChecked} tells each change: heard once, nothing to ask again. */
    readonly told = this.backup !== null;

    private readonly now = signal<AuroraPlayingFilm | null>(null, {
        equal: (a, b) => a?.title === b?.title && a?.image === b?.image,
    });
    /** The film the PC plays, as last read; null: none, or a PC not heard. */
    readonly film = this.now.asReadonly();

    /**
     * Told each time this page has checked its PC's server; returns the way to
     * stop. Before that check, {@link refresh} answers false, nothing asked.
     */
    readonly onChecked = this.backup ? onBackupNews : onSourceVerified;

    /** Reads it again; false when the PC's server did not answer. */
    async refresh(): Promise<boolean> {
        try {
            if (this.backup) {
                this.now.set(await this.backup.read());
                return true;
            }
            const read = await request({ operation: 'playing-read' });
            const heard = read.status === 200;
            this.now.set(
                heard
                    ? parseAuroraPlayingFilm(
                          (read.body as { pcFilm?: unknown } | null)?.pcFilm
                      )
                    : null
            );
            return heard;
        } catch {
            this.now.set(null);
            return false;
        }
    }

    /**
     * The PC closes its player and says where it was; null: it plays none any
     * more, and its card goes. A film taken keeps its card until {@link gone}:
     * the page must not move before the sheet shows. Throws when the PC does
     * not answer.
     */
    async take(): Promise<PhoneAppFilm | null> {
        const film = await (this.backup?.take() ?? this.takeFromServer());
        if (!film) this.gone();
        return film;
    }

    private async takeFromServer(): Promise<PhoneAppFilm | null> {
        const result = await askPc({ request }, { kind: 'take-film' });
        if (result.kind !== 'take-film') throw new Error(TV_PC_AWAY);
        return parseTakenPcFilm(result.film);
    }

    /** The PC plays it no more: its card goes. */
    gone(): void {
        this.now.set(null);
    }
}
