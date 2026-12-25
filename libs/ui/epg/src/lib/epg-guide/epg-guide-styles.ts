import type { RendererFactory2, RendererType2, Type } from '@angular/core';
import { EpgListViewRowComponent } from '../epg-list-view/epg-list-view-row/epg-list-view-row.component';
import { EpgListViewComponent } from '../epg-list-view/epg-list-view.component';
import { EpgTimelineEmptyStateComponent } from '../epg-timeline/epg-timeline-empty-state.component';
import { EpgTimelineTrackComponent } from '../epg-timeline/epg-timeline-track.component';
import { EpgTimelineComponent } from '../epg-timeline/epg-timeline.component';
import { EpgGuideNowPlayingComponent } from './epg-guide-now-playing.component';
import { EpgGuideRowComponent } from './epg-guide-row.component';
import { EpgGuideToolbarComponent } from './epg-guide-toolbar.component';
import { EpgGuideComponent } from './epg-guide.component';

/** In the order the page draws them: between equal rules, the last one wins. */
const SHEETS: readonly Type<unknown>[] = [
    EpgGuideNowPlayingComponent,
    EpgGuideComponent,
    EpgGuideToolbarComponent,
    EpgGuideRowComponent,
    // The channel's programmes, which leave when it opens and come back after.
    EpgListViewComponent,
    EpgListViewRowComponent,
    EpgTimelineComponent,
    EpgTimelineTrackComponent,
    EpgTimelineEmptyStateComponent,
];

/**
 * 5-GUIDE-FEUILLES-DE-DIRECT-F7: Angular puts a component's style sheet on the
 * page with its first element, takes it off with its last, and the browser
 * restyles the page each time. Asked for here once more, the guide's and those
 * of the programmes it replaces stay; the answer lets them go.
 */
export function holdEpgGuideStyles(renderers: RendererFactory2): () => void {
    const hold = (sheets: readonly Type<unknown>[]) => {
        const held = sheets.map((component) =>
            renderers.createRenderer(
                document.createElement('div'),
                (component as unknown as { ɵcmp: RendererType2 }).ɵcmp
            )
        );
        return () => held.splice(0).forEach((renderer) => renderer.destroy());
    };
    let release = hold(SHEETS);
    (globalThis as { __f7Feuilles?: (which: number) => void }).__f7Feuilles = (
        which
    ) => {
        release();
        release = hold([[], SHEETS.slice(0, 4), SHEETS][which]);
    };
    return () => release();
}
