import type { CDPSession } from '@playwright/test';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026).
/**
 * Le temps de chaque fonction de l'APP après un geste, en ms PAR GESTE : en
 * propre, puis avec ce qu'elle appelle, sans le cœur d'Angular.
 */
export async function profilDeLApp(
    cdp: CDPSession,
    quoi: string,
    duree: number,
    geste: () => Promise<unknown>,
    apres: () => Promise<unknown>
): Promise<string[]> {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
    const propre = new Map<string, number>();
    const total = new Map<string, number>();
    const tours = 6;
    for (let i = 0; i < tours; i++) {
        await cdp.send('Profiler.start');
        await geste();
        const { profile } = await cdp.send('Profiler.stop');
        const par = new Map(profile.nodes.map((n) => [n.id, n]));
        const pere = new Map<number, number>();
        for (const n of profile.nodes)
            for (const c of n.children ?? []) pere.set(c, n.id);
        const coeur = profile.nodes.find(
            ({ callFrame }) => callFrame.functionName === 'synchronizeOnce'
        )?.callFrame.url;
        const nom = (id: number) => {
            const f = par.get(id)?.callFrame;
            if (!f) return '?';
            const ou =
                f.url === coeur ? 'Angular' : (f.url.split('/').pop() ?? '');
            return `${f.functionName || '(sans nom)'} ${ou}:${f.lineNumber + 1}`;
        };
        let t = 0;
        (profile.samples ?? []).forEach((id, k) => {
            const pas = (profile.timeDeltas?.[k] ?? 0) / 1000;
            t += pas;
            if (t > duree) return;
            propre.set(nom(id), (propre.get(nom(id)) ?? 0) + pas / tours);
            const vus = new Set<string>();
            for (
                let j: number | undefined = id;
                j !== undefined;
                j = pere.get(j)
            )
                vus.add(nom(j));
            for (const n of vus)
                total.set(n, (total.get(n) ?? 0) + pas / tours);
        });
        await apres();
    }
    const tete = (m: Map<string, number>, n: number, coeurAussi: boolean) =>
        [...m]
            .filter(
                ([k]) =>
                    !/^\((idle|root)/.test(k) &&
                    (coeurAussi || !k.includes(' Angular:'))
            )
            .sort((a, b) => b[1] - a[1])
            .slice(0, n)
            .map(([k, v]) => `  ${v.toFixed(1).padStart(5)} ${k}`);
    return [
        `=== PROFIL de « ${quoi} », ${duree} ms après le clic, ms PAR GESTE (${tours} gestes) — en propre :`,
        ...tete(propre, 25, true),
        "avec ce qu'elles appellent, sans le cœur d'Angular :",
        ...tete(total, 90, false),
    ];
}
