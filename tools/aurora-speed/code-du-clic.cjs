// The code a sheet waits for (window 4, 27 Nov 2026, 4-R5): inside the exe (file://), a .js chunk leaves no Resource Timing
// entry, so the page cannot see it (0 in the 24 passes of 27 Nov, 06:00-06:12, when a trace showed the sheet's chunk asked 2.7 ms
// after the click). measure.cjs therefore listens to the DevTools Network domain during a sheet's tour, and this keeps, of the
// scripts asked, those asked from the click until a given moment (the address, or the content), each with its time from the
// click. Pure: the times are epoch milliseconds — Network.requestWillBeSent's `wallTime` × 1000, and the page's
// `performance.timeOrigin + t0` for the click. One script asked twice counts once, at its first request.
'use strict';

/** A script, as the DevTools Network domain names one: its type, or its extension. */
function estUnScript(requete) {
    return (
        requete.type === 'Script' ||
        /\.m?js(?:[?#]|$)/i.test(String(requete.url ?? ''))
    );
}

/** The file name of an address, without its query or hash. */
function nomDe(url) {
    const sans = String(url).split(/[?#]/)[0];
    return sans.slice(sans.lastIndexOf('/') + 1) || sans;
}

/**
 * The scripts asked from `clicEpochMs` (1 ms before it too: the two clocks are read apart) until `jusquaMs` after it, sorted by
 * time. `jusquaMs` null or undefined: nothing is kept (the moment was never reached, the tour says so on its own).
 * @param {ReadonlyArray<{url: string, type?: string, epochMs: number}>} requetes
 * @param {number} clicEpochMs
 * @param {number | null | undefined} jusquaMs
 * @returns {{nom: string, ms: number}[]}
 */
function codeEntre(requetes, clicEpochMs, jusquaMs) {
    if (jusquaMs === null || jusquaMs === undefined) return [];
    if (!Number.isFinite(clicEpochMs)) return [];
    const vus = new Map();
    for (const r of requetes) {
        if (!estUnScript(r) || !Number.isFinite(r.epochMs)) continue;
        const ms = r.epochMs - clicEpochMs;
        if (ms < -1 || ms > jusquaMs) continue;
        const deja = vus.get(r.url);
        if (!deja || ms < deja.ms) vus.set(r.url, { nom: nomDe(r.url), ms });
    }
    return [...vus.values()]
        .sort((a, b) => a.ms - b.ms)
        .map((v) => ({ nom: v.nom, ms: Math.round(v.ms * 10) / 10 }));
}

module.exports = { codeEntre, estUnScript, nomDe };
