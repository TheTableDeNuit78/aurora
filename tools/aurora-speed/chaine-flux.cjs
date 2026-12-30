// La 5, 23 déc. 2026 — à la place de ./direct-guide-flux.cjs quand une chaîne joue contre le faux fournisseur de ce PC. Les mêmes noms, pour le
// même banc : ici les flux de CE PC passent, et un flux demandé ailleurs compte dans « partis », qui arrête la mesure. Aucune adresse n'est écrite.
'use strict';
const DEHORS = /\/(live|movie|series|timeshift)\/|\/streaming\/timeshift\.php/;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const VIDEO = 'app-web-player-view video';

/** Vrai pour un flux demandé ailleurs que sur ce PC. */
const sortDeCePc = (adresse) =>
    DEHORS.test(adresse) &&
    /^https?:/.test(adresse) &&
    new URL(adresse).hostname !== '127.0.0.1';

async function arreterLesFlux(page) {
    const flux = { arretes: 0, partis: 0, dernier: 0 };
    const cdp = await page.context().newCDPSession(page);
    cdp.on('Network.requestWillBeSent', (e) => {
        if (sortDeCePc(e.request.url)) flux.partis++;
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

const { revenir } = require('./direct-guide-flux.cjs');
module.exports = { sortDeCePc, arreterLesFlux, attendreLeCalme, revenir, muet };
