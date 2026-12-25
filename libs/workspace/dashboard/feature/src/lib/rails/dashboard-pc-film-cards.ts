import { computed, inject, type Signal } from '@angular/core';
import { buildXtreamItemLink } from '@iptvnator/portal/shared/util';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import type { AuroraPcFilm } from '@iptvnator/shared/interfaces';
import { keepReadFromPc } from './dashboard-pc-reads';
import type { DashboardRailCard } from './dashboard-rail.component';
import { RAIL_ITEM_LIMIT } from './dashboard-rail.utils';

/** A card a film, one a series however many of its episodes are there. */
export function dashboardPcFilmCards(
    films: readonly AuroraPcFilm[]
): DashboardRailCard[] {
    const cards = new Map<string, DashboardRailCard>();
    for (const film of films) {
        const type = film.series ? 'series' : 'movie';
        const { title, xtreamId } = film.series ?? film;
        const id = `pc:${film.playlistId}/${type}/${xtreamId}`;
        if (cards.has(id)) continue;
        if (cards.size === RAIL_ITEM_LIMIT) break;
        cards.set(id, {
            id,
            title,
            imageUrl: film.posterUrl,
            icon: film.series ? 'tv' : 'movie',
            contentType: type,
            link: buildXtreamItemLink({
                playlistId: film.playlistId,
                type,
                categoryId: film.categoryId,
                itemId: xtreamId,
            }),
        });
    }
    return [...cards.values()];
}

/**
 * Idea 137: the phone's row « Sur ton PC » — what is downloaded there, watched
 * without the account's place. Each opens its usual sheet, whose « Lire »
 * plays it from the PC. One that finishes while the Home is open comes by
 * itself, and a PC that stops answering takes the row away. None on the PC,
 * whose downloads have their own page.
 */
export function injectPcFilmCards(): Signal<DashboardRailCard[]> {
    const pcFilms = inject(PcFilmsService);
    if (pcFilms.available())
        keepReadFromPc({
            read: () => pcFilms.refresh(),
            onChecked: pcFilms.onChecked,
        });
    return computed(() => dashboardPcFilmCards(pcFilms.films()));
}
