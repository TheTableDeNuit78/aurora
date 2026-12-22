import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    forgetMutedTitles,
    MUTED_TITLES_KEY_PREFIXES,
} from './forget-muted-titles';

// 3R-ENLEVER-NE-REPONDENT-PAS-F4: what « Masquer ceux qui ne répondent pas »
// kept on a device goes at the first launch, and nothing else does.
describe('the titles that did not answer leave nothing behind', () => {
    const left = [
        'aurora-muted-titles-7-vod',
        'aurora-muted-titles-7-series',
        'aurora-muted-titles-acc-2-live',
        'aurora-muted-recheck:7:live',
        'aurora-muted-sync:pc-1',
        'aurora-catalog-hide-muted-vod',
        'aurora-catalog-hide-muted-live',
        'aurora-live-asked-7',
        'aurora-live-own-ask-end-7',
    ];
    const kept = {
        'aurora:dashboard-hidden-from-home': '["a"]',
        'aurora-home-hidden-sync:pc-1': '{"revision":3}',
        'aurora-stopped-streams': '[]',
        volume: '0.5',
    };

    beforeEach(() => {
        localStorage.clear();
        // Mixed with the others: a key deleted as it lists would skip one.
        const others = Object.entries(kept);
        for (const key of left) {
            localStorage.setItem(key, '[1]');
            const other = others.shift();
            if (other) localStorage.setItem(...other);
        }
    });

    afterEach(() => localStorage.clear());

    it('clears each of its keys, of every account, and keeps all the others', () => {
        expect(forgetMutedTitles(localStorage)).toBe(left.length);
        for (const key of left) expect(localStorage.getItem(key)).toBeNull();
        for (const [key, value] of Object.entries(kept))
            expect(localStorage.getItem(key)).toBe(value);
        expect(localStorage.length).toBe(Object.keys(kept).length);
    });

    it('finds nothing at the next launch', () => {
        forgetMutedTitles(localStorage);
        expect(forgetMutedTitles(localStorage)).toBe(0);
    });

    it('a storage that refuses stops nothing', () => {
        const refuses = {
            length: 1,
            key: () => left[0],
            removeItem: () => {
                throw new Error('refused');
            },
        } as unknown as Storage;
        expect(() => forgetMutedTitles(refuses)).not.toThrow();
        expect(forgetMutedTitles(refuses)).toBe(0);
    });

    it('each prefix is one of its own: none takes a key of another part of the app', () => {
        for (const prefix of MUTED_TITLES_KEY_PREFIXES)
            expect(left.some((key) => key.startsWith(prefix))).toBe(true);
    });

    it('the app runs it at every launch, on the PC and on the phone, off the launch path', () => {
        const main = readFileSync(
            fileURLToPath(new URL('../main.ts', import.meta.url)),
            'utf8'
        ).replace(/\r\n/g, '\n');
        // Eight spaces: in the boot's own block, under no condition.
        expect(main).toMatch(
            /\n {8}void import\('\.\/app\/forget-muted-titles'\)\.then\(/
        );
        expect(main).not.toMatch(/from '\.\/app\/forget-muted-titles'/);
    });
});
