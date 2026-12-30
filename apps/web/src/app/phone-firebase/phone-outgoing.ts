/**
 * What Hugo did on the phone leaves for his Firebase backup (the mobile app,
 * 5.1): a favourite, a title watched, a place in a film, a category, one of
 * his lists (`phone-lists`), his PCs and his tablet have it at once. The PC's
 * own pieces do it, on the phone's gestures (`phone-gestures`): the first
 * leaves at once, then one send every 30 s at most while a film plays
 * (`BackupSchedule`); dated by Firebase's clock (`BackupClock`); nothing
 * written once his password changed elsewhere (`BackupCheckGuard`), nor over
 * what is newer there (`sendPhoneMarks`, `sendPhoneLists`).
 *
 * Loaded with the first thing to send: the launch never waits for it.
 */
import { Injector } from '@angular/core';
import { PlaylistsService, USER_DATA_STORAGE } from '@iptvnator/services';
import {
    BackupCheckGuard,
    BackupClock,
    BackupSchedule,
    FirebaseBackupError,
    FirebaseRestClient,
    needsSignIn,
    type BackupSendResult,
    type FirebaseSession,
} from '@iptvnator/shared/firebase-backup';
import {
    isRightPhoneKey,
    phoneKeyFrom,
    sendPhoneLists,
    sendPhoneMarks,
    type PhoneMark,
} from '@iptvnator/shared/firebase-backup/phone';
import { createRandomId, type Playlist } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type {
    PhoneFirebaseAddress,
    PhoneFirebaseConnection,
} from './phone-firebase';
import {
    clearGestures,
    waitingGestures,
    type PhoneGesture,
} from './phone-gestures';
import { accountMark, readHeardPlaces } from './phone-heard-places';
import {
    accountNames,
    joinedList,
    type PhoneAccountNames,
} from './phone-lists';
import { phoneValues } from './phone-values';

const DEVICE_KEY = 'aurora:phone-firebase-device';

/** A title's gesture, and its account's place in the backup. */
type Outgoing = PhoneGesture & PhoneMark;

const isList = ({ kind }: PhoneGesture): boolean => kind === 'list';

export interface PhoneSenderHost {
    /** As it is now; `null`: he left this backup, nothing leaves any more. */
    readonly connection: () => PhoneFirebaseConnection | null;
    /** Renewed: to keep, or each send would renew it again. */
    readonly onSession: (session: FirebaseSession) => void;
    /** Only signing in again ends it: this sender sends nothing more. */
    readonly onRefused: (error: string) => void;
    /** Reads what the app heard of his PCs (`phone-listening`), if it does. */
    readonly heard?: (client: PhoneReader) => PhoneReader | undefined;
}

type PhoneReader = Pick<FirebaseRestClient, 'read'>;

const NOTHING: BackupSendResult = {
    sent: 0,
    skipped: 0,
    left: false,
    error: null,
};

export class PhoneSender {
    private readonly client: FirebaseRestClient;
    private readonly clock: BackupClock;
    private readonly schedule: BackupSchedule;
    private guard: {
        readonly key: string;
        readonly check: BackupCheckGuard;
    } | null = null;
    private session: FirebaseSession | null = null;

    /** @param owner whose gestures these are (`gesturesOwner`). */
    constructor(
        readonly owner: string,
        private readonly injector: Injector,
        address: PhoneFirebaseAddress,
        private readonly host: PhoneSenderHost
    ) {
        const { apiKey, databaseUrl } = address;
        this.client = new FirebaseRestClient({ apiKey, databaseUrl });
        this.clock = new BackupClock({
            now: Date.now,
            // Not measured, the last gap stays, and nobody reads a phone's log.
            log: () => undefined,
            client: () => (this.session === null ? null : this.client),
            session: () => this.session as FirebaseSession,
            onSession: (session) => this.renewed(session),
            deviceId: phoneDeviceId,
        });
        this.schedule = new BackupSchedule({
            send: () => this.send(),
            onResult: ({ error }) => {
                if (error !== null && needsSignIn(error)) host.onRefused(error);
            },
        });
    }

    /** One more gesture waits. */
    changed(): void {
        this.schedule.changed();
    }

    /** The app opens, or goes behind: all that waits, now. */
    async flush(): Promise<void> {
        await this.schedule.flushNow();
    }

    /** The internet is back: a send that failed is tried again now. */
    retry(): void {
        this.schedule.retryNow();
    }

    stop(): void {
        this.schedule.stop();
    }

