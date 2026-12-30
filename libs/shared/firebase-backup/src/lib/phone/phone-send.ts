/**
 * What Hugo did on the phone, sent to his backup (the mobile app, 5.1; Hugo,
 * 23 Dec 2026 at 03:22: « Je ne veux plus du tout que l'application mobile
 * passe par le PC. »): his favourites, what he watched, where he stopped, the
 * categories he hides, at the same places as the PC's and by the same send
 * (`sendMarks`). None of them is sealed on the PC either (`backup-sender.ts`);
 * his lists are (`phone-send-lists`).
 *
 * The phone does not listen to Firebase all day as the PC does: before a send,
 * it reads the date of each place it is about to write, and what is newer
 * there stays. A gesture made during a send waits for the next one: its place
 * was not read.
 */
import {
    sendMarks,
    type BackupSendResult,
    type SendableMark,
    type SendMarksDeps,
} from '../backup-send';
import { children, isRecord, type Tree } from '../backup-tree';
import { firebaseKey } from '../firebase-key';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from '../firebase-rest-client';
import { PHONE_BACKUP_BRANCHES } from './phone-read';

export type PhoneMarkKind = 'favorite' | 'recent' | 'position' | 'category';

export interface PhoneMark extends SendableMark {
    readonly kind: PhoneMarkKind;
    /** Its account's place in the backup (`phoneHashedSegment` of its id). */
    readonly account: string;
    readonly type: string;
    readonly id: string;
}

/** Past this many, an account's whole branch is one request instead. */
const PLACES_ALONE = 20;

export interface PhoneSendDeps<M extends PhoneMark> extends Pick<
    SendMarksDeps<M>,
    | 'checkKey'
    | 'clearMarks'
    | 'clockOffsetMs'
    | 'deviceId'
    | 'onLocalError'
    | 'onSession'
    | 'stopped'
> {
    readonly client: Pick<FirebaseRestClient, 'read' | 'update'>;
    /** Fresh: the dates are read with it. */
    readonly session: FirebaseSession;
    /** All that may leave now, the oldest first. */
    readonly marks: () => readonly M[];
    /** By the PC's own column names (`backup-items.ts`); `null`: gone. */
    readonly valueOf: (mark: M) => Tree | null;
}

/** The place the PC gives the same title (`backupPath`). */
export function phoneMarkPath(mark: PhoneMark): string {
    const { kind, account, type, id } = mark;
    return [
        PHONE_BACKUP_BRANCHES[kind],
        account,
        firebaseKey(type),
        firebaseKey(id),
    ].join('/');
}

export function sendPhoneMarks<M extends PhoneMark>(
    deps: PhoneSendDeps<M>
): Promise<BackupSendResult> {
    const { marks, ...send } = deps;
    let there: ReadonlyMap<string, number> = new Map();
    let upTo = -1;
    return sendMarks<M>({
        ...send,
        readMarks: (limit) =>
            marks()
                .filter(({ seq }) => seq <= upTo)
                .slice(0, limit),
        pathOf: phoneMarkPath,
        // As the PC's: what playback writes by itself trusts a recent check.
        readsKeyFirst: (kind) => kind === 'favorite' || kind === 'category',
        heard: {
            caughtUp: async () => {
                const waiting = marks();
                // Before the reading: what he does meanwhile is not in it.
                for (const { seq } of waiting) upTo = Math.max(upTo, seq);
                there = await datesThere(deps.client, deps.session, waiting);
            },
            newestAt: (path) => there.get(path),
        },
    });
}

/** When each of these places last changed; a place never written has none. */
async function datesThere(
    client: Pick<FirebaseRestClient, 'read'>,
    session: FirebaseSession,
    marks: readonly PhoneMark[]
): Promise<ReadonlyMap<string, number>> {
    const dates = new Map<string, number>();
    const note = (path: string, at: unknown): void => {
        if (typeof at === 'number') dates.set(path, at);
    };
    const read = async (...path: readonly string[]): Promise<unknown> =>
        (await client.read(session, ['users', session.uid, ...path])).value;
    if (marks.length <= PLACES_ALONE) {
        await Promise.all(
            marks.map(async (mark) => {
                const { kind, account, type, id } = mark;
                const branch = PHONE_BACKUP_BRANCHES[kind];
                note(
                    phoneMarkPath(mark),
                    await read(branch, account, type, id, 'at')
                );
            })
        );
        return dates;
    }
    const accounts = new Map(
        marks.map(({ kind, account }) => {
            const branch = PHONE_BACKUP_BRANCHES[kind];
            return [`${branch}/${account}`, [branch, account]] as const;
        })
    );
    for (const [head, path] of accounts)
        for (const [type, titles] of children(await read(...path)))
            for (const [id, place] of children(titles))
                if (isRecord(place)) note(`${head}/${type}/${id}`, place['at']);
    return dates;
}
