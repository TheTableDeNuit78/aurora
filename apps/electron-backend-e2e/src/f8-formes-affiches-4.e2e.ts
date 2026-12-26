// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-formes-affiches.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-formes-affiches.support';

test('@electron @xtream the first wheel down Films: which poster asks the graphics card for a new program (4)', async ({
    dataDir,
    request,
}) => {
    await jouer(
        dataDir,
        request,
        [
            'petites cartes, boîte',
            'petites cartes',
            'petites, étiquettes HDR',
            'petites, étiquettes 4K',
        ],
        3
    );
});
