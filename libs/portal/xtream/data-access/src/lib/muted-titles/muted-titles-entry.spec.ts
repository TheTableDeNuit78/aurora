import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as entry from './index';

/** A file's code, its comments taken out. */
function codeOf(file: string): string {
    return readFileSync(resolve(__dirname, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
}

// R4 (30 Nov 2026): re-exported by the eager data-access barrel, which
// `app.config.ts` imports for `provideXtreamDataSource`, the channel checks —
// the kept verdicts, the background sweep, its account guards and lock —
// weighed 7,298 bytes in the web's first load (5,852 over its ceiling) though
// only Live TV and the home rails, both lazy, run them. Their own entry keeps
// them with those callers (docs/architecture/nx-workspace-boundaries.md);
// `renderer.initialBytes` guards the rest.
describe('the muted titles entry (R4, the web first load)', () => {
    it('the eager data-access barrel never re-exports the channel checks', () => {
        expect(codeOf('../../index.ts')).not.toMatch(/muted-titles/);
    });

    it('they have their own entry, which leads to this folder', () => {
        const paths = JSON.parse(
            readFileSync(
                resolve(__dirname, '../../../../../../../tsconfig.base.json'),
                'utf8'
            )
        ).compilerOptions.paths as Record<string, string[]>;
        expect(paths['@iptvnator/portal/xtream/muted-titles']).toEqual([
            'libs/portal/xtream/data-access/src/lib/muted-titles/index.ts',
        ]);
    });

    it('the entry gives the sweep, the guards, the lock, the probe and the kept verdicts', () => {
        for (const name of [
            'LiveMutedSweep',
            'nothingReadsOnAccount',
            'runLiveAsk',
            'probeMutedTitle',
            'readMutedTitleIds',
        ] as const) {
            expect(typeof entry[name]).toBe('function');
        }
    });
});
