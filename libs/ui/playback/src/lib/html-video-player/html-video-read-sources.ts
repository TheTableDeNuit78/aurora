/**
 * 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5 — the sources this app read itself.
 *
 * Hugo, 10 Dec 2026 at 02:01: « J'étais en train de regarder un épisode et
 * j'ai voulu passer 10 secondes en avant. Et puis j'ai eu cette erreur-là. »
 * Prison Break S01E11, a .mkv watched for 26 minutes, then « conteneur pas
 * pris en charge »: Chromium says « not supported » (4) for a server that
 * refuses the connection as for a container it cannot read, and the
 * diagnostic read the extension alone. A source whose metadata the element
 * read directly — not the audio relay's stream — is a container the browser
 * reads: a later 4 on it is the provider not sending it any more.
 *
 * In memory only: the URL carries the account's password. Kept for the
 * session, the oldest forgotten, so « Réessayer » and « Reprendre » on a
 * film read earlier still know it.
 */

/** How many sources the session keeps, the oldest forgotten. */
export const READ_SOURCES_KEPT = 40;

const readSources: string[] = [];

export function rememberReadSource(url: string | undefined): void {
    if (!url) return;
    const known = readSources.indexOf(url);
    if (known >= 0) readSources.splice(known, 1);
    readSources.push(url);
    if (readSources.length > READ_SOURCES_KEPT) readSources.shift();
}

export function wasSourceRead(url: string | undefined): boolean {
    return !!url && readSources.includes(url);
}

/** The tests empty the session's memory after each of theirs. */
export function forgetReadSources(): void {
    readSources.length = 0;
}
