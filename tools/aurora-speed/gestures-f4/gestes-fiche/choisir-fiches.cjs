// La 4, 22 déc. 2026 ; refait le 23 déc. à 15:12 — 5-FICHES-F4 : les fiches qui se mesurent, choisies dans la COPIE du profil (lecture seule), à
// chaque passage : une copie renouvelée ne casse rien, et deux passages sur la même copie prennent les mêmes.
//   - film : un film montré sous « N'afficher que le français », dont la saga a d'autres films montrés aussi (le plus possible) ; sa distribution ;
//   - versions : un film montré qui a d'autres copies dans son compte (le plus possible) : son menu « … » a « Autres versions » même avec un seul
//     compte, depuis l'idée 118 (23 déc. 2026) ; aucun dans la copie : absent, et measure-fiches.cjs le dit ;
//   - serie : au moins deux saisons, une créatrice ou un créateur, une distribution.
// Chacune a jusqu'à deux secours, dans l'ordre : le fournisseur n'en rend pas toujours une (cases-avant-1223-1456, la série n° 12017).
// Jamais à la main : les règles de l'app elle-même (regles-app.cjs). La 1re version prenait « le plus de versions par le titre » : une copie
// étiquetée AR, sans saga ni « Autres versions » dans l'app, et vingt gestes sur trente-deux ont raté.
// Seulement ce que TMDB a déjà répondu dans la copie : la fiche s'ouvre pareil à chaque passage.
//   node --no-warnings choisir-fiches.cjs <base>        (des numéros et des comptes, jamais un titre)
'use strict';
const SECOURS = 2;

function choisir(base) {
    const { DatabaseSync } = require('node:sqlite');
    const R = require('./regles-app.cjs');
    const db = new DatabaseSync(base, { readOnly: true });

    /** Ce que l'app connaît d'un genre, par compte, et ce qu'elle en montre. */
    const lire = (type) => {
        const lignes = db
            .prepare(
                `SELECT content.xtream_id AS xtream_id, content.title AS title, categories.xtream_id AS category_id, categories.name AS categorie,
           categories.playlist_id AS compte, categories.hidden AS cachee
         FROM content JOIN categories ON content.category_id = categories.id WHERE content.type = ? ORDER BY content.id`
            )
            .all(type)
            .filter((l) => !l.cachee);
        const etrangere = new Map();
        const deLaCategorie = (nom) => {
            if (!etrangere.has(nom))
                etrangere.set(nom, R.isForeignLanguageCategory(nom));
            return etrangere.get(nom);
        };
        const montrees = Map.groupBy(
            lignes.filter(
                (l) =>
                    !deLaCategorie(l.categorie) &&
                    !R.isForeignLanguageTitle(l.title)
            ),
            (l) => l.compte
        );
        return { montrees };
    };
    /** Les réponses de TMDB gardées, une par titre, qui ont ce qu'il faut. */
    const tmdb = (genre, contient, garde) => {
        const vues = new Map();
        for (const { payload } of db
            .prepare(
                `SELECT payload FROM tmdb_metadata WHERE media_type = ? AND payload LIKE ?`
            )
            .all(genre, contient)) {
            const p = JSON.parse(payload);
            if (
                p?.id &&
                p.credits?.cast?.length > 3 &&
                garde(p) &&
                !vues.has(p.id)
            )
                vues.set(p.id, p);
        }
        return [...vues.values()];
    };
    const annee = (date) => Number(String(date ?? '').slice(0, 4)) || null;
    /** La ligne montrée d'un titre de TMDB, comme l'app la trouve, dans le premier compte qui l'a. */
    const trouver = ({ montrees }, titre) => {
        for (const [compte, lignes] of montrees) {
            const [la] = R.matchRecommendationsToCatalog([titre], lignes, {
                limit: 1,
            });
            if (la)
                return { compte, categorie: Number(la.categoryId), id: la.id };
        }
        return null;
    };
    const tri = (cle) => (a, b) => b[cle] - a[cle] || a.id - b.id;

    const films = lire('movie');
    const sagas = new Map(
        db
            .prepare(
                `SELECT lookup_key, payload FROM tmdb_metadata WHERE lookup_key LIKE 'collection:%' AND payload IS NOT NULL ORDER BY language DESC`
            )
            .all()
            .map((s) => [
                Number(s.lookup_key.slice('collection:'.length)),
                JSON.parse(s.payload),
            ])
    );
    const aSaga = tmdb('movie', '%"belongs_to_collection":{%', (p) =>
        sagas.has(p.belongs_to_collection.id)
    );
    const film = aSaga
        .map((p) => {
            const f = trouver(films, {
                tmdbId: p.id,
                title: p.title,
                originalTitle: p.original_title,
                year: annee(p.release_date),
            });
            if (!f) return null;
            const autres = sagas
                .get(p.belongs_to_collection.id)
                .parts.filter((part) => part.tmdbId !== p.id);
            return {
                ...f,
                saga: R.matchRecommendationsToCatalog(
                    autres,
                    films.montrees.get(f.compte),
                    { excludeId: f.id, limit: 14 }
                ).length,
            };
        })
        .filter((f) => f?.saga)
        .sort(tri('saga'));

    // Les copies d'un même film dans un même compte, comme l'app les reconnaît (title-sources-own-copies.ts) ; une seule fiche par film.
    const versions = [...films.montrees.values()]
        .flatMap((lignes) => [
            ...Map.groupBy(
                lignes,
                (l) => R.filmCopyOf(l.title, l.categorie)?.key
            ),
        ])
        .filter(([cle]) => cle)
        .map(([, copies]) => ({
            compte: copies[0].compte,
            categorie: copies[0].category_id,
            id: copies[0].xtream_id,
            copies: new Set(copies.map((l) => l.xtream_id)).size - 1,
        }))
        .filter((f) => f.copies)
        .sort(tri('copies'));

    const seriesLues = lire('series');
    const serie = tmdb(
        'tv',
        '%"created_by":[{%',
        (p) => p.number_of_seasons > 1
    )
        .map((p) => {
            const f = trouver(seriesLues, {
                tmdbId: p.id,
                title: p.name,
                originalTitle: p.original_name,
                year: annee(p.first_air_date),
            });
            return f && { ...f, saisons: p.number_of_seasons };
        })
        .filter(Boolean)
        .sort(tri('saisons'));
    db.close();
    const listes = { film, versions, serie };
    return {
        ...Object.fromEntries(
            Object.entries(listes).map(([nom, l]) => [nom, l[0]])
        ),
        secours: Object.fromEntries(
            Object.entries(listes).map(([nom, l]) => [
                nom,
                l.slice(1, 1 + SECOURS),
            ])
        ),
        candidats: Object.fromEntries(
            Object.entries(listes).map(([nom, l]) => [nom, l.length])
        ),
    };
}

module.exports = { choisir };
if (require.main === module) {
    const t0 = Date.now();
    const { secours, ...reste } = choisir(process.argv[2]);
    console.log(JSON.stringify({ ...reste, secours }, null, 1));
    console.log(`en ${Date.now() - t0} ms`);
}
