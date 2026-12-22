import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TOUCH_PHONE_MEDIA } from './touch-phone';

// The phone held upright (M0) is one media query, written in three style
// sheets besides touch-phone.ts: they must say the same, or the bottom bar
// shows while « Aurora » stays hidden, or the guide's loading panel covers
// the bar.
const ROOT = resolve(__dirname, '../../../../../../../../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
const SHELL = 'libs/workspace/shell/feature/src/lib/workspace-shell';
const BOTTOM_BAR = `${SHELL}/components/workspace-shell-bottom-bar/workspace-shell-bottom-bar.component.scss`;
const RAIL = `${SHELL}/components/workspace-shell-rail/workspace-shell-rail.component.scss`;
const EPG_PANEL =
    'libs/ui/epg/src/lib/epg-progress-panel/epg-progress-panel-view.component.scss';
// M1: the Favoris | Historique switch (inline styles) and Comptes in Réglages.
const COLLECTION = 'apps/web/src/app/global-collection-route.component.ts';
const SETTINGS_CARDS =
    'apps/web/src/app/settings/settings-overview-cards.component.scss';

/** The body of the `@media <query>` block, up to its closing brace. */
function phoneBlock(scss: string): string {
    const start = scss.indexOf(`@media ${TOUCH_PHONE_MEDIA} {`);
    expect(start).toBeGreaterThanOrEqual(0);
    let depth = 0;
    for (let i = scss.indexOf('{', start); i < scss.length; i += 1) {
        if (scss[i] === '{') depth += 1;
        if (scss[i] === '}') depth -= 1;
        if (depth === 0) return scss.slice(start, i + 1);
    }
    throw new Error('unclosed @media block');
}

describe('the phone held upright in the style sheets', () => {
    it('brings « Aurora » back in the top bar on the same phone', () => {
        expect(phoneBlock(read(RAIL))).toMatch(
            /\.bar-brand\s*\{\s*display:\s*inline-flex;/
        );
    });

    it('sets the guide loading panel just above the bottom bar', () => {
        // The bar writes its height once, in `$bar-height` (since the banner
        // set above the tabs, 11 Dec. 2026), and takes its own height from it.
        const sheet = read(BOTTOM_BAR);
        const bar = sheet.match(/\$bar-height:\s*(\d+)px;/);
        expect(bar?.[1]).toBe('74');
        expect(sheet).toMatch(
            /height:\s*calc\(#\{\$bar-height\} \+ env\(safe-area-inset-bottom, 0px\)\);/
        );
        expect(phoneBlock(read(EPG_PANEL))).toMatch(
            new RegExp(
                `\\.epg-progress-panel\\s*\\{\\s*bottom:\\s*calc\\(12px \\+ ${bar?.[1]}px \\+ env\\(safe-area-inset-bottom, 0px\\)\\);`
            )
        );
    });

    it('shows the Favoris | Historique switch on the same phone only', () => {
        const sheet = read(COLLECTION);
        expect(sheet).toMatch(/\.collection-switch\s*\{\s*display:\s*none;/);
        expect(phoneBlock(sheet)).toMatch(
            /\.collection-switch\s*\{\s*display:\s*flex;/
        );
    });

    // T-REGLAGES drew the phone's Réglages as the mock-up's grouped lines:
    // « Comptes » is the last line of « Bibliothèque » there (rendered under
    // `touchPhone()`), and the old link after the cards stays hidden even on
    // the phone.
    it('shows Comptes in Réglages on the same phone only', () => {
        const sheet = read(SETTINGS_CARDS);
        expect(sheet).toMatch(
            /\.settings-overview__accounts\s*\{\s*display:\s*none;/
        );
        expect(phoneBlock(sheet)).not.toMatch(/\.settings-overview__accounts/);
        expect(phoneBlock(sheet)).toMatch(/\.settings-overview__row\s*\{/);
    });

    // T-ENTETE, 2nd step (#2170): on the same phone, a titled screen's name
    // is in the bar, and its page does not say it twice; the PC keeps the
    // pages' titles and draws no name in its bar.
    it('names a titled screen in the bar and hides the page title on the same phone only', () => {
        const header = read(
            `${SHELL}/components/workspace-shell-header/workspace-shell-header.component.scss`
        );
        expect(phoneBlock(header)).toMatch(
            /\.header-title\s*\{[^}]*display:\s*block;[^}]*font-size:\s*18px;[^}]*font-weight:\s*700;/
        );
        expect(header.replace(phoneBlock(header), '')).not.toMatch(
            /\.header-title/
        );

        const collection = read(
            'libs/portal/shared/ui/src/lib/components/unified-collection/unified-collection-page.component.scss'
        );
        expect(phoneBlock(collection)).toMatch(
            /\.collection-header \.collection-title\s*\{\s*display:\s*none;/
        );
        const settings = read(
            'apps/web/src/app/settings/settings-page-head.component.scss'
        );
        expect(phoneBlock(settings)).toMatch(
            /\.settings-title\s*\{\s*display:\s*none;/
        );
        expect(settings.replace(phoneBlock(settings), '')).not.toMatch(
            /\.settings-title\s*\{\s*display:\s*none;/
        );
    });
});
