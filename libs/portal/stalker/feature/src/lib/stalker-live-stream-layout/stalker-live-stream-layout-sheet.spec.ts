import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-FEUILLE-XTREAM-CLASSE-TEL-PARTAGEE-F5 (16 Dec 2026): a channel playing
// on a phone (3R-TEL-LECTEUR-DIRECT-STALKER-F5) puts the list under the
// player through a host class and its rule. The rule left the shared
// `live-layout`, which Xtream includes without ever setting the class
// (`live-stream-layout-sheet.spec.ts`), for `live-layout-phone-player`
// (`libs/ui/styles/_portal-layout.scss`). Stalker sets the class: its sheet
// includes the rule. This keeps the two together. Compiled from the real
// stylesheet.
const ROOT = resolve(__dirname, '../../../../../../..');
const sass = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: {
            loadPaths: string[];
            quietDeps: boolean;
            style: 'expanded' | 'compressed';
        }
    ): { css: string };
};

const PHONE =
    ':host(.live-layout--phone-player)>.sidebar:not(.sidebar-collapsed)';

describe('StalkerLiveStreamLayoutComponent — its sheet', () => {
    it('lays the list out under a phone’s player, the class its host sets', () => {
        const host = readFileSync(
            resolve(__dirname, 'stalker-live-stream-layout.component.ts'),
            'utf8'
        );
        expect(host).toContain(
            "'[class.live-layout--phone-player]': 'phonePlayer()'"
        );
        const css = sass.compile(
            resolve(__dirname, 'stalker-live-stream-layout.component.scss'),
            {
                loadPaths: [resolve(ROOT, 'node_modules')],
                quietDeps: true,
                style: 'compressed',
            }
        ).css;
        expect(css).toContain(`${PHONE}{flex:1 1 auto;width:auto !important;`);
        expect(css).toContain(`${PHONE} .resize-handle{display:none}`);
        expect(css).toContain(
            `${PHONE}+.content-container{flex:0 0 0;min-width:0;min-height:0}`
        );
    });
});