    private async send(): Promise<BackupSendResult> {
        const connection = this.host.connection();
        if (connection === null) return NOTHING;
        const { places, names } = await this.accounts(connection.session.uid);
        let values = phoneValues(this.storage);
        const marks = (): Outgoing[] => {
            // Read again: what he did meanwhile is in the lists.
            values = phoneValues(this.storage);
            const ready: Outgoing[] = [];
            for (const gesture of waitingGestures(this.owner)) {
                const { kind } = gesture;
                const account = places.get(gesture.playlistId);
                if (kind === 'list' || account === undefined) continue;
                if (gesture.op === 'put' && values(gesture) === 'waits')
                    continue;
                ready.push({ ...gesture, kind, account });
            }
            return ready;
        };
        const lists = () => waitingGestures(this.owner).filter(isList);
        if (marks().length === 0 && lists().length === 0) return NOTHING;

        let key: CryptoKey;
        try {
            this.session = connection.session;
            key = await phoneKeyFrom(connection.key);
            const session = await this.client.fresh(connection.session);
            if (session !== connection.session) this.renewed(session);
            if (this.clock.stale()) await this.clock.measure();
        } catch (error) {
            const known = error instanceof FirebaseBackupError;
            return {
                ...NOTHING,
                left: true,
                error: known ? error.code : 'local',
            };
        }
        const guard = this.guardOf(connection.key);
        const { client } = this;
        const shared = {
            onSession: (session: FirebaseSession) => this.renewed(session),
            deviceId: phoneDeviceId(),
            clockOffsetMs: this.clock.offsetMs,
            clearMarks: (sent: readonly PhoneGesture[]) =>
                clearGestures(this.owner, sent),
            checkKey: (session: FirebaseSession, readNow: boolean) =>
                guard.check(session, readNow),
            stopped: () => this.host.connection()?.key !== connection.key,
        };
        const titles = await sendPhoneMarks({
            ...shared,
            client: {
                // The dates of the places it writes, known already while the
                // app hears his PCs: not one request more.
                read: (this.host.heard?.(client) ?? client).read.bind(client),
                update: client.update.bind(client),
            },
            session: this.session,
            marks,
            valueOf: (mark) => {
                const value = values(mark);
                return value === 'waits' ? null : value;
            },
        });
        if (titles.error !== null || titles.cancelled || lists().length === 0)
            return titles;
        const listed = await sendPhoneLists({
            ...shared,
            client,
            session: this.session,
            key,
            marks: lists,
            nameOf: ({ id }) => `lists.${id}`,
            joined: ({ id }, theirs) => joinedList(id, theirs, names),
        });
        return {
            ...listed,
            sent: titles.sent + listed.sent,
            skipped: titles.skipped + listed.skipped,
            left: titles.left || listed.left,
        };
    }

    private get storage() {
        return this.injector.get(USER_DATA_STORAGE);
    }

    private renewed(session: FirebaseSession): void {
        this.session = session;
        this.host.onSession(session);
    }

    /**
     * Where each account of this phone is in the backup, and its name there,
     * as the last reading found them. One the backup has not yet: what he did
     * there waits. One that left this phone: what he did there goes.
     */
    private async accounts(uid: string): Promise<{
        readonly places: ReadonlyMap<string, string>;
        readonly names: PhoneAccountNames;
    }> {
        const accounts = (await firstValueFrom(
            this.injector.get(PlaylistsService).getAllPlaylists()
        )) as readonly Playlist[];
        const known = readHeardPlaces(uid);
        const here = new Map<string, readonly string[]>();
        const places = new Map<string, string>();
        for (const account of accounts) {
            const mark = accountMark(account);
            if (mark === null) continue;
            here.set(account._id, known.ids[mark] ?? []);
            // Two accounts of the PC may be one here: the first has them all.
            const place = known.places[mark]?.[0];
            if (place !== undefined) places.set(account._id, place);
        }
        // Not one account at all: nothing says that they left.
        if (here.size > 0)
            clearGestures(
                this.owner,
                waitingGestures(this.owner).filter(
                    (gesture) =>
                        !isList(gesture) && !here.has(gesture.playlistId)
                )
            );
        return { places, names: accountNames(here) };
    }

    /** Another key, another check: nothing trusted from the one before. */
    private guardOf(key: string): BackupCheckGuard {
        if (this.guard?.key !== key)
            this.guard = {
                key,
                check: new BackupCheckGuard(this.client, async (check) =>
                    isRightPhoneKey(check, await phoneKeyFrom(key))
                ),
            };
        return this.guard.check;
    }
}

/** This phone, written beside each change; nothing of his is in it. */
export function phoneDeviceId(): string {
    try {
        const kept = localStorage.getItem(DEVICE_KEY);
        if (kept) return kept;
        const id = `phone-${createRandomId()}`;
        localStorage.setItem(DEVICE_KEY, id);
        return id;
    } catch {
        // No room left: a name for this once.
        return `phone-${createRandomId()}`;
    }
}
