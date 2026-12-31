/**
 * The phone hears what Hugo does on his PCs and his tablet as it happens (the
 * mobile app, 5.1): one stream for each branch he uses all day — favourites,
 * history, places in a film, categories —, as the PC does (`BackupStreams`).
 * No more than these four: Firebase speaks HTTP/1.1, and a page opens six
 * connections at most to one address; at the seventh nothing passes any more,
 * not even a send. The accounts and the settings are read at each opening.
 *
 * Nothing is applied from here. What the streams brought is held: the app takes
 * each place that came by itself (`news`), and a reading (`readPhoneBackup`) or
 * a send (`sendPhoneMarks`) finds these four branches there with no request
 * (`reading`).
 */
import { BACKUP_SEND_CATCH_UP_MS, BackupCatchUp } from '../backup-catchup';
import {
    backupClearTimer,
    backupSetTimer,
    BackupStreams,
    type BackupStreamsDeps,
} from '../backup-streams';
import { isRecord, type Tree } from '../backup-tree';
import { pathKey, type FirebaseRestClient } from '../firebase-rest-client';
import { heardChange, treeOf, type HeardPlace } from '../stream-places';
import {
    childAt,
    PHONE_BACKUP_BRANCHES,
    type BackupChild,
    type BackupChildKind,
} from './phone-read';

const LISTENED_KINDS: readonly BackupChildKind[] = [
    'favorite',
    'recent',
    'position',
    'category',
];

/** The branches listened to, one stream each. */
export const PHONE_LISTENED: readonly string[] = LISTENED_KINDS.map(
    (kind) => PHONE_BACKUP_BRANCHES[kind]
);

/** `<account>/<type>/<id>`, for the four of them. */
const PLACE_DEPTH = 3;

/** What reads Firebase: the network, or what was heard. */
export type PhoneReader = Pick<FirebaseRestClient, 'read'>;

export interface PhoneListenDeps extends Omit<
    BackupStreamsDeps,
    'settled' | 'take'
> {
    /** This phone: what it sent is no news. */
    readonly deviceId: string;
    /** Another device changed something under this branch. */
    readonly news: (branch: string) => void;
}

export interface PhoneReading {
    /** Its reads of the four branches are what was heard, once caught up. */
    readonly client: PhoneReader;
    /** Its settings may be those of the reading before (`reading`). */
    readonly kept?: boolean;
    /** The app holds what it read: it is no news any more. */
    readonly taken: () => void;
}

/** What other devices changed, that the app does not hold yet. */
export interface PhoneNews {
    /** The last word of each place, by account (its place in the backup). */
    readonly children: ReadonlyMap<string, readonly BackupChild[]>;
    /** More changed than these say: a whole reading alone tells it. */
    readonly partly: boolean;
    /** The app holds these: they are no news any more. */
    readonly taken: () => void;
}

interface Heard {
    readonly trees: ReadonlyMap<string, Tree>;
    readonly upTo: number;
}

interface Came {
    readonly kind: BackupChildKind;
    readonly place: HeardPlace;
    /** `heard`, as it came. */
    readonly heard: number;
}

export class PhoneListen {
    private readonly streams: BackupStreams;
    private readonly catchUp: BackupCatchUp;
    /** What each branch holds now, by `<account>/<type>/<id>`. */
    private readonly held = new Map<string, Map<string, HeardPlace>>();
    /** The other branches, as the last reading found them. */
    private readonly others = new Map<string, unknown>();
    /** What came since the last whole reading, by `<kind>/<place>`. */
    private readonly came = new Map<string, Came>();
    /** Grows with each news. */
    private heard = 0;
    private taken = 0;
    /** The last news no place tells: a branch it could not follow. */
    private lost = 0;

    constructor(private readonly deps: PhoneListenDeps) {
        this.streams = new BackupStreams(
            {
                ...deps,
                take: (name, event, data) => this.take(name, event, data),
                settled: () => this.catchUp.release(),
            },
            PHONE_LISTENED
        );
        this.catchUp = new BackupCatchUp(
            () => this.heldFor() === 0,
            deps.setTimer ?? backupSetTimer,
            deps.clearTimer ?? backupClearTimer
        );
    }

    /** Another device changed something the app does not hold yet. */
    get hasNews(): boolean {
        return this.heard !== this.taken;
    }

    start(): void {
        this.streams.start();
    }

    /** The app is behind: what was heard is kept, to tell what changed since. */
    pause(): void {
        this.streams.pause();
    }

