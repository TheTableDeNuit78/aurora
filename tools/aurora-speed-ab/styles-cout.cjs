// La 7, 25 déc. 2026, 04:02 — QUELLE FEUILLE DE STYLE COÛTE, quand l'app garde celles des pages quittées (styles.patch de la 3) ?
// Une seule app, qui garde tout. Chaque feuille est marquée par la page qui l'a apportée ; puis, dans la même ouverture, on en coupe et on en rallume
// (media="not all" : le navigateur ne la lit plus) avant de refaire le même geste. La conception : ../ETAT.md, 03:57.
//   « de » : la page où la feuille est apparue ; « sert » : les pages où un de ses morceaux était à l'écran.
//   Jamais coupées : celles de l'Accueil, de Films et de la fiche, et celles dont le geste mesuré a besoin.
'use strict';
const path = require('node:path');
const { gesteDansLaPage, VERS_LE_TEMOIN, TEMOIN } = require('./measure-gestes.cjs');
const { preuve } = require('./ab-suites.cjs');
const { arreterLesFlux, attendreLeCalme } = require('./direct-guide-flux.cjs');

const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const GUIDE = `${T('xtream-epg-guide')}:not(:disabled)`;
const LOUPE = '#workspace-shell-search-input';

const etape = (geste, avant = 0) => {
    const i = preuve.etapes.findIndex((e) => e.geste === geste);
    if (i < 0) throw new Error(`geste inconnu : ${geste}`);
    return preuve.etapes[i - avant];
};
const FILMS_OUVRIR = etape('films-ouvrir');
const SERIES_OUVRIR = etape('series-ouvrir');
const QUITTER = etape('films-fiche-quitter');
const OUVRIR_UNE_FICHE = etape('films-fiche-quitter', 1).prepare;
const DESCENDRE = etape('films-fiche-quitter', 2).prepare;

const TOUJOURS = ['accueil', 'films', 'fiche'];
/** Ce que chaque façon garde allumé en plus ; « * » : tout ; « *-has » : tout, sauf les feuilles qui ont une règle « :has() ». */
const FACONS = {
    rien: [],
    guide: ['guide'],
    series: ['series', 'fiche-serie'],
    reglages: ['reglages'],
    toutes: '*',
    'sans-has': '*-has',
};

/** Les feuilles neuves marquées « nom » ; pour chacune des autres, si elle sert ici. */
const marquer = (page, nom) =>
    page.evaluate((nom) => {
        const compte = { nom, n: 0, octets: 0, regles: 0, has: 0, servent: 0, noms: [] };
        for (const s of document.head.querySelectorAll('style')) {
            const texte = s.textContent ?? '';
            if (!s.dataset.de) {
                s.dataset.de = nom;
                s.dataset.sert = '';
                if (texte.includes(':has(')) s.dataset.has = '1';
                compte.n++;
                compte.octets += texte.length;
                compte.noms.push(`${/\.([a-zA-Z][\w-]+)/.exec(texte)?.[1] ?? '?'}:${texte.length}`);
                compte.regles += s.sheet?.cssRules.length ?? 0;
                if (s.dataset.has) compte.has++;
            }
            // Celles d'un composant portent sa marque ; les autres (Material, sans marque) se reconnaissent à leurs classes.
            const marque = /_ng(?:content|host)-([\w-]+)/.exec(texte)?.[1];
            const ici = marque
                ? !!document.querySelector(
                      `[_ngcontent-${marque}], [_nghost-${marque}]`
                  )
                : [...new Set(texte.match(/\.[a-zA-Z][\w-]+/g) ?? [])]
                      .slice(0, 60)
                      .some(
                          (c) =>
                              document.getElementsByClassName(c.slice(1))
                                  .length > 0
                      );
            if (!ici) continue;
            compte.servent++;
            const deja = s.dataset.sert.split(' ').filter(Boolean);
            if (!deja.includes(nom)) s.dataset.sert = [...deja, nom].join(' ');
        }
        return compte;
    }, nom);

/** Couper et rallumer ; rend ce qui est allumé (nombre, octets), pour prouver que la façon a bien pris. */
const regler = (page, facon, pagesDuGeste) =>
    page.evaluate(
        ({ garde, toujours, pages }) => {
            const vu = { allumees: 0, coupees: 0, octets: 0, sansMarque: 0 };
            for (const s of document.head.querySelectorAll('style')) {
                const { de, has, sert } = s.dataset;
                if (!de) {
                    vu.sansMarque++;
                    continue;
                }
                const besoin =
                    toujours.includes(de) ||
                    (sert ?? '').split(' ').some((p) => pages.includes(p));
                const allume =
                    besoin ||
                    garde === '*' ||
                    (garde === '*-has' ? !has : garde.includes(de));
                const media = allume ? '' : 'not all';
                if (s.media !== media) s.media = media;
                vu[allume ? 'allumees' : 'coupees']++;
                if (allume) vu.octets += s.textContent?.length ?? 0;
            }
            void document.body.offsetWidth;
            return vu;
        },
        { garde: FACONS[facon], toujours: TOUJOURS, pages: pagesDuGeste }
    );

