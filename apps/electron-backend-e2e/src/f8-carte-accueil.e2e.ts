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
                'vitrine immobile':
                    '.hero, .hero * { animation: none !important; transition: none !important }',
                'cartes sans fondu':
                    '.rail__card, .rail__card *, .rail__chev { transition: none !important }',
            },
        },
        dataDir,
        request
    );
});
