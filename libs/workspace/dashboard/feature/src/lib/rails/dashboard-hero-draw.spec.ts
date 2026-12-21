import { TestBed } from '@angular/core/testing';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import {
    DASHBOARD_HERO_DRAW_SEED,
    DASHBOARD_HERO_SHOWN_STORAGE_KEY,
    DashboardHeroDraw,
    orderDashboardHeroDraw,
} from './dashboard-hero-draw';
import { dashboardHeroItemKey } from './dashboard-hero-slides.utils';

const added = (
    id: number,
    type: PortalAddedItem['type'] = 'movie',
    image: Partial<PortalAddedItem> = {
        poster_url: `https://img.test/${id}.jpg`,
    }
): PortalAddedItem => ({
    id,
    title: `title-${id}`,
    type,
    playlist_id: 'p',
    category_id: '1',
    xtream_id: id,
    source: 'xtream',
    added_at: '2026-11-17',
    ...image,
});
const ids = (items: readonly PortalAddedItem[]) => items.map((i) => i.id);
const pool = Array.from({ length: 20 }, (_, index) => added(index + 1));
const state = (seed: number) => ({
    seed,
    drawn: new Set<string>(),
    lastLaunch: new Set<string>(),
});

// The old Aurora's showcase draw (its D669, D728, D809), adapted.
describe('orderDashboardHeroDraw', () => {
    it('draws in another order at another launch, the same within one', () => {
        const first = ids(orderDashboardHeroDraw(pool, state(1)));
        expect(ids(orderDashboardHeroDraw(pool, state(1)))).toEqual(first);
        expect(ids(orderDashboardHeroDraw(pool, state(2)))).not.toEqual(first);
        expect([...first].sort((a, b) => Number(a) - Number(b))).toEqual(
            ids(pool)
        );
    });

    it('keeps the titles already shown this launch in front', () => {
        const shown = orderDashboardHeroDraw(pool, state(1)).slice(10, 12);
        const drawn = new Set(shown.map(dashboardHeroItemKey));

        expect(
            ids(
                orderDashboardHeroDraw(pool, { ...state(1), drawn }).slice(0, 2)
            )
        ).toEqual(ids(shown));
    });

    it('puts the titles the launch before showed last', () => {
        const first = orderDashboardHeroDraw(pool, state(1)).slice(0, 5);
        const lastLaunch = new Set(first.map(dashboardHeroItemKey));
        const next = ids(
            orderDashboardHeroDraw(pool, { ...state(1), lastLaunch })
        );

        expect(next.slice(0, 15).some((id) => ids(first).includes(id))).toBe(
            false
        );
        expect(next.slice(15).sort()).toEqual(ids(first).sort());
    });

    it('draws films and series with an image only, never a channel', () => {
        const items = [
            added(1),
            added(2, 'series', { backdrop_url: 'https://img.test/wide.jpg' }),
            added(3, 'movie', {}),
            added(4, 'live'),
        ];

        expect(ids(orderDashboardHeroDraw(items, state(1))).sort()).toEqual([
            1, 2,
        ]);
    });

    // 145 of Hugo's titles name a TMDB size with no file, a 404 every time:
    // the showcase would draw an empty slide for them.
    it('counts a TMDB address with no file as no image at all', () => {
        const items = [
            added(1, 'movie', {
                poster_url: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2',
            }),
            added(2, 'series', {
                poster_url: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/',
                backdrop_url: 'https://image.tmdb.org/t/p/w1280/wide.jpg',
            }),
        ];

        expect(ids(orderDashboardHeroDraw(items, state(1)))).toEqual([2]);
    });
});

describe('DashboardHeroDraw', () => {
    beforeEach(() => localStorage.clear());

    function create(seed = 7) {
        TestBed.configureTestingModule({
            providers: [{ provide: DASHBOARD_HERO_DRAW_SEED, useValue: seed }],
        });
        return TestBed.inject(DashboardHeroDraw);
    }

    it('keeps what it shows for this launch and for the next one', () => {
        const draw = create();
        const shown = draw.order(pool).slice(0, 5);
        const keys = shown.map(dashboardHeroItemKey);
        draw.remember(keys);

        // This launch: the shown titles stay in front.
        expect(ids(draw.order([...pool].reverse()).slice(0, 5)).sort()).toEqual(
            ids(shown).sort()
        );
        // The next launch reads them back and shows them last.
        expect(
            JSON.parse(
                localStorage.getItem(DASHBOARD_HERO_SHOWN_STORAGE_KEY) ?? 'null'
            )
        ).toEqual(keys);
        TestBed.resetTestingModule();
        const next = create().order(pool);
        expect(ids(next.slice(-5)).sort()).toEqual(ids(shown).sort());
    });

    it('draws without memory when the storage is broken', () => {
        localStorage.setItem(DASHBOARD_HERO_SHOWN_STORAGE_KEY, '{oops');

        expect(create().order(pool)).toHaveLength(pool.length);
    });
});
