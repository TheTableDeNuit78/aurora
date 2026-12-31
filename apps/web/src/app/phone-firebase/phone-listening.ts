/**
 * When what his PCs and his tablet change is taken by the phone (the mobile
 * app, 5.1): while the app is on screen, `PhoneListen` hears it, and the app
 * holds it a moment later, whatever he does (`phone-take-now`; Hugo, 30 Dec
 * 2026 at 15:34: « faudrait l’avoir instant comme entre 2 pc »).
 *
 * What cannot be taken that way (an account the last reading did not know):
 * the service reads again, from what was heard, at a quiet moment
 * (`PhoneFirebaseService.takeQuietly`), seconds apart, a minute for a place in
 * a film: a PC writes it every 30 s as it plays, and each reading compares all
 * his titles.
 *
 * Loaded after the start, once the app is connected: the launch never waits
 * for it.
 */
import type { Injector } from '@angular/core';
import { LIVE_PC_FILM_EVENT } from '@iptvnator/services';
import {
    FirebaseBackupError,
    FirebaseStreamClient,
    type FirebaseSession,
} from '@iptvnator/shared/firebase-backup';
import {
    PHONE_BACKUP_BRANCHES,
    PhoneListen,
    type PhoneReader,
    type PhoneReading,
} from '@iptvnator/shared/firebase-backup/phone';
import type {
    PhoneFirebaseAddress,
    PhoneFirebaseConnection,
} from './phone-firebase';
import { phoneDeviceId } from './phone-outgoing';
import { takeNow, type PhoneNewsOf } from './phone-take-now';

/** What he does goes by several changes, on several streams: taken together. */
const NOW_MS = 200;
const SOON_MS = 1_000;
const APART_MS = 5_000;
const PLACES_APART_MS = 60_000;
/**
 * He goes from one app to another: opened again, a stream says its whole
 * branch again, on his mobile data. Longer, and Android keeps four connections
 * for nothing.
 */
const CLOSE_MS = 60_000;

export interface PhoneListeningHost {
    /** As it is now; `null`: he left this backup. */
    readonly connection: () => PhoneFirebaseConnection | null;
    /** Renewed: to keep, or each start would renew it again. */
    readonly onSession: (session: FirebaseSession) => void;
    /** Only signing in again ends it: nothing is heard any more. */
    readonly onRefused: (error: string) => void;
    /** Where it puts them; `reading`: a whole reading replaces its lists. */
    readonly app: {
        readonly injector: Injector;
        readonly reading: () => boolean;
    };
    /** The rest, to take once the moment is quiet (`reading`, `kept`). */
    readonly onNews: () => void;
}

export class PhoneListening {
    private readonly listen: PhoneListen;
    /** The app is on screen: what comes is taken. */
    private on = false;
    /** What came is taken at its end (`takeNow`). */
    private soon: ReturnType<typeof setTimeout> | null = null;
    /** Between two readings, for what `takeNow` left. */
    private apart = PLACES_APART_MS;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private due = 0;
    /** When the last reading ended. */
    private last = 0;
    /** The app is behind: when its streams close. */
    private closing: ReturnType<typeof setTimeout> | null = null;
    private closeAt = Infinity;

    /** @param owner whose backup it is (`gesturesOwner`). */
    constructor(
        readonly owner: string,
        { apiKey, databaseUrl }: PhoneFirebaseAddress,
        private readonly host: PhoneListeningHost
    ) {
        this.listen = new PhoneListen({
            client: new FirebaseStreamClient({ apiKey, databaseUrl }),
            session: () => {
                const connection = host.connection();
                if (connection === null)
                    throw new FirebaseBackupError('signed-out');
                return connection.session;
            },
            keepSession: host.onSession,
            refused: host.onRefused,
            deviceId: phoneDeviceId(),
            news: (branch) => {
                const place = branch === PHONE_BACKUP_BRANCHES.position;
                // A film plays on one of his PCs, or just closed there.
                if (place) window.dispatchEvent(new Event(LIVE_PC_FILM_EVENT));
                this.takeSoon(place ? PLACES_APART_MS : APART_MS);
            },
        });
    }

    /** Something his PCs changed is not in the app yet. */
    get hasNews(): boolean {
        return this.listen.hasNews;
    }

    /**
     * The app is on screen.
     *
     * @param anew the internet is back: now, not at the end of a wait that
     * grew to a minute.
     */
    start(anew = false): void {
        // Android stopped the app before it closed them: cut since, they
        // would pass for up to date.
        if (anew || Date.now() >= this.closeAt) this.listen.pause();
        this.keepOpen();
        this.on = true;
        this.listen.start();
        // Heard before they closed: they will not say it twice.
        if (this.hasNews) this.takeSoon(APART_MS);
    }

    /** It is behind: nothing is taken any more, and they close if it stays. */
    pause(): void {
        this.keepOpen();
        this.forgetTimer();
        this.closeAt = Date.now() + CLOSE_MS;
        this.closing = setTimeout(() => this.listen.pause(), CLOSE_MS);
    }

    stop(): void {
        this.keepOpen();
        this.forgetTimer();
        this.listen.stop();
    }

    /** `PhoneListen.reading`. */
    reading(client: PhoneReader, kept = false): PhoneReading {
        return this.listen.reading(client, kept);
    }

    /**
     * A quiet reading ended: the turn of what came meanwhile. What it could
     * not take (the network fell) waits longer: never a reading a second for
     * a whole evening.
     */
    readingEnded(taken: boolean): void {
        this.last = Date.now();
        this.apart = PLACES_APART_MS;
        if (this.hasNews) this.takeSoon(taken ? APART_MS : PLACES_APART_MS);
    }

    /** @param apartMs between two readings, if one has to take it. */
    private takeSoon(apartMs: number): void {
        this.apart = Math.min(this.apart, apartMs);
        if (!this.on || this.soon !== null) return;
        this.soon = setTimeout(async () => {
            this.soon = null;
            if (!(await this.takesNow())) this.later(this.apart);
        }, NOW_MS);
    }

    /** Whether nothing is left to take. */
    private async takesNow(): Promise<boolean> {
        const { injector } = this.host.app;
        const taken =
            !this.hasNews ||
            (await takeNow(injector, () => this.news()).catch(() => false));
        if (taken) this.apart = PLACES_APART_MS;
        return taken;
    }

    /** `null`: he left this backup, or a reading is at work: asked again after. */
    private news(): PhoneNewsOf | null {
        const uid = this.host.connection()?.session.uid;
        return uid === undefined || this.host.app.reading()
            ? null
            : { uid, owner: this.owner, news: this.listen.news() };
    }

    private later(apartMs: number): void {
        if (!this.on) return;
        const now = Date.now();
        const at = Math.max(now + SOON_MS, this.last + apartMs);
        if (this.timer !== null) {
            if (this.due <= at) return;
            clearTimeout(this.timer);
        }
        this.due = at;
        this.timer = setTimeout(async () => {
            this.timer = null;
            // A reading may have been at work the first time.
            if (!(await this.takesNow()) && this.on) this.host.onNews();
        }, at - now);
    }

    private forgetTimer(): void {
        this.on = false;
        for (const timer of [this.soon, this.timer])
            if (timer !== null) clearTimeout(timer);
        this.soon = null;
        this.timer = null;
    }

    private keepOpen(): void {
        if (this.closing !== null) clearTimeout(this.closing);
        this.closing = null;
        this.closeAt = Infinity;
    }
}
