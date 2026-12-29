/**
 * Hugo's backup as Firebase hands it back, read place by place: the same code
 * for the PC's read-back (`backup-restore.ts`, electron-backend) and for the
 * app of the phone (`phone/phone-read.ts`). Its layout under `users/<uid>` is
 * written at the top of `backup-sender.ts`.
 */
import { fromFirebaseKey } from './firebase-key';

/**
 * The prefix of a hashed segment (`%h` + the sha-256 of its text, in
 * hexadecimal): `firebaseKey` never writes it.
 */
export const BACKUP_HASH_PREFIX = '%h';

export interface Place {
    readonly at: number;
    readonly deleted: boolean;
    readonly v: unknown;
}

export type Tree = Record<string, unknown>;

export const isRecord = (value: unknown): value is Tree =>
    typeof value === 'object' && value !== null;

/** The children of a node; an array (keys read as indexes) keeps its holes out. */
export function children(node: unknown): [string, unknown][] {
    const out: [string, unknown][] = [];
    if (!isRecord(node)) return out;
    for (const name of Object.keys(node)) {
        const child = node[name];
        if (child !== null && child !== undefined) out.push([name, child]);
    }
    return out;
}

export function placeOf(raw: unknown): Place | null {
    if (!isRecord(raw)) return null;
    const at = raw['at'];
    if (typeof at !== 'number' || !Number.isFinite(at)) return null;
    if (raw['deleted'] === true) return { at, deleted: true, v: undefined };
    if (raw['v'] === undefined || raw['v'] === null) return null;
    return { at, deleted: false, v: raw['v'] };
}

/** An opened value without its `id` (the key, kept apart). */
export function withoutId(tree: Tree): Tree {
    const value: Tree = {};
    for (const name of Object.keys(tree)) {
        if (name !== 'id') value[name] = tree[name];
    }
    return value;
}

/**
 * Of what an account holds (`<branch>/<account>/<type>/<id>`): the value's
 * own fields equal to its type and its id, for a segment that was hashed.
 */
export const BACKUP_KEY_FIELDS = {
    favorite: ['type', 'xtream_id'],
    recent: ['type', 'xtream_id'],
    position: ['content_type', 'content_xtream_id'],
    category: ['type', 'xtream_id'],
} as const;

/**
 * The text a segment was made from. A hashed one cannot be read back: its
 * value says it itself, in `field`; `null` when nothing does (a deletion).
 */
export function segmentText(
    segment: string,
    value: Tree | null,
    field: string
): string | null {
    if (!segment.startsWith(BACKUP_HASH_PREFIX))
        return fromFirebaseKey(segment);
    const own = value === null ? undefined : value[field];
    return own === undefined || own === null ? null : String(own);
}
