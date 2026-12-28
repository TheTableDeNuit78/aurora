// DIAGNOSTIC JETABLE de la 3 (28 déc. 2026, V1, C731 A), jamais commité, jamais sur master.
// La question (run 52374185203) : « copier entre appareils » s'allume à l'écran, puis le bouton « voir » n'existe pas. Quelle demande, ou quelle
// erreur avalée, annule l'allumage ? Il tombe toujours : sa liste dit tout.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';

const PC = 'http://127.0.0.1:49990';
const CODE = 'synthetic-setup-token';
const LANGUE = 'iptvnator:preferred-language';
const T = (id: string) => `[data-test-id="${id}"]`;
const TOUT = ['sources-v1', 'activity-v1', 'favorites-v1', 'history-v1'];
const CAS = [
    { nom: 'comme la mesure', capabilities: TOUT, auth: 'token', frein: 4 },
    { nom: 'sans frein', capabilities: TOUT, auth: 'token', frein: 1 },
    {
        nom: 'activité seule',
        capabilities: ['sources-v1', 'activity-v1'],
        auth: 'token',
        frein: 1,
    },
    { nom: 'sans code', capabilities: TOUT, auth: 'none', frein: 1 },
] as const;

/** Le faux PC de aurora-telephone-gestes-vitesse.e2e.ts, mot pour mot ; seuls changent ce qu'il sait faire et s'il veut un code. */
async function fauxPc(
    page: Page,
    capabilities: readonly string[],
    auth: string
): Promise<void> {
    await page.route(`${PC}/api/v1/**`, async (route) => {
        const demande = route.request();
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers':
                'Authorization, X-IPTVnator-Instance-Id',
        };
        if (demande.method() === 'OPTIONS')
            return route.fulfill({ status: 204, headers });
        if (demande.url().endsWith('/instance')) {
            const json = {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: 'pc-du-salon',
                auth,
                capabilities,
            };
            return route.fulfill({ json, headers });
        }
        const bonCode =
            auth === 'none' ||
            demande.headers()['authorization'] === `Bearer ${CODE}`;
        return route.fulfill({
            status: bonCode ? 200 : 401,
            json: { entries: [] },
            headers: { ...headers, ETag: '"relie"' },
        });
    });
}

test.use({
    serviceWorkers: 'block',
    testIdAttribute: 'data-test-id',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});
test.describe.configure({ retries: 0 });

test.beforeEach(async ({ page }) => {
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
});

for (const cas of CAS) {
    test(`diagnostic, ${cas.nom} : l'allumage de la copie de l'activité`, async ({
        page,
    }) => {
        test.setTimeout(180_000);
        const trace: string[] = [];
        let t0 = 0;
        const noter = (quoi: string) => {
            if (t0) trace.push(`${Date.now() - t0} ${quoi}`.slice(0, 300));
        };
        const court = (url: string) => url.replace(`${PC}/api`, '');
        page.on('request', (r) => {
            if (r.url().startsWith(PC))
                noter(`→ ${r.method()} ${court(r.url())}`);
        });
        page.on('response', (r) => {
            if (r.url().startsWith(PC))
                noter(`← ${r.status()} ${court(r.url())}`);
        });
        page.on('requestfailed', (r) => {
            if (r.url().startsWith(PC))
                noter(`✘ ${court(r.url())} : ${r.failure()?.errorText}`);
        });
        page.on('pageerror', (e) => noter(`erreur de page : ${e.message}`));
        page.on('console', (m) => {
            if (m.type() === 'error') noter(`console : ${m.text()}`);
        });

        await fauxPc(page, cas.capabilities, cas.auth);
        await page.goto('/');
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.goto('/workspace/settings/server');
        await page.locator(T('source-server-url')).fill(PC);
        if (cas.auth === 'token')
            await page.locator(T('source-server-token')).fill(CODE);
        const relier = page.locator(T('source-server-connect'));
        await expect(relier).toBeEnabled();
        await relier.tap();
        await expect(page.locator(T('server-phone'))).toBeVisible({
            timeout: 60_000,
        });
        const sur = `${T('activity-sync-enabled')} [role="switch"]`;
        await expect(page.locator(sur)).toBeEnabled({ timeout: 30_000 });

        // Chaque erreur lancée, même avalée par un « catch » : son texte, et où.
        const cdp = await page.context().newCDPSession(page);
        const vues = new Set<string>();
        cdp.on('Debugger.paused', (p) => {
            const dit = String(
                (p.data as { description?: string } | undefined)?.description ??
                    JSON.stringify(p.data ?? {})
            ).split('\n')[0];
            const ou = p.callFrames
                .slice(0, 3)
                .map(
                    (f) =>
                        `${f.functionName || '?'} ${f.url.split('/').pop()}:${f.location.lineNumber + 1}`
                )
                .join(' < ');
            const cle = `${dit} @ ${ou}`;
            if (!vues.has(cle) && vues.size < 30) {
                vues.add(cle);
                noter(`lancée : ${cle}`);
            }
            void cdp.send('Debugger.resume').catch(() => undefined);
        });
        await cdp.send('Debugger.enable');
        await cdp.send('Debugger.setPauseOnExceptions', { state: 'all' });
        if (cas.frein > 1)
            await cdp.send('Emulation.setCPUThrottlingRate', {
                rate: cas.frein,
            });

        const etat = () =>
            page.evaluate(
                ({ sur, etat, voir, section }) => {
                    const bouton =
                        document.querySelector<HTMLButtonElement>(voir);
                    const boite = document.querySelector(section);
                    return [
                        `coché ${document.querySelector(sur)?.getAttribute('aria-checked')}`,
                        `état « ${document.querySelector(etat)?.textContent?.trim()} »`,
                        `« voir » ${!bouton ? 'absent' : bouton.disabled ? 'gris' : 'prêt'}`,
                        `alerte ${!!boite?.querySelector('[role="alert"]')}`,
                        `gardé ${Object.keys(localStorage)
                            .filter((k) => k.endsWith(':activity-consent-v1'))
                            .map((k) => `${k}=${localStorage.getItem(k)}`)
                            .join(' ')}`,
                    ].join(' ; ');
                },
                {
                    sur,
                    etat: T('activity-sync-state'),
                    voir: T('activity-import-preview'),
                    section: T('activity-sync-settings'),
                }
            );
        await page.locator(sur).evaluate((e) =>
            e.scrollIntoView({ block: 'center' })
        );
        await page.waitForTimeout(700);
        t0 = Date.now();
        noter(
            `avant : ${await etat()} ; ${await page.evaluate(() => `${location.origin}, sûr ${isSecureContext}`)}`
        );
        // Le clic de la sonde : element.click(), dans la page.
        await page.evaluate(
            (s) => document.querySelector<HTMLElement>(s)?.click(),
            sur
        );
        let dernier = '';
        for (let i = 0; i < 60; i++) {
            const lu = await etat();
            if (lu !== dernier) noter(lu);
            dernier = lu;
            await page.waitForTimeout(250);
        }
        noter(`à la fin : ${dernier}`);
        expect(trace).toEqual([]);
    });
}
