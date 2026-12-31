/**
 * The lists Hugo changed on the phone, sent to his backup (the mobile app,
 * 5.1): the titles taken off his Home page, his own lists of films, the
 * channels he hides. The PC keeps each as one setting (`lists.<name>`),
 * sealed at a hashed place (`backup-kind-setting.ts`), and so does this.
 *
 * Not as a favourite leaves (`phone-send.ts`), where the latest of the two
 * stays alone: a channel hidden here would be lost as soon as a PC hid another
 * one. The list there is read first and joined with the phone's; it is written
 * only when the phone says something more, and dated after the one it
 * replaces. A PC that writes at the same moment joins it in turn, as it does
 * with another PC's.
 */
import {
    sendMarks,
    type BackupSendResult,
    type SendableMark,
    type SendMarksDeps,
} from '../backup-send';
import { isRecord, placeOf } from '../backup-tree';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from '../firebase-rest-client';
import { openOnPhone, phoneHashedSegment, sealOnPhone } from './phone-crypto';
import { PHONE_BACKUP_BRANCHES } from './phone-read';

export interface PhoneListsDeps<M extends SendableMark> extends Pick<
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
    /** Fresh: the lists there are read with it. */
    readonly session: FirebaseSession;
    readonly key: CryptoKey;
    /** One a list, at most. */
    readonly marks: () => readonly M[];
    /** The setting's name on the PC (`lists.homeHidden`). */
    readonly nameOf: (mark: M) => string;
    /**
     * The text to write, once joined with the one there (`null`: none yet);
     * `null`: the one there says it all already.
     */
    readonly joined: (mark: M, theirs: string | null) => string | null;
    readonly now?: () => number;
}

interface Ready {
    readonly path: string;
    /** `null`: nothing to write. */
    readonly text: string | null;
    readonly changedAt: number;
}

export function sendPhoneLists<M extends SendableMark>(
    deps: PhoneListsDeps<M>
): Promise<BackupSendResult> {
    const { marks, key, nameOf, joined, now = Date.now, ...send } = deps;
    /** By the mark's `seq`: a change made meanwhile waits for the next send. */
    const ready = new Map<number, Ready>();

    const look = async (mark: M): Promise<Ready> => {
        const segment = await phoneHashedSegment(nameOf(mark));
        const branch = PHONE_BACKUP_BRANCHES.setting;
        const path = `${branch}/${segment}`;
        const { value } = await deps.client.read(deps.session, [
            'users',
            deps.session.uid,
            branch,
            segment,
        ]);
        const place = placeOf(value);
        // Never under the date there, or a PC would take this for older.
        const changedAt = Math.max(
            now(),
            (place?.at ?? 0) + 1 - (deps.clockOffsetMs ?? 0)
        );
        const none = value === null || place?.deleted === true;
        const theirs = none ? null : await listText(place?.v, key, path);
        // Damaged, or sealed with a newer key (`checkKey` says it): it stays.
        const text = theirs === undefined ? null : joined(mark, theirs);
        return { path, text, changedAt };
    };

    return sendMarks<M>({
        ...send,
        readMarks: (limit) => {
            const waiting: M[] = [];
            for (const mark of marks()) {
                const looked = ready.get(mark.seq);
                if (looked !== undefined)
                    waiting.push({ ...mark, changedAt: looked.changedAt });
            }
            return waiting.slice(0, limit);
        },
        pathOf: ({ seq }) => ready.get(seq)?.path ?? null,
        valueOf: async (mark, path) => {
            const text = ready.get(mark.seq)?.text ?? null;
            if (text === null) return null;
            // As the PC's base keeps it: the page's text, in JSON once more.
            const item = { json: JSON.stringify(text), id: nameOf(mark) };
            return sealOnPhone(item, key, path);
        },
        // Sealed: with a key of before, no PC would open it any more.
        readsKeyFirst: () => true,
        heard: {
            caughtUp: async () => {
                // As they are now: what comes during the readings waits.
                for (const mark of [...marks()])
                    ready.set(mark.seq, await look(mark));
            },
            newestAt: () => undefined,
        },
    });
}

/** `undefined`: it cannot be read. */
async function listText(
    sealed: unknown,
    key: CryptoKey,
    path: string
): Promise<string | undefined> {
    try {
        const item = await openOnPhone(sealed, key, path);
        const json = isRecord(item) ? item['json'] : undefined;
        const text: unknown =
            typeof json === 'string' ? JSON.parse(json) : undefined;
        return typeof text === 'string' ? text : undefined;
    } catch {
        return undefined;
    }
}
