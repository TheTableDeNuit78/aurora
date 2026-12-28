import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import { launchFate } from './aurora-live-list-speed.support';
import {
    fetchXtreamEpgFixture,
    type XtreamCategory,
    type XtreamLiveStream,
} from './portal-mock-fixtures';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// H26 5-10 b (window 5, 27 Nov 2026): the speed lock of Direct's side list.
// A click on a tile plays the channel and the side list is born
// (`showLiveChannelSidebar`). The tiles already hold the programme on air
// (the guide queue's cache), yet the list waited for its rendered range,
// debounced 300 ms, before asking for it: its rows came up with no programme
// (here, 27 Nov 2026 at 07:01: 103-118 ms, 2 to 5 frames, on the fake server;
// the debounce starts before the rows show). Now it shows what the cache
// holds in its first render: 0 ms, the same frame
// (`portal-channels-list.component.ts`, `showProgramsOnThisPc`;
// its jest lock: « a list born while a channel plays shows the programmes
// already cached in its first render »).
//
// Measured on the fake Xtream server, never on Hugo's account: a click there
// starts a real playback, or meets « Compte plein » (27 Nov 2026 at 06:35).
// Six launches, alternating with and without animations (Hugo, 27 Nov 2026
// at 00:32: the ceiling holds on the time without animations and on the gap
// between both). In the page, frame by frame:
//   - « attente »: the list's first visible row → its first visible
//     programme, in ms, and in frames (« images »: 0 = the same render);
//   - « attenteTuile » (H26 5-11, the same day): the category clicked, the
//     fixture channel's tile seen → its programme seen. The tiles waited
//     300 ms for the grid to settle before asking for their programmes
//     (`GRID_VISIBLE_SETTLE_MS`, `grid-visible-items.ts`), even after a
//     category click, where nothing scrolls; now a new list is told in the
//     render that lays it out (its jest lock: « reports a new list in the
//     render that lays it out, without waiting for the grid to settle »);
//     here, 27 Nov 2026 at 07:49: 313-318 ms, 54-55 frames → 0 ms, 0 frame;
//   - the witness, which neither touches: the click on the tile → the side
//     list's first visible row (« lignes »: the route, the player and the
//     list drawn, 37-43 ms before and after both). The click on the
//     category → the tile seen (« tuileVue », 1-4 ms) is too short to tell
//     a loaded machine.
// The ceilings: `tools/aurora-speed/live-list-ceilings-f5.json`. The frame
// count is judged on every run; the ms only while the witness says the
// machine is calm, as `tools/aurora-speed/check-speed-locks.mjs` does, and
// never when a launch was still taken while Hugo plays, after its two redos
// (verdict « Hugo joue »: his rule of 26 Nov 2026 at 01:00 — a launch he
// played through is thrown away, never judged; 27 Nov at 18:12). A launch
// whose tile already showed its programme when the probe was armed measured
// nothing either: redone twice at most, then it fails (`launchFate`,
// aurora-live-list-speed.support.ts; 3R-E2E-TROIS-INSTABLES-A-6-F4). That
// was a race with the view Direct opens on, which holds the tile: lost 20
// times in 27 launches once `openBarTab` waited for the page (3192470f0, the
// passage of the 24, 17 Dec 2026), 0 to 2 in 6 to 8 before. Now settled
// before the probe: the fixture's category until its tile shows its
// programme (the guide queue's cache holds it — the path every passage
// measured: « attenteTuile » 0 ms), then a category without it
// (`categoryWithout`), so the witness's click lays its tile out anew, on a
// page opened again (`reopenDirectOn`): the first one had shown the
// programme and kept it, so the lock could not fall (17 to 28 Dec 2026).
//   AURORA_LISTE_VITESSE_MESURE_SEULE=1  measure and write, judge nothing
//   AURORA_MODE_JEU_CJS=<mode-jeu.cjs>   redo a launch taken while Hugo plays
//   AURORA_E2E_SORTIE=<path>             also write <path>-liste-vitesse.json
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };
const ceilingsPath = join(
    workspaceRoot,
    'tools/aurora-speed/live-list-ceilings-f5.json'
);
const modes = [
    'normal',
    'reduit',
    'normal',
    'reduit',
    'normal',
    'reduit',
] as const;
type Mode = (typeof modes)[number];

