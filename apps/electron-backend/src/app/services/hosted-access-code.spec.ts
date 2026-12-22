import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readHostedAccessCode } from './hosted-access-code';

// 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:58-15:00): the phone's code is 6
// fixed digits, typed by hand.
describe('the hosted server access code', () => {
    let root: string;
    let dir: string;
    const file = () => join(dir, 'access-code');

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'hosted-access-code-'));
        dir = join(root, 'hosted-server');
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    it('draws 6 digits once, keeps them in the file and gives the same code again', () => {
        const code = readHostedAccessCode(dir);
        expect(code).toMatch(/^\d{6}$/);
        expect(readFileSync(file(), 'utf8')).toBe(code);
        const draw = jest.fn(() => 123456);
        expect(readHostedAccessCode(dir, draw)).toBe(code);
        expect(readHostedAccessCode(dir, draw)).toBe(code);
        // The file is there: what a new draw would give is never written.
        expect(readFileSync(file(), 'utf8')).toBe(code);
    });

    it('keeps the leading zeros of a small draw', () => {
        expect(readHostedAccessCode(dir, () => 42)).toBe('000042');
        expect(readFileSync(file(), 'utf8')).toBe('000042');
    });

    it('draws from the whole range of 6 digits', () => {
        const codes = new Set<string>();
        for (let index = 0; index < 40; index++) {
            rmSync(dir, { recursive: true, force: true });
            const code = readHostedAccessCode(dir);
            expect(code).toMatch(/^\d{6}$/);
            codes.add(code);
        }
        // 40 draws among a million: all different but for a rare chance.
        expect(codes.size).toBeGreaterThan(35);
    });

    it('replaces a 20-sign code of before by 6 digits, leaving nothing beside', () => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file(), 'a1b2c3d4e5f6a7b8c9d0');
        expect(readHostedAccessCode(dir, () => 7)).toBe('000007');
        expect(readFileSync(file(), 'utf8')).toBe('000007');
        expect(existsSync(`${file()}.new`)).toBe(false);
        // Replaced once: the next start keeps it.
        expect(readHostedAccessCode(dir, () => 999999)).toBe('000007');
    });

    it('refuses a damaged file and leaves it as it is', () => {
        mkdirSync(dir, { recursive: true });
        for (const damaged of [
            'invalid',
            '',
            '12345',
            '1234567',
            '123 456',
            '123456\n',
            'A1B2C3D4E5F6A7B8C9D0',
        ]) {
            writeFileSync(file(), damaged);
            expect(() => readHostedAccessCode(dir)).toThrow(
                'Invalid hosted access code'
            );
            expect(readFileSync(file(), 'utf8')).toBe(damaged);
        }
    });
});
