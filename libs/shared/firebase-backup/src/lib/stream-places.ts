/**
 * 3R-FIREBASE-ECOUTE-DIRECT: what one `put` or `patch` of a branch's stream
 * changed, as places (`backup-send.ts`: `{ at, by, v }` or
 * `{ at, by, deleted: true }`) — at `<account>/<type>/<id>` for the kinds
 * kept under an account, at `<key>` for the accounts and the sealed kinds —
 * then those places as the branch's tree, as `client.read` gives it to a
 * read-back. The same for the PC (`backup-listen.ts`) and the phone
 * (`phone/phone-listen.ts`).
 *
 * Firebase's events (https://firebase.google.com/docs/database/rest/retrieve-data):
 * `put` `{ path, data }` replaces what is at `path`; `patch` `{ path, data }`
 * replaces each key of `data` under `path` (a key may hold several
 * segments, `a/b/c`, for a multi-path update). `null` erases.
 */
import { isRecord, type Tree } from './backup-tree';

/** One place an event brought, by its path under the branch (Firebase keys). */
export interface HeardPlace {
    readonly path: readonly string[];
    readonly raw: Record<string, unknown>;
    /** Its date (`changedAt` of the device that sent it), ms since 1970. */
    readonly at: number;
    /** The device that sent it (`deviceId`); `null` when unsaid. */
    readonly by: string | null;
}

export interface HeardChange {
    readonly places: HeardPlace[];
    /** The branch from its root, all it holds now: a stream's first event. */
    readonly whole: boolean;
    /** Places erased whole (`null`): nothing applied, as at a start. */
    erased: number;
    /** Changes inside a place, or not a place: never written by the app. */
    odd: number;
}

/** The places of one event; `null` when its data is not `{ path, data }`. */
export function heardChange(
    event: 'put' | 'patch',
    text: string,
    depth: number
): HeardChange | null {
    let message: unknown;
    try {
        message = JSON.parse(text) as unknown;
    } catch {
        return null;
    }
    if (!isRecord(message) || typeof message['path'] !== 'string') return null;
    const base = segments(message['path']);
    const data = message['data'];
    const change: HeardChange = {
        places: [],
        whole: event === 'put' && base.length === 0,
        erased: 0,
        odd: 0,
    };
    if (event === 'put') {
        collect(base, data, depth, change);
        return change;
    }
    if (!isRecord(data)) return null;
    for (const key of Object.keys(data))
        collect(base.concat(segments(key)), data[key], depth, change);
    return change;
}

/**
 * 3R-FIREBASE-ECOUTE-SANS-DOUBLE: the places of a branch's whole tree, as a
 * read-back got it — cut as a `put` at the branch's root (its stream's first
 * event) would be.
 */
export function placesOf(tree: unknown, depth: number): HeardPlace[] {
    const change: HeardChange = { places: [], whole: true, erased: 0, odd: 0 };
    collect([], tree, depth, change);
    return change.places;
}

function segments(path: string): string[] {
    return path.split('/').filter((segment) => segment !== '');
}

function collect(
    path: string[],
    value: unknown,
    depth: number,
    change: HeardChange
): void {
    if (value === null || value === undefined) {
        change.erased += 1;
        return;
    }
    if (path.length > depth || !isRecord(value)) {
        change.odd += 1;
        return;
    }
    if (path.length < depth) {
        for (const name of Object.keys(value))
            collect(path.concat([name]), value[name], depth, change);
        return;
    }
    const at = value['at'];
    if (typeof at !== 'number' || !Number.isFinite(at)) {
        change.odd += 1;
        return;
    }
    const by = typeof value['by'] === 'string' ? value['by'] : null;
    change.places.push({ path, raw: value, at, by });
}

/** The places as their branch's tree (what `client.read` gives). */
export function treeOf(
    places: Iterable<{
        readonly path: readonly string[];
        readonly raw: unknown;
    }>
): Tree {
    const tree: Tree = {};
    for (const place of places) {
        let node = tree;
        const last = place.path.length - 1;
        for (let i = 0; i < last; i++) {
            const name = place.path[i];
            const next = node[name];
            if (!isRecord(next)) node[name] = {};
            node = node[name] as Tree;
        }
        node[place.path[last]] = place.raw;
    }
    return tree;
}