type Probe = {
    done: boolean;
    clickAt: number | null;
    /** The fixture channel's tile, seen. */
    tile: number | null;
    tileFrame: number | null;
    /** The same tile, its programme seen. */
    witness: number | null;
    witnessFrame: number | null;
    alreadyShown: boolean;
    rows: number | null;
    programme: number | null;
    rowsFrame: number | null;
    programmeFrame: number | null;
    dialog: string | null;
};

type Passage = {
    mode: Mode;
    /** The click on the category → the fixture channel's tile seen. */
    tuileVue: number | null;
    /** The click on the category → the tile's programme seen. */
    tuile: number | null;
    /** The tile seen → its programme seen (H26 5-11), in ms and frames. */
    attenteTuile: number | null;
    imagesTuile: number | null;
    lignes: number | null;
    programme: number | null;
    attente: number | null;
    images: number | null;
    dejaVu: boolean;
    dialogue: string | null;
    jeuRefait: number;
    /** Redone because the tile showed its programme before the click (launchFate). */
    dejaVuRefait: number;
    /** Still taken while Hugo plays after its two redos: its ms are not judged. */
    pendantJeu: boolean;
};

type Ceilings = {
    temoin: { reduitMax: number };
    cause: { imagesMax: number };
    verrous: {
        nom: string;
        mesure: Measure;
        reduitMax: number;
        ecartMax: number;
    }[];
};
type Measure = 'attente' | 'attenteTuile';

