import { test } from './electron-test-fixtures';
import { mesurer } from './f7-premier-film.support';

// UNE MESURE JETABLE, jamais commitée : la trace (5-FILM-1ER-LANCE-PLUS-LENT-F7).
test('@electron @aurora où passe le premier film lancé, trace', async ({
    dataDir,
    request,
}) => {
    await mesurer(['trace', 'trace'], { dataDir, request });
});