const rallumer = (page) =>
    page.evaluate(() => {
        for (const s of document.head.querySelectorAll('style'))
            if (s.media === 'not all') s.media = '';
    });

/** Y aller, hors du temps mesuré ; un onglet passé sous « ⋯ » : l'ouvrir d'abord (comme « aller » de la sonde du PC, qu'elle ne donne pas). */
async function aller(page, va, jusqua) {
    const vus = async () => {
        for (const l of await page.locator(va).all())
            if (await l.isVisible().catch(() => false)) return true;
        return false;
    };
    for (let i = 0; i < 40 && !(await vus()); i++) await pause(100);
    if (!(await vus()) && (await page.locator(T('rail-more')).isVisible())) {
        await page.locator(T('rail-more')).click();
        await pause(700);
    }
    await page.evaluate((va) => {
        const e = [...document.querySelectorAll(va)].find((x) => {
            const r = x.getBoundingClientRect();
            return r.width > 0 && r.bottom > 0 && r.top < innerHeight;
        });
        if (!e) throw new Error(`rien à toucher : ${va}`);
        e.click();
    }, va);
    await page.locator(jusqua).first().waitFor({ state: 'visible', timeout: 20000 });
    await pause(1200);
}
const accueil = (page) => aller(page, T('bar-brand'), '.rails-page');
/** Films et Séries s'ouvrent sur la vitrine, leurs cartes sous le bord : descendre d'abord ; et quitter la fiche avant d'aller ailleurs (04:27, run 51714478927). */
async function visiterUneFiche(page) {
    await DESCENDRE(page);
    await OUVRIR_UNE_FICHE(page);
}
async function quitterLaFiche(page) {
    await page.keyboard.press('Escape');
    await page.locator('app-content-hero .details__title').first().waitFor({ state: 'hidden', timeout: 20000 });
    await pause(1200);
}

/** Chaque page de l'app ouverte une fois, ses feuilles marquées. Une page qui rate se dit ; le Guide TV et les Réglages, eux, sont la question. */
async function visiter(page, dire) {
    const feuilles = [];
    const voir = async (nom, faire, obligatoire = false) => {
        try {
            await faire();
        } catch (e) {
            const court = String(e.message).split('\n')[0].slice(0, 200);
            if (obligatoire) throw new Error(`${nom} : ${court}`);
            dire(`${nom}, pas ouverte : ${court}`);
        }
        feuilles.push(await marquer(page, nom));
    };
    await voir('accueil', () => accueil(page), true);
    let mot = '';
    await voir(
        'films',
        async () => {
            await aller(page, FILMS_OUVRIR.sur, FILMS_OUVRIR.vu);
            // Le plus long mot du premier titre : la Recherche trouvera au moins ce film.
            mot = await page.evaluate(
                (sur) =>
                    (document.querySelector(sur)?.textContent ?? '')
                        .split(/[^\p{L}]+/u)
                        .sort((a, b) => b.length - a.length)[0],
                FILMS_OUVRIR.vu
            );
        },
        true
    );
    await voir('fiche', () => visiterUneFiche(page), true);
    await quitterLaFiche(page);
    await accueil(page);
    await voir('series', () => aller(page, SERIES_OUVRIR.sur, SERIES_OUVRIR.vu), true);
    await voir('fiche-serie', () => visiterUneFiche(page), true);
    await quitterLaFiche(page);
    await accueil(page);
    const flux = await arreterLesFlux(page);
    await voir(
        'direct',
        async () => {
            await aller(page, onglet('live'), `#live-channel-tiles ${T('channel-tile-title')}`);
            await aller(page, `#live-channel-tiles ${T('channel-tile-title')}`, GUIDE);
            await attendreLeCalme(page, flux);
        },
        true
    );
    await voir(
        'guide',
        async () => {
            await aller(page, GUIDE, 'app-epg-guide');
            await page
                .locator('app-epg-guide .epg-guide-row__block')
                .first()
                .waitFor({ state: 'visible', timeout: 15000 })
                .catch(() => dire('le Guide TV est resté sans émission'));
            await pause(1500);
        },
        true
    );
    const guide = page.locator('app-epg-guide');
    for (let i = 0; i < 8 && (await guide.count()); i++) {
        await page.keyboard.press('Escape');
        await pause(500);
    }
    if (await guide.count()) throw new Error('le Guide TV ne se ferme pas à Échap');
    await voir('recherche', async () => {
        await page.locator(LOUPE).first().fill(mot);
        await page.locator(LOUPE).first().press('Enter');
        await page
            .locator('app-search-layout .results-container app-content-card .content-card')
            .first()
            .waitFor({ state: 'visible', timeout: 20000 });
        await pause(1200);
    });
    await page.locator(LOUPE).first().fill('').catch(() => undefined);
    await voir(
        'reglages',
        async () => {
            await aller(page, VERS_LE_TEMOIN.va, VERS_LE_TEMOIN.jusqua);
            const sections = await page.evaluate(() => [
                ...new Set(
                    [...document.querySelectorAll('.settings-section-item[data-test-id^="settings-section-"]')].map((e) => e.dataset.testId)
                ),
            ]);
            let vues = 0;
            for (const id of sections) {
                const la = await page.evaluate((id) => {
                    const e = [...document.querySelectorAll(`.settings-section-item[data-test-id="${id}"]`)].find((x) => x.getBoundingClientRect().width > 0);
                    e?.click();
                    return !!e;
                }, id);
                await pause(800);
                if (la) vues++;
            }
            dire(`Réglages : ${vues} pages ouvertes sur ${sections.length}`);
            if (!vues) throw new Error('aucune page des Réglages');
        },
        true
    );
    return feuilles;
}

