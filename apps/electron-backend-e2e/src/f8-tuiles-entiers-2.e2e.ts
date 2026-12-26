// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-tuiles-remontee.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-tuiles-remontee.support';

test('@electron @xtream back up the tiles of Direct: when does the long picture fall (2)', async ({
    dataDir,
    request,
}) => {
    await jouer(
        dataDir,
        request,
        [
            'par le haut, pas entiers',
            'par le haut, points fixes',
            'par le haut',
        ],
        4
    );
});