    /** Final. */
    stop(): void {
        this.streams.stop();
    }

    /** What the app can take by itself, place by place, with no reading. */
    news(): PhoneNews {
        const all = new Map<string, BackupChild[]>();
        for (const { kind, place, heard } of this.came.values()) {
            if (heard <= this.taken) continue;
            const [account, type, id] = place.path;
            const child = childAt(kind, type, id, place.raw);
            // A whole reading leaves it out too.
            if (child === null) continue;
            const own = all.get(account);
            if (own === undefined) all.set(account, [child]);
            else own.push(child);
        }
        const upTo = this.heard;
        return {
            children: all,
            partly: this.lost > this.taken,
            taken: () => {
                this.taken = Math.max(this.taken, upTo);
            },
        };
    }

    /**
     * For one reading, or one send. A branch not heard (no stream, or none
     * answered in time) is read through `client`.
     *
     * @param kept only the news are wanted: the branches with no stream are as
     * the last reading found them, not one request leaves.
     */
    reading(client: PhoneReader, kept = false): PhoneReading {
        // Once for the whole reading: its four branches at the same moment.
        let heard: Promise<Heard> | null = null;
        let upTo = this.taken;
        const now = (): Promise<Heard> =>
            (heard ??= this.now().then((all) => {
                upTo = all.upTo;
                return all;
            }));
        const read: PhoneReader['read'] = async <T = unknown>(
            session: Parameters<PhoneReader['read']>[0],
            path: readonly string[]
        ) => {
            // users/<uid>/<branch>/…
            const [, , branch, ...inside] = path;
            if (PHONE_LISTENED.includes(branch)) {
                const tree = (await now()).trees.get(branch);
                return tree === undefined
                    ? client.read<T>(session, path)
                    : { value: valueAt(tree, inside) as T | null, session };
            }
            const name = path.join('/');
            if (kept && this.others.has(name))
                return { value: this.others.get(name) as T | null, session };
            const reply = await client.read<T>(session, path);
            this.others.set(name, reply.value);
            return reply;
        };
        return {
            client: { read },
            kept,
            taken: () => {
                // Not a word more: a place the app took by itself since this
                // reading began, it may have put back as it was.
                this.taken = upTo;
                for (const [name, { heard: at }] of this.came)
                    if (at <= upTo) this.came.delete(name);
            },
        };
    }

    /** Waits for the streams opening, a few seconds at most. */
    private async now(): Promise<Heard> {
        const left = this.heldFor();
        if (left > 0) await this.catchUp.wait(left);
        const trees = new Map<string, Tree>();
        for (const [name, places] of this.held)
            // Its stream is cut: it may have changed since.
            if (this.streams.caughtUp(name))
                trees.set(name, treeOf(places.values()));
        return { trees, upTo: this.heard };
    }

    private heldFor(): number {
        return this.streams.heldFor(BACKUP_SEND_CATCH_UP_MS);
    }

    private take(name: string, event: 'put' | 'patch', data: string): void {
        const change = heardChange(event, data, PLACE_DEPTH);
        const before = this.held.get(name);
        const now = change?.whole ? new Map<string, HeardPlace>() : before;
        if (
            change === null ||
            now === undefined ||
            change.odd > 0 ||
            (!change.whole && change.erased > 0)
        ) {
            // Not one of our changes: read as it is, until it opens again.
            this.held.delete(name);
            this.heard += 1;
            this.lost = this.heard;
            this.deps.news(name);
            return;
        }
        const kind = LISTENED_KINDS[PHONE_LISTENED.indexOf(name)];
        const heard = this.heard + 1;
        for (const place of change.places) {
            const id = place.path.join('/');
            // Opened again, a stream says its whole branch: a date it did not
            // have is what changed meanwhile.
            if (place.by === this.deps.deviceId)
                this.came.delete(`${kind}/${id}`);
            else if (before?.get(id)?.at !== place.at) {
                this.came.set(`${kind}/${id}`, { kind, place, heard });
                this.heard = heard;
            }
            now.set(id, place);
        }
        this.held.set(name, now);
        if (this.heard === heard) this.deps.news(name);
    }
}

function valueAt(tree: Tree, inside: readonly string[]): unknown {
    let node: unknown = tree;
    for (const segment of inside)
        node = isRecord(node) ? node[pathKey(segment)] : undefined;
    // As Firebase says a place never written, or an empty branch.
    if (node === undefined) return null;
    return isRecord(node) && Object.keys(node).length === 0 ? null : node;
}
