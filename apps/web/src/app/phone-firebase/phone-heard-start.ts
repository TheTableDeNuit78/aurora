import {
    EnvironmentInjector,
    inject,
    makeEnvironmentProviders,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import {
    listenToXtreamUserDataEdits,
    LIVE_ELSEWHERE,
    LIVE_PC_FILM,
    type LivePcFilm,
} from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import type { PhoneFirebaseService } from './phone-firebase.service';

/** The first screen first; what is read waits for a quiet moment besides. */
const START_MS = 5_000;

/** The film his PC plays: he may have opened the app for it. */
const PC_FILM_MS = 1_500;

/** Leaving pauses the film: its place is written a moment after that word. */
const LAST_PLACE_MS = 500;

/**
 * The phone app looks at his Firebase backup after the start, and each time it
 * comes back — it may stay open for days: what he did here leaves (5.1), then
 * what his PC changed since comes (4.65), then, once a day, the titles his PCs
 * heard in French (4.7). A favourite, a title watched, a place in a film, a
 * category, one of his lists leave as he changes them, and before the app goes
 * behind: the page stays awake until they have (5.2); his PCs' come as he makes
 * them there, while the app is on screen (5.1). What he plays here is told to
 * his PCs, and theirs asked before « Compte plein » would show, and for the
 * Home's « Sur ton PC — Continuer ici » (5.1).
 * Everything else loads with the first of them (`phone-firebase`,
 * `phone-heard`, `phone-outgoing`, `phone-listening`, `phone-playing`).
 */
export function providePhoneHeardTitles(): EnvironmentProviders {
    return makeEnvironmentProviders([
        {
            provide: LIVE_ELSEWHERE,
            useFactory: () => {
                const injector = inject(EnvironmentInjector);
                return phoneApp()
                    ? async () => (await playing(injector)).ask()
                    : null;
            },
        },
        {
            provide: LIVE_PC_FILM,
            useFactory: (): LivePcFilm | null => {
                if (!phoneApp()) return null;
                const injector = inject(EnvironmentInjector);
                let shown: Promise<unknown> | null = null;
                return {
                    read: async () => {
                        shown ??= new Promise((resolve) =>
                            setTimeout(resolve, PC_FILM_MS)
                        );
                        await shown;
                        return (await playing(injector)).pcFilm();
                    },
                    take: async () => (await playing(injector)).takePcFilm(),
                };
            },
        },
        provideAppInitializer(start),
    ]);
}

const playing = async (injector: EnvironmentInjector) =>
    (await import('./phone-playing.service')).phonePlaying(injector);

function start(): void {
    if (!phoneApp()) return;
    const injector = inject(EnvironmentInjector);
    const ask = (run: (firebase: PhoneFirebaseService) => unknown) =>
        import('./phone-firebase.service').then(
            ({ PhoneFirebaseService }) =>
                run(injector.get(PhoneFirebaseService)),
            () => undefined
        );
    const look = () =>
        void ask(async (firebase) => {
            // First: Android may stop the app before the send ends.
            if (document.hidden) firebase.deafen();
            else await firebase.listen();
            await firebase.send();
            if (document.hidden) return;
            await firebase.rereadQuietly();
            await firebase.hear();
        });
    listenToXtreamUserDataEdits((edit) => {
        const at = Date.now();
        void ask((firebase) => firebase.gesture(edit, at));
    });
    const lastPlace = async (firebase: PhoneFirebaseService) => {
        if (!firebase.connected()) return;
        await new Promise((resolve) => setTimeout(resolve, LAST_PLACE_MS));
        await Promise.all([
            firebase.send(),
            playing(injector).then(
                (told) => told.leave(),
                () => undefined
            ),
        ]);
    };
    // Its timers stop once this is over, or after 20 s (`phone.js`).
    window.addEventListener('aurora:leave', (event) =>
        (event as CustomEvent).detail.waitUntil(ask(lastPlace))
    );
    setTimeout(() => {
        void ask((firebase) => firebase.followLists());
        // From its birth, it follows what plays.
        void playing(injector).catch(() => undefined);
        look();
    }, START_MS);
    document.addEventListener('visibilitychange', look);
    window.addEventListener(
        'online',
        () =>
            void ask((firebase) => {
                void firebase.retrySend();
                void firebase.listen(true);
            })
    );
}
