// THROWAWAY (window 8, 25 Dec 2026), never on master: a measure (f8-carte-molette.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-carte-molette.support';

test('@electron @xtream the first wheel down the home page: does the graphics card prepare its programs meanwhile', async ({
    dataDir,
    request,
}) => {
    await jouer(
        {
            nom: "L'ACCUEIL",
            ouvrir: '[data-test-id="bar-brand"]',
            jusqua: '.rails-page img',
            carte: '.rail__card',
            crans: [19, 19],
            remplir: true,
            arrets: {
                'barre sans fondu':
                    '.app-rail, .app-rail *, .app-rail::before, .app-rail::after, app-workspace-shell-rail::after { transition: none !important }',
                'fondu par opacité':
                    ".app-rail, .bar-tab, .bar-round { transition: none !important }\n.app-rail { background: transparent !important; backdrop-filter: none !important }\n.app-rail::after { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none; background: var(--app-bar-bg); backdrop-filter: var(--app-bar-under-filter, none); transition: opacity 220ms cubic-bezier(0.2, 0.7, 0.3, 1) }\n.app-rail.is-over-showcase::after { opacity: 0 }",
                'fond seul en fondu':
                    '.app-rail { transition: background-color 220ms cubic-bezier(0.2, 0.7, 0.3, 1) !important }\n.bar-tab, .bar-round { transition: none !important }',
                'flou sans fondu':
                    '.app-rail { transition: background-color 220ms cubic-bezier(0.2, 0.7, 0.3, 1) !important }',
                'onglets sans fondu':
                    '.bar-tab, .bar-round { transition: none !important }',
            },
        },
        dataDir,
        request
    );
});
