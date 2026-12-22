import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EMPTY, of } from 'rxjs';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    historyEmptyView,
    UnifiedHistoryDaysComponent,
} from './unified-history-days.component';

function row(
    name: string,
    contentType: UnifiedCollectionItem['contentType'],
    viewedAt: Date,
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem {
    return {
        uid: `xtream::p1::${contentType}-${name}`,
        name,
        contentType,
        sourceType: 'xtream',
        playlistId: 'p1',
        playlistName: 'Compte',
        viewedAt: viewedAt.toISOString(),
        ...extra,
    };
}

const PAST = new Date(2026, 10, 17, 20, 15);

describe('UnifiedHistoryDaysComponent', () => {
    let fixture: ComponentFixture<UnifiedHistoryDaysComponent>;
    const router = { navigate: jest.fn().mockResolvedValue(true) };

    beforeEach(async () => {
        router.navigate.mockClear();
        await TestBed.configureTestingModule({
            imports: [UnifiedHistoryDaysComponent],
            providers: [
                { provide: Router, useValue: router },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: of(),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        currentLang: 'fr',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(UnifiedHistoryDaysComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (
                                value: string | null | undefined,
                                params?: { query?: string }
                            ) =>
                                params?.query
                                    ? `${value}|${params.query}`
                                    : (value ?? '')
                        ),
                    ],
                },
            })
            .compileComponents();
    });

    function render(inputs: Record<string, unknown>): HTMLElement {
        fixture = TestBed.createComponent(UnifiedHistoryDaysComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    function texts(host: HTMLElement, selector: string): string[] {
        return [...host.querySelectorAll(selector)].map(
            (node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        );
    }

    it('draws the rows day by day, each with when it was opened', () => {
        const now = new Date();
        const host = render({
            items: [
                row('Alien', 'movie', now),
                row('Dark', 'series', now),
                row('TF1', 'live', PAST),
            ],
        });

        expect(texts(host, '.hist-day__title')).toEqual([
            'WORKSPACE.HISTORY.TODAY',
            'mardi 17 novembre',
        ]);
        expect(texts(host, '.hist-title')).toEqual(['Alien', 'Dark', 'TF1']);
        expect(texts(host, '.hist-time')[2]).toBe('17 nov., 20:15');
    });

    it('opens a film or a series, plays a channel, and removes a row', () => {
        const alien = row('Alien', 'movie', PAST);
        const tf1 = row('TF1', 'live', PAST);
        const host = render({ items: [alien, tf1] });
        const opened = jest.fn();
        const played = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.opened.subscribe(opened);
        fixture.componentInstance.channelOpened.subscribe(played);
        fixture.componentInstance.removed.subscribe(removed);

        const mains = host.querySelectorAll<HTMLButtonElement>('.hist-main');
        mains[0].click();
        mains[1].click();
        host.querySelectorAll<HTMLButtonElement>('.hist-remove')[1].click();

        expect(opened).toHaveBeenCalledWith(alien);
        expect(played).toHaveBeenCalledWith(tf1);
        expect(removed).toHaveBeenCalledWith(tf1);
        expect(
            host.querySelectorAll('.hist-remove')[0].getAttribute('aria-label')
        ).toBe('WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY — Alien');
    });

    it('greys a title the account no longer has, its state in the grey line', () => {
        const gone = row('Gone', 'movie', PAST, { catalogStatus: 'missing' });
        const off = row('Off', 'movie', PAST, { catalogDisabled: true });
        const host = render({ items: [gone, off] });
        const opened = jest.fn();
        fixture.componentInstance.opened.subscribe(opened);

        const mains = host.querySelectorAll<HTMLButtonElement>('.hist-main');
        mains[0].click();

        expect(mains[0].disabled).toBe(true);
        expect(opened).not.toHaveBeenCalled();
        expect(texts(host, '.hist-time')).toEqual([
            '17 nov., 20:15 · WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING',
            '17 nov., 20:15 · PORTALS.MOVIES — SETTINGS.STATUS_DISABLED',
        ]);
    });

    it('shows a channel’s logo whole, a poster cropped, initials without one', () => {
        const host = render({
            items: [
                row('TF1', 'live', PAST, { logo: 'tf1.png' }),
                row('Alien', 'movie', PAST, { posterUrl: 'alien.jpg' }),
                row('Blade Runner', 'movie', PAST),
            ],
        });
        const posters = host.querySelectorAll('.hist-poster');

        expect(posters[0].classList).toContain('hist-poster--logo');
        expect(posters[0].querySelector('img')?.getAttribute('src')).toBe(
            'tf1.png'
        );
        expect(posters[1].classList).not.toContain('hist-poster--logo');
        expect(posters[2].querySelector('img')).toBeNull();
        expect(posters[2].textContent?.trim()).toBe('BR');

        const img = posters[1].querySelector('img') as HTMLImageElement;
        img.dispatchEvent(new Event('load'));
        expect(img.classList).toContain('shown');
        posters[0].querySelector('img')?.dispatchEvent(new Event('error'));
        expect(posters[0].classList).toContain('hist-poster--failed');
    });

    it('filters by name as IPTVnator’s grid did (foldSearchText)', () => {
        // Case folded, and « é » typed matches « e » + U+0301 stored; the
        // fold stays accent-sensitive on purpose (search-text-fold.util.ts).
        const host = render({
            items: [row('AMÉLIE', 'movie', PAST), row('Alien', 'movie', PAST)],
            searchTerm: ' amélie ',
        });

        expect(texts(host, '.hist-title')).toEqual(['AMÉLIE']);
    });

    it('says the history is empty in the old app’s words, with no button', () => {
        const host = render({ items: [] });

        expect(texts(host, '.hist-empty__title')).toEqual([
            'WORKSPACE.HISTORY.EMPTY_TITLE',
        ]);
        expect(texts(host, '.hist-empty__sentence')).toEqual([
            'WORKSPACE.HISTORY.EMPTY_SENTENCE',
        ]);
        expect(host.querySelectorAll('.hist-empty button')).toHaveLength(0);
    });

    it('leads from an empty kind to « Tout » and to its section', () => {
        const host = render({
            items: [],
            allItems: [row('TF1', 'live', PAST)],
            filter: 'movie',
            sectionPath: ['/workspace', 'xtreams', 'p1', 'vod'],
        });
        const showAll = jest.fn();
        fixture.componentInstance.showAllRequested.subscribe(showAll);

        expect(texts(host, '.hist-empty__title')).toEqual([
            'WORKSPACE.HISTORY.NONE_MOVIES',
        ]);
        expect(host.querySelector('.hist-empty__sentence')).toBeNull();
        const buttons =
            host.querySelectorAll<HTMLButtonElement>('.hist-empty button');
        expect(texts(host, '.hist-empty button')).toEqual([
            'WORKSPACE.HISTORY.SHOW_ALL',
            'WORKSPACE.HISTORY.SEE_MOVIES',
        ]);
        expect(buttons[0].classList).toContain('hist-btn--primary');
        expect(buttons[1].classList).toContain('hist-btn--ghost');

        buttons[0].click();
        buttons[1].click();
        expect(showAll).toHaveBeenCalledTimes(1);
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'p1',
            'vod',
        ]);
    });

    it('names a search that found nothing, and where it is instead', () => {
        const alien = row('Alien', 'movie', PAST);
        const tf1 = row('TF1', 'live', PAST);
        let host = render({
            items: [alien],
            allItems: [alien, tf1],
            filter: 'movie',
            searchTerm: 'tf1',
        });

        expect(texts(host, '.hist-empty__title')).toEqual([
            'WORKSPACE.HISTORY.NOT_IN_MOVIES|tf1',
        ]);
        expect(host.querySelector('.hist-empty__sentence')).toBeNull();
        expect(texts(host, '.hist-empty button')).toEqual([
            'WORKSPACE.HISTORY.SHOW_ALL',
            'CLEAR_SEARCH',
        ]);

        host = render({
            items: [alien],
            allItems: [alien, tf1],
            filter: 'movie',
            searchTerm: 'zzz',
        });
        const cleared = jest.fn();
        fixture.componentInstance.searchCleared.subscribe(cleared);

        expect(texts(host, '.hist-empty__sentence')).toEqual([
            'WORKSPACE.HISTORY.NOWHERE',
        ]);
        const clear =
            host.querySelector<HTMLButtonElement>('.hist-empty button');
        expect(clear?.classList).toContain('hist-btn--primary');
        clear?.click();
        expect(cleared).toHaveBeenCalledTimes(1);
    });

    it('keeps the rows’ place while they load', () => {
        const host = render({ items: [], skeleton: true });

        expect(
            host.querySelectorAll('.hist-list--skeleton .hist-row')
        ).toHaveLength(6);
        expect(host.querySelector('.hist-empty')).toBeNull();
    });
});

describe('historyEmptyView', () => {
    it('never counts what was watched', () => {
        const views = (['all', 'movie', 'series', 'live'] as const).flatMap(
            (filter) =>
                [0, 3].flatMap((elsewhere) =>
                    ['', 'x'].map((query) =>
                        historyEmptyView({
                            shown: 0,
                            filter,
                            query,
                            elsewhere,
                            hasSection: true,
                        })
                    )
                )
        );

        for (const view of views) {
            expect([
                null,
                'WORKSPACE.HISTORY.EMPTY_SENTENCE',
                'WORKSPACE.HISTORY.NOWHERE',
            ]).toContain(view?.sentenceKey);
        }
    });

    it('says nothing while a row is shown', () => {
        expect(
            historyEmptyView({
                shown: 1,
                filter: 'all',
                query: '',
                elsewhere: 0,
                hasSection: false,
            })
        ).toBeNull();
    });
});
