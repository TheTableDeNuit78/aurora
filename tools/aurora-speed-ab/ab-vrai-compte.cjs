// La 7, 26 déc. 2026 — THROWAWAY : un faux compte de la forme du vrai (rien que des nombres, relevés par compte-montre.cjs : COMPTE-MONTRE.txt) : autant de chaînes, de langues,
// de versions, de doubles et de guides. Celui du faux portail en a 60 000, toutes françaises, toutes avec un guide, une version chacune : la recherche d'une version sœur n'y
// est jamais jouée. Le relais (ab-gestes.ts, servePortal) rend ces listes à la place des siennes. Aucun hasard : la même liste partout, à chaque fois.
'use strict';

/** Un groupe de pays : ses rangées, ses noms, ses lignes ; de ses lignes, celles qui ont un guide à elles, et celles à qui une version sœur le prête. */
const FORME = {
    montrees: { pays: ['FR', 'BE', 'CAFR'], categories: 32, rangees: 2260, noms: 2137, lignes: 1655, guidees: 360, pretees: 54 },
    autres: { pays: ['DE', 'UK', 'ES', 'IT', 'PT', 'NL', 'PL', 'TR', 'AR', 'US'], categories: 333, rangees: 18980, noms: 18462, lignes: 17139, guidees: 3856, pretees: 121 },
};
const PREMIERE_CATEGORIE = 91_101;
const PREMIERE_CHAINE = 1_000_000;
const GENRES = ['CINEMA', 'SPORT', 'INFO', 'MUSIQUE', 'DOCS', 'ENFANTS', 'SERIES', 'VOYAGE', 'NATURE', 'HISTOIRE'];
const SEULES = [' HD', ' FHD', '', ' HD', ' HEVC', ' FHD', ' 4K', ' HD'];
const SOEURS = [' HD', ' HEVC', ' 4K', ' SD'];

/** « n » élus parmi « total », étalés d'un bout à l'autre : le i-ème en est-il ? */
const elu = (i, n, total) => Math.floor(((i + 1) * n) / total) > Math.floor((i * n) / total);

function fauxCompte(forme = FORME) {
    const categories = [];
    const chaines = [];
    for (const groupe of Object.values(forme)) {
        const { pays, rangees, noms, lignes, guidees, pretees } = groupe;
        const debut = categories.length;
        for (let c = 0; c < groupe.categories; c++)
            categories.push({
                category_id: String(PREMIERE_CATEGORIE + debut + c),
                category_name: `${pays[c % pays.length]} | ${GENRES[c % GENRES.length]} ${c + 1}`,
                parent_id: 0,
            });
        const plusieurs = noms - lignes;
        const doubles = rangees - noms;
        if (plusieurs > lignes || doubles > lignes || pretees > plusieurs) throw new Error('cette forme ne se bâtit pas');
        let rangPlusieurs = 0;
        let rangAutres = 0;
        for (let i = 0; i < lignes; i++) {
            const c = Math.floor((i * groupe.categories) / lignes);
            const ajouter = (nom, guide, categorie = c) => {
                const n = chaines.length;
                chaines.push({
                    num: n + 1,
                    name: nom,
                    stream_type: 'live',
                    stream_id: PREMIERE_CHAINE + n,
                    stream_icon: '',
                    epg_channel_id: guide,
                    added: String(1_767_225_600 - n),
                    category_id: categories[debut + categorie].category_id,
                    custom_sid: '',
                    direct_source: '',
                    tv_archive: n % 2,
                    tv_archive_duration: n % 2 ? 3 : 0,
                    rating_imdb: '7.0',
                });
            };
            const chaine = `${pays[c % pays.length]} - ${GENRES[i % GENRES.length]} ${String(i + 1).padStart(5, '0')}`;
            const id = `${GENRES[i % GENRES.length]}${i + 1}.${pays[c % pays.length]}`.toLowerCase();
            const aSoeur = elu(i, plusieurs, lignes);
            // La ligne montre la FHD (defaultRank) ; à celle « prêtée », seule la sœur a un guide.
            const pretee = aSoeur && elu(rangPlusieurs++, pretees, plusieurs);
            const guidee = !pretee && elu(rangAutres++, guidees, lignes - pretees);
            const nom = `${chaine}${aSoeur ? ' FHD' : SEULES[i % SEULES.length]}`;
            ajouter(nom, guidee ? id : null);
            if (aSoeur) ajouter(`${chaine}${SOEURS[rangPlusieurs % SOEURS.length]}`, guidee || pretee ? id : null);
            // Le flux de secours : le même nom, dans une autre catégorie.
            if (elu(i, doubles, lignes)) ajouter(nom, guidee ? id : null, (c + 1) % groupe.categories);
        }
    }
    return { categories, chaines };
}

module.exports = { FORME, fauxCompte };
