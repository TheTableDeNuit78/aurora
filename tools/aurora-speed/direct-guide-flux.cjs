// La 5, 22 déc. 2026 — choisir une chaîne SANS que son flux parte. La colonne des chaînes et le Guide n'existent que si une chaîne est choisie
// (live-stream-layout.component.ts:329 et :720) ; le compte du fournisseur n'a qu'une place, elle est à Hugo.
// Le navigateur refuse l'adresse avant de l'envoyer (Network.setBlockedURLs). Pas « page.route » : il coupe le cache des images, donc la mesure.
// Assez pour une chaîne : mpegts.js et hls.js la demandent depuis la page, jamais ffmpeg ni un worker (html-video-mpegts.ts:65,
// html-video-player.component.ts:315-345 : le son converti, pour les films seulement).
// Aucune adresse n'est jamais écrite nulle part : elles portent le compte.
'use strict';
const FLUX = /\/live\/[^?#]+\.(ts|m3u8)([?#]|$)/;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const PANNEAU = '[data-test-id="playback-diagnostic-banner"]';

/** Bloque, puis le prouve sur une fausse adresse de ce PC ; pas prouvé : une erreur, et aucune chaîne n'est touchée. */
async function arreterLesFlux(page) {
    const cdp = await page.context().newCDPSession(page);
    const flux = { arretes: 0, partis: 0, dernier: 0 };
    cdp.on('Network.loadingFailed', (e) => {
        if (e.blockedReason !== 'inspector') return;
        flux.arretes++;
        flux.dernier = Date.now();
    });
    cdp.on('Network.responseReceived', (e) => {
        if (FLUX.test(e.response.url)) flux.partis++;
    });
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', {
        urls: ['*/live/*.ts*', '*/live/*.m3u8*'],
    });
    for (const fin of ['1.ts', '1.m3u8', '1.ts?a=b']) {
        const avant = flux.arretes;
        await page.evaluate(
            (u) => fetch(u).catch(() => undefined),
            `http://127.0.0.1:9/live/essai/essai/${fin}`
        );
        for (let i = 0; i < 20 && flux.arretes === avant; i++) await pause(50);
        if (flux.arretes !== avant + 1)
            throw new Error(
                `REFUS : le blocage des flux ne tient pas (${fin}) ; aucune chaîne n’a été choisie`
            );
    }
    flux.arretes = 0;
    flux.dernier = 0;
    return flux;
}

/** La chaîne choisie : son flux arrêté, ses jumelles essayées (arrêtées aussi), le panneau d'échec là, et plus rien demandé depuis 2,5 s. */
async function attendreLeCalme(page, flux, limite = 60000) {
    const debut = Date.now();
    while (Date.now() - debut < limite) {
        if (flux.partis) return;
        const panneau = await page
            .locator(PANNEAU)
            .first()
            .isVisible()
            .catch(() => false);
        if (panneau && flux.arretes > 0 && Date.now() - flux.dernier > 2500)
            return;
        await pause(200);
    }
    throw new Error(
        `la chaîne choisie ne s’est pas calmée en ${limite / 1000} s (${flux.arretes} flux arrêtés)`
    );
}

/** Le bouton « Retour » de la souris : dans le Direct, il referme la chaîne et rend les tuiles (S2-3a). */
async function revenir(page, jusqua) {
    await page.evaluate(() => {
        for (const nom of ['mousedown', 'mouseup'])
            document.body.dispatchEvent(
                new MouseEvent(nom, {
                    bubbles: true,
                    cancelable: true,
                    button: 3,
                })
            );
    });
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    await pause(1200);
}

module.exports = { FLUX, arreterLesFlux, attendreLeCalme, revenir };
