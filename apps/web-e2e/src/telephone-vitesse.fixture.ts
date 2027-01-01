import type { Page } from '@playwright/test';

/**
 * 5-TEL-PETIT-LECTEUR-GLISSER-SACCADE-F5 : le lecteur d'Android, joué par la page ; il rend compte de son film deux fois par seconde, et l'app
 * découpe la page autour de lui comme sur le téléphone. Avant `goto`.
 */
export async function lecteurAndroid(page: Page): Promise<void> {
    await page.addInitScript(() => {
        let film: Record<string, unknown> | null = null;
        let joue = true;
        let at = 0;
        const dire = () => {
            if (!film) return;
            const rapport = {
                ...film,
                state: 'ready',
                wanted: joue,
                moving: joue,
                at,
                duration: 5400,
                seekable: true,
                heldFrom: 0,
                heldTo: at + 30,
                width: 1920,
                height: 1080,
                sounds: [],
                captions: [],
            };
            window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    detail: { order: 'engine', args: [rapport] },
                })
            );
        };
        Object.assign(window, {
            AuroraPhone: {
                player: true,
                tell: (
                    ordre: string,
                    nom: string,
                    details: Record<string, unknown>
                ) => {
                    if (ordre !== 'engine') return;
                    if (nom === 'play' || nom === 'pause')
                        joue = nom === 'play';
                    film =
                        nom === 'close'
                            ? null
                            : {
                                  film: details['film'],
                                  order: details['order'],
                              };
                    setTimeout(dire);
                },
            },
        });
        setInterval(() => {
            if (film && joue) at += 0.5;
            dire();
        }, 500);
    });
}

interface Dessins {
    /** Combien de fois la boîte du lecteur d'un film est venue ou partie, et l'heure du dernier changement de n'importe quelle boîte. */
    __lecteurs: number;
    __dessin: number;
}
/** Dans la page, avant l'app : les écrans qu'elle dessine d'avance au repos (`data-rehearsal`), posés dans `body` ou à côté de lui. */
export function guetterLesDessins(): void {
    const w = window as unknown as Dessins;
    w.__lecteurs = 0;
    w.__dessin = 0;
    addEventListener('DOMContentLoaded', () => {
        const guet = new MutationObserver((liste) => {
            for (const { addedNodes, removedNodes } of liste)
                for (const n of [...addedNodes, ...removedNodes]) {
                    if (!(n instanceof HTMLElement)) continue;
                    if (!('rehearsal' in n.dataset)) continue;
                    w.__dessin = performance.now();
                    if (n.style.width === '960px') w.__lecteurs++;
                }
        });
        for (const ou of [document.body, document.documentElement])
            guet.observe(ou, { childList: true });
    });
}
/** Finis : le lecteur d'un film dessiné, et plus de boîte depuis huit secondes (l'app attend un moment calme cinq secondes au plus). */
export const dessinsFinis = (page: Page) =>
    page.evaluate(() => {
        const w = window as unknown as Dessins;
        return (
            w.__lecteurs > 0 &&
            !document.querySelector('[data-rehearsal]') &&
            performance.now() - w.__dessin > 8000
        );
    });
