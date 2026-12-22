/**
 * `firebaseKey` and `fromFirebaseKey`, pure functions (apart from
 * `firebase-rest-client.spec.ts`, which holds 1200 lines at most and starts a
 * fake Firebase before each of its essays).
 */
import { firebaseKey, fromFirebaseKey } from './firebase-rest-client';

describe('firebaseKey', () => {
    const NASTY = [
        '',
        '.',
        'a.b/c',
        '$#[]',
        '%2E',
        '%',
        '%25',
        '%u0041',
        String.fromCharCode(0),
        String.fromCharCode(0x7f),
        String.fromCharCode(0x1f),
        String.fromCodePoint(0xe9, 0x1f600),
        'http://x.y/z?a=1',
        String.fromCharCode(0xd800),
        `a${String.fromCharCode(0xdc00)}b`,
        '0',
        '42',
        '007',
        '-1',
        '__proto__',
        ' ',
    ];

    /** A character the database refuses in a key. */
    const forbidden = (key: string): boolean => {
        for (let i = 0; i < key.length; i++) {
            const code = key.charCodeAt(i);
            if (code < 32 || code === 127 || '.$#[]/'.includes(key[i]))
                return true;
        }
        return false;
    };

    it('goes there and back exactly', () => {
        for (const raw of NASTY)
            expect(fromFirebaseKey(firebaseKey(raw))).toBe(raw);
    });

    it('never gives an empty key, a forbidden character, or a lone surrogate', () => {
        for (const raw of NASTY) {
            const key = firebaseKey(raw);
            expect(key).not.toBe('');
            expect(forbidden(key)).toBe(false);
            expect(() => encodeURIComponent(key)).not.toThrow();
        }
    });

    it('gives different texts different keys', () => {
        expect(new Set(NASTY.map(firebaseKey)).size).toBe(NASTY.length);
    });

    it('never gives a key that looks like an array index', () => {
        for (const raw of ['0', '7', '42', '007', '123456789'])
            expect(firebaseKey(raw)).not.toMatch(/^\d+$/);
    });

    it('leaves ordinary keys as they are', () => {
        for (const raw of [
            'favorites',
            'Movie-12_x y',
            String.fromCodePoint(0xe9, 0x1f600),
            '-1',
            'u1a2b3',
        ])
            expect(firebaseKey(raw)).toBe(raw);
    });

    it('escapes the way its comment says', () => {
        expect(firebaseKey('a.b')).toBe('a%2Eb');
        expect(firebaseKey('a/b')).toBe('a%2Fb');
        expect(firebaseKey('%')).toBe('%25');
        expect(firebaseKey('')).toBe('%');
        expect(firebaseKey('42')).toBe('%342');
        expect(firebaseKey(String.fromCharCode(0))).toBe('%00');
        expect(firebaseKey(String.fromCharCode(0xd800))).toBe('%uD800');
    });
});
