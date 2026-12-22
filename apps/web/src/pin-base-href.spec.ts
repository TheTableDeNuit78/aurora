import { readFileSync } from 'fs';
import { resolve } from 'path';
import { pinBaseHref } from './pin-base-href';

/**
 * 3R-ELECTRON-FR-JSON-ADRESSE-RELATIVE-F1: under Electron (`<base href="./">`,
 * PATH routing over file://) a relative base followed every route change, so
 * Settings asked for `…/workspace/settings/assets/i18n/fr.json` and the
 * templates' relative images broke once the user had moved.
 */
describe('pinBaseHref', () => {
    const INDEX = 'file:///C:/Aurora/resources/app/dist/apps/web/index.html';
    const ROOT = 'file:///C:/Aurora/resources/app/dist/apps/web/';
    const DEEP =
        'file:///C:/Aurora/resources/app/dist/apps/web/workspace/settings/general';

    function page(url: string, href: string | null) {
        const base = href === null ? null : document.createElement('base');
        if (base && href !== null) base.setAttribute('href', href);
        return {
            base,
            doc: {
                URL: url,
                querySelector: (selector: string) =>
                    selector === 'base' ? base : null,
            } as unknown as Pick<Document, 'URL' | 'querySelector'>,
        };
    }

    it('writes the packaged base back as the renderer directory, so a later route no longer moves it', () => {
        const { base, doc } = page(INDEX, './');
        pinBaseHref(doc);
        const pinned = base?.getAttribute('href') ?? '';
        expect(pinned).toBe(ROOT);
        // What a relative URL resolves to once the router has moved: from the
        // pinned base, the renderer's own assets…
        expect(
            new URL('./assets/i18n/fr.json', new URL(pinned, DEEP)).href
        ).toBe(`${ROOT}assets/i18n/fr.json`);
        expect(
            new URL('./assets/images/default-poster.png', new URL(pinned, DEEP))
                .href
        ).toBe(`${ROOT}assets/images/default-poster.png`);
        // …where the relative base, resolved against that route, missed them.
        expect(new URL('./assets/i18n/fr.json', new URL('./', DEEP)).href).toBe(
            `${ROOT}workspace/settings/assets/i18n/fr.json`
        );
    });

    it('leaves the route Angular derives from the base unchanged', () => {
        const { base, doc } = page(INDEX, './');
        const before = new URL('./', INDEX).pathname;
        pinBaseHref(doc);
        expect(new URL(base?.getAttribute('href') ?? '', INDEX).pathname).toBe(
            before
        );
    });

    it('reads the base against the loaded index even when it carries a restore request', () => {
        const { base, doc } = page(
            `${INDEX}?restoreRoute=workspace%2Fsources`,
            './'
        );
        pinBaseHref(doc);
        expect(base?.getAttribute('href')).toBe(ROOT);
    });

    it("keeps the web builds' root base on the origin's root", () => {
        const { base, doc } = page(
            'https://aurora.example/workspace/live',
            '/'
        );
        pinBaseHref(doc);
        expect(base?.getAttribute('href')).toBe('https://aurora.example/');
        expect(new URL(base?.getAttribute('href') ?? '').pathname).toBe('/');
    });

    it('changes nothing when the base is already absolute, and is idempotent', () => {
        const { base, doc } = page(INDEX, ROOT);
        const setAttribute = jest.spyOn(
            base as HTMLBaseElement,
            'setAttribute'
        );
        pinBaseHref(doc);
        pinBaseHref(doc);
        expect(setAttribute).not.toHaveBeenCalled();
        expect(base?.getAttribute('href')).toBe(ROOT);
    });

    it('does nothing without a base element or without its href', () => {
        expect(() => pinBaseHref(page(INDEX, null).doc)).not.toThrow();
        const bare = document.createElement('base');
        const doc = {
            URL: INDEX,
            querySelector: () => bare,
        } as unknown as Pick<Document, 'URL' | 'querySelector'>;
        pinBaseHref(doc);
        expect(bare.hasAttribute('href')).toBe(false);
    });

    it('runs first in main.ts, before the reload hand-off and the bootstrap', () => {
        const main = readFileSync(
            resolve(process.cwd(), 'apps/web/src/main.ts'),
            'utf-8'
        );
        const body = main.slice(main.lastIndexOf('\nimport '));
        const pin = body.indexOf('pinBaseHref(document);');
        expect(pin).toBeGreaterThan(-1);
        for (const later of [
            'applyEarlyTheme(window);',
            'resolveRestoredRendererRoute(',
            'prepareRendererReload(',
            'bootstrapApplication(',
        ])
            expect(body.indexOf(later)).toBeGreaterThan(pin);
    });
});
