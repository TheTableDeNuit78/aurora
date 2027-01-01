import type { CDPSession } from '@playwright/test';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : pourquoi Chromium
// refait les styles d'un geste, quels sélecteurs y prennent du temps, et ce
// que contient une mise en page longue.
interface Selecteur {
    'elapsed (us)': number;
    fast_reject_count: number;
    match_attempts: number;
    match_count: number;
    selector: string;
}
export interface Evenement {
    name: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
    args: {
        elementCount?: number;
        selector_stats?: { selector_timings: Selecteur[] };
        data?: {
            reason?: string;
            extraData?: string;
            nodeName?: string;
            subtree?: boolean;
            selectors?: { selector: string }[];
            stackTrace?: { functionName: string }[];
        };
    };
}
export const SELECTEURS = [
    'devtools.timeline',
    'blink.user_timing',
    'disabled-by-default-blink.debug',
];
export const RAISONS = [
    'devtools.timeline',
    'blink.user_timing',
    'disabled-by-default-devtools.timeline.invalidationTracking',
    'disabled-by-default-devtools.timeline.stack',
];
export const PLACES = [
    'devtools.timeline',
    'blink.user_timing',
    'blink',
    'fonts',
    'disabled-by-default-blink.debug.layout',
];

export const CODE = [
    'devtools.timeline',
    'blink.user_timing',
    'v8',
    'disabled-by-default-v8.compile',
];
const PREPARE =
    /^(v8\.compile|V8\.(Compile|Parse|PreParse|Finalize|Deserialize|Optimize|Baseline|GetLazy|LazyCompile))/;

/** Le code préparé sur le fil de la page, du doigt levé à `jusque` ms : un évènement dans un autre compté une fois. */
export function leCode(
    quand: string,
    tour: Evenement[],
    jusque: number
): string[] {
    const noms = new Map<string, number[]>();
    let bout = -Infinity;
    let total = 0;
    for (const e of tour) {
        if (e.ph !== 'X' || e.ts > jusque || !PREPARE.test(e.name)) continue;
        const duree = (e.dur ?? 0) / 1000;
        const l = noms.get(e.name) ?? [0, 0];
        l[0] += duree;
        l[1]++;
        noms.set(e.name, l);
        total += Math.max(0, e.ts + duree - Math.max(bout, e.ts));
        bout = Math.max(bout, e.ts + duree);
    }
    return [
        `CODE PRÉPARÉ, ${quand} : ${total.toFixed(1)} ms sur ${jusque} (${noms.get('V8.CompileCode')?.[1] ?? 0} fonctions)`,
        ...[...noms]
            .sort((a, b) => b[1][0] - a[1][0])
            .slice(0, 4)
            .map(([n, [d, f]]) => `    ${d.toFixed(1)} ms ; ${f} fois ; ${n}`),
    ];
}

/** Les évènements de la page, du clic à `duree` ms après lui. */
export async function relever(
    cdp: CDPSession,
    familles: string[],
    duree: number,
    geste: () => Promise<unknown>
): Promise<Evenement[]> {
    const tous: Evenement[] = [];
    const garder = ({ value }: { value: unknown[] }) => {
        for (const x of value) tous.push(x as Evenement);
    };
    cdp.on('Tracing.dataCollected', garder);
    await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
            recordMode: 'recordAsMuchAsPossible',
            includedCategories: familles,
        },
    });
    try {
        await geste();
    } finally {
        const fini = new Promise<void>((ok) =>
            cdp.once('Tracing.tracingComplete', () => ok())
        );
        await cdp.send('Tracing.end');
        await fini;
        cdp.off('Tracing.dataCollected', garder);
    }
    const clic = tous.find(({ name }) => name === 'f6-geste');
    if (!clic) throw new Error('pas de clic dans la trace');
    return tous
        .filter(
            (e) =>
                e.pid === clic.pid &&
                e.tid === clic.tid &&
                e.ts >= clic.ts &&
                e.ts <= clic.ts + duree * 1000
        )
        .map((e) => ({ ...e, ts: (e.ts - clic.ts) / 1000 }))
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
}

