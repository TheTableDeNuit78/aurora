import { Location, NgComponentOutlet } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import {
    TranslateModule,
    TranslatePipe,
    TranslateService,
} from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { SearchLayoutComponent } from '@iptvnator/portal/shared/ui';
import {
    ACCOUNT_SEARCH_INITIAL,
    PORTAL_PLAYBACK_POSITIONS,
    RecentSearchesService,
} from '@iptvnator/portal/shared/util';
import {
    StalkerPortalRepairService,
    StalkerSessionService,
    StalkerStore,
} from '@iptvnator/portal/stalker/data-access';
import { DataService, PlaylistsService } from '@iptvnator/services';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { StalkerSearchComponent } from './stalker-search.component';

// 3R-ECRANS-IPTVNATOR-M3U-STALKER-F5 (Hugo, 19 Dec 2026 at 01:12: « Poir tout
// les écrans que IPTVnator a soit fait les supprimer, ou e les refaire ect »):
// a Stalker portal's search, drawn as the account's. Its real template, in the
// real search frame.

@Component({ selector: 'app-content-card', template: '{{ title() }}' })
class CardStubComponent {
    readonly allowPostersOnly = input(true);
    readonly title = input('');
    readonly posterUrl = input<string>();
    readonly type = input<string>();
    readonly showPlaceholder = input(false);
    readonly cardClick = output<void>();
}

@Component({
    selector: 'app-before-typing-stub',
    template: 'in the bar: {{ typesInBar() }}',
})
class BeforeTypingStubComponent {
    readonly typesInBar = input(false);
}

