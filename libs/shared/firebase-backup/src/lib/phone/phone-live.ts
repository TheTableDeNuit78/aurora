/**
 * The phone's side of what Hugo's devices say to each other (`live-places.ts`;
 * the mobile app, 5.1): what it plays and let go, written at its place; the
 * others' read when « Compte plein » needs them, never listened to: a page
 * opens six connections at most to one address, and four are its backup's
 * streams. The answer of a PC asked for its film has one, a few seconds.
 */
import type { PhoneAppFilm } from '@iptvnator/shared/interfaces';
import { BackupClock, type BackupClockClient } from '../backup-clock';
import {
    backupClearTimer,
    backupSetTimer,
    type BackupClearTimer,
    type BackupSetTimer,
} from '../backup-streams';
import { fromFirebaseKey } from '../firebase-key';
import type { FirebaseSession } from '../firebase-rest-client';
import type { BackupListenClient } from '../firebase-stream-client';
import {
    BACKUP_LIVE_BRANCH,
    BACKUP_LIVE_DEPTH,
    filmGiven,
    heardLive,
    LIVE_TAKE_MS,
    liveAskOf,
    liveDeviceOf,
    liveGivenOf,
    livePlace,
    livePlaceOf,
    LiveSpeaker,
    liveToWrite,
    type LiveAsk,
    type LiveHeard,
    type LiveSaid,
} from '../live-places';
import { heardChange, placesOf } from '../stream-places';
import { openOnPhone, phoneKeyFrom, sealOnPhone } from './phone-crypto';

export interface PhoneLiveDeps {
    readonly client: BackupClockClient;
    readonly streams: Pick<BackupListenClient, 'open'>;
    /** As it is now; `null`: he left this backup, or its key is not here yet. */
    readonly connection: () => {
        readonly session: FirebaseSession;
        /** `phoneKeyText`. */
        readonly key: string;
    } | null;
    /** Renewed: to keep, or each write would renew it again. */
    readonly onSession: (session: FirebaseSession) => void;
    readonly deviceId: () => string;
    readonly said: () => LiveSaid;
    readonly now?: () => number;
    readonly setTimer?: BackupSetTimer;
    readonly clearTimer?: BackupClearTimer;
}

export class PhoneLive {
    private readonly now: () => number;
    private readonly clock: BackupClock;
    private readonly speaker: LiveSpeaker;
    private session: FirebaseSession | null = null;

    constructor(private readonly deps: PhoneLiveDeps) {
        this.now = deps.now ?? Date.now;
        this.clock = new BackupClock({
            now: this.now,
            // Not measured, the last gap stays, and nobody reads a phone's log.
            log: () => undefined,
            client: () => (this.session === null ? null : deps.client),
            session: () => this.session as FirebaseSession,
            onSession: (session) => this.renewed(session),
            deviceId: deps.deviceId,
        });
        this.speaker = new LiveSpeaker({
            said: deps.said,
            write: (said) => this.write(said),
            setTimer: deps.setTimer,
            clearTimer: deps.clearTimer,
        });
    }

    changed(): void {
        this.speaker.changed();
    }

    /** The app goes behind. Never rejects. */
    flush(): Promise<void> {
        return this.speaker.now();
    }

    stop(): void {
        this.speaker.stop();
    }

    /** What his other devices said; `null`: not connected. Throws unheard. */
    async read(): Promise<readonly LiveHeard[] | null> {
        const held = await this.held();
        if (held === null) return null;
        const { key, session } = held;
        const { uid } = session;
        const { value, session: kept } = await this.deps.client.read(session, [
            'users',
            uid,
            BACKUP_LIVE_BRANCH,
        ]);
        if (kept !== session) this.renewed(kept);
        // Not waited for: a film waits for this reading.
        if (this.clock.stale()) void this.clock.measure();
        const here = this.deps.deviceId();
        const clock = { offsetMs: this.clock.offsetMs, nowMs: this.now() };
        const heard: LiveHeard[] = [];
        for (const { path, raw, at } of placesOf(value, BACKUP_LIVE_DEPTH)) {
            const device = liveDeviceOf(path, here);
            if (device === null) continue;
            try {
                const place = livePlaceOf(device);
                const said = await openOnPhone(raw['v'], key, place);
                heard.push(heardLive(device, said, at, clock));
            } catch {
                // Sealed with the password of before: not known any more.
            }
        }
        return heard;
    }