const court = (s: string) =>
    s.replace(/\[_ng(content|host)-[^\]]*\]/g, '°').replace(/\s+/g, ' ');
const ms = (us: number) => (us / 1000).toFixed(2);

/** Chaque sélecteur, sur tous les passages : ms par geste. */
export function lesSelecteurs(quoi: string, tours: Evenement[][]): string[] {
    const n = tours.length;
    const styles = tours
        .flat()
        .filter(({ name }) => name === 'UpdateLayoutTree');
    const par = new Map<string, number[]>();
    let total = 0;
    let essais = 0;
    for (const e of tours.flat())
        for (const s of e.args.selector_stats?.selector_timings ?? []) {
            const l = par.get(s.selector) ?? [0, 0, 0, 0];
            l[0] += s['elapsed (us)'];
            l[1] += s.match_attempts;
            l[2] += s.fast_reject_count;
            l[3] += s.match_count;
            par.set(s.selector, l);
            total += s['elapsed (us)'];
            essais += s.match_attempts;
        }
    const tries = [...par].sort((a, b) => b[1][0] - a[1][0]);
    const somme = styles.reduce((t, e) => t + (e.dur ?? 0), 0);
    const elements = styles.reduce((t, e) => t + (e.args.elementCount ?? 0), 0);
    return [
        `=== ${quoi}, PAR GESTE (${n}) : styles ${ms(somme / n)} ms (le relevé des sélecteurs les ralentit), ${Math.round(elements / n)} éléments ; sélecteurs ${ms(total / n)} ms, ${Math.round(essais / n)} essais, ${par.size} sélecteurs différents`,
        '    ms ; essais ; écartés vite ; justes ; le sélecteur',
        ...tries
            .slice(0, 45)
            .map(
                ([s, [t, a, r, m]]) =>
                    `${ms(t / n)} ; ${Math.round(a / n)} ; ${Math.round(r / n)} ; ${Math.round(m / n)} ; ${court(s).slice(0, 170)}`
            ),
    ];
}

/** Pourquoi chaque style est à refaire (un passage) : avant chaque recalcul. */
export function lesRaisons(quoi: string, tour: Evenement[]): string[] {
    const lignes = [`=== ${quoi} : ce qui rend les styles à refaire`];
    let vus = new Map<string, number>();
    for (const e of tour) {
        if (e.name === 'UpdateLayoutTree' && (e.dur ?? 0) < 2000) {
            vus = new Map();
            continue;
        }
        if (e.name === 'UpdateLayoutTree') {
            lignes.push(
                `${e.ts.toFixed(1)} +${ms(e.dur ?? 0)} STYLE ${e.args.elementCount} éléments, parce que :`,
                ...[...vus]
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 14)
                    .map(([k, v]) => `    ${v} × ${k}`)
            );
            vus = new Map();
            continue;
        }
        const d = e.args.data;
        if (!d) continue;
        const qui = (d.stackTrace ?? [])
            .map(({ functionName }) => functionName)
            .filter(Boolean)
            .slice(0, 2)
            .join(' < ');
        const cle =
            e.name === 'StyleRecalcInvalidationTracking'
                ? `${d.subtree ? 'TOUT DESSOUS' : 'lui seul'} ${d.nodeName ?? ''} : ${d.reason ?? ''} ${d.extraData ?? ''} (${qui})`
                : e.name === 'StyleInvalidatorInvalidationTracking'
                  ? `règle ${d.nodeName ?? ''} : ${d.reason ?? ''} ${(
                        d.selectors ?? []
                    )
                        .slice(0, 3)
                        .map(({ selector }) => court(selector).slice(0, 90))
                        .join(' | ')}`
                  : '';
        if (cle) vus.set(cle, (vus.get(cle) ?? 0) + 1);
    }
    return lignes;
}

