/**
 * What the listening (`backup-listen.ts`) knows of the newest heard at each
 * place: its date (never applied: an older one, an old send arriving late),
 * the accounts' places (whose provider a category has) and, to put back, the
 * place itself.
 *
 * 3R-FIREBASE-ENVOI-COURSE (given by window 5, 8 Dec 2026 at 09:24): two PCs
 * write one place less than a second apart, and the older PATCH reaches
 * Firebase last — Firebase keeps it. Each PC listening heard it older than
 * the newest it holds there and only kept it out; Firebase stayed on the
 * older one, and a PC starting then read it. Now a PC that holds the newest
 * puts it back as it was heard — its date, its PC, its bytes: nothing new is
 * made, so the PCs and Firebase all end on it, and its echo (the same date)
 * changes nothing. Every PC that holds it does (the race is rare: one write
 * more each, the same bytes); never twice at once for one place. A sealed
 * place is put back only if this PC's key opens both — the newest it holds
 * (never one sealed before a password change) and the older one that landed
 * (never over a PC writing with another key: a password changed elsewhere,
 * not yet known here).
 *
 * Only the places last heard are held — `BACKUP_PUT_BACK_HELD` per branch,
 * the oldest let go first — never a whole backup in memory.
 */
import { openSealed } from './backup-crypto';
import type { HeardPlace } from './backup-listen-places';
import { isSealedKind } from './backup-sender';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/** The places held per branch to put back, at most (the last heard). */
export const BACKUP_PUT_BACK_HELD = 2_000;

/** One write under `users/<uid>` (`FirebaseRestClient.update`). */
export type BackupWrite = FirebaseRestClient['update'];

export interface BackupNewestDeps {
    /** None: nothing held, nothing put back (the dates are kept all the same). */
    readonly update?: BackupWrite;
    readonly session: () => FirebaseSession;
    readonly keepSession: (session: FirebaseSession) => void;
    readonly key: Buffer;
    /** Still listening: nothing leaves after a stop. */
    readonly live: () => boolean;
    readonly log: (message: string, error?: unknown) => void;
    /** `BACKUP_PUT_BACK_HELD` by default. */
    readonly held?: number;
}

/** A branch listened to: its name under `users/<uid>`, its kind. */
export interface BackupNewestBranch {
    readonly name: string;
    readonly kind: string;
}

type Place = Record<string, unknown>;

/** A place's id: `<branch>/<path>` — where a send writes it. */
export const placeId = (branch: string, place: HeardPlace): string =>
    `${branch}/${place.path.join('/')}`;

export class BackupNewest {
    /** The accounts' places taken: whose provider a category has. */
    readonly accounts = new Map<string, unknown>();
    private readonly deps: BackupNewestDeps;
    /** The newest date heard at each id. */
    private readonly latest = new Map<string, number>();
    /** By branch: the newest place heard at each id, to put back. */
    private readonly branches = new Map<string, Map<string, Place>>();
    /** Places being put back now: an older one heard meanwhile asks nothing. */
    private readonly sending = new Set<string>();

    constructor(deps: BackupNewestDeps) {
        this.deps = deps;
    }

    /** The newest date heard at `id`. */
    seen(id: string): number | undefined {
        return this.latest.get(id);
    }

    /**
     * `place`, the newest heard at its path (the caller compared: a date is
     * never lowered) — read back, sent by this PC, applied, or Firebase's
     * again at the same date (sealed again by a password change, say).
     */
    keep(branch: BackupNewestBranch, place: HeardPlace): void {
        const id = placeId(branch.name, place);
        this.latest.set(id, place.at);
        if (branch.kind === 'account')
            this.accounts.set(place.path[0], place.raw);
        if (this.deps.update === undefined) return;
        let held = this.branches.get(branch.name);
        if (held === undefined) {
            held = new Map<string, Place>();
            this.branches.set(branch.name, held);
        }
        // Heard again: the last heard, let go last.
        held.delete(id);
        held.set(id, place.raw);
        const limit = this.deps.held ?? BACKUP_PUT_BACK_HELD;
        while (held.size > limit) {
            const oldest = held.keys().next();
            if (oldest.done === true) break;
            held.delete(oldest.value);
        }
    }

    /** Older places heard: kept out, the newest held put back over them. */
    async putBack(
        branch: BackupNewestBranch,
        older: readonly HeardPlace[]
    ): Promise<void> {
        if (older.length === 0) return;
        const deps = this.deps;
        deps.log(`${older.length} older place(s) of ${branch.name} kept out`);
        const update = deps.update;
        const held = this.branches.get(branch.name);
        if (update === undefined || held === undefined) return;
        const sealed = isSealedKind(branch.kind);
        const changes: Record<string, Place> = {};
        const taken: string[] = [];
        let foreign = 0;
        for (const place of older) {
            const id = placeId(branch.name, place);
            const raw = held.get(id);
            if (raw === undefined || this.sending.has(id)) continue;
            if (taken.indexOf(id) >= 0) continue;
            if (
                sealed &&
                !(
                    readable(raw, deps.key, id) &&
                    readable(place.raw, deps.key, id)
                )
            ) {
                foreign += 1;
                continue;
            }
            changes[id] = raw;
            taken.push(id);
        }
        if (foreign > 0)
            deps.log(
                `${foreign} place(s) of ${branch.name} sealed with another key: nothing put back`
            );
        if (taken.length === 0 || !deps.live()) return;
        for (const id of taken) this.sending.add(id);
        try {
            const session = deps.session();
            const kept = await update(session, ['users', session.uid], changes);
            if (kept !== session && deps.live()) deps.keepSession(kept);
            deps.log(
                `${taken.length} newer place(s) of ${branch.name} put back`
            );
        } catch (error) {
            deps.log(
                `${taken.length} newer place(s) of ${branch.name} could not be put back`,
                error
            );
        } finally {
            for (const id of taken) this.sending.delete(id);
        }
    }
}

/**
 * A sealed place this PC's key opens (its `v`, the place's path as AAD), or
 * a removal (nothing sealed in it).
 */
function readable(raw: Place, key: Buffer, id: string): boolean {
    if (raw['deleted'] === true) return true;
    try {
        openSealed(raw['v'], key, id);
        return true;
    } catch {
        return false;
    }
}
