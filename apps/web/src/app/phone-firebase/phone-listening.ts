/**
 * When what his PCs and his tablet change is taken by the phone (the mobile
 * app, 5.1): while the app is on screen, `PhoneListen` hears it; the service
 * then reads again, from what was heard, at a quiet moment
 * (`PhoneFirebaseService.takeQuietly`).
 *
 * A favourite, a title watched, a category: a second later. A place in a film:
 * a PC writes it every 30 s as it plays, and each reading compares all his
 * titles; once a minute is enough, and the app coming back takes it at once.
 *
 * Loaded after the start, once the app is connected: the launch never waits
 * for it.
 */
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

/** What he does goes by several changes: one reading for them all. */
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
    /** To take now, if the moment is quiet (`reading`, `kept`). */
    readonly onNews: () => void;
}

export class PhoneListening {
    private readonly listen: PhoneListen;
    /** The app is on screen: what comes is taken. */
    private on = false;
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
                this.later(place ? PLACES_APART_MS : APART_MS);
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
        if (this.hasNews) this.later(APART_MS);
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
        if (this.hasNews) this.later(taken ? APART_MS : PLACES_APART_MS);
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
        this.timer = setTimeout(() => {
            this.timer = null;
            if (this.hasNews) this.host.onNews();
        }, at - now);
    }

    private forgetTimer(): void {
        this.on = false;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    private keepOpen(): void {
        if (this.closing !== null) clearTimeout(this.closing);
        this.closing = null;
        this.closeAt = Infinity;
    }
}
