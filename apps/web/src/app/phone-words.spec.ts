import type { HttpClient } from '@angular/common/http';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { firstValueFrom, of, throwError } from 'rxjs';
import { wordsLoader } from './phone-words';

// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-only.spec.ts finds them.
const assets = [
    resolve(process.cwd(), 'apps/web/src/assets'),
    resolve(process.cwd(), 'src/assets'),
].find((candidate) => existsSync(join(candidate, 'i18n/fr.json')))!;
const read = (file: string) =>
    JSON.parse(readFileSync(join(assets, file), 'utf8'));

/** Every text of a translation file, as `A.B.C` → its value. */
function texts(node: object, prefix = ''): Map<string, string> {
    const found = new Map<string, string>();
    for (const [key, value] of Object.entries(node)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'string') found.set(path, value);
        else for (const inner of texts(value, path)) found.set(...inner);
    }
    return found;
}
const holes = (text = '') => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

describe('the words of the phone app (6.3)', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    const FILES: Record<string, object> = {
        './assets/i18n/fr.json': { A: { DISK: 'disque', B: 'b' }, C: 'c' },
        './assets/phone-words/fr.json': { A: { DISK: 'téléphone' } },
    };
    const asked = (files = FILES) => {
        const get = jest.fn((url: string) =>
            url in files ? of(files[url]) : throwError(() => new Error('404'))
        );
        const loader = wordsLoader({ get } as unknown as HttpClient);
        return { get, words: firstValueFrom(loader.getTranslation('fr')) };
    };

    afterEach(() => {
        delete page.AuroraPhone;
    });

    it('asks for them only where the phone downloads, over the others', async () => {
        for (const app of [undefined, { tell: jest.fn() }]) {
            page.AuroraPhone = app;
            const { get, words } = asked();
            expect(await words).toEqual(FILES['./assets/i18n/fr.json']);
            expect(get).toHaveBeenCalledTimes(1);
        }
        page.AuroraPhone = { tell: jest.fn(), downloads: {} };
        expect(await asked().words).toEqual({
            A: { DISK: 'téléphone', B: 'b' },
            C: 'c',
        });
    });

    it('keeps the others when its own do not come, never the reverse', async () => {
        page.AuroraPhone = { tell: jest.fn(), downloads: {} };
        const [own, phone] = Object.keys(FILES);
        expect(await asked({ [own]: FILES[own] }).words).toEqual(FILES[own]);
        await expect(asked({ [phone]: FILES[phone] }).words).rejects.toThrow(
            '404'
        );
    });

    it.each(['fr', 'en'])(
        'says each in place of a text of the PC, with what it holds (%s)',
        (lang) => {
            const all = texts(read(`i18n/${lang}.json`));
            const phone = texts(read(`phone-words/${lang}.json`));
            expect(phone.size).toBeGreaterThan(40);
            for (const [key, text] of phone) {
                expect({ key, holes: holes(text) }).toEqual({
                    key,
                    holes: holes(all.get(key)),
                });
                expect(all.get(key)).toEqual(expect.any(String));
                expect(text).not.toMatch(
                    /disque|corbeille|windows|\bdisk|recycle bin/i
                );
            }
            expect([...phone.keys()]).toEqual([
                ...texts(read('phone-words/fr.json')).keys(),
            ]);
        }
    );
});
