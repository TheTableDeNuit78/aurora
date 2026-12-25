// THROWAWAY (window 4, Dec 25): never on master. The small things drawn unseen over the splash (V2), one effect each.
import { picture } from './carte';

/** One step from the splash's background (#1f1f23): drawn, not seen. */
const C = '#1f1f24';
const box = (style: string, inside = '') =>
    `<i style="display:block;position:relative;width:60px;height:36px;margin:12px;${style}">${inside}</i>`;
const STAR = `<path d="M12 2l3 7h7l-6 4 2 8-6-5-6 5 2-8-6-4h7z" fill="${C}"/><circle cx="12" cy="12" r="9" fill="none" stroke="${C}" stroke-width="2"/>`;
const svg = (style = '') =>
    `<svg viewBox="0 0 24 24" width="24" height="24" style="${style}">${STAR}</svg>`;
const img = (style: string) =>
    `<img alt="" src="${picture(96, 144)}" style="display:block;width:60px;height:80px;object-fit:cover;${style}">`;

export const EFFECTS: Record<string, string> = {
    rond:
        box(`border-radius:8px;background:${C}`) +
        box(`border-radius:50%;background:${C};width:36px`) +
        box(`border-radius:8px 8px 0 0;background:${C}`),
    bord:
        box(`border-radius:8px;border:1px solid ${C}`) +
        box(`border-radius:12px;box-shadow:inset 0 0 0 1px ${C}`) +
        box(`border-radius:12px;box-shadow:0 0 0 4px ${C}`),
    'ombre ronde':
        box(`border-radius:12px;box-shadow:0 6px 16px ${C}`) +
        box(`border-radius:18px;width:36px;box-shadow:0 0 12px ${C}`),
    'ombre droite': box(`box-shadow:0 18px 40px ${C}`),
    degrade:
        box(`background:linear-gradient(#1f1f23,${C})`) +
        box(`background:linear-gradient(120deg,#1f1f23,${C} 48%,#1f1f23)`) +
        box(`background:linear-gradient(180deg,transparent,${C} 40%,#1f1f23)`) +
        box(`border-radius:8px;background:linear-gradient(90deg,${C},transparent)`),
    'degrade rond':
        box(`background:radial-gradient(circle,${C},transparent)`) +
        box(`background:conic-gradient(#1f1f23,${C},#1f1f23)`),
    texte:
        `<b style="display:block;font:600 13px 'Segoe UI'">Aurora</b>` +
        `<b style="display:block;font:700 44px 'Segoe UI'">Aurora</b>` +
        `<b style="display:block;font:600 13px 'Segoe UI';transform:rotate(1deg)">Aurora</b>`,
    'texte a ombre': `<b style="display:block;margin:12px;font:700 32px 'Segoe UI';text-shadow:0 1px 8px ${C}">Aurora</b>`,
    image:
        img('') +
        img('border-radius:8px') +
        img('width:200px;height:120px;opacity:.5'),
    dessin: svg() + svg('transform:rotate(9deg) scale(1.7)'),
    filtre:
        svg('filter:drop-shadow(0 2px 6px #1f1f24)') +
        box(`background:${C};filter:blur(8px) saturate(1.4)`),
    verre: box('backdrop-filter:blur(8px);border-radius:18px'),
    masque: box(
        `background:${C};mask-image:linear-gradient(180deg,#000 58%,transparent 90%)`
    ),
    couche:
        box('will-change:transform;overflow:hidden;border-radius:12px', img('')) +
        box(`will-change:transform,opacity;opacity:.5;background:${C}`) +
        box('will-change:transform;transform:scale(.93)', img('border-radius:8px')),
};
export const ALL = Object.values(EFFECTS).join('');
