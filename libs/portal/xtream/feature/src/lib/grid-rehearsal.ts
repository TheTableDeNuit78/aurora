import { DOCUMENT } from '@angular/common';
import {
    ApplicationRef,
    type ComponentRef,
    createComponent,
    EnvironmentInjector,
    type Injector,
} from '@angular/core';
import {
    GridListComponent,
    type GridListItem,
} from '@iptvnator/portal/shared/ui';

/** One transparent pixel, in the address itself: nothing is asked for. */
const NO_PICTURE =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/** THROWAWAY (window 6): a real poster's own kind, a 4:2:0 JPEG. */
const PICTURE =
    'data:image/jpeg;base64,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';
const DRAWN =
    'position:fixed;top:0;left:0;width:613.7px;height:480px;overflow:auto;opacity:.0015;will-change:opacity;background:#141414;contain:strict;pointer-events:none;z-index:2147483647';
const frame = () => new Promise((done) => requestAnimationFrame(done));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** More than its box shows: the rows near the screen are chosen, as for real. */
const TITLES = 40;
/**
 * The box nobody sees: laid out by the browser as the real page, never drawn,
 * out of reach of the keyboard and of a voice. Its width is no window's: the
 * rows' heights are kept by the columns' own pixels (`GridRowHeights`), and
 * the real page must never read these.
 */
const BOX =
    'position:fixed;top:0;left:0;width:613.7px;height:480px;overflow:auto;visibility:hidden;contain:strict;pointer-events:none;z-index:-1';

/** Made-up titles, one of each kind of card: new, seen, started. */
function madeUpTitles(from: number, picture: string): GridListItem[] {
    const added = String(Math.floor(Date.now() / 1000));
    const kinds: Partial<GridListItem>[] = [
        { added },
        { watchState: 'watched' },
        { watchState: 'in-progress', progress: 40 },
    ];
    return Array.from({ length: TITLES }, (_, at) => {
        const id = `rehearsal-${from + at}`;
        return {
            id,
            xtream_id: id,
            title: `FR - Aurora ${from + at} 4K (2026)`,
            poster_url: picture,
            rating: '7.5',
            ...kinds[at % kinds.length],
        };
    });
}

/**
 * 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3 (Hugo, 22 Dec 2026: every answer of
 * the app as short as it can be): the first grid of a session took twice the
 * time of the next ones. Its code was there already, but none of it had run,
 * and its styles were read after the click.
 *
 * So a grid of made-up titles is drawn once while nobody waits, in a box laid
 * out with the page but never shown, one idle moment per step. A real grid on
 * the page: there is nothing left to prepare. Whatever goes wrong here is
 * dropped: the click draws the grid as before.
 */
export async function rehearseGrid(
    injector: Injector,
    idle: () => Promise<void>
): Promise<void> {
    const mode = localStorage.getItem('f6-carte') ?? 'sans';
    const from = performance.now();
    let gap = 0;
    let done = 0;
    let looking = mode !== 'sans';
    const look = (last: number) =>
        requestAnimationFrame((now) => {
            gap = Math.max(gap, now - last);
            if (looking) look(now);
        });
    if (looking) requestAnimationFrame(look);
    const say = () => {
        looking = false;
        Object.assign(globalThis, {
            __f6carte: { done, gap, mode, ms: performance.now() - from },
        });
    };
    if (mode === 'sans') return say();
    const drawn = mode !== 'cachee';
    const picture = drawn ? PICTURE : NO_PICTURE;
    const app = injector.get(ApplicationRef);
    const page = injector.get(DOCUMENT);
    const environmentInjector = injector.get(EnvironmentInjector);
    // Not an `app-grid-list`: whoever looks for the page's grid finds it only.
    const box = page.createElement('div');
    box.style.cssText = BOX;
    box.inert = true;
    box.setAttribute('aria-hidden', 'true');

    let grid: ComponentRef<GridListComponent> | undefined;
    const steps = [
        () => {
            grid = createComponent(GridListComponent, {
                environmentInjector,
                hostElement: box,
            });
            grid.setInput('type', 'vod');
            grid.setInput('auroraCards', true);
            grid.setInput('nearRows', true);
            grid.setInput('favoriteIds', new Set(['rehearsal-1']));
            grid.setInput('listedIds', new Set(['rehearsal-2']));
            grid.setInput('items', madeUpTitles(0, picture).slice(0, 1));
            page.body.append(box);
            app.attachView(grid.hostView);
        },
        () => grid?.setInput('items', madeUpTitles(0, picture)),
        // Other titles in the cards already there, as a new list or a sort.
        () => grid?.setInput('items', madeUpTitles(TITLES, picture)),
    ];
    try {
        for (const step of steps) {
            await idle();
            if (page.querySelector('app-grid-list')) break;
            step();
            app.tick();
            done++;
        }
        if (drawn && done === steps.length) {
            await idle();
            box.style.cssText = DRAWN;
            await Promise.race([
                wait(1500),
                Promise.all(
                    Array.from(box.querySelectorAll('img'), (one) =>
                        one.decode().catch(() => undefined)
                    )
                ),
            ]);
            for (let n = 0; n < 6; n++) await frame();
            if (mode === 'defilee')
                for (let n = 0; n < 8; n++) {
                    box.scrollTop += 100;
                    await frame();
                    await frame();
                }
            await wait(300);
        }
    } catch {
        // Nobody waits for it.
    }
    // Its box leaves the page with it.
    grid?.destroy();
    say();
}
