// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-formes-affiches.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-formes-affiches.support';

test('@electron @xtream the first wheel down Films, with its programs asked for at rest and without (1)', async ({
    dataDir,
    request,
}) => {
    await jouer(
        dataDir,
        request,
        ['comme chez lui', 'comme chez lui, remède entier'],
        5
    );
});
