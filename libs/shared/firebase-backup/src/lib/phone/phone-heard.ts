/**
 * The titles Hugo's PCs listened to, read by the phone (the mobile app, 4.7):
 * hours of reading the provider's sheets, already done and already in his
 * backup (`backup-kind-heard.ts`, on the PC). In clear, and about 10 MB for
 * every account: read one account and one type at a time, never with the rest
 * of the backup (`phone-read.ts`).
 *
 * It only reads. What cannot be read is left out: the title stays hidden, as
 * if no PC had heard it.
 */
import { children, isRecord, placeOf, segmentText } from '../backup-tree';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from '../firebase-rest-client';

export const PHONE_HEARD_BRANCH = 'heard';

export type PhoneHeardType = 'movie' | 'series';

/** One title, as the PC keeps it: `HeardFrenchEntry`, its place beside. */
export interface PhoneHeardTitle {
    /** The provider's id. */
    readonly id: number;
    readonly f: boolean;
    readonly v: string;
    readonly n: string;
    readonly t: number;
}

/** `account`: its place in the backup (`phoneHashedSegment` of its id). */
export async function readPhoneHeard(
    client: Pick<FirebaseRestClient, 'read'>,
    session: FirebaseSession,
    account: string,
    type: PhoneHeardType
): Promise<PhoneHeardTitle[]> {
    const { value: tree } = await client.read(session, [
        'users',
        session.uid,
        PHONE_HEARD_BRANCH,
        account,
        type,
    ]);
    const titles: PhoneHeardTitle[] = [];
    for (const [segment, raw] of children(tree)) {
        const place = placeOf(raw);
        // A deleted one holds nothing.
        if (place === null || !isRecord(place.v)) continue;
        const { f, v, n, t } = place.v;
        const id = Number(segmentText(segment, place.v, 'xtream_id'));
        if (
            !Number.isSafeInteger(id) ||
            id <= 0 ||
            typeof v !== 'string' ||
            typeof n !== 'string'
        )
            continue;
        titles.push({ id, f: f === true || f === 1, v, n, t: Number(t) || 0 });
    }
    return titles;
}
