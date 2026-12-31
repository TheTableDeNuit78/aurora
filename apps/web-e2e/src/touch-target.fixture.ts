import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/**
 * Ce que le lecteur d'écran du téléphone ne saurait pas dire (l'app mobile,
 * 6.9), dans toute la page ouverte : un bouton, un lien, un champ, un
 * interrupteur ou une barre sans nom, ou un nom resté en code (« MENU.OPEN »).
 */
export async function sansNom(page: Page): Promise<string[]> {
    await page.evaluate(AXE_SOURCE);
    return page.evaluate(async () => {
        const { axe } = window as unknown as {
            axe: typeof import('axe-core');
        };
        const { violations } = await axe.run(document.body, {
            runOnly: {
                type: 'rule',
                values: [
                    'aria-command-name',
                    'aria-input-field-name',
                    'aria-progressbar-name',
                    'aria-toggle-field-name',
                    'button-name',
                    'input-button-name',
                    'label',
                    'link-name',
                    'select-name',
                ],
            },
            resultTypes: ['violations'],
        });
        const muets = violations.flatMap(({ id, nodes }) =>
            nodes.map(({ html }) => `${id}, ${html.slice(0, 160)}`)
        );
        const codes = [...document.querySelectorAll('[aria-label]')]
            .map((e) => e.getAttribute('aria-label') ?? '')
            .filter((nom) => /^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)+$/.test(nom))
            .map((nom) => `un nom resté en code, ${nom}`);
        return [...new Set([...muets, ...codes])];
    });
}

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
