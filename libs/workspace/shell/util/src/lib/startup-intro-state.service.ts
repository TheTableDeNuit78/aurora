import {
    inject,
    Injectable,
    InjectionToken,
    type Provider,
    signal,
} from '@angular/core';

/**
 * The startup intro's end, handed over by `main.ts` when the intro plays
 * (`apps/web/src/app/intro/`). Absent when it does not: a reload, reduced
 * motion, automation.
 */
export const STARTUP_INTRO_FINISHED = new InjectionToken<Promise<unknown>>(
    'STARTUP_INTRO_FINISHED'
);

/** For `main.ts`: the page knows the intro is over it until `finished`. */
export function provideStartupIntro(finished: Promise<unknown>): Provider {
    return { provide: STARTUP_INTRO_FINISHED, useValue: finished };
}

/**
 * Is the startup intro still over the page?
 *
 * The intro plays over the app while Angular boots underneath, so whatever
 * the first page starts on its own starts unseen: the dashboard showcase ran
 * its first 6 s under it and opened on another title (Hugo, 18 Nov 2026 at
 * 02:13: « il attend pas que l'intro se fini ou que j'atteris sur accueil des
 * que je lance l'app les 6sec demarre direct »). The intro lives in the app,
 * the showcase in a lazy feature: this root service, in the shell's util
 * lib, is the one both can reach.
 */
@Injectable({ providedIn: 'root' })
export class StartupIntroStateService {
    private readonly playingState = signal(false);

    /** True from the first frame until the intro has gone. */
    readonly playing = this.playingState.asReadonly();

    constructor() {
        const finished = inject(STARTUP_INTRO_FINISHED, { optional: true });
        if (!finished) {
            return;
        }
        this.playingState.set(true);
        // An intro that failed never holds the page.
        const gone = () => this.playingState.set(false);
        void finished.then(gone, gone);
    }
}
