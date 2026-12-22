import type { Request, Response } from 'express';

/**
 * S2-1 (Hugo, 28 Nov 2026 at 20:30: « pour Ciné Plus classique, ils me disent
 * impossible de charger le flux »): what his provider answers on some
 * channels while its others play and nobody holds the account — 407 at once,
 * not a byte, as HTML (measured on 28 Nov 2026 at 22:46). Direct reads the
 * account once: nobody else on it, the refusal is the channel's own.
 */
export function answerRefusedLive(_request: Request, response: Response): void {
    response.status(407).type('text/html').end();
}
