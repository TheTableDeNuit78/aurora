import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_GLOBAL,
    parseAuroraPhoneFilm,
    parseTakenPcFilm,
    type AuroraPhoneFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';

/** The phone did not answer: it sleeps, or its page is closed. */
export const PHONE_AWAY = 'PHONE_AWAY';

/**
 * Idea 174, the PC's side: the film its phone plays (« Sur ton téléphone »),
 * as the PC's server tells it with what the phone reads
 * (`hosted-playing-relay.ts`): nothing is asked, it is heard. And « Continuer
 * ici ». Nothing on a phone: `PcPlayingFilmService` is its own.
 */
@Injectable({ providedIn: 'root' })
export class PhoneFilmService {
    private readonly now = signal<AuroraPhoneFilm | null>(null, {
        equal: (a, b) =>
            a?.device === b?.device &&
            a?.title === b?.title &&
            a?.image === b?.image,
    });
    /** The film the phone plays, null: none. */
    readonly film = this.now.asReadonly();

    constructor() {
        if (typeof window === 'undefined' || !window.electron) return;
        const page = window as unknown as Record<string, unknown>;
        const hear = () =>
            this.now.set(parseAuroraPhoneFilm(page[AURORA_PHONE_FILM_GLOBAL]));
        // Told before this service was there, perhaps.
        hear();
        window.addEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, hear);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, hear)
        );
    }

    /**
     * The phone closes its player and says where it was; null: it plays none
     * any more, and its card goes. Throws `PHONE_AWAY` when it does not answer.
     */
    async take(): Promise<PhoneAppFilm | null> {
        const device = this.now()?.device;
        const answer = device
            ? await window.electron?.hostedServerTakePhoneFilm?.(device)
            : undefined;
        if (!answer) throw new Error(PHONE_AWAY);
        const film = parseTakenPcFilm(answer.film);
        if (!film) this.gone();
        return film;
    }

    /** The phone plays it no more: its card goes. */
    gone(): void {
        this.now.set(null);
    }
}
