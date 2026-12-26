// La 2, 24 déc. 2026 (5-DIRECT-LIGNES-… et 5-DIRECT-TUILES-PROGRAMME-300-MS-F6) — Direct descendu sans s'arrêter, dans L'EXE, sur le bureau caché, avec la copie du
// profil branchée sur le faux fournisseur de ce PC, qui n'a AUCUN programme (defile-serveur.cjs --sans-programme) : ce qui s'écrit sous une chaîne vient du guide
// inventé de la copie (semer-programmes.cjs). Le chiffre du verrou : une chaîne qui passe à l'écran, le temps qu'elle y reste sans son programme.
//   Direct, « Tout », en tuiles : trois descentes de 2,2 s à 1 500 px par seconde, chacune sur des chaînes jamais vues ; puis une chaîne joue, et la liste à
//   côté d'elle, passée à une catégorie que les tuiles n'ont pas montrée, descend de même, 1,4 s à chaque fois : elle n'a qu'une centaine de lignes. Avant,
//   les programmes attendaient que la liste s'arrête, plus 0,3 s : les chaînes passaient sans le leur.
//   « attente »  le milieu, sur les chaînes d'une descente, de ce temps ; le milieu des trois descentes ;
//   « arret »    la liste arrêtée, le temps jusqu'au dernier programme de l'écran ;
//   « perdues »  les images perdues pendant une descente : ce que coûte d'écrire les programmes en route.
// AVANT elle, « Préférer le guide importé » éteint (la 3, 25 déc. 2026, 5-DIRECT-PROGRAMMES-GUIDE-DU-PC-F3) : trois catégories, une par une, du clic au
// programme de leurs tuiles à l'écran. Le guide de ce PC est montré tout de suite, sans attendre que le fournisseur dise qu'il n'a rien ; avant, vingt tuiles
// l'attendaient deux par deux. « liste », « premier », « moitie », « tous » : le milieu des trois.
// TOUT D'ABORD, l'Accueil où l'app s'ouvre (la 6, 25 déc. 2026, 5-ACCUEIL-EN-COURS-GUIDE-DU-PC-F7) : la flèche de la rangée « En direct », trois fois, sur ses
// 24 favoris inventés (semer-programmes.cjs). Une carte n'est demandée qu'à l'écran : celles que la flèche amène n'ont jamais eu leur programme. Avant, elles
// l'attendaient deux par deux, 200 ms entre deux départs, même quand ce PC le savait.
//   « attente »  la plus longue, d'une carte à l'écran à son programme ; le milieu des trois clics ;
//   « clic »     du clic à la dernière carte écrite, le glissement de la rangée compris.
// Le témoin : les Réglages ouverts (measure-pages.cjs), que rien de tout cela ne touche.
//   SPEED_PROVIDER_PORT=<port> [PROGRAMMES_ACCUEIL_SEUL=1] [PROGRAMMES_CATEGORIES_SEULES=1] node measure-programmes.cjs <port de l'exe> <sortie.json> [--sans-animations]
// Code 0 : mesuré ; 1 : une étape ratée, dite.
'use strict';
const fs = require('node:fs');
const {
    choisirDansLaPage,
    tournerDansLaPage,
    reposDansLaPage,
    descendreDansLaPage,
    couvrirDansLaPage,
} = require('./programmes-dans-la-page.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const TUILE = 'app-grid-list mat-card.grid-card--tile';
const GENRES = {
    tuiles: {
        carte: TUILE,
        titre: '.channel-tile-now-title',
        nom: '.channel-tile-title',
        // 110 tuiles. À 4 s, la troisième descente finirait dans les radios, sans programme, depuis qu'une chaîne n'a qu'une ligne (idée 44).
        duree: 2200,
    },
    lignes: {
        carte: 'cdk-virtual-scroll-viewport [data-test-id="channel-item"]',
        titre: '.epg-title--now',
        nom: '.channel-name',
        duree: 1400,
    },
};
const DESCENTES = 3;
const VITESSE = 1500;
/**
 * La catégorie des lignes, dans la copie du profil : 115 lignes (133 avant l'idée 44), dont 17 à 26 avec un programme à chaque descente, loin après celles
 * que les tuiles de « Tout » descendent. Il en faut 97 pour trois descentes ; |EU| BELGIUM VL, prise d'abord, n'en a plus que 61.
 */
const CATEGORIE_DES_LIGNES = 'CANADA FR';
/** Moins de chaînes avec un programme que cela dans une descente : rien ne se juge. */
const AU_MOINS = 12;
/**
 * Pour le geste de la 3 : loin des chaînes que les descentes montrent, et montrées sous « N'afficher que le français », allumé dans la copie du profil
 * (FINLAND HD et DENMARK HD n'y étaient pas, 26 déc. 2026). Par chaîne exacte, comme l'app range ses programmes : 12, 12 et 10 tuiles de l'écran ont un numéro de guide, aucune n'est déjà en mémoire au clic, et les descentes de « Tout » ne remontrent ensuite que 0, 0 et 4 des 24 premières.
 */
const CATEGORIES = ['BELGIUM VL', 'FRANCE 4K', 'FRANCE DOCUMENTAIRE'];
/** Moins de tuiles à l'écran avec un programme que cela : rien ne se juge. */
const AU_MOINS_A_L_ECRAN = 6;
/** La rangée de l'Accueil : une carte n'a son heure que quand elle a son programme (sinon, le nom de son compte). */
const RANGEE = T('dashboard-live-favorites-rail-viewport');
const CARTE_DE_L_ACCUEIL = T('dashboard-live-favorites-rail-card');
const CLICS = 3;
/** Moins de cartes neuves que cela à un clic : rien ne se juge. */
const AU_MOINS_DE_CARTES = 3;
const DES_CLICS = ['attente', 'clic'];
const DES_DESCENTES = ['attente', 'arret', 'perdues'];
const DES_CATEGORIES = ['liste', 'premier', 'moitie', 'tous'];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const auDixieme = (ms) => Math.round(ms * 10) / 10;
const milieu = (valeurs) => {
    const t = [...valeurs].sort((a, b) => a - b);
    const m = t.length >> 1;
    return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};
const ecarts = (heures) => heures.slice(1).map((t, i) => t - heures[i]);

/**
 * Une descente (descendreDansLaPage), les chaînes pour lesquelles ce PC a un programme (`avec`) et la durée ordinaire d'une image (`periode`). Une chaîne qui
 * n'a jamais montré le sien compte pour tout son passage : la laisser de côté cacherait justement la lenteur.
 */
function lireDescente(lu, avec, periode) {
    if (lu.erreur) return { erreur: lu.erreur };
    const connues = new Set(avec);
    const siennes = lu.suivies.filter((s) => connues.has(s.cle));
    if (siennes.length < AU_MOINS)
        return {
            erreur: `${siennes.length} chaînes avec un programme sur ${lu.suivies.length} : il en faut ${AU_MOINS}`,
        };
    const venu = (s) => s.titre ?? lu.fin;
    const attentes = siennes.map((s) =>
        Math.max(0, Math.min(venu(s), s.partie ?? lu.fin) - s.vue)
    );
    const passees = siennes.filter((s) => s.partie !== null);
    const restees = siennes.filter((s) => s.partie === null);
    return {
        connues: siennes.length,
        attente: auDixieme(milieu(attentes)),
        pire: auDixieme(Math.max(...attentes)),
        passees: passees.length,
        jamais: passees.filter((s) => venu(s) > s.partie).length,
        arret: auDixieme(
            Math.max(0, ...restees.map((s) => venu(s) - lu.arret))
        ),
        // Un écart de trois images en perd deux.
        perdues: ecarts(lu.images).reduce(
            (n, d) => n + Math.max(0, Math.round(d / periode) - 1),
            0
        ),
    };
}

/** Ce que le verrou lit d'un genre : le milieu de ses descentes ; une seule ratée, et rien ne se juge. Pareil pour les trois catégories. */
function resumer(descentes, mesures = DES_DESCENTES) {
    const ratee = descentes.find((d) => d.erreur);
    if (ratee) return { erreur: ratee.erreur, descentes };
    const de = (mesure) => auDixieme(milieu(descentes.map((d) => d[mesure])));
    return {
        ...Object.fromEntries(mesures.map((m) => [m, de(m)])),
        descentes,
    };
}

/** Une catégorie cliquée (choisirDansLaPage) : sa liste, puis le programme de la première tuile de l'écran, de la moitié, de toutes celles qui en ont un. */
function lireCategorie(lu) {
    if (lu.liste === null)
        return { erreur: 'la liste de la catégorie n’est pas venue' };
    const venus = lu.tuiles.filter((t) => t !== null).sort((a, b) => a - b);
    if (venus.length < AU_MOINS_A_L_ECRAN)
        return {
            erreur: `${venus.length} tuiles avec un programme sur ${lu.tuiles.length} : il en faut ${AU_MOINS_A_L_ECRAN}`,
        };
    return {
        liste: auDixieme(lu.liste),
        premier: auDixieme(venus[0]),
        moitie: auDixieme(venus[Math.ceil(venus.length / 2) - 1]),
        tous: auDixieme(venus.at(-1)),
        programmes: venus.length,
        tuiles: lu.tuiles.length,
    };
}

/** Un clic sur la flèche de l'Accueil (tournerDansLaPage). Une carte écrite avant d'arriver à l'écran n'attend pas ; une carte jamais écrite, rien ne se juge. */
function lireClic(lu) {
    const erreur = (texte) => ({ erreur: `la rangée de l’Accueil : ${texte}` });
    if (lu.avant)
        return erreur(`${lu.avant} cartes déjà là, sans leur programme`);
    const jamais = lu.cartes.filter((c) => c.venu === null).length;
    if (jamais)
        return erreur(
            `${jamais} cartes sur ${lu.cartes.length} jamais écrites`
        );
    if (lu.cartes.length < AU_MOINS_DE_CARTES)
        return erreur(
            `${lu.cartes.length} cartes neuves : il en faut ${AU_MOINS_DE_CARTES}`
        );
    const plusLongue = (de) => auDixieme(Math.max(...lu.cartes.map(de)));
    return {
        attente: plusLongue((c) => Math.max(0, c.venu - c.vue)),
        clic: plusLongue((c) => Math.max(c.venu, c.vue)),
        cartes: lu.cartes.length,
    };
}

/**
 * Les chaînes d'une descente que l'autre genre a déjà montrées : leur programme est en mémoire, il vient aussitôt, et rien ne se juge. Quelques-unes portent
 * le même nom dans deux catégories : une sur cinq au plus.
 */
function dejaVues(noms, avant) {
    const n = noms.filter((nom) => avant.has(nom)).length;
    return n * 5 > noms.length
        ? `${n} chaînes sur ${noms.length} déjà vues avant : leur programme est en mémoire`
        : '';
}

async function descendre(page, genre, periode, avant, noms) {
    const g = GENRES[genre];
    const lu = await page.evaluate(descendreDansLaPage, {
        ...g,
        vitesse: VITESSE,
    });
    if (lu.erreur) return { erreur: lu.erreur };
    const siens = lu.suivies.map((s) => s.nom);
    for (const nom of siens) noms.add(nom);
    const deja = dejaVues(siens, avant);
    if (deja) return { erreur: deja };
    const repos = await page.evaluate(couvrirDansLaPage, {
        ...g,
        haut: lu.place0,
        bas: lu.place,
    });
    if (repos.erreur) return { erreur: repos.erreur };
    return {
        ...lireDescente(lu, repos.avec, periode),
        sansProgramme: repos.sans,
    };
}

/** Combien de fois l'app a demandé un programme au fournisseur de ce PC. */
const demandesDeProgrammes = () =>
    fetch(`http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}/mesure`)
        .then((r) => r.json())
        .then((r) => r.programmes)
        .catch(() => null);

/** Les Réglages ouverts : c'est le témoin, la première fois. */
function ouvrirLesReglages(page) {
    const { ECRANS, etapeDansLaPage } = require('./measure-pages.cjs');
    return page.evaluate(etapeDansLaPage, {
        ecran: 'reglages-page',
        ...ECRANS.reglages,
    });
}

/** « Préférer le guide importé », dans les Réglages ouverts. Allumé, le guide de ce PC est la réponse, et le fournisseur n'est pas demandé. */
async function preferer(page, allume) {
    await page
        .locator(`${T('settings-section-epg')}:visible`)
        .first()
        .click();
    const bouton = page.locator(
        `${T('toggle-prefer-uploaded-epg')} button[role="switch"]`
    );
    await bouton.waitFor({ state: 'visible', timeout: 20000 });
    if ((await bouton.getAttribute('aria-checked')) === String(allume)) return;
    await bouton.click();
    const garder = page.locator(`${T('save-settings')}:visible`).first();
    await garder.click();
    await garder.waitFor({ state: 'hidden', timeout: 20000 });
}

/** Direct ouvert, ses tuiles là, ses catégories à côté. */
async function ouvrirDirect(page) {
    const tuile = page.locator(TUILE).first();
    await page
        .locator(`${T('bar-tab-live')}, ${T('rail-more-tab-live')}`)
        .first()
        .click();
    await tuile.waitFor({ state: 'visible', timeout: 30000 });
    const categories = page.locator(T('live-show-categories')).first();
    if (!(await categories.isVisible().catch(() => false))) return;
    await categories.click();
    await pause(700);
}

/** Les trois catégories, l'une après l'autre. Le fournisseur de ce PC pas demandé : le réglage était allumé, et ce qu'on lirait n'est pas ce geste. */
async function choisirLesCategories(page, image) {
    const { carte, titre, nom } = GENRES.tuiles;
    const demandees = await demandesDeProgrammes();
    const lues = [];
    for (const categorie of CATEGORIES) {
        const ligne = page
            .locator('app-workspace-context-panel .category-item:visible', {
                hasText: categorie,
            })
            .first();
        const montree = await ligne
            .waitFor({ state: 'visible', timeout: 5000 })
            .then(
                () => true,
                () => false
            );
        if (!montree) {
            lues.push({
                erreur: `« ${categorie} » n’est pas dans les catégories montrées : la copie du profil la cache`,
            });
            break;
        }
        const lu = await ligne.evaluate(choisirDansLaPage, {
            carte,
            titre,
            nom,
            calme: 2000,
            max: 20000,
        });
        lues.push({ categorie, ...lireCategorie(lu) });
    }
    await image('categorie');
    if (!((await demandesDeProgrammes()) > demandees))
        lues.push({
            erreur: 'le fournisseur n’a pas été demandé : « Préférer le guide importé » est resté allumé',
        });
    return resumer(lues, DES_CATEGORIES);
}

/** L'Accueil, la rangée « En direct » au milieu de la fenêtre et au repos, puis sa flèche de droite : trois clics, chacun sur des cartes neuves. */
async function tournerLesFavoris(page) {
    const rangee = page.locator(RANGEE);
    await rangee.waitFor({ state: 'visible', timeout: 30000 });
    await rangee.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await pause(1500);
    const lus = [];
    for (let n = 1; n <= CLICS; n++)
        lus.push(
            lireClic(
                await rangee
                    .locator('.rail__chev--right')
                    .evaluate(tournerDansLaPage, {
                        carte: CARTE_DE_L_ACCUEIL,
                        titre: '.rail__channel-time',
                        calme: 1500,
                        max: 15000,
                    })
            )
        );
    return resumer(lus, DES_CLICS);
}

async function etapes(page, sortie, noter) {
    const { arreterLesFlux, attendreLeCalme } = require('./chaine-flux.cjs');
    const flux = await arreterLesFlux(page);
    const image = (nom) =>
        page
            .screenshot({ path: sortie.replace(/\.json$/, `-${nom}.png`) })
            .catch(() => undefined);
    const vue = (s) =>
        page.locator(s).first().waitFor({ state: 'visible', timeout: 30000 });
    let avant = new Set();
    const genre = async (nom) => {
        await image(`${nom}-depart`);
        const descentes = [];
        const noms = new Set();
        for (let n = 1; n <= DESCENTES; n++)
            descentes.push(await descendre(page, nom, periode, avant, noms));
        avant = noms;
        await image(`${nom}-fin`);
        noter({ ecran: `direct-${nom}-programme`, ...resumer(descentes) });
    };
    noter({ ecran: 'accueil-en-cours', ...(await tournerLesFavoris(page)) });
    await image('accueil');
    const periode = milieu(ecarts(await page.evaluate(reposDansLaPage)));
    noter(await ouvrirLesReglages(page));
    if (process.env.PROGRAMMES_ACCUEIL_SEUL === '1') return null;
    await preferer(page, false);
    await ouvrirDirect(page);
    // Les programmes de la première page, avant le premier clic mesuré.
    await pause(4000);
    noter({
        ecran: 'direct-categorie-programme',
        ...(await choisirLesCategories(page, image)),
    });
    if (process.env.PROGRAMMES_CATEGORIES_SEULES === '1') return null;

    await ouvrirLesReglages(page);
    await preferer(page, true);
    const demandees = await demandesDeProgrammes();
    await ouvrirDirect(page);
    await page.locator(T('context-show-all')).click();
    await vue(TUILE);
    await pause(3000);
    await genre('tuiles');

    const enVue = await page.evaluate(
        (s) =>
            [...document.querySelectorAll(s)].findIndex(
                (e) => e.getBoundingClientRect().top > 200
            ),
        TUILE
    );
    await page.locator(TUILE).nth(enVue).click();
    await attendreLeCalme(page, flux);
    await vue(GENRES.lignes.carte);
    await page
        .locator('app-workspace-context-panel .category-item:visible', {
            hasText: CATEGORIE_DES_LIGNES,
        })
        .first()
        .click();
    await page
        .locator('.sidebar .category-title', { hasText: CATEGORIE_DES_LIGNES })
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    await vue(GENRES.lignes.carte);
    // La liste a pu garder sa place dans la catégorie d'avant : la dernière descente n'aurait plus assez de lignes sous elle.
    await page
        .locator('.sidebar cdk-virtual-scroll-viewport:visible')
        .first()
        .evaluate((liste) => {
            liste.scrollTop = 0;
        });
    await attendreLeCalme(page, flux);
    await pause(1500);
    await genre('lignes');
    if (flux.partis) throw new Error('REFUS : un flux est parti hors de ce PC');
    return demandees;
}

async function mesurer(port, sortie, sansAnimations) {
    const { chromium } = require('@playwright/test');
    let nav = null;
    for (let i = 0; i < 240 && !nav; i++)
        nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => pause(250));
    if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`);
    let page = null;
    for (let i = 0; i < 240 && !page; i++) {
        page = nav
            .contexts()[0]
            ?.pages()
            .find((p) => p.url().startsWith('file://'));
        if (!page) await pause(250);
    }
    const resultat = { debut: new Date().toISOString(), etapes: [] };
    let demandees = null;
    const noter = (e) => {
        resultat.etapes.push({ tour: 1, ...e });
        console.log(JSON.stringify(resultat.etapes.at(-1)));
    };
    try {
        if (!page) throw new Error('aucune page file:// de l’app');
        if (sansAnimations)
            await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(
            (s) =>
                document.querySelector(s) &&
                !document.querySelector('.aurora-intro'),
            T('bar-brand'),
            { timeout: 60000 }
        );
        await pause(4000);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        }));
        demandees = await etapes(page, sortie, noter);
    } catch (e) {
        noter({
            ecran: 'la suite',
            erreur: String(e.message).split('\n')[0].slice(0, 240),
        });
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
    }
    // Ce qu'on a demandé au fournisseur depuis que le guide de ce PC répond seul : rien.
    const total = await demandesDeProgrammes();
    resultat.demandes =
        demandees === null || total === null ? null : total - demandees;
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = resultat.etapes.some((e) => e.erreur) ? 1 : 0;
    const cdp = await nav.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => undefined);
    process.exit();
}

module.exports = {
    CATEGORIES,
    choisirLesCategories,
    AU_MOINS,
    AU_MOINS_A_L_ECRAN,
    AU_MOINS_DE_CARTES,
    DES_CATEGORIES,
    DES_CLICS,
    DESCENTES,
    dejaVues,
    lireCategorie,
    lireClic,
    lireDescente,
    resumer,
    tournerLesFavoris,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (!port || !sortie || !process.env.SPEED_PROVIDER_PORT) {
        console.error(
            'usage : SPEED_PROVIDER_PORT=<port> node measure-programmes.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    mesurer(port, sortie, option === '--sans-animations').catch((e) => {
        console.error('ERREUR', e.message);
        process.exit(1);
    });
}