/** Ce que contient chaque mise en page de 3 ms ou plus (un passage). */
export function lesPlaces(quoi: string, tour: Evenement[]): string[] {
    const lignes = [`=== ${quoi} : les mises en page de 3 ms ou plus`];
    for (const p of tour) {
        if (p.name !== 'Layout' || (p.dur ?? 0) < 3000) continue;
        const fin = p.ts + (p.dur ?? 0) / 1000;
        const par = new Map<string, number[]>();
        for (const e of tour) {
            if (e === p || e.ph !== 'X') continue;
            if (e.ts < p.ts || e.ts + (e.dur ?? 0) / 1000 > fin) continue;
            const l = par.get(e.name) ?? [0, 0, 0];
            l[0] += e.dur ?? 0;
            l[1]++;
            l[2] = Math.max(l[2], e.dur ?? 0);
            par.set(e.name, l);
        }
        lignes.push(
            `${p.ts.toFixed(1)} +${ms(p.dur ?? 0)} : ce qu'elle contient (ms en tout ; fois ; la plus longue)`,
            ...[...par]
                .sort((a, b) => b[1][0] - a[1][0])
                .slice(0, 14)
                .map(([k, [t, f, m]]) => `    ${ms(t)} ; ${f} ; ${ms(m)} ; ${k}`)
        );
    }
    return lignes;
}

/**
 * Dans la page, sans trace : le prix d'un style et d'une mise en page de tout
 * un morceau, puis de chacun de ses enfants (le milieu de 9).
 */
export function lePrix(morceaux: string[]): string[] {
    const milieu = (l: number[]) => l.sort((a, b) => a - b)[l.length >> 1];
    const mesurer = (avant: () => void, lire: () => unknown) => {
        const l: number[] = [];
        for (let i = 0; i < 9; i++) {
            avant();
            const t = performance.now();
            lire();
            l.push(performance.now() - t);
        }
        return milieu(l).toFixed(2);
    };
    const lignes: string[] = [];
    const feuilles = Array.from(document.styleSheets);
    // Une couleur lue de la racine : ses variables sont dans sa règle.
    const variables = new Set<string>();
    for (const f of feuilles)
        for (const r of Array.from(f.cssRules))
            if (
                r instanceof CSSStyleRule &&
                /^(html|:root|body)\b/.test(r.selectorText)
            )
                for (const nom of Array.from(r.style))
                    if (nom.startsWith('--')) variables.add(nom);
    lignes.push(
        `${variables.size} variables CSS posées sur la page entière ; ${feuilles.length} feuilles, ${feuilles.reduce((t, s) => t + s.cssRules.length, 0)} règles au premier niveau ; ${document.querySelectorAll('*').length} éléments`
    );
    const poids = (e: HTMLElement) => {
        const nom = `${e.localName}.${Array.from(e.classList).slice(0, 2).join('.')}`;
        const style = () => getComputedStyle(e.lastElementChild ?? e).color;
        const lire = () => [style(), e.offsetHeight];
        const affichage = e.style.display;
        const cacher = () => {
            e.style.display = 'none';
            lire();
            e.style.display = affichage;
        };
        let tour = 0;
        const entier = mesurer(cacher, lire);
        const styles = mesurer(cacher, style);
        const heritee = mesurer(
            () => e.style.setProperty('--f5-prix', `${tour++}`),
            style
        );
        e.style.removeProperty('--f5-prix');
        return `${nom} : ${e.querySelectorAll('*').length} éléments ; caché puis montré ${entier} ms, dont ses styles ${styles} ; une variable héritée changée ${heritee}`;
    };
    for (const s of morceaux) {
        const e = document.querySelector<HTMLElement>(s);
        if (!e) {
            lignes.push(`${s} : absent`);
            continue;
        }
        lignes.push(`— ${poids(e)}`);
        const descendre = (de: Element, etage: number) => {
            if (etage > 6) return;
            for (const c of Array.from(de.children)) {
                if (!(c instanceof HTMLElement)) continue;
                if (c.querySelectorAll('*').length < 8) continue;
                lignes.push(`${'  '.repeat(etage)}${poids(c)}`);
                descendre(c, etage + 1);
            }
        };
        descendre(e, 1);
    }
    return lignes.slice(0, 90);
}
