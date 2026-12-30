/**
 * The tree the fake Firebase keeps: its paths, its keys, and how a value is
 * written, read and rendered, as the Realtime Database does it.
 */
import type { Stored, StoredNode, Write } from './fake-firebase-limits';

const FORBIDDEN = new Set(['.', '$', '#', '[', ']', '/']);

/** Thrown inside the fake when a body is not what Firebase takes. */
class InvalidData extends Error {}

/** Each place a multi-path PATCH writes; a bad body throws. */
export function patchWrites(base: readonly string[], body: unknown): Write[] {
    if (typeof body !== 'object' || body === null || Array.isArray(body))
        throw new InvalidData();
    const changes = body as Record<string, unknown>;
    const keys = Object.keys(changes);
    const all = new Set(keys);
    return keys.map((key): Write => {
        const segments = key.split('/');
        if (!segments.every(isKey)) throw new InvalidData();
        // « a » and « a/b » in one PATCH: refused, not order-dependent.
        for (let end = 1; end < segments.length; end++)
            if (all.has(segments.slice(0, end).join('/')))
                throw new InvalidData();
        return [[...base, ...segments], normalize(changes[key])];
    });
}

/** The path of a database URL, decoded; `null` when a key is invalid. */
export function parsePath(raw: string): string[] | null {
    try {
        const path = raw
            .split('/')
            .filter((part) => part !== '')
            .map((part) => decodeURIComponent(part));
        return path.every(isKey) ? path : null;
    } catch {
        return null;
    }
}

/** What the database takes as a key — written apart from the client's. */
export function isKey(key: string): boolean {
    if (key === '') return false;
    for (const char of key) {
        const code = char.codePointAt(0) ?? 0;
        if (code < 32 || code === 127 || FORBIDDEN.has(char)) return false;
        if (code >= 0xd800 && code <= 0xdfff) return false;
    }
    return true;
}

/** A value as the database keeps it: no `null`, no empty object. */
export function normalize(value: unknown): Stored | null {
    if (value === null) return null;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new InvalidData();
        return value;
    }
    if (typeof value !== 'object') throw new InvalidData();
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 1 && keys[0] === '.sv') {
        if (record['.sv'] !== 'timestamp') throw new InvalidData();
        return Date.now();
    }
    const node = emptyNode();
    for (const key of keys) {
        if (!isKey(key)) throw new InvalidData();
        const child = normalize(record[key]);
        if (child !== null) node[key] = child;
    }
    return Object.keys(node).length > 0 ? node : null;
}

export function getAt(
    node: Stored | null,
    path: readonly string[]
): Stored | null {
    let here = node;
    for (const key of path) {
        if (here === null || typeof here !== 'object' || !hasOwn(here, key))
            return null;
        here = here[key];
    }
    return here;
}

/** The tree with `value` at `path` (`null` erases); empty nodes pruned. */
export function put(
    node: Stored | null,
    path: readonly string[],
    value: Stored | null
): Stored | null {
    if (path.length === 0) return value;
    const [head, ...rest] = path;
    const children = emptyNode();
    if (node !== null && typeof node === 'object')
        Object.assign(children, node);
    const below = hasOwn(children, head) ? children[head] : null;
    const child = put(below, rest, value);
    if (child === null) delete children[head];
    else children[head] = child;
    return Object.keys(children).length > 0 ? children : null;
}

/** As the database answers: array-like objects become arrays. */
export function render(node: Stored | null): unknown {
    if (node === null || typeof node !== 'object') return node;
    const keys = Object.keys(node);
    const indexes = keys.map((key) =>
        /^(?:0|[1-9]\d{0,8})$/.test(key) ? Number(key) : -1
    );
    const top = indexes.reduce((high, index) => Math.max(high, index), -1);
    if (indexes.every((index) => index >= 0) && keys.length * 2 > top + 1) {
        const array = new Array<unknown>(top + 1).fill(null);
        keys.forEach((key, i) => {
            array[indexes[i]] = render(node[key]);
        });
        return array;
    }
    const out = Object.create(null) as Record<string, unknown>;
    for (const key of keys) out[key] = render(node[key]);
    return out;
}

/** No prototype: a `__proto__` key is a key like the others. */
function emptyNode(): StoredNode {
    return Object.create(null) as StoredNode;
}

function hasOwn(node: StoredNode, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(node, key);
}