/** Un geste, une façon : le chemin, les feuilles, une seconde de calme, puis le geste. */
const GESTES = {
    'fiche-quitter': {
        facons: Object.keys(FACONS),
        pages: ['films', 'fiche'],
        chemin: (page) => OUVRIR_UNE_FICHE(page),
        geste: QUITTER,
    },
    'series-ouvrir': {
        facons: ['rien', 'guide'],
        pages: ['accueil', 'series'],
        chemin: accueil,
        geste: SERIES_OUVRIR,
    },
    'reglages-page': {
        facons: ['rien', 'guide'],
        pages: ['reglages'],
        chemin: (page) => aller(page, VERS_LE_TEMOIN.va, VERS_LE_TEMOIN.jusqua),
        geste: TEMOIN,
    },
};

/** L'ordre d'un tour : il tourne d'un cran par tour et par machine, à l'endroit puis à l'envers ; chaque façon passe à chaque place. */
function ordre(noms, tour, machine) {
    const n = noms.length;
    const d = (tour + 2 * (machine - 1)) % n;
    const suite = noms.map((_, i) => noms[(i + d) % n]);
    return tour % 2 ? suite.reverse() : suite;
}

async function jouerLesFacons(page, { machine, tours, finAvant, image }) {
    const dits = [];
    const dire = (x) => dits.push(x);
    const feuilles = await visiter(page, dire);
    const temps = {};
    const allumees = {};
    let photo = false;
    for (const [nom, { facons, pages, chemin, geste }] of Object.entries(GESTES)) {
        await rallumer(page);
        if (nom === 'fiche-quitter') {
            await accueil(page);
            await aller(page, FILMS_OUVRIR.sur, FILMS_OUVRIR.vu);
            await DESCENDRE(page);
        }
        for (let tour = 0; tour < tours; tour++) {
            if (Date.now() > finAvant) {
                dire(`${nom} : arrêté après ${tour} tours, l'heure`);
                break;
            }
            for (const facon of ordre(facons, tour, machine)) {
                const cle = `${nom}|${facon}`;
                temps[cle] ??= [];
                try {
                    await chemin(page);
                    allumees[cle] = await regler(page, facon, pages);
                    await pause(1000);
                    const r = await page.evaluate(gesteDansLaPage, geste);
                    if (r.erreur) throw new Error(r.erreur);
                    temps[cle].push([r.contenu, r.complet]);
                    if (!photo && facon === 'toutes' && image) {
                        photo = true;
                        await page.screenshot({ path: image }).catch(() => undefined);
                    }
                    await pause(500);
                } catch (e) {
                    temps[cle].push(null);
                    dire(`${cle}, tour ${tour + 1} : ${String(e.message).split('\n')[0].slice(0, 200)}`);
                }
                await rallumer(page);
            }
        }
    }
    return { feuilles, temps, allumees, dits };
}

/** Le texte des notices : court (GitHub coupe à 3 900 signes), lu par lire.cjs. */
function ecrire({ feuilles, temps, allumees, dits }) {
    return {
        feuilles: feuilles
            .map((f) => `${f.nom} ${f.n} feuilles ${f.regles} règles ${f.octets} octets ${f.has} has ${f.servent} servent`)
            .join('\n'),
        guide: (feuilles.find((f) => f.nom === 'guide')?.noms ?? []).join(' ') || 'aucune feuille',
        temps: Object.entries(temps)
            .map(([cle, l]) => `${cle}|${l.map((x) => (x ? `${x[0]}/${x[1] ?? '-'}` : 'x')).join(' ')}`)
            .join('\n'),
        allumees: Object.entries(allumees)
            .map(([cle, a]) => `${cle}|${a.allumees} allumées ${a.octets} octets ${a.coupees} coupées ${a.sansMarque} sans marque`)
            .join('\n'),
        rates: dits.join('\n') || 'aucun',
    };
}

module.exports = { jouerLesFacons, ecrire, ordre, FACONS, GESTES, marquer, regler, rallumer };
if (require.main === module) console.log(path.basename(__filename), Object.keys(GESTES).join(', '));
