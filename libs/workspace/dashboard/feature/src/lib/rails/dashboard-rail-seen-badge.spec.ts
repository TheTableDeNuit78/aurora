import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { PortalActivityItem } from '@iptvnator/shared/interfaces';
import {
    DashboardRailCard,
    DashboardRailComponent,
} from './dashboard-rail.component';

// 4-8 (Hugo's choice C121 3, 24 Nov 2026: « C21 oui » — the same mark as
// Films' on the home cards): « ✓ VU » at the top left of a watched film's
// poster, the image faded, read from the watched films' keys.

const item = (
    xtreamId: number,
    type: 'movie' | 'series' = 'movie'
): PortalActivityItem => ({
    id: xtreamId,
    title: 'FR - Dune (2021)',
    type,
    playlist_id: 'xt-1',
    category_id: '3',
    xtream_id: xtreamId,
    source: 'xtream',
});

const card = (
    id: string,
    xtreamId: number,
    overrides: Partial<DashboardRailCard> = {}
): DashboardRailCard => {
    const type = overrides.contentType === 'series' ? 'series' : 'movie';
    return {
        id,
        title: `FR - ${id}`,
        icon: 'movie',
        contentType: 'movie',
        link: ['/workspace', 'title', id],
        favorite: {
            key: `xt-1|${type}|${xtreamId}`,
            item: item(xtreamId, type),
        },
        ...overrides,
    };
};

describe('DashboardRailComponent — the watched films’ « VU » (4-8)', () => {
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
        seenKeys: ReadonlySet<string> | null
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
        fixture.componentRef.setInput('label', 'Nouveautés');
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('seenKeys', seenKeys);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    };

    const cardEl = (host: HTMLElement, id: string): HTMLElement => {
        const found = host.querySelector<HTMLElement>(`[data-card-id="${id}"]`);
        if (!found) throw new Error(`No card « ${id} »`);
        return found;
    };
    const seenBadge = (host: HTMLElement, id: string) =>
        cardEl(host, id).querySelector<HTMLElement>(
            '[data-test-id="rail-card-seen"]'
        );

    it('marks a watched film « VU », its image faded, and leaves the others', async () => {
        const host = await render(
            [card('dune', 501), card('alien', 502)],
            new Set(['xt-1|movie|501'])
        );

        const badge = seenBadge(host, 'dune');
        expect(badge).not.toBeNull();
        expect(badge?.classList).toContain('rail__art-badge');
        expect(badge?.textContent?.trim()).toBe('XTREAM.WATCHED');
        expect(badge?.getAttribute('title')).toBe('WORKSPACE.SEEN_BADGE.HINT');
        expect(cardEl(host, 'dune').classList).toContain('rail__card--seen');

        expect(seenBadge(host, 'alien')).toBeNull();
        expect(cardEl(host, 'alien').classList).not.toContain(
            'rail__card--seen'
        );
    });

    it('draws its ✓ from the icon registry, no MatIcon in the card (R1)', async () => {
        const host = await render(
            [card('dune', 501)],
            new Set(['xt-1|movie|501'])
        );
        const badge = seenBadge(host, 'dune');
        expect(badge).not.toBeNull();
        expect(badge?.querySelector('mat-icon')).toBeNull();
        const check = badge?.querySelector('.mat-icon');
        expect(check?.getAttribute('aria-hidden')).toBe('true');
        expect(check?.querySelector('svg')).not.toBeNull();
    });

    it('puts « VU » in the corner « Nouveau » takes, instead of it', async () => {
        const host = await render(
            [
                card('dune', 501, { posterBadge: 'NOUVEAU' }),
                card('alien', 502, { posterBadge: 'NOUVEAU' }),
            ],
            new Set(['xt-1|movie|501'])
        );
        const dune = cardEl(host, 'dune');
        expect(dune.querySelector('[data-test-id="rail-card-new"]')).toBeNull();
        expect(seenBadge(host, 'dune')).not.toBeNull();
        expect(
            cardEl(host, 'alien').querySelector(
                '[data-test-id="rail-card-new"]'
            )?.textContent
        ).toBe('NOUVEAU');
    });

    it('never marks a series, nor a card without a key, nor anything without keys', async () => {
        const series = card('orchard', 900, { contentType: 'series' });
        const keyless = card('plain', 503, { favorite: null });
        let host = await render(
            [series, keyless],
            new Set(['xt-1|series|900', 'xt-1|movie|503'])
        );
        expect(seenBadge(host, 'orchard')).toBeNull();
        expect(seenBadge(host, 'plain')).toBeNull();

        TestBed.resetTestingModule();
        host = await render([card('dune', 501)], null);
        expect(seenBadge(host, 'dune')).toBeNull();
    });

    it('follows the keys without rebuilding the card', async () => {
        const host = await render([card('dune', 501)], new Set());
        const before = cardEl(host, 'dune');
        expect(seenBadge(host, 'dune')).toBeNull();

        fixture.componentRef.setInput('seenKeys', new Set(['xt-1|movie|501']));
        fixture.detectChanges();

        expect(cardEl(host, 'dune')).toBe(before);
        expect(seenBadge(host, 'dune')).not.toBeNull();
        expect(before.classList).toContain('rail__card--seen');
    });
});
