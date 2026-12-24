// La 2, 24 déc. 2026 (5-BANDE-ANNONCE-DES-LE-SURVOL-F3) — le faux YouTube de la sonde des fiches rouvertes (measure-fiches-rouvertes.cjs), et le clic sur
// « Bande-annonce » mesuré jusqu'à la vidéo qui joue. Le vrai répond quand internet veut : ici sa page, son code et sa vidéo prennent toujours le même
// temps, et rien ne part chez lui.
'use strict';

const ORIGINE = 'https://www.youtube-nocookie.com';
const YOUTUBE = `${ORIGINE}/**`;
/** Les ms avant que la page du lecteur arrive, puis avant qu'il entende un ordre, puis de l'ordre à la vidéo qui joue. */
const DELAIS = { page: 300, pret: 300, video: 100 };
/** La souris posée : l'app attend 150 ms avant de préparer (sheet-prefetch.directive.ts), le lecteur se charge, et il reste 250 ms de marge. */
const SURVOL = 150 + DELAIS.page + DELAIS.pret + 250;

/** Dans le cadre : comme le vrai lecteur, sourd avant d'être prêt, il part seul avec `autoplay=1`, sinon à l'ordre `playVideo`, et le dit. */
function lecteurDansLeCadre({ pret, video }) {
    let entend = false;
    let part = false;
    const jouer = () => {
        if (part) return;
        part = true;
        setTimeout(() => {
            document.body.style.background = 'green';
            parent.postMessage(
                JSON.stringify({
                    event: 'infoDelivery',
                    info: { playerState: 1 },
                }),
                '*'
            );
        }, video);
    };
    addEventListener('message', ({ data }) => {
        if (entend && String(data).includes('"playVideo"')) jouer();
    });
    setTimeout(() => {
        entend = true;
        if (new URLSearchParams(location.search).get('autoplay') === '1')
            jouer();
    }, pret);
}

/** `demandees` : les lecteurs demandés pour la fenêtre ; celui qui tourne en boucle au fond d'une fiche (un réglage) n'en est pas. */
async function brancherYoutube(page, delais = DELAIS) {
    const vu = { demandees: 0 };
    const corps = `<!doctype html><title>Bande-annonce de mesure</title><body><script>(${lecteurDansLeCadre})(${JSON.stringify(delais)})</script>`;
    const servir = async (route) => {
        const { searchParams } = new URL(route.request().url());
        if (searchParams.get('loop') !== '1') vu.demandees++;
        await new Promise((ok) => setTimeout(ok, delais.page));
        // La fenêtre fermée entre-temps a pu couper sa demande : plus personne à qui répondre.
        await route
            .fulfill({ contentType: 'text/html', body: corps })
            .catch(() => undefined);
    };
    await page.route(YOUTUBE, servir);
    return { vu, debrancher: () => page.unroute(YOUTUBE, servir) };
}

/** DANS la page (envoyée en texte) : du clic sur le bouton à la vidéo du lecteur de la fenêtre qui joue, et de lui seul. */
function annonceDansLaPage({ bouton, origine, delai = 10000 }) {
    const e = [...document.querySelectorAll(bouton)].find(
        (x) => x.getBoundingClientRect().width > 0
    );
    if (!e)
        return Promise.resolve({
            erreur: 'le bouton « Bande-annonce » n’est pas à l’écran',
        });
    return new Promise((fin) => {
        let t0 = 0;
        const finir = (r) => {
            clearTimeout(trop);
            removeEventListener('message', entendre);
            fin(r);
        };
        const entendre = ({ origin, source, data }) => {
            const cadre = document.querySelector('.trailer__frame iframe');
            if (
                origin === origine &&
                source === cadre?.contentWindow &&
                String(data).includes('"playerState":1')
            )
                finir({ contenu: Math.round(performance.now() - t0) });
        };
        const trop = setTimeout(
            () => finir({ erreur: 'la bande-annonce ne joue pas' }),
            delai
        );
        addEventListener('message', entendre);
        t0 = performance.now();
        e.click();
    });
}

/** Un seul lecteur par ouverture : demandé deux fois, il s'est rechargé au clic, et la mesure compterait autre chose. */
function jugerAnnonce(r, auSurvol, enTout) {
    const lu = { ...r, demandeeAuSurvol: auSurvol > 0 };
    if (r.erreur || enTout === 1) return lu;
    return {
        ...lu,
        contenu: undefined,
        erreur: `le lecteur de YouTube a été demandé ${enTout} fois, attendu une`,
    };
}

module.exports = {
    ORIGINE,
    SURVOL,
    YOUTUBE,
    annonceDansLaPage,
    brancherYoutube,
    jugerAnnonce,
    lecteurDansLeCadre,
};
