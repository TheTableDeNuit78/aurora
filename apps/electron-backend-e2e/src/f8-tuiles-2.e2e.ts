// THROWAWAY (window 8, 25 Dec 2026), never on master; one machine, see f8-tuiles.support.ts.
import { test } from './electron-test-fixtures';
import { jouer } from './f8-tuiles.support';

test('@electron @xtream the channel tiles with their programmes, down the wheel: what each picture lost is spent on (2)', async ({
    dataDir,
    request,
}) =>
    jouer(
        {
            nom: 'LES TUILES DU DIRECT, AVEC LEURS PROGRAMMES',
            machine: 2,
            ouvrir: '[data-test-id="bar-tab-live"]',
            jusqua: '.channel-tile-name',
            carte: 'app-grid-list.live-all-items-grid mat-card',
            crans: [12, 28],
            guide: true,
            arrets: {
                'sans programme': { sans: true },
                'programmes en pause': { arret: true },
                'page par 6': { page: 6 },
                'page par 12': { page: 12 },
            },
        },
        dataDir,
        request
    ));
