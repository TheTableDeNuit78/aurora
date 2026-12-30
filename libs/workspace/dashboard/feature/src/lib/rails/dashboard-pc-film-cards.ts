import { computed, inject, Injector, signal, type Signal } from '@angular/core';
import { buildXtreamItemLink } from '@iptvnator/portal/shared/util';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import type { AuroraPcFilm } from '@iptvnator/shared/interfaces';
import type { pcLibraryRow } from './dashboard-pc-library-cards';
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

/** « Mes fichiers », the whole list; a title's sheet is right under it. */
export const PC_LIBRARY_LINK = ['/workspace', 'downloads', 'files'];

/** Kept once it came: opened again, the Home has its row at once. */
let openRow: typeof pcLibraryRow | undefined;

/**
 * The phone's row « Mes fichiers » (Hugo, 25 Dec 2026 at 16:49): the films and
 * series of its PC's disks, watched without the account's place. It goes when
 * the PC stops answering (16:08: « seulement quand il detecte que le pc est
 * allume »). None on the PC, whose Downloads have their tab: it does not even
 * fetch the row's code, 19 KB its Home would wait for.
 */
export function injectPcLibraryCards(): Signal<DashboardRailCard[]> {
    const pcFilms = inject(PcFilmsService);
    if (!pcFilms.available()) return signal([]);
    const injector = inject(Injector);
    const row = signal(openRow?.(injector));
    keepReadFromPc({
        read: async () => {
            try {
                openRow ??= (await import('./dashboard-pc-library-cards'))
                    .pcLibraryRow;
            } catch {
                // The PC left before its code came: asked again, as its films.
                return false;
            }
            const opened = row() ?? openRow(injector);
            row.set(opened);
            return opened.read();
        },
        onChecked: pcFilms.onChecked,
    });
    return computed(() => row()?.cards() ?? []);
}
