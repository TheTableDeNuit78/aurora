import { effect, inject, Injector, signal, untracked } from '@angular/core';
import {
    buildDashboardTmdbAttempts,
    dashboardRowWideImage,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
import { dashboardWideCardImages } from './dashboard-image-quality';

/** He put this title right on its sheet: « Choisir dans TMDB ». */
const isChosen = (item: GlobalRecentItem) =>
    !!buildDashboardTmdbAttempts(item)[0]?.chosen;

/**
 * The pictures of « Reprendre »'s wide cards. A title he put right on its
 * sheet wears the chosen one's wide image, as the showcase does: its row
 * keeps the first match's (DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7). Its
 * poster stands in until TMDB answers — from what the sheet kept, so without
 * the network. Without such a title, TMDB is never asked. Call from an
 * injection context.
 */
export function injectDashboardWideCards(
    items: () => readonly GlobalRecentItem[]
): (item: GlobalRecentItem) => ReturnType<typeof dashboardWideCardImages> {
    const injector = inject(Injector);
    const tmdb = () => untracked(() => injector.get(DashboardHeroTmdbService));
    /** Moves by one at each answer, kept by the service. */
    const answered = signal(0);

    effect(() => {
        const chosen = items().filter(isChosen);
        // Read here, tracked: TMDB turned on, and its language.
        if (chosen.length === 0 || !tmdb().isEnabled()) return;
        chosen.forEach((item) => tmdb().keyFor(item));
        untracked(() => {
            for (const item of chosen) {
                void tmdb()
                    .getExtras(item)
                    .then(() => answered.update((count) => count + 1));
            }
        });
    });

    const chosenImage = (item: GlobalRecentItem) => {
        answered();
        return tmdb().isEnabled()
            ? tmdb().answers.get(tmdb().keyFor(item))?.backdropUrl
            : null;
    };
    return (item) =>
        dashboardWideCardImages({
            poster_url: item.poster_url,
            backdrop_url: isChosen(item)
                ? chosenImage(item)
                : dashboardRowWideImage(item),
        });
}
