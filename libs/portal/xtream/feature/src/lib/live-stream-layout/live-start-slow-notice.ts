import { inject, Injector } from '@angular/core';
import {
    MatSnackBar,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { NetworkStatusService } from '@iptvnator/services';

/**
 * 3R-DIRECT-ATTENTE-MOT: how long a channel of Direct may turn without its
 * picture before a word says so. Its first picture comes in 1.5 to 2.0 s
 * (measured on 8 Dec 2026): 5 s says nothing on a channel that starts.
 */
export const LIVE_START_SLOW_NOTICE_AFTER_MS = 5_000;

/** « La chaîne met du temps à répondre… » */
export const LIVE_START_SLOW_KEY = 'XTREAM.LIVE_START.SLOW';

/** « La chaîne ne répond pas, j’essaie une autre source… » */
export const LIVE_START_OTHER_SOURCE_KEY =
    'XTREAM.LIVE_START.TRYING_ANOTHER_SOURCE';

/**
 * « Pas de connexion Internet : la chaîne partira dès qu’elle revient… »
 * (4-27, idea 57): said in place of the two words above while the device
 * says it is offline — no source answers then, and the start goes on by
 * itself once the network is back (idea 37).
 */
export const LIVE_START_OFFLINE_KEY = 'XTREAM.LIVE_START.OFFLINE';

/**
 * 3R-DIRECT-ATTENTE-MOT (Hugo, 7 Dec 2026 at 16:17: « defois ile st long le
 * rond et donc au debut je pensais quil ne voulait jamais partir »): while a
 * channel of Direct turns without its picture, the app may try another
 * address of the account, a twin, a version — ~11 s each, in silence. A word
 * at the bottom of the screen says it works: past 5 s, « slow to answer »;
 * at once as another source is tried, « trying another source ». It goes with
 * the spinner (the first picture, the stop, another click, Direct left,
 * nothing more to try), and no timer outlives it.
 *
 * Never under the « Compte plein » sheet (`AccountFullCheckService`): while
 * the start waits for its place, the word waits too, and its 5 s count again
 * from « go ». Nothing kept on disk.
 */
export class LiveStartSlowNotice {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private notice: Pick<MatSnackBarRef<TextOnlySnackBar>, 'dismiss'> | null =
        null;
    /** The key of the word on screen, so a second source does not reopen it. */
    private shownKey: string | null = null;
    /** The start waits for its place (« Compte plein »): no word over it. */
    private waitsForPlace = false;
    /** Its 5 s ran out during that wait: they count again from « go ». */
    private dueAtGo = false;

    constructor(
        /**
         * Read as the 5 s run out: a start still turns without its picture
         * (a net, should a path forget to end it).
         */
        private readonly stillStarting: () => boolean,
        /** The bar and the texts are taken only to open a word. */
        private readonly injector: Injector = inject(Injector),
        /**
         * 4-27: read as a word opens; offline, the word says so. Its 5 s
         * stay: `navigator.onLine` false is a hint, never a proof (a
         * firewall may hide the check Windows makes), and a channel that
         * starts within them says nothing. By default the app's one follower
         * of the network (4-27-RESEAU-UN-SEUL-SERVICE-F1), asked for the
         * device as it is: a missed « online » is caught up, for all.
         */
        private readonly isOffline: () => boolean = () =>
            !injector.get(NetworkStatusService).check()
    ) {}

    /**
     * A click starts a channel (a first start or a zap): an older word goes
     * and the 5 s start. `waitsForPlace`: it asks « Compte plein » first.
     */
    begin(waitsForPlace = false): void {
        this.end();
        this.waitsForPlace = waitsForPlace;
        this.arm();
    }

    /** « go »: the place is ours; 5 s run out meanwhile count again. */
    placeGiven(): void {
        if (!this.waitsForPlace) return;
        this.waitsForPlace = false;
        if (!this.dueAtGo) return;
        this.dueAtGo = false;
        this.arm();
    }

    /** Another source is tried in silence: said at once. */
    tryingAnotherSource(): void {
        this.clearTimer();
        this.waitsForPlace = false;
        this.dueAtGo = false;
        this.show(LIVE_START_OTHER_SOURCE_KEY);
    }

    /** The spinner goes: the word too, and nothing comes after. */
    end(): void {
        this.clearTimer();
        this.waitsForPlace = false;
        this.dueAtGo = false;
        this.shownKey = null;
        const notice = this.notice;
        this.notice = null;
        notice?.dismiss();
    }

    private arm(): void {
        this.clearTimer();
        this.timer = setTimeout(() => {
            this.timer = null;
            if (this.waitsForPlace) {
                this.dueAtGo = true;
                return;
            }
            if (this.stillStarting()) this.show(LIVE_START_SLOW_KEY);
        }, LIVE_START_SLOW_NOTICE_AFTER_MS);
    }

    private clearTimer(): void {
        if (this.timer === null) return;
        clearTimeout(this.timer);
        this.timer = null;
    }

    private show(wanted: string): void {
        const key = this.isOffline() ? LIVE_START_OFFLINE_KEY : wanted;
        if (this.shownKey === key) return;
        this.notice?.dismiss();
        this.shownKey = key;
        // No `duration`: it stays until the spinner goes (`end`), as
        // « Ta place se libère » does; the bar is taken now, as there, so
        // nothing of it weighs on the app's start.
        this.notice = this.injector
            .get(MatSnackBar)
            .open(this.injector.get(TranslateService).instant(key));
    }
}
