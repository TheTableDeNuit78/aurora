import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la supprimer »):
// recordings left the app. The renderer's recordings service, its model and
// its two specs are gone, and the services barrel no longer offers them, so
// nothing in the app can list, stop, schedule or play a recording again.
describe('the services library records nothing (C125)', () => {
    const barrel = readFileSync(resolve(__dirname, '../index.ts'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');

    it('the barrel exports no recordings module', () => {
        expect(barrel).not.toMatch(/recording/i);
    });

    it.each([
        'recordings.service.ts',
        'recordings.models.ts',
        'recordings.service.spec.ts',
        'recordings.service.scheduled.spec.ts',
    ])('%s is gone', (file) => {
        expect(existsSync(resolve(__dirname, file))).toBe(false);
    });
});
