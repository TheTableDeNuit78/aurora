import { test } from './electron-test-fixtures';
import { mesurer } from './f7-premier-film.support';

// UNE MESURE JETABLE, jamais commitée : 1re part (5-FILM-1ER-LANCE-PLUS-LENT-F7).
test('@electron @aurora où passe le premier film lancé, un', async ({
    dataDir,
    request,
}) => {
    await mesurer(
        ['tel quel', 'son chargé', 'chauffé', 'tel quel', 'son chargé'],
        {
            dataDir,
            request,
        }
    );
});
