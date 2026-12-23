/**
 * The Realtime Database's keys and the paths of a PATCH: pure functions, used
 * by `firebase-rest-client.ts` (which exports the two keys' too).
 */

/** Escaped by `firebaseKey`; `%` because it is the escape itself. */
const ESCAPED_CHARS = '.$#[]/%';
/** Refused in a database key (plus the control characters). */
const FORBIDDEN_KEY_CHARS = '.$#[]/';

/**
 * Makes any text a valid Realtime Database key, reversibly:
 * `fromFirebaseKey(firebaseKey(x)) === x`, and two texts never share a key.
 * - `.` `$` `#` `[` `]` `/`, the control characters (0-31, 127) and `%`
 *   itself become `%XX`;
 * - a lone surrogate, which has no UTF-8 form (and makes
 *   `encodeURIComponent` throw), becomes `%uXXXX`;
 * - the empty text becomes `%` alone, which no other text gives;
 * - a key made only of digits gets its first digit escaped: the database
 *   returns an object whose keys all look like array indexes as a JSON
 *   array with `null` holes (Firebase blog, « Best Practices: Arrays in
 *   Firebase »), and Xtream ids are numbers.
 */
export function firebaseKey(raw: string): string {
    if (raw === '') return '%';
    let key = '';
    for (let i = 0; i < raw.length; i++) {
        const code = raw.charCodeAt(i);
        if (isPair(raw, i)) {
            key += raw.slice(i, i + 2);
            i++;
        } else if (code >= 0xd800 && code <= 0xdfff) {
            key += `%u${hex(code, 4)}`;
        } else if (isControl(code) || ESCAPED_CHARS.includes(raw[i])) {
            key += `%${hex(code, 2)}`;
        } else {
            key += raw[i];
        }
    }
    if (!/^\d+$/.test(raw)) return key;
    // Only digits: none was escaped above, the first one is now.
    return `%${hex(raw.charCodeAt(0), 2)}${key.slice(1)}`;
}

/** The text a `firebaseKey` key was made from. */
export function fromFirebaseKey(key: string): string {
    if (key === '%') return '';
    return key.replace(
        /%(?:u([0-9A-F]{4})|([0-9A-F]{2}))/g,
        (_escape: string, long?: string, short?: string) =>
            String.fromCharCode(parseInt(long ?? short ?? '', 16))
    );
}

/** A key the database takes as it is (what `firebaseKey` gives). */
function isDatabaseKey(segment: string): boolean {
    if (segment === '') return false;
    for (let i = 0; i < segment.length; i++) {
        const code = segment.charCodeAt(i);
        if (isControl(code) || FORBIDDEN_KEY_CHARS.includes(segment[i]))
            return false;
        if (code >= 0xd800 && code <= 0xdfff) {
            if (!isPair(segment, i)) return false;
            i++;
        }
    }
    return true;
}

/**
 * The keys of a PATCH body: `a/b/c` paths of valid keys, none inside
 * another (« a » and « a/b » together would depend on their order).
 */
export function checkChangePaths(paths: readonly string[]): void {
    const all = new Set(paths);
    for (const path of paths) {
        const segments = path.split('/');
        if (!segments.every(isDatabaseKey)) throw new Error('invalid path');
        for (let end = 1; end < segments.length; end++)
            if (all.has(segments.slice(0, end).join('/')))
                throw new Error('invalid path');
    }
}

function isControl(code: number): boolean {
    return code < 32 || code === 127;
}

/** `text[i]` and `text[i + 1]` are one character: a surrogate pair. */
function isPair(text: string, i: number): boolean {
    const hi = text.charCodeAt(i);
    const lo = text.charCodeAt(i + 1);
    return hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff;
}

function hex(code: number, width: number): string {
    return code.toString(16).toUpperCase().padStart(width, '0');
}
