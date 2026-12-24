import { test } from './electron-test-fixtures';
import { mesurer } from './f7-premier-film.support';

// UNE MESURE JETABLE, jamais commitée : le profil (5-FILM-1ER-LANCE-PLUS-LENT-F7).
test('@electron @aurora où passe le premier film lancé, profil', async ({
    dataDir,
    request,
}) => {
    await mesurer(['profil', 'profil'], { dataDir, request });
});
