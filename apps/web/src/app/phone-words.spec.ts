import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
    type TranslationObject,
} from '@ngx-translate/core';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { of, Subject } from 'rxjs';
import { hearPhoneApp } from './services/phone-app.lazy';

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
    const FR = './assets/phone-words/fr.json';
    const EN = './assets/phone-words/en.json';
    const PC = { A: { DISK: 'disque', B: 'b' }, C: 'c' };
    const BOTH = { A: { DISK: 'téléphone', B: 'b' }, C: 'c' };

    /** The page in that app; its French comes when the test says so. */
    const opened = (app?: object) => {
        TestBed.resetTestingModule();
        page.AuroraPhone = app;
        const french = new Subject<TranslationObject>();
        const getTranslation = (lang: string) =>
            lang === 'fr' ? french : of({ C: 'c' });
        TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot({
                    loader: {
                        provide: TranslateLoader,
                        useValue: { getTranslation },
                    },
                }),
            ],
            providers: [provideHttpClient(), provideHttpClientTesting()],
        });
        const translate = TestBed.inject(TranslateService);
        return {
            translate,
            http: TestBed.inject(HttpTestingController),
            // As main.ts, once the page runs.
            say: () =>
                hearPhoneApp(
                    { addEventListener: jest.fn() } as unknown as Window,
                    TestBed.inject(Injector)
                ),
            comes: () => french.next(PC),
            words: () => translate.translations['fr'],
        };
    };
    const phone = () => ({ tell: jest.fn(), downloads: {} });

    afterEach(() => {
        delete page.AuroraPhone;
    });

    it('lays them over the others, once those are there', () => {
        for (const when of ['before', 'during', 'after']) {
            const { translate, http, say, comes, words } = opened(phone());
            if (when === 'before') say();
            translate.use('fr');
            if (when === 'during') say();
            // Asked now, they would be under the others, not over them.
            http.expectNone(FR);
            comes();
            if (when === 'after') say();
            http.expectOne(FR).flush({ A: { DISK: 'téléphone' } });
            expect(words()).toEqual(BOTH);
            // Another language, then this one again: still there, asked once.
            translate.use('en');
            http.expectOne(EN).flush({});
            translate.use('fr');
            http.expectNone(FR);
            expect(translate.instant('A.DISK')).toBe('téléphone');
        }
    });

    it('never asks for them where the phone does not download', () => {
        for (const app of [undefined, { tell: jest.fn() }]) {
            const { translate, http, say, comes, words } = opened(app);
            say();
            translate.use('fr');
            comes();
            http.expectNone(FR);
            expect(words()).toEqual(PC);
        }
    });

    it('keeps the others when its own do not come, and asks again', () => {
        const { translate, http, say, comes, words } = opened(phone());
        translate.use('fr');
        comes();
        say();
        http.expectOne(FR).flush('', { status: 404, statusText: 'Not Found' });
        expect(words()).toEqual(PC);
        translate.use('en');
        http.expectOne(EN).flush({});
        translate.use('fr');
        http.expectOne(FR).flush({ A: { DISK: 'téléphone' } });
        expect(words()).toEqual(BOTH);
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
