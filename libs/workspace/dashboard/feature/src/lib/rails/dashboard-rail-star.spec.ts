import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { PortalActivityItem } from '@iptvnator/shared/interfaces';
import {
    DashboardRailCard,
    DashboardRailComponent,
} from './dashboard-rail.component';

// 4-7 (Hugo's choice C121 2 c, 24 Nov 2026: « 2, C » — the old star of 30px
// AND the ⋮): the star at the bottom left of a home poster, as Films' cards
// have it (C68 A), written by the host, lit by the favorites' keys.

const film = (xtreamId: number): PortalActivityItem => ({
    id: xtreamId,
    title: 'FR - Dune (2021)',
    type: 'movie',
    playlist_id: 'xt-1',
    category_id: '3',
    xtream_id: xtreamId,
    source: 'xtream',
});

const card = (
    id: string,
    overrides: Partial<DashboardRailCard> = {}
): DashboardRailCard => ({
    id,
    title: `FR - ${id}`,
    icon: 'movie',
    contentType: 'movie',
    link: ['/workspace', 'title', id],
    ...overrides,
});

const starred = (id: string, xtreamId: number): DashboardRailCard =>
    card(id, {
        favorite: { key: `xt-1|movie|${xtreamId}`, item: film(xtreamId) },
    });

describe('DashboardRailComponent — the posters’ star (4-7)', () => {
    let fixture: ComponentFixture<DashboardRailComponent>;

    beforeEach(() => {
        // jsdom has no ResizeObserver; the rail observes its track.
        (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
            class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
    });

    afterEach(() => TestBed.resetTestingModule());

    const render = async (
        items: DashboardRailCard[],
        inputs: Record<string, unknown> = {}
    ) => {
        await TestBed.configureTestingModule({
            imports: [DashboardRailComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(false) },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(DashboardRailComponent);
        fixture.componentRef.setInput('label', 'Favoris');
        fixture.componentRef.setInput('items', items);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    };

    const stars = (host: HTMLElement) =>
        Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="rail-card-fav"]'
            )
        );

    const drawnFill = (star: HTMLElement) =>
        star.querySelector('svg')?.getAttribute('fill');

    it('draws the star on the posters that carry one: a button beside the link, never inside it', async () => {
        const host = await render([starred('dune', 501), card('plain')]);

        const all = stars(host);
        expect(all).toHaveLength(1);
        const [star] = all;
        expect(star.tagName).toBe('BUTTON');
        expect(star.type).toBe('button');
        expect(star.closest('a')).toBeNull();
        expect(
            star.closest('[data-card-id]')?.getAttribute('data-card-id')
        ).toBe('dune');
        const zone = star.parentElement as HTMLElement;
        expect(zone.classList).toContain('rail__fav-zone');
        expect(zone.parentElement?.classList).toContain('rail__card');
        expect(zone.previousElementSibling?.classList).toContain(
            'rail__card-link'
        );
        // Hollow, and named for what it does.
        expect(star.classList).not.toContain('is-on');
        expect(star.getAttribute('aria-pressed')).toBe('false');
        expect(star.getAttribute('aria-label')).toBe(
            'PORTALS.ADD_TO_FAVORITES'
        );
        expect(star.getAttribute('title')).toBe('PORTALS.ADD_TO_FAVORITES');
        expect(drawnFill(star)).toBe('none');
    });

    it('lights a favourite’s star from the keys alone, the cards untouched', async () => {
        const items = [starred('dune', 501), starred('alien', 502)];
        const host = await render(items, { favoriteKeys: new Set<string>() });
        const before = host.querySelector('[data-card-id="dune"]');
        expect(
            stars(host).some((star) => star.classList.contains('is-on'))
        ).toBe(false);

        fixture.componentRef.setInput(
            'favoriteKeys',
            new Set(['xt-1|movie|501'])
        );
        fixture.detectChanges();

        const [dune, alien] = stars(host);
        expect(host.querySelector('[data-card-id="dune"]')).toBe(before);
        expect(dune.classList).toContain('is-on');
        expect(dune.getAttribute('aria-pressed')).toBe('true');
        expect(dune.getAttribute('aria-label')).toBe(
            'PORTALS.REMOVE_FROM_FAVORITES'
        );
        expect(dune.getAttribute('title')).toBe(
            'PORTALS.REMOVE_FROM_FAVORITES'
        );
        expect(drawnFill(dune)).toBe('currentColor');
        expect(alien.classList).not.toContain('is-on');
        expect(drawnFill(alien)).toBe('none');
    });

    it('hands the card to the host on a click and stays on the page', async () => {
        const items = [starred('dune', 501)];
        const host = await render(items);
        const router = TestBed.inject(Router);
        const navigate = jest.spyOn(router, 'navigateByUrl');
        const toggled: DashboardRailCard[] = [];
        fixture.componentInstance.favoriteToggled.subscribe((clicked) =>
            toggled.push(clicked)
        );

        const click = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        });
        stars(host)[0].dispatchEvent(click);

        expect(toggled).toEqual([items[0]]);
        expect(click.defaultPrevented).toBe(true);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('draws no star on the channels’ row, whatever its cards carry', async () => {
        const host = await render(
            [{ ...starred('tf1', 9), contentType: 'live' }],
            { layout: 'channel' }
        );
        expect(stars(host)).toHaveLength(0);
    });

    it('keeps the ⋮ beside the star when a poster has both', async () => {
        const host = await render([
            card('dune', {
                ...starred('dune', 501),
                actions: [{ id: 'remove', labelKey: 'REMOVE', icon: 'close' }],
            }),
        ]);
        expect(stars(host)).toHaveLength(1);
        expect(host.querySelectorAll('.rail__action-trigger')).toHaveLength(1);
    });
});
