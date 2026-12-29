// La 5, 23 déc. 2026 — à la place de ./direct-guide-flux.cjs quand une chaîne joue contre le faux fournisseur de ce PC. Les mêmes noms, pour le
// même banc : ici les flux de CE PC passent, et un flux demandé ailleurs compte dans « partis », qui arrête la mesure. Aucune adresse n'est écrite.
'use strict';
const DEHORS = /\/(live|movie|series|timeshift)\/|\/streaming\/timeshift\.php/;
/** Une fiche de TMDB (« /3/movie/550 ») et ses tendances portent « /movie/ » sans être un flux ; l'app en demande à tout moment (les noms français des cartes). */
const TMDB = /(^|\.)(themoviedb|tmdb)\.org$/;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const VIDEO = 'app-web-player-view video';

/** Vrai pour un flux demandé ailleurs que sur ce PC. */
const sortDeCePc = (adresse) => {
    if (!DEHORS.test(adresse) || !/^https?:/.test(adresse)) return false;
    const { hostname } = new URL(adresse);
    return hostname !== '127.0.0.1' && !TMDB.test(hostname);
};

async function arreterLesFlux(page) {
    const flux = { arretes: 0, partis: 0, dernier: 0 };
    const cdp = await page.context().newCDPSession(page);
    cdp.on('Network.requestWillBeSent', (e) => {
        if (!sortDeCePc(e.request.url)) return;
        const { hostname, pathname } = new URL(e.request.url);
        if (hostname === 'api.themoviedb.org') return;
        flux.partis++;
        flux.ou = `${hostname}/${pathname.split('/')[1]}`;
    });
    await cdp.send('Network.enable');
    return flux;
}

/** La chaîne choisie joue : 3 s d'images, puis on peut toucher. */
async function attendreLeCalme(page, flux, limite = 40000) {
    await page
        .waitForFunction(
            (s) =>
                [...document.querySelectorAll(s)].some(
                    (v) =>
                        !v.paused &&
                        v.readyState >= 2 &&
                        v.videoWidth > 0 &&
                        v.currentTime > 0
                ),
            VIDEO,
            { timeout: limite }
        )
        .catch(() => {
            throw new Error(
                `la chaîne de ce PC ne joue pas (${limite / 1000} s)`
            );
        });
    await pause(3000);
}

/** Dit au faux fournisseur de se taire, ou de répondre de nouveau. */
const muet = async (oui) =>
    (
        await fetch(
            `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}/mesure?muet=${oui ? 1 : 0}`
        )
    ).json();

/** La souris sur le dernier élément qui répond, là où il se voit : la colonne d'à côté peut en cacher un bout. Sans repère : rangée dans un coin. */
async function survoler(page, sel) {
    const point = !sel
        ? { x: 1, y: 1 }
        : await page.evaluate((s) => {
              for (const e of [...document.querySelectorAll(s)].reverse()) {
                  const b = e.getBoundingClientRect();
                  for (const part of [0.9, 0.75, 0.5, 0.25]) {
                      const [x, y] = [
                          b.left + b.width * part,
                          b.top + b.height / 2,
                      ];
                      if (e.contains(document.elementFromPoint(x, y)))
                          return { x, y };
                  }
              }
              return null;
          }, sel);
    if (!point) throw new Error(`rien à survoler : ${sel}`);
    await page.mouse.move(point.x, point.y);
    await pause(700);
}

const { revenir } = require('./direct-guide-flux.cjs');
module.exports = {
    sortDeCePc,
    arreterLesFlux,
    attendreLeCalme,
    revenir,
    muet,
    survoler,
};