    /**
     * « Continuer ici » (idea 174): that device (`LiveHeard.device`) closes
     * its film and gives it, on this phone's clock; `null`: it plays none any
     * more. Throws when it does not answer.
     */
    async takeFilm(device: string): Promise<PhoneAppFilm | null> {
        const held = await this.held();
        if (held === null) throw new Error('not connected');
        if (this.clock.stale()) await this.clock.measure();
        const ask: LiveAsk = {
            by: this.deps.deviceId(),
            at: this.now() + this.clock.offsetMs,
        };
        // Written first: it renews the session the stream needs.
        await this.put(held.session, { [liveAskOf(device)]: ask });
        return this.given(device, ask, held.key);
    }

    private given(
        device: string,
        ask: LiveAsk,
        key: CryptoKey
    ): Promise<PhoneAppFilm | null> {
        const { streams, setTimer, clearTimer } = this.deps;
        const { offsetMs } = this.clock;
        const place = liveGivenOf(device);
        const session = this.session as FirebaseSession;
        return new Promise((resolve, reject) => {
            const end = (settle: () => void): void => {
                (clearTimer ?? backupClearTimer)(timer);
                stream.close();
                settle();
            };
            const lost = (why: string) => () =>
                end(() => reject(new Error(why)));
            const timer = (setTimer ?? backupSetTimer)(
                lost('no answer'),
                LIVE_TAKE_MS
            );
            // Its path is escaped again there.
            const path = place.split('/').map(fromFirebaseKey);
            const stream = streams.open(
                session,
                ['users', session.uid, ...path],
                {
                    onEvent: (event, data) => {
                        if (event !== 'put') return;
                        const [heard] =
                            heardChange(event, data, 0)?.places ?? [];
                        if (heard === undefined) return;
                        openOnPhone(heard.raw['v'], key, place).then(
                            (value) => {
                                // The answer to another ask stays there.
                                const film = filmGiven(value, ask, offsetMs);
                                if (film !== undefined)
                                    end(() => resolve(film));
                            },
                            // Sealed with another password.
                            () => undefined
                        );
                    },
                    onEnd: lost('cut'),
                }
            );
        });
    }

    private async write(said: LiveSaid): Promise<void> {
        const held = await this.held();
        // Said once it is: the speaker tries again.
        if (held === null) throw new Error('not connected');
        if (this.clock.stale()) await this.clock.measure();
        const { offsetMs } = this.clock;
        const by = this.deps.deviceId();
        const place = livePlace(by);
        const v = await sealOnPhone(
            liveToWrite(said, offsetMs),
            held.key,
            place
        );
        await this.put(held.session, {
            [place]: { v, at: this.now() + offsetMs, by },
        });
    }

    private async put(
        held: FirebaseSession,
        change: Record<string, unknown>
    ): Promise<void> {
        // The clock's measure may have renewed it.
        const session = this.session ?? held;
        const kept = await this.deps.client.update(
            session,
            ['users', session.uid],
            change
        );
        if (kept !== session) this.renewed(kept);
    }

    private async held() {
        const connection = this.deps.connection();
        if (connection === null) return null;
        const { session } = connection;
        this.session = session;
        return { session, key: await phoneKeyFrom(connection.key) };
    }

    private renewed(session: FirebaseSession): void {
        this.session = session;
        this.deps.onSession(session);
    }
}
