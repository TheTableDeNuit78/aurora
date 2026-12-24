import { test } from './electron-test-fixtures';
import { mesurer } from './f7-premier-film.support';

// UNE MESURE JETABLE, jamais commitée : 2e part (5-FILM-1ER-LANCE-PLUS-LENT-F7).
test('@electron @aurora où passe le premier film lancé, deux', async ({
    dataDir,
    request,
}) => {
    await mesurer(
        ['son chargé', 'tel quel', 'chauffé', 'son chargé', 'tel quel'],
        {
            dataDir,
            request,
        }
    );
});
