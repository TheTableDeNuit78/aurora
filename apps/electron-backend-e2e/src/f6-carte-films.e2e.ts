// THROWAWAY (window 6, 25 Dec 2026), never on master: a measure (f6-carte-films.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f6-carte-films.support';

test('@electron @xtream the first wheel down Films: does the graphics card prepare its programs meanwhile', async ({
    dataDir,
    request,
}) => {
    await jouer(
        {
            nom: 'FILMS',
            ouvrir: '[data-test-id="bar-tab-movies"]',
            jusqua: 'app-grid-list .stream-icon.is-loaded',
            carte: 'app-grid-list mat-card',
            crans: [45, 45],
        },
        dataDir,
        request
    );
});
