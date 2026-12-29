import type { Page } from '@playwright/test';

/** La mesure de Google (l'app mobile, 3.31) : 48 points, environ 9 mm. */
const DOIGT = 48;

/** Les boutons trop petits sous le doigt, dans toute la page ouverte. */
export async function tropPetits(page: Page): Promise<string[]> {
    return page.evaluate(async (doigt) => {
        const BOUTON =
            'button, a[href], summary, select, [role="button"], [role="tab"], ' +
            '[role="radio"], [role="switch"], [role="checkbox"], [role="menuitem"], ' +
            '[role="menuitemradio"], .grid-card-fav';
        const deuxImages = () =>
            new Promise((fini) =>
                requestAnimationFrame(() => requestAnimationFrame(fini))
            );
        const nom = (e: Element) => {
            const id = e.getAttribute('data-test-id') ?? e.id;
            const classes = [...e.classList]
                .filter((c) => !/^(ng|cdk|mat-(mdc|ripple|un))|--|^is-/.test(c))
                .slice(0, 2);
            const parent = e.parentElement?.classList[0];
            return (
                [e.tagName.toLowerCase(), ...classes].join('.') +
                (id ? `#${id}` : classes.length ? '' : ` dans .${parent}`)
            );
        };
        /** Où va l'appui : à lui, à un autre bouton, hors de l'écran, à rien. */
        const appui = (e: Element, x: number, y: number) => {
            const touche = document.elementFromPoint(x, y);
            if (!touche) return 'bord';
            if (e.contains(touche)) return 'lui';
            const autre = touche.closest(BOUTON);
            return autre && !autre.contains(e) ? 'voisin' : 'rien';
        };
        const vus = new Map<string, number>();
        const petits = new Set<string>();
        for (const e of document.querySelectorAll<HTMLElement>(BOUTON)) {
            const cle = nom(e);
            // Les trois premiers d'une rangée disent tout d'elle.
            if ((vus.get(cle) ?? 0) >= 3) continue;
            if (
                e.matches(':disabled, [inert] *') ||
                getComputedStyle(e).pointerEvents === 'none' ||
                !e.checkVisibility({
                    opacityProperty: true,
                    visibilityProperty: true,
                })
            )
                continue;
            e.scrollIntoView({
                block: 'center',
                inline: 'center',
                behavior: 'instant',
            });
            await deuxImages();
            const b = e.getBoundingClientRect();
            const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
            if (!b.width || !b.height || appui(e, cx, cy) !== 'lui') continue;
            vus.set(cle, (vus.get(cle) ?? 0) + 1);
            const cote = (dx: number, dy: number) => {
                for (let i = 1; i <= doigt; i++) {
                    const ou = appui(e, cx + dx * i, cy + dy * i);
                    if (ou !== 'lui') return { va: i - 0.5, ou };
                }
                return { va: doigt, ou: 'lui' };
            };
            const axes = [
                [cote(-1, 0), cote(1, 0)],
                [cote(0, -1), cote(0, 1)],
            ];
            const juste = axes.every(
                ([un, deux]) =>
                    un.va + deux.va >= doigt - 1 ||
                    [un, deux].every(
                        ({ va, ou }) =>
                            va >= doigt / 2 - 1 ||
                            ou === 'voisin' ||
                            ou === 'bord'
                    )
            );
            if (juste) continue;
            const [large, haut] = axes.map(([un, deux]) =>
                Math.round(un.va + deux.va)
            );
            petits.add(
                `${cle} : dessiné ${Math.round(b.width)} × ${Math.round(b.height)}, touché ${large} × ${haut}`
            );
        }
        return [...petits];
    }, DOIGT);
}