/** Installs the frame-by-frame probe; it starts at the next matching click. */
function armProbe(args: { kind: 'witness' | 'list'; title: string }): void {
    const w = window as unknown as Record<string, Probe>;
    const probe: Probe = {
        done: false,
        clickAt: null,
        tile: null,
        tileFrame: null,
        witness: null,
        witnessFrame: null,
        alreadyShown: false,
        rows: null,
        programme: null,
        rowsFrame: null,
        programmeFrame: null,
        dialog: null,
    };
    w['__auroraListSpeed'] = probe;
    const seen = (element: Element): boolean => {
        if (!element.isConnected) return false;
        const box = element.getBoundingClientRect();
        if (
            box.width <= 0 ||
            box.height <= 0 ||
            box.bottom <= 0 ||
            box.top >= innerHeight ||
            box.right <= 0 ||
            box.left >= innerWidth
        )
            return false;
        for (
            let node: Element | null = element;
            node && node !== document.body;
            node = node.parentElement
        ) {
            const style = getComputedStyle(node);
            if (
                style.visibility === 'hidden' ||
                style.display === 'none' ||
                Number(style.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const fixtureTiles = (): Element[] =>
        Array.from(
            document.querySelectorAll(
                '#live-channel-tiles mat-card.grid-card--tile'
            )
        ).filter(
            (tile) => tile.getAttribute('title') === args.title && seen(tile)
        );
    const tileShowsProgramme = (): boolean =>
        fixtureTiles().some((tile) =>
            Array.from(tile.querySelectorAll('.channel-tile-now-title')).some(
                (line) => seen(line) && !!line.textContent?.trim()
            )
        );
    const before = new Set(
        Array.from(document.querySelectorAll('app-portal-channels-list'))
    );
    const newList = (): Element | null =>
        Array.from(
            document.querySelectorAll(
                'app-live-stream-layout .sidebar app-portal-channels-list'
            )
        ).find((list) => !before.has(list)) ?? null;
    if (args.kind === 'witness') probe.alreadyShown = tileShowsProgramme();
    const holder = window as unknown as { __tuiles?: [number, string][] };
    const note = (what: string): void => {
        holder.__tuiles = [
            ...(holder.__tuiles ?? []),
            [performance.now(), what],
        ];
    };
    if (args.kind === 'witness') {
        let was = '';
        new MutationObserver(() => {
            const tile = Array.from(
                document.querySelectorAll(
                    '#live-channel-tiles mat-card.grid-card--tile'
                )
            ).find((card) => card.getAttribute('title') === args.title);
            const now = tile
                ? `page : la tuile, programme ${!!tile.querySelector('.channel-tile-now-title')}`
                : 'page : pas de tuile';
            if (now !== was) note(now);
            was = now;
        }).observe(document.body, { childList: true, subtree: true });
    }
    let frame = 0;
    const tick = (): void => {
        frame++;
        const at = performance.now() - (probe.clickAt ?? 0);
        const dialog = document.querySelector(
            'app-account-full-sheet, mat-dialog-container'
        );
        if (dialog)
            probe.dialog = (dialog.textContent ?? '').trim().slice(0, 120);
        if (args.kind === 'witness') {
            if (probe.tile === null && fixtureTiles().length > 0) {
                probe.tile = at;
                probe.tileFrame = frame;
            }
            if (frame <= 12)
                note(
                    `image ${frame} : tuile ${fixtureTiles().length > 0}, programme ${tileShowsProgramme()}`
                );
            if (tileShowsProgramme()) {
                probe.witness = at;
                probe.witnessFrame = frame;
            }
        } else {
            const list = newList();
            if (list) {
                if (
                    probe.rows === null &&
                    Array.from(
                        list.querySelectorAll('app-channel-list-item')
                    ).some(seen)
                ) {
                    probe.rows = at;
                    probe.rowsFrame = frame;
                }
                if (
                    probe.programme === null &&
                    Array.from(list.querySelectorAll('.epg-title--now')).some(
                        (line) => seen(line) && !!line.textContent?.trim()
                    )
                ) {
                    probe.programme = at;
                    probe.programmeFrame = frame;
                }
            }
        }
        const finished =
            args.kind === 'witness'
                ? probe.witness !== null
                : probe.programme !== null;
        if (finished || at > 15_000) {
            probe.done = true;
            return;
        }
        requestAnimationFrame(tick);
    };
    const target =
        args.kind === 'witness'
            ? 'app-workspace-context-panel .category-item'
            : 'mat-card.grid-card--tile';
    document.addEventListener(
        'click',
        (event) => {
            if (probe.clickAt !== null) return;
            if (
                !(event.target instanceof Element) ||
                !event.target.closest(target)
            )
                return;
            probe.clickAt = performance.now();
            requestAnimationFrame(tick);
        },
        { capture: true }
    );
}

/** Waits for the probe to end (its target seen, or 15 s), then reads it. */
async function probeWhenDone(
    page: Parameters<typeof clickCategoryByNameExact>[0]
): Promise<Probe> {
    const read = () =>
        page.evaluate(
            () =>
                (window as unknown as Record<string, Probe>)[
                    '__auroraListSpeed'
                ]
        );
    await expect
        .poll(async () => (await read()).done, { timeout: 20_000 })
        .toBe(true);
    return read();
}

/**
 * A live category of the fake server that holds channels but not `channel`
 * (« Overflow Live » beside « EPG Focus »): shown before the witness's click,
 * it takes the fixture's tile off the screen.
 */
async function categoryWithout(
    request: APIRequestContext,
    channel: string
): Promise<string> {
    const api = `${xtreamMockServer}/player_api.php?username=${credentials.username}&password=${credentials.password}`;
    const read = async <T>(action: string): Promise<T[]> =>
        (await (await request.get(`${api}&action=${action}`)).json()) as T[];
    const categories = await read<XtreamCategory>('get_live_categories');
    const streams = await read<XtreamLiveStream>('get_live_streams');
    const idsOf = (wanted: (stream: XtreamLiveStream) => boolean) =>
        new Set(streams.filter(wanted).map((s) => String(s.category_id)));
    const holding = idsOf((stream) => stream.name === channel);
    const filled = idsOf(() => true);
    const other = categories.find(
        (category) =>
            filled.has(String(category.category_id)) &&
            !holding.has(String(category.category_id))
    );
    if (!other) {
        throw new Error(`no live category without « ${channel} »`);
    }
    return other.category_name;
}

/**
 * Direct left for Movies, then opened again on `categoryName`. The page keeps
 * each programme its tiles have shown, from one category to the next
 * (`shown`, live-tile-epg.ts): on the page that primed the guide queue, the
 * tile had its programme at once even with the 300 ms wait back. A new page
 * has only the queue's cache. By an address naming the category: the bar's
 * tab opens « all channels », which holds the tile.
 */
async function reopenDirectOn(page: Page, categoryName: string): Promise<void> {
    const playlistId = xtreamPlaylistIdFromUrl(page.url()) ?? '';
    // The app selects by its own id; the column shows the provider's.
    const categoryId = await page.evaluate(
        async ({ id, name }) => {
            const rows = (await window.electron.dbGetCategories(
                id,
                'live'
            )) as { id: number; name: string }[];
            return rows.find((row) => row.name === name)?.id ?? null;
        },
        { id: playlistId, name: categoryName }
    );
    expect(categoryId, `no « ${categoryName} » in the database`).not.toBeNull();
    await openWorkspaceSection(page, 'Movies');
    await navigateWithinWorkspace(
        page,
        `/workspace/xtreams/${playlistId}/live/${categoryId}`
    );
}

function median(values: number[]): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

// The twin of `joue` in tools/aurora-speed/hugo-joue.sh (27 Nov 2026): no
// "jeu":false trusted from a full-power note or from an incomplete read.
const { hugoPlays: hugoPlaysNow } = require('./hugo-plays.cjs') as {
    hugoPlays: (modeJeu: string) => boolean;
};

function hugoPlays(): boolean {
    const script = process.env['AURORA_MODE_JEU_CJS'];
    if (!script) return false;
    return hugoPlaysNow(script);
}

test.describe("Aurora: Direct's side list and tiles, their speed locks (H26 5-10 b, 5-11)", () => {
    test('the side list shows the cached programme in its first render, the tiles theirs without waiting', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(900_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const name = fixture.stream.name ?? '';
        expect(name).not.toBe('');
        const otherCategory = await categoryWithout(request, name);

        const passages: Passage[] = [];
        const traces: string[] = [];
        for (const [index, mode] of modes.entries()) {
            let jeuRefait = 0;
            let dejaVuRefait = 0;
            for (;;) {
                const dir = join(
                    dataDir,
                    `passage-${index + 1}-${jeuRefait}-${dejaVuRefait}`
                );
                mkdirSync(dir, { recursive: true });
                const app = await launchElectronApp(dir, {
                    env: { TZ: 'UTC' },
                });
                let passage: Passage;
                try {
                    const page = app.mainWindow;
                    await page.setViewportSize({ width: 1600, height: 900 });
                    if (mode === 'reduit') {
                        await page.emulateMedia({ reducedMotion: 'reduce' });
                    }
                    await addXtreamPortal(page, {
                        name: `Liste ${index + 1}`,
                        ...credentials,
                    });
                    await waitForXtreamWorkspaceReady(page);
                    await openWorkspaceSection(page, 'Live TV');
                    await expect(page).toHaveURL(/\/live(\?|$)/);
                    const tiles = page.locator(
                        '#live-channel-tiles mat-card.grid-card--tile'
                    );
                    const fixtureTile = tiles.and(
                        page.getByTitle(name, { exact: true })
                    );
                    await expect(tiles.first()).toBeVisible({
                        timeout: 30_000,
                    });

                    // Settled before the probe (the head of this file): the
                    // guide queue's cache holds the tile's programme, and the
                    // tile is off the screen.
                    await clickCategoryByNameExact(page, fixture.categoryName);
                    await expect(
                        fixtureTile.first().locator('.channel-tile-now-title')
                    ).toHaveText(/\S/, { timeout: 30_000 });
                    await clickCategoryByNameExact(page, otherCategory);
                    await expect(fixtureTile).toHaveCount(0, {
                        timeout: 30_000,
                    });
                    await reopenDirectOn(page, otherCategory);
                    await expect(tiles.first()).toBeVisible({
                        timeout: 30_000,
                    });
                    await expect(fixtureTile).toHaveCount(0);
                    // A list laid out under 300 ms after the last one told
                    // waits on purpose (grid-visible-items.ts, `readFresh`).
                    await page.waitForTimeout(500);

                    // The witness: the category, until the channel's tile shows
                    // its programme (and the guide queue's cache holds it).
                    await page.evaluate(armProbe, {
                        kind: 'witness' as const,
                        title: name,
                    });
                    await clickCategoryByNameExact(page, fixture.categoryName);
                    const witness = await probeWhenDone(page);
                    const trace = await page.evaluate(() => {
                        const holder = window as unknown as {
                            __tuiles?: [number, string][];
                            __auroraListSpeed: { clickAt: number | null };
                        };
                        const start = holder.__auroraListSpeed.clickAt ?? 0;
                        const all = (holder.__tuiles ?? []).map(
                            ([at, what]): [number, string] => [
                                Math.round((at - start) * 10) / 10,
                                what,
                            ]
                        );
                        return [
                            ...all.filter(([at]) => at < -20).slice(-9),
                            ...all.filter(([at]) => at >= -20).slice(0, 24),
                        ].map(([at, what]) => `${at} ${what}`);
                    });
                    traces.push(
                        `== ${index + 1} ${mode} : tuile image ${witness.tileFrame}, programme image ${witness.witnessFrame}, chaîne ${fixture.stream.stream_id}`,
                        ...trace
                    );
                    await page.waitForTimeout(500);

                    // The side list: the click on the tile plays the channel.
                    await page.evaluate(armProbe, {
                        kind: 'list' as const,
                        title: name,
                    });
                    await page
                        .locator('#live-channel-tiles mat-card.grid-card--tile')
                        .and(page.getByTitle(name, { exact: true }))
                        .first()
                        .click();
                    const list = await probeWhenDone(page);
                    passage = {
                        mode,
                        tuileVue:
                            witness.tile === null
                                ? null
                                : Math.round(witness.tile),
                        tuile:
                            witness.witness === null
                                ? null
                                : Math.round(witness.witness),
                        attenteTuile:
                            witness.tile === null || witness.witness === null
                                ? null
                                : Math.round(
                                      Math.max(
                                          0,
                                          witness.witness - witness.tile
                                      )
                                  ),
                        imagesTuile:
                            witness.tileFrame === null ||
                            witness.witnessFrame === null
                                ? null
                                : Math.max(
                                      0,
                                      witness.witnessFrame - witness.tileFrame
                                  ),
                        lignes:
                            list.rows === null ? null : Math.round(list.rows),
                        programme:
                            list.programme === null
                                ? null
                                : Math.round(list.programme),
                        attente:
                            list.rows === null || list.programme === null
                                ? null
                                : Math.round(
                                      Math.max(0, list.programme - list.rows)
                                  ),
                        images:
                            list.rowsFrame === null ||
                            list.programmeFrame === null
                                ? null
                                : Math.max(
                                      0,
                                      list.programmeFrame - list.rowsFrame
                                  ),
                        dejaVu: witness.alreadyShown,
                        dialogue: list.dialog ?? witness.dialog,
                        jeuRefait,
                        dejaVuRefait,
                        pendantJeu: false,
                    };
                } finally {
                    await closeElectronApp(app);
                }
                const fate = launchFate(
                    passage,
                    { dejaVu: dejaVuRefait, jeu: jeuRefait },
                    hugoPlays
                );
                if (fate === 'deja-vu') {
                    dejaVuRefait++;
                    continue;
                }
                if (fate === 'jeu') {
                    jeuRefait++;
                    continue;
                }
                passage.pendantJeu = fate === 'garder-pendant-jeu';
                passages.push(passage);
                break;
            }
        }

        // Diagnostic: always falls, its list says everything.
        expect(traces).toEqual([]);

        type Key = 'tuileVue' | 'tuile' | 'lignes' | Measure;
        const of = (mode: Mode, key: Key) =>
            passages
                .filter((p) => p.mode === mode && p[key] !== null)
                .map((p) => p[key] as number);
        const both = (key: Key) => ({
            normal: median(of('normal', key)),
            reduit: median(of('reduit', key)),
        });
        const result = {
            fin: new Date().toISOString(),
            passages,
            // The witness: the click on the tile → the side list's first row.
            temoin: both('lignes'),
            tuileVue: both('tuileVue'),
            tuile: both('tuile'),
            attenteTuile: both('attenteTuile'),
            attente: both('attente'),
            imagesMax: Math.max(
                ...passages.map((p) =>
                    p.images === null ? Infinity : p.images
                )
            ),
            imagesTuileMax: Math.max(
                ...passages.map((p) =>
                    p.imagesTuile === null ? Infinity : p.imagesTuile
                )
            ),
        };
        const measureOnly =
            process.env['AURORA_LISTE_VITESSE_MESURE_SEULE'] === '1';
        const ceilings = existsSync(ceilingsPath)
            ? (JSON.parse(readFileSync(ceilingsPath, 'utf8')) as Ceilings)
            : null;
        const witnessReduced = result.temoin.reduit;
        const playedThrough = passages.filter((p) => p.pendantJeu).length;
        // What gets judged: `live-list-speed.sh` reads it (3 = run again,
        // 6 = Hugo played through it).
        const verdict = measureOnly
            ? 'mesure seule'
            : !ceilings
              ? 'plafonds absents'
              : playedThrough > 0
                ? 'Hugo joue'
                : witnessReduced === null ||
                    witnessReduced > ceilings.temoin.reduitMax
                  ? 'machine chargée'
                  : 'jugé';
        const json = JSON.stringify({ verdict, ...result }, null, 1);
        console.log(`LISTE-VITESSE ${JSON.stringify({ verdict, ...result })}`);
        await test.info().attach('liste-vitesse.json', {
            body: json,
            contentType: 'application/json',
        });
        const out = process.env['AURORA_E2E_SORTIE'];
        if (out) writeFileSync(`${out}-liste-vitesse.json`, json);

        // Measured everything: no dialog, no programme shown before the
        // witness's click, every launch with its numbers.
        for (const p of passages) {
            expect(p.dialogue, `passage ${p.mode}: a dialog opened`).toBeNull();
            expect(
                p.dejaVu,
                `passage ${p.mode}: the tile showed its programme before the click`
            ).toBe(false);
            expect(
                p.lignes,
                `passage ${p.mode}: witness (the side list's rows), nothing measured`
            ).not.toBeNull();
            expect(
                p.tuileVue,
                `passage ${p.mode}: the tile, nothing measured`
            ).not.toBeNull();
            expect(
                p.attenteTuile,
                `passage ${p.mode}: the tile's programme, nothing measured`
            ).not.toBeNull();
            expect(
                p.attente,
                `passage ${p.mode}: list, nothing measured`
            ).not.toBeNull();
        }
        if (measureOnly) return;

        expect(ceilings, `${ceilingsPath} is missing`).not.toBeNull();
        if (!ceilings) return;
        // Soft: every lock gives its verdict, even after one fell.
        // The cause, whatever the load: the programme comes with the rows,
        // and with the tile.
        expect
            .soft(result.imagesMax, 'frames from the rows to their programme')
            .toBeLessThanOrEqual(ceilings.cause.imagesMax);
        expect
            .soft(
                result.imagesTuileMax,
                'frames from the tile to its programme'
            )
            .toBeLessThanOrEqual(ceilings.cause.imagesMax);
        if (verdict === 'Hugo joue') {
            test.info().annotations.push({
                type: 'Hugo joue',
                description: `${playedThrough} passage(s) pris pendant sa partie, ou sans que personne puisse le dire, après 2 refaits : plafonds en ms non jugés`,
            });
            return;
        }
        if (verdict === 'machine chargée') {
            test.info().annotations.push({
                type: 'machine chargée',
                description: `témoin sans animations à ${witnessReduced} ms (max ${ceilings.temoin.reduitMax}) : plafonds en ms non jugés`,
            });
            return;
        }
        for (const lock of ceilings.verrous) {
            const reduced = result[lock.mesure].reduit as number;
            const normal = result[lock.mesure].normal as number;
            expect
                .soft(reduced, `${lock.nom}: without animations`)
                .toBeLessThanOrEqual(lock.reduitMax);
            expect
                .soft(normal - reduced, `${lock.nom}: what the animations cost`)
                .toBeLessThanOrEqual(lock.ecartMax);
        }
    });
});
