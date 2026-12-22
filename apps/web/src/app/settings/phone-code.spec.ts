import { formatPhoneCode, normalizeAccessCode } from './phone-code';

// 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:58-15:00).
describe('the phone code', () => {
    it('shows 6 digits as « 123 456 », anything else as it is', () => {
        expect(formatPhoneCode('123456')).toBe('123 456');
        expect(formatPhoneCode('000042')).toBe('000 042');
        expect(formatPhoneCode('a1b2c3d4e5f6a7b8c9d0')).toBe(
            'a1b2c3d4e5f6a7b8c9d0'
        );
        expect(formatPhoneCode('')).toBe('');
    });

    it('takes « 123 456 » and « 123456 » typed as the same 6 digits', () => {
        expect(normalizeAccessCode('123 456')).toBe('123456');
        expect(normalizeAccessCode('123456')).toBe('123456');
        expect(normalizeAccessCode(' 123  456 ')).toBe('123456');
        expect(normalizeAccessCode('123\u00a0456')).toBe('123456');
    });

    // 3R-TEL-ADRESSE-CODE: also typed in the address, by hand.
    it('takes \u00ab 123-456 \u00bb, \u00ab 123.456 \u00bb and a stray \u00ab / \u00bb as the same 6 digits', () => {
        expect(normalizeAccessCode('123-456')).toBe('123456');
        expect(normalizeAccessCode('123.456')).toBe('123456');
        expect(normalizeAccessCode('123456/')).toBe('123456');
        expect(normalizeAccessCode('12-34-5')).toBe('12-34-5');
        expect(normalizeAccessCode('a/b.c-d')).toBe('a/b.c-d');
    });

    it('keeps a token of another server as typed, letters and all', () => {
        const token = 'Long-Token with spaces 42';
        expect(normalizeAccessCode(token)).toBe(token);
        expect(normalizeAccessCode('12345')).toBe('12345');
        expect(normalizeAccessCode('1234567')).toBe('1234567');
        expect(normalizeAccessCode('12a456')).toBe('12a456');
        expect(normalizeAccessCode('')).toBe('');
    });
});
