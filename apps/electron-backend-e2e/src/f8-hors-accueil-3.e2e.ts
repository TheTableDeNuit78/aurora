// THROWAWAY (window 8, 25 Dec 2026), never on master; one machine, see hors-accueil.support.ts.
import { test } from './electron-test-fixtures';
import { jouer } from './hors-accueil.support';

test('@electron @xtream Series after an update heard on Favourites, with and without each correction (3)', async ({
    dataDir,
    request,
}) => jouer(3, dataDir, request));