describe('StalkerSearchComponent on screen', () => {
    const queryParamMap = new BehaviorSubject(convertToParamMap({}));
    const recent = { settle: jest.fn(), flush: jest.fn() };
    const sendIpcEvent = jest.fn();
    let fixture: ComponentFixture<StalkerSearchComponent>;

    function titles(prefix: string, count: number) {
        return Array.from({ length: count }, (_, index) => ({
            id: `${prefix}-${index + 1}`,
            name: `${prefix} ${index + 1}`,
        }));
    }

    /** The portal's answer, page by page, with the total it claims. */
    function portalAnswers(pages: unknown[][], total: number): void {
        sendIpcEvent.mockImplementation(async (_event, { params }) => ({
            js: { data: pages[Number(params.p) - 1] ?? [], total_items: total },
        }));
    }

    function render(
        q: string,
        start: (() => Promise<unknown>) | null = null
    ): HTMLElement {
        queryParamMap.next(convertToParamMap(q ? { q } : {}));
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), MatIconTestingModule],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap,
                        snapshot: {
                            data: {},
                            queryParamMap: queryParamMap.value,
                            routeConfig: { path: 'search' },
                        },
                    },
                },
                { provide: Location, useValue: { back: jest.fn() } },
                {
                    provide: Router,
                    useValue: { lastSuccessfulNavigation: signal(null) },
                },
                { provide: DataService, useValue: { sendIpcEvent } },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: signal({
                            _id: 'portal-1',
                            title: 'Portal',
                            portalUrl: 'http://demo.example/server/load.php',
                            macAddress: '00:1A:79:00:00:01',
                            isFullStalkerPortal: false,
                        }),
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: () => of([]) },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        selectedItem: signal(null),
                        currentPlaylist: signal(null),
                    },
                },
                {
                    provide: StalkerSessionService,
                    useValue: { ensureToken: async () => ({ token: '' }) },
                },
                {
                    provide: StalkerPortalRepairService,
                    useValue: {
                        applyOverride: (playlist: unknown) => playlist,
                        shouldAttemptRepair: () => false,
                    },
                },
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: {} },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: ACCOUNT_SEARCH_INITIAL, useValue: start },
                { provide: RecentSearchesService, useValue: recent },
            ],
        });
        TestBed.overrideComponent(StalkerSearchComponent, {
            set: {
                imports: [
                    CardStubComponent,
                    NgComponentOutlet,
                    RadioGroupDirective,
                    RadioOptionDirective,
                    SearchLayoutComponent,
                    TranslatePipe,
                ],
            },
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: {
                SEARCH_VIEW: {
                    RESULTS_FOUND: '{{count}} résultats trouvés',
                    NO_RESULTS_FOR: 'Aucun résultat pour {{term}}',
                },
            },
        });
        translate.use('fr');
        fixture = TestBed.createComponent(StalkerSearchComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    async function settled(): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
    }

    function kinds(host: HTMLElement): HTMLButtonElement[] {
        return Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="stalker-search-kinds"] [role="radio"]'
            )
        );
    }

    const chosen = (host: HTMLElement) =>
        kinds(host).map((kind) => kind.getAttribute('aria-checked'));
    const count = (host: HTMLElement) =>
        host.querySelector('.results-count')?.textContent?.trim();

    beforeEach(() => {
        recent.settle.mockClear();
        recent.flush.mockClear();
        sendIpcEvent.mockReset();
        portalAnswers([], 0);
    });

    it('shows « Avant même de taper » while nothing is typed, its clicks typed in the bar', async () => {
        const host = render('', () =>
            Promise.resolve(BeforeTypingStubComponent)
        );
        // The frame waits for it: no generic message flashes meanwhile.
        expect(host.querySelector('app-empty-state')).toBeNull();
        await settled();

        expect(host.querySelector('app-before-typing-stub')?.textContent).toBe(
            'in the bar: true'
        );
        expect(host.querySelector('app-empty-state')).toBeNull();
        expect(sendIpcEvent).not.toHaveBeenCalled();
    });

    it('keeps its generic message when that page cannot load', async () => {
        const host = render('', () => Promise.reject(new Error('chunk')));
        await settled();

        expect(host.querySelector('app-before-typing-stub')).toBeNull();
        expect(host.querySelector('app-empty-state')).not.toBeNull();
    });

    it('keeps what was searched as a last search', () => {
        render('dune', () => Promise.resolve(BeforeTypingStubComponent));
        TestBed.flushEffects();
        expect(recent.settle.mock.calls).toEqual([['dune']]);

        fixture.destroy();
        expect(recent.flush).toHaveBeenCalledTimes(1);
    });

    it('offers Films or Séries as one choice, by click and by arrow', async () => {
        portalAnswers([titles('dune', 2)], 2);
        const host = render('dune');
        await settled();
        expect(host.querySelector('mat-checkbox')).toBeNull();
        expect(
            host
                .querySelector('[role="radiogroup"]')
                ?.getAttribute('aria-label')
        ).toBe('PORTALS.SEARCH_VIEW.KINDS_LABEL');
        expect(chosen(host)).toEqual(['true', 'false']);
        expect(kinds(host).map((kind) => kind.tabIndex)).toEqual([0, -1]);

        kinds(host)[1].click();
        await settled();
        expect(chosen(host)).toEqual(['false', 'true']);
        expect(sendIpcEvent.mock.lastCall?.[1].params).toMatchObject({
            type: 'series',
            search: 'dune',
        });

        kinds(host)[1].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
        );
        await settled();
        expect(chosen(host)).toEqual(['true', 'false']);
        expect(document.activeElement).toBe(kinds(host)[0]);
        expect(sendIpcEvent.mock.lastCall?.[1].params).toMatchObject({
            type: 'vod',
        });
    });

    it('says how many titles the portal found, then how many there really are', async () => {
        portalAnswers([titles('a', 14)], 240);
        const host = render('dune');
        await settled();
        const { paging } = fixture.componentInstance;
        expect(host.querySelectorAll('app-content-card').length).toBe(14);
        expect(count(host)).toBe('240 résultats trouvés');

        // The portal repeats itself: the list ends short of what it claimed.
        paging.applySearchPageSuccess(2, titles('a', 14), 240);
        fixture.detectChanges();
        expect(count(host)).toBe('14 résultats trouvés');

        // No total from the portal: what is loaded.
        paging.applySearchPageSuccess(1, titles('b', 3), undefined);
        fixture.detectChanges();
        expect(count(host)).toBe('3 résultats trouvés');
    });

    it('says « nothing found » when the portal claims titles but sends none', async () => {
        portalAnswers([[]], 12);
        const host = render('dune');
        await settled();

        expect(count(host)).toBeUndefined();
        expect(host.querySelector('app-empty-state')).not.toBeNull();
    });

    it('still knows the total back from a title found through another', async () => {
        portalAnswers([titles('a', 14)], 240);
        render('dune');
        await settled();
        const { paging } = fixture.componentInstance;
        paging.saveForSimilarReturn(7);
        paging.resetSearchAccumulator();
        expect(paging.searchResultsFound()).toBe(0);
        paging.applySearchPageSuccess(1, titles('b', 3), undefined);

        paging.restoreAfterSimilarReturn(7);
        expect(paging.searchResults()).toHaveLength(14);
        expect(paging.searchResultsFound()).toBe(240);
    });
});
