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
function madeUpTitles(from: number): GridListItem[] {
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
            poster_url: NO_PICTURE,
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
            grid.setInput('items', madeUpTitles(0).slice(0, 1));
            page.body.append(box);
            app.attachView(grid.hostView);
        },
        () => grid?.setInput('items', madeUpTitles(0)),
        // Other titles in the cards already there, as a new list or a sort.
        () => grid?.setInput('items', madeUpTitles(TITLES)),
    ];
    try {
        for (const step of steps) {
            await idle();
            if (page.querySelector('app-grid-list')) break;
            step();
            app.tick();
        }
    } catch {
        // Nobody waits for it.
    }
    // Out of the page, never destroyed: a grid's styles leave with the last
    // one, and the click would read them again.
    box.remove();
    if (!grid) return;
    grid.setInput('nearRows', false);
    grid.setInput('items', madeUpTitles(0).slice(0, 1));
    app.tick();
    app.detachView(grid.hostView);
}
