/**
 * 3R-FIREBASE-FAUX-UN-OCTET-F2: how long a path the fake Firebase writes,
 * counted as Google's emulator counts it, and its answers past that (apart:
 * `fake-firebase.ts` holds 400 lines at most).
 */
import type { FakeReply as Reply } from './fake-firebase-update';

export type Stored = string | number | boolean | StoredNode;
export interface StoredNode {
    [key: string]: Stored;
}
export type Write = readonly [path: readonly string[], value: Stored | null];

/**
 * The longest path written, in UTF-8 bytes, `users/<uid>` included
 * (3R-FIREBASE-CLE-768-F4) — counted in two ways, `lengthRefusal`.
 */
const MAX_PATH_BYTES = 768;
/**
 * From this many bytes (a « / » between keys) an address alone gets
 * `PATH_TOO_LONG`, whatever the method; shorter, a write past 768 bytes gets
 * its method's own answer, and a DELETE is never refused (Google's emulator,
 * 15 Dec. 2026: a PUT, a PATCH, a DELETE at an address of 770 bytes, then 771).
 */
const PATH_MESSAGE_BYTES = 771;
export const INVALID_DATA: Reply = [
    400,
    { error: "Invalid data; couldn't parse JSON object, array, or value." },
];
/** Google's emulator, word for word: a write at far too long an address… */
const PATH_TOO_LONG: Reply = [
    400,
    {
        error: 'Invalid path: Path specified exceeds the maximum length that can be written (768 bytes).',
    },
];
/** …a PATCH that writes a path too long (a PUT gets `INVALID_DATA`). */
const INVALID_KEY_NAMES: Reply = [
    400,
    {
        error: "Invalid data; couldn't parse JSON object. Are you sending a JSON object with valid key names?",
    },
];

/**
 * A path's length in UTF-8 bytes: its keys', with a « / » between keys and
 * none before the first — or, `slashes` false, no « / » at all.
 */
function pathBytes(path: readonly string[], slashes = true): number {
    const keys = path.reduce(
        (bytes, key) => bytes + Buffer.byteLength(key, 'utf8'),
        0
    );
    return slashes ? keys + Math.max(0, path.length - 1) : keys;
}

/**
 * How far below its place a value reaches, its deepest leaf's path in bytes:
 * with a « / » before each key, or, `slashes` false, none.
 */
function deepestBytes(value: Stored | null, slashes: boolean): number {
    if (value === null || typeof value !== 'object') return 0;
    let deepest = 0;
    for (const key of Object.keys(value)) {
        const below =
            (slashes ? 1 : 0) +
            Buffer.byteLength(key, 'utf8') +
            deepestBytes(value[key], slashes);
        deepest = Math.max(deepest, below);
    }
    return deepest;
}

/**
 * The answer to a write past 768 bytes, as Google's emulator gives it; `null`
 * when every place fits. The emulator counts each leaf a write reaches twice
 * (3R-FIREBASE-FAUX-UN-OCTET-F2: 45 shapes probed at the byte on 14 and 15
 * Dec. 2026, each explained by these two counts and no other):
 * - the address, then the path inside the value, a « / » between keys — a
 *   PATCH's own keys left out: at most 768 bytes;
 * - for a PATCH, the whole path — the address, the key it names, the path
 *   inside the value — without any « / »: at most 768 bytes.
 * So a PATCH at `users/<uid>` may name a key a byte longer than a PUT can. A
 * DELETE is refused by its address alone (`PATH_MESSAGE_BYTES`).
 */
export function lengthRefusal(
    method: string,
    base: readonly string[],
    writes: readonly Write[]
): Reply | null {
    const address = pathBytes(base);
    if (address >= PATH_MESSAGE_BYTES) return PATH_TOO_LONG;
    if (method === 'DELETE') return null;
    const patch = method === 'PATCH';
    const tooLong = ([target, value]: Write): boolean =>
        address + deepestBytes(value, true) > MAX_PATH_BYTES ||
        (patch &&
            pathBytes(target, false) + deepestBytes(value, false) >
                MAX_PATH_BYTES);
    if (!writes.some(tooLong)) return null;
    return patch ? INVALID_KEY_NAMES : INVALID_DATA;
}
