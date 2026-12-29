/**
 * What a change of the backup's password reads first: each live place of the
 * sealed branches (backup-password-change.ts).
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import { BACKUP_BRANCHES, backupBranch, isSealedKind } from './backup-sender';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/** The change under way: its client, `users/<uid>`, its latest session. */
interface Reading {
    readonly deps: { readonly client: Pick<FirebaseRestClient, 'read'> };
    readonly base: readonly string[];
    session: FirebaseSession;
}

export interface LivePlace {
    /** `<branch>/<segment>`: where it lives, and what it is sealed for. */
    readonly place: string;
    readonly v: unknown;
    /** `at` and `by` as read: another PC's write changes them. */
    readonly mark: string;
}

/**
 * Each sealed kind's branch (`isSealedKind`): `accounts`, then each `sealed`
 * module's.
 */
function sealedBranches(): string[] {
    const kinds = Object.keys(BACKUP_BRANCHES);
    for (const module of BACKUP_KIND_MODULES) kinds.push(module.kind);
    const branches: string[] = [];
    for (const kind of kinds) {
        const branch = backupBranch(kind);
        if (
            isSealedKind(kind) &&
            branch !== undefined &&
            branches.indexOf(branch) < 0
        )
            branches.push(branch);
    }
    return branches;
}

/**
 * The places of a branch that hold a value and a date: a deleted one counts
 * as none, even with a `v` left; one without its date is not read, as the
 * restore.
 */
function livePlaces(branch: string, tree: unknown): LivePlace[] {
    const out: LivePlace[] = [];
    if (typeof tree !== 'object' || tree === null) return out;
    const children = tree as Record<string, unknown>;
    for (const segment of Object.keys(children)) {
        const raw = children[segment];
        if (typeof raw !== 'object' || raw === null) continue;
        const place = raw as Record<string, unknown>;
        const at = place['at'];
        // As the restore (backup-restore.ts): a place without its date is not read.
        if (typeof at !== 'number' || !Number.isFinite(at)) continue;
        const v = place['v'];
        if (place['deleted'] === true || v === undefined || v === null)
            continue;
        out.push({
            place: `${branch}/${segment}`,
            v,
            mark: JSON.stringify([at, place['by']]),
        });
    }
    return out;
}

/**
 * Each live place of the sealed branches, as Firebase holds them now (the
 * branches read together).
 */
export async function readLive(run: Reading): Promise<LivePlace[]> {
    const session = run.session;
    const branches = sealedBranches();
    const replies = await Promise.all(
        branches.map((branch) =>
            run.deps.client.read(session, [...run.base, branch])
        )
    );
    const out: LivePlace[] = [];
    replies.forEach((reply, i) => {
        run.session = reply.session;
        for (const live of livePlaces(branches[i], reply.value)) out.push(live);
    });
    return out;
}
