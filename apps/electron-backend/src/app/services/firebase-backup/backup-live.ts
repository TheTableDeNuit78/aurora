/**
 * The PC's side of what Hugo's devices say to each other (`live-places.ts`;
 * the mobile app, 5.1): what this one plays and let go, written at its place
 * while the engine is `ready`; his phones' and his other PCs', heard by one
 * stream more; and « Continuer ici » on his phone, answered (idea 174). It
 * never ends the backup: refused or damaged, nothing is said nor heard, and
 * his favourites still leave.
 */
import {
    BACKUP_LIVE_BRANCH,
    BACKUP_LIVE_DEPTH,
    BackupStreams,
    backupClearTimer,
    backupSetTimer,
    firebaseKey,
    heardChange,
    heardLive,
    isLiveAsk,
    LIVE_ASK_MS,
    liveDeviceOf,
    liveGiven,
    liveGivenOf,
    livePlace,
    livePlaceOf,
    livePlays,
    LiveSpeaker,
    liveToWrite,
    type BackupClearTimer,
    type BackupListenClient,
    type BackupSetTimer,
    type FirebaseRestClient,
    type FirebaseSession,
    type LiveAsk,
    type LiveHeard,
    type LiveSaid,
} from '@iptvnator/shared/firebase-backup';
import type { PhoneAppFilm } from '@iptvnator/shared/interfaces';
import { openSealed, seal } from './backup-crypto';

/** The rest of the app (`pc-live.ts`). */
export interface BackupLivePort {
    /** What this PC has to say now. */
    readonly said: () => LiveSaid;
    /**
     * Told at each change of it; `now`: the app closes, what it returns is
     * waited for. Answers the way to stop.
     */
    readonly onSaid: (
        listener: (now: boolean) => Promise<void> | void
    ) => () => void;
    /** What the others said, at each change; none: nothing is heard any more. */
    readonly heard: (devices: readonly LiveHeard[]) => void;
    /** Closes the film it plays, and says where it was; `null`: none. */
    readonly take: () => Promise<PhoneAppFilm | null>;
}

export interface BackupLiveDeps {
    readonly port: BackupLivePort;
    readonly client: BackupListenClient;
    readonly update: FirebaseRestClient['update'];
    readonly session: () => FirebaseSession;
    readonly keepSession: (session: FirebaseSession) => void;
    readonly key: Buffer;
    readonly deviceId: string;
    readonly clockOffset: () => number;
    readonly now?: () => number;
    readonly setTimer?: BackupSetTimer;
    readonly clearTimer?: BackupClearTimer;
    readonly log?: (message: string, error?: unknown) => void;
}

export class BackupLive {
    private readonly streams: BackupStreams;
    private readonly speaker: LiveSpeaker;
    private readonly stopSaying: () => void;
    private readonly now: () => number;
    /** What each other device wrote last, opened, and when. */
    private readonly devices = new Map<
        string,
        { readonly value: unknown; readonly at: number }
    >();
    /** When one of them plays no more, if nothing is heard of it. */
    private timer: unknown = null;
    /** The last ask answered. */
    private asked = '';
    private over = false;

    constructor(private readonly deps: BackupLiveDeps) {
        const { client, port, session, keepSession, log } = deps;
        const { setTimer, clearTimer } = deps;
        this.now = deps.now ?? Date.now;
        this.streams = new BackupStreams(
            {
                client,
                session,
                keepSession,
                now: deps.now,
                setTimer,
                clearTimer,
                log,
                take: (_name, event, data) => this.take(event, data),
                refused: () => this.stop(),
            },
            [BACKUP_LIVE_BRANCH]
        );
        this.speaker = new LiveSpeaker({
            said: port.said,
            write: (said) =>
                this.put(
                    livePlace(deps.deviceId),
                    liveToWrite(said, deps.clockOffset())
                ),
            setTimer,
            clearTimer,
        });
        this.stopSaying = port.onSaid((now) =>
            now ? this.speaker.now() : this.speaker.changed()
        );
    }

    /** `ready`, and the network there. */
    start(): void {
        this.streams.start();
        this.speaker.changed();
    }

    pause(): void {
        this.streams.pause();
    }

    /** Final. */
    stop(): void {
        this.over = true;
        this.stopSaying();
        this.speaker.stop();
        this.streams.stop();
        this.forgetTimer();
        this.devices.clear();
        this.deps.port.heard([]);
    }

    /** Sealed for its place, by Firebase's clock. */
    private async put(place: string, value: unknown): Promise<void> {
        const { deviceId, key } = this.deps;
        const session = this.deps.session();
        const kept = await this.deps.update(session, ['users', session.uid], {
            [place]: {
                v: seal(value, key, place),
                at: this.now() + this.deps.clockOffset(),
                by: deviceId,
            },
        });
        if (kept !== session) this.deps.keepSession(kept);
    }

    /**
     * « Continuer ici » on his phone. A stream opened again says its whole
     * branch again: an ask of before must never close his film.
     */
    private async answer(ask: LiveAsk): Promise<void> {
        const { deps } = this;
        const asked = `${ask.at} ${ask.by}`;
        const age = this.now() + deps.clockOffset() - ask.at;
        if (asked === this.asked || Math.abs(age) > LIVE_ASK_MS) return;
        this.asked = asked;
        try {
            const film = await deps.port.take();
            // First: « Compte plein » over there must know its place is free.
            await this.speaker.now();
            if (this.over) return;
            await this.put(
                liveGivenOf(firebaseKey(deps.deviceId)),
                liveGiven(ask, film, deps.clockOffset())
            );
        } catch (error) {
            // Not given: his phone says that the PC does not answer.
            deps.log?.('the film asked for could not be given', error);
        }
    }

    private take(event: 'put' | 'patch', data: string): void {
        const change = heardChange(event, data, BACKUP_LIVE_DEPTH);
        if (change === null) return;
        let news = change.whole && this.devices.size > 0;
        if (change.whole) this.devices.clear();
        for (const { path, raw, at, by } of change.places) {
            if (by !== null && isLiveAsk(path, this.deps.deviceId))
                void this.answer({ by, at });
            const device = liveDeviceOf(path, this.deps.deviceId);
            if (device === null) continue;
            news = true;
            try {
                const place = livePlaceOf(device);
                const value = openSealed(raw['v'], this.deps.key, place);
                this.devices.set(device, { value, at });
            } catch {
                // Sealed with the password of before: not known any more.
                this.devices.delete(device);
            }
        }
        if (news) this.tell();
    }

    private tell(): void {
        this.forgetTimer();
        const clock = {
            offsetMs: this.deps.clockOffset(),
            nowMs: this.now(),
        };
        const heard = [...this.devices].map(([device, { value, at }]) =>
            heardLive(device, value, at, clock)
        );
        const ends = heard
            .filter(livePlays)
            .map(({ playsUntil }) => playsUntil - clock.nowMs);
        if (ends.length > 0)
            this.timer = (this.deps.setTimer ?? backupSetTimer)(
                () => this.tell(),
                Math.min(...ends)
            );
        this.deps.port.heard(heard);
    }

    private forgetTimer(): void {
        if (this.timer !== null)
            (this.deps.clearTimer ?? backupClearTimer)(this.timer);
        this.timer = null;
    }
}
