// La 4, 24 déc. 2026 (5-FICHES-SAISON-OUVERTE-AVANT-F4) — le faux TMDB de la sonde des fiches rouvertes (measure-fiches-rouvertes.cjs) : la série de ce PC
// n'existe pas chez le vrai, et le vrai répond quand il veut (30 à 176 ms). Ici, chaque réponse attend autant, et chaque épisode a son résumé et son image.
// Posé dans la page le temps d'un geste, puis ôté : rien ne part chez TMDB, et la clé que porte l'adresse n'est jamais écrite.
'use strict';

const API = 'https://api.themoviedb.org/**';
/** Nos images seules : les affiches de la grille restent les leurs. */
const IMAGES =
    /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/mesure-s\d+e\d+\.jpg$/;
/**
 * Une seconde par réponse : plus long que la liste des épisodes, bâtie après la fiche (270 à 460 ms), sinon l'attente se cacherait
 * derrière elle ; plus court que les 4 s après lesquelles l'app montre ses lignes sans TMDB (EPISODE_METADATA_WAIT_MS).
 */
const DELAI = 1000;
const EPISODES = 300;
const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
);

/** Le numéro TMDB que le faux fournisseur donne à sa série (lecteur-serveur.cjs, /mesure?numero=1) ; loin des vrais. */
const DU_FOURNISSEUR = 800000000;
const AUTRES = 900000000;
const numeroDuFournisseur = (serie) => DU_FOURNISSEUR + Number(serie);
/**
 * Le même titre a toujours le même numéro. Une série du faux fournisseur a celui qu'il en dit, comme chez le vrai : deux numéros pour la même,
 * et l'app redemanderait sa saison.
 */
const numeroDe = (titre) => {
    const serie = /^s[ée]rie de mesure (\d+)$/i.exec(titre)?.[1];
    return serie
        ? numeroDuFournisseur(serie)
        : AUTRES +
              [...titre].reduce(
                  (h, c) => (h * 31 + c.codePointAt(0)) % 99999989,
                  7
              );
};

/** Ce que TMDB répond à une adresse, ou null (404). Il retient les titres cherchés : la page d'une série redit le sien ; celle du fournisseur le sait déjà. */
function fauxTmdb() {
    const titres = new Map();
    const nomDe = (id) =>
        titres.get(id) ??
        (id > DU_FOURNISSEUR && id < AUTRES
            ? `Série de mesure ${id - DU_FOURNISSEUR}`
            : '');
    const serie = (id) => ({
        id,
        name: nomDe(id),
        original_name: nomDe(id),
        original_language: 'fr',
        first_air_date: '2026-01-01',
        overview: 'Une série que seul ce PC connaît.',
        poster_path: null,
        backdrop_path: null,
        genres: [],
        genre_ids: [],
        origin_country: ['FR'],
        number_of_seasons: 3,
        next_episode_to_air: null,
        credits: { cast: [], crew: [] },
        aggregate_credits: { cast: [], crew: [] },
        videos: { results: [] },
        recommendations: { results: [] },
    });
    const saison = (id, s) => ({
        id: id * 10 + s,
        season_number: s,
        overview: `Le résumé de la saison ${s}.`,
        poster_path: null,
        episodes: Array.from({ length: EPISODES }, (_, i) => ({
            episode_number: i + 1,
            season_number: s,
            name: `Titre ${i + 1} de la saison ${s}`,
            overview: `Résumé de l’épisode ${i + 1} de la saison ${s}.`,
            still_path: `/mesure-s${s}e${i + 1}.jpg`,
            air_date: '2026-01-01',
            vote_average: 0,
            runtime: null,
        })),
    });
    return (adresse) => {
        const { pathname, searchParams } = new URL(adresse);
        const chemin = pathname.replace(/^\/3(?=\/)/, '');
        if (chemin === '/search/tv') {
            const titre = searchParams.get('query') ?? '';
            const id = numeroDe(titre);
            titres.set(id, titre);
            return {
                page: 1,
                total_pages: 1,
                total_results: 1,
                results: [serie(id)],
            };
        }
        const m = /^\/tv\/(\d+)(?:\/season\/(\d+))?$/.exec(chemin);
        if (!m) return null;
        return m[2] ? saison(Number(m[1]), Number(m[2])) : serie(Number(m[1]));
    };
}

/**
 * Le faux TMDB dans la page. `demandees` et `rendues` : les saisons, dans l'ordre ; `rendue(s)` attend la réponse de la saison `s` ;
 * `debrancher` rend la page au vrai.
 */
async function brancherTmdb(page, delai = DELAI, patience = 20000) {
    const repondre = fauxTmdb();
    const demandees = [];
    const rendues = [];
    const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const api = async (route) => {
        const adresse = route.request().url();
        const saison = Number(/\/season\/(\d+)/.exec(adresse)?.[1] ?? 0);
        if (saison) demandees.push(saison);
        await attendre(delai);
        const o = repondre(adresse);
        // La fiche fermée entre-temps a pu couper sa demande : plus personne à qui répondre.
        await route
            .fulfill(
                o ? { json: o } : { status: 404, json: { status_code: 34 } }
            )
            .catch(() => undefined);
        if (saison) rendues.push(saison);
    };
    const images = (route) =>
        route
            .fulfill({ contentType: 'image/png', body: PIXEL })
            .catch(() => undefined);
    await page.route(API, api);
    await page.route(IMAGES, images);
    return {
        demandees,
        rendues,
        async rendue(saison) {
            const fin = Date.now() + patience;
            while (!rendues.includes(saison)) {
                if (Date.now() > fin)
                    throw new Error(
                        `TMDB n’a pas eu à dire la saison ${saison} : éteint dans la copie, ou la série n’est pas reconnue`
                    );
                await attendre(50);
            }
        },
        async debrancher() {
            await page.unroute(API, api);
            await page.unroute(IMAGES, images);
        },
    };
}

module.exports = {
    API,
    DELAI,
    IMAGES,
    PIXEL,
    brancherTmdb,
    fauxTmdb,
    numeroDuFournisseur,
};
