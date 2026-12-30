import type { Page } from '@playwright/test';

/**
 * L'heure du téléphone au-dessus de la page (l'app mobile, 6.7) : la place
 * qu'Android dit à la page (`PhoneScreen.java`), qu'un navigateur ne donne
 * jamais. La page va jusqu'en haut de l'écran, ses images derrière l'heure.
 */
export const HEURE = 48;

/** L'heure posée au-dessus de la page ; `haut` à 0 l'enlève. */
export async function donnerHeure(page: Page, haut = HEURE): Promise<void> {
    await page.setViewportSize({ width: 390, height: 844 - haut });
}

/** Un paysage dessiné, d'une teinte à lui : une image se voit derrière l'heure. */
export function paysage(
    largeur: number,
    hauteur: number,
    teinte: number
): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${largeur}" height="${hauteur}" viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="c" x1="0" y1="0" x2="0" y2="1"><stop stop-color="hsl(${teinte}, 70%, 42%)"/><stop offset="1" stop-color="hsl(${teinte + 50}, 80%, 66%)"/></linearGradient></defs><rect width="1280" height="720" fill="url(#c)"/><circle cx="760" cy="230" r="90" fill="hsl(45, 95%, 76%)"/><path d="M0 560 320 300 560 520 800 340 1280 600V720H0Z" fill="hsl(${teinte}, 45%, 20%)"/></svg>`;
}

/** Chaque image de l'internet devient un paysage ; le reste suit sa route. */
export async function servirPaysages(page: Page): Promise<void> {
    await page.route(/^https:\/\//, (route) => {
        if (route.request().resourceType() !== 'image') return route.fallback();
        const teinte = [...route.request().url()].reduce(
            (somme, lettre) => (somme * 31 + lettre.charCodeAt(0)) % 360,
            0
        );
        return route.fulfill({
            contentType: 'image/svg+xml',
            body: paysage(1280, 720, teinte),
        });
    });
}

/** L'écran sous l'heure, pour les images de la case. */
export async function photoHeure(page: Page, nom: string): Promise<void> {
    const photo = await page.screenshot({ animations: 'disabled' });
    const ecran = await page.context().newPage();
    await ecran.setViewportSize({ width: 390, height: 844 });
    await ecran.setContent(
        `<meta name="viewport" content="width=device-width"><body style="margin:0;padding-top:${HEURE}px;background:#0e0e12"><img style="display:block;width:390px" src="data:image/png;base64,${photo.toString('base64')}">`
    );
    await ecran.screenshot({ path: `dist/tel-heure-${nom}-avant.png` });
    await ecran.close();
}
