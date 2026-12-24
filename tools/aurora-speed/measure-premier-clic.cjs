// La 3, 24 déc. 2026 — le premier clic sur Films, puis Films dont les listes se relisent, dans L'EXE, sur le bureau caché, avec la copie du profil.
// Ni réseau ni flux de plus qu'à l'ouverture de l'app. Le banc de trois lenteurs :
//   5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3 et 5-FILMS-1ER-CLIC-DESSIN-VIDE-F3 : « films-premier-clic », 1er tour, l'Accueil resté 5 s au repos. La
//     vraie souris arrive sur l'onglet, y reste 150 ms, appuie, lâche 60 ms après. Tout part du clic, image par image :
//       contenu   la 1re affiche dans la page ;  complet   cinq affiches chargées ;  vides   les images de la page de Films sans une affiche.
//     Le 2e tour, l'Accueil puis Films encore : le témoin (rien à lire, rien à calculer).
//   5-FILMS-DOUBLONS-RELUS-LISTE-NEUVE-F3 : « films-liste-relue », quatre relectures lancées par leur propre évènement, celui de « Français
//     seulement » (content-language-changes.ts : le même chemin que la mise à jour du jour et « Actualiser »), sans rien écrire dans la base.
//       image     le milieu des plus grands écarts entre deux images ;  repos   le même écart, rien n'étant lancé.
//   node measure-premier-clic.cjs <port de l'exe> <sortie.json> [--sans-animations]
//   CLIC_SANS_SURVOL=1 : le clic seul, sans la souris avant lui (un doigt, une télécommande).
// Code 0 : mesuré ; 1 : une étape ratée, dite.
'use strict';
const { auDixieme, lancer, milieu, pause } = require('./measure-defile.cjs');
const CLIC = 'films-premier-clic';
const RELUE = 'films-liste-relue';
const ONGLET = '[data-test-id="bar-tab-movies"]';
const ACCUEIL = '[data-test-id="bar-brand"]';
const CARTE = 'app-grid-list mat-card';
const RELIRE = 'aurora-content-language-changed';
const RELECTURES = 4;
/** Ce que la page travaille de plus, au moins, quand ses listes se relisent : en dessous, la relecture n'a pas eu lieu. */
const TRAVAIL_AU_MOINS = 5;

/** Posé dans la page avant le geste : depuis le clic, ce que chaque image montre, jusqu'à la 5e affiche. */
function guetter({ carte, duree }) {
    // Sous le bord de la fenêtre aussi : la vitrine peut y laisser les affiches.
    const visible = (e) => {
        const r = e.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        for (let n = e; n && n !== document.body; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (s.visibility === 'hidden' || Number(s.opacity) < 0.05)
                return false;
        }
        return true;
    };
    const cinq = () => {
        let n = 0;
        for (const i of document.querySelectorAll(`${carte} img`))
            if (i.complete && i.naturalWidth > 0 && visible(i) && ++n >= 5)
                return true;
        return false;
    };
    window.__premierClic = new Promise((fin) => {
        const auClic = () => {
            const debut = performance.now();
            const images = [];
            const tour = () => {
                const t = performance.now() - debut;
                const films = /\/vod(?:[/?#]|$)/.test(location.href);
                const cartes =
                    films &&
                    [...document.querySelectorAll(carte)].some(visible);
                const cinqAffiches = cartes && cinq();
                images.push({ t, films, cartes, cinqAffiches });
                if (cinqAffiches || t > duree) fin(images);
                else requestAnimationFrame(tour);
            };
            requestAnimationFrame(tour);
        };
        addEventListener('click', auClic, { once: true, capture: true });
    });
}

/** Ce que disent les images d'un clic. */
function resumerClic(images) {
    const premiere = images.find((i) => i.cartes);
    const derniere = images[images.length - 1];
    if (!premiere || !derniere.cinqAffiches)
        return { erreur: 'jamais cinq affiches après le clic sur Films' };
    return {
        contenu: Math.round(premiere.t),
        complet: Math.round(derniere.t),
        vides: images.filter((i) => i.films && !i.cartes).length,
    };
}

/** La page regardée pendant `duree` ms, la relecture lancée au début (ou rien : le repos) : le plus grand écart entre deux images. */
function regarder({ evenement, duree }) {
    return new Promise((fin) => {
        const debut = performance.now();
        let avant = debut;
        let pire = 0;
        if (evenement) window.dispatchEvent(new Event(evenement));
        const tour = () => {
            const t = performance.now();
            pire = Math.max(pire, t - avant);
            avant = t;
            if (t - debut < duree) requestAnimationFrame(tour);
            else fin(pire);
        };
        requestAnimationFrame(tour);
    });
}

/** Le repos d'abord, puis les relectures ; une relecture qui n'a pas travaillé n'est jamais un bon temps. */
function resumerRelectures([repos, ...relues]) {
    const vues = relues.filter(
        (r) => r.travail >= repos.travail + TRAVAIL_AU_MOINS
    );
    if (!relues.length || vues.length < relues.length)
        return {
            erreur: `${vues.length} relectures vues sur ${relues.length}`,
        };
    return {
        image: auDixieme(milieu(relues.map((r) => r.image))),
        repos: auDixieme(repos.image),
        chacune: relues.map((r) => auDixieme(r.image)),
        travail: Math.round(milieu(relues.map((r) => r.travail))),
    };
}

async function ouvrirFilms(page) {
    await page.evaluate(guetter, { carte: CARTE, duree: 15000 });
    const onglet = page.locator(ONGLET).first();
    if (process.env.CLIC_SANS_SURVOL === '1')
        await onglet.evaluate((e) => e.click());
    else {
        await onglet.hover();
        await pause(150);
        await page.mouse.down();
        await pause(60);
        await page.mouse.up();
    }
    return resumerClic(await page.evaluate(() => window.__premierClic));
}

async function etapes(page) {
    const accueil = () =>
        page.waitForFunction(
            () =>
                [...document.querySelectorAll('.rails-page img')].filter(
                    (i) => i.complete && i.naturalWidth > 0
                ).length >= 5,
            null,
            { timeout: 60000 }
        );
    await accueil();
    await pause(5000);
    const premier = await ouvrirFilms(page);
    const lues = [{ ecran: CLIC, tour: 1, ...premier }];
    if (premier.erreur) return lues;
    await pause(3000);
    await page.locator(ACCUEIL).first().click();
    await accueil();
    await pause(1500);
    lues.push({ ecran: CLIC, tour: 2, ...(await ouvrirFilms(page)) });
    // La vitrine, les plateformes et les affiches posées.
    await pause(5000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const travail = async () => {
        const { metrics } = await cdp.send('Performance.getMetrics');
        return metrics.find((m) => m.name === 'TaskDuration').value * 1000;
    };
    const tours = [];
    for (let n = 0; n <= RELECTURES; n++) {
        const avant = await travail();
        const evenement = n > 0 ? RELIRE : null;
        const image = await page.evaluate(regarder, { evenement, duree: 3000 });
        tours.push({ image, travail: (await travail()) - avant });
        await pause(500);
    }
    lues.push({ ecran: RELUE, tour: 1, ...resumerRelectures(tours) });
    return lues;
}

module.exports = { CLIC, RELUE, resumerClic, resumerRelectures };

if (require.main === module) lancer(etapes, CLIC);
