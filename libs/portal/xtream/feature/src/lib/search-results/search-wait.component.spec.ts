import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    WAITED_SEARCHES_STORAGE_KEY,
    WaitedSearchesService,
} from '@iptvnator/portal/shared/data-access';
import { LazySnackBar, RuntimeCapabilitiesService } from '@iptvnator/services';
import { SearchWaitComponent } from './search-wait.component';

/** 4-15 (idea 15): « Me prévenir quand il arrive » under « Aucun résultat ». */
describe('SearchWaitComponent', () => {
    let fixture: ComponentFixture<SearchWaitComponent>;
    let snackBar: { open: jest.Mock };
    let waited: WaitedSearchesService;

    const FR = {
        PORTALS: {
            SEARCH_VIEW: {
                WAIT: {
                    ASK: 'Me prévenir quand il arrive',
                    HINT: 'Aurora refait cette recherche à chaque mise à jour du catalogue.',
                    WAITING:
                        'Tu seras prévenu dès que « {{term}} » arrive chez ton fournisseur.',
                    STOP: 'Ne plus attendre',
                    ASKED: 'Tu seras prévenu : « {{term}} », dès qu’il arrive',
                },
            },
        },
    };

    function setUp(onPc = true, inputs: Record<string, unknown> = {}): void {
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        TestBed.configureTestingModule({
            imports: [SearchWaitComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: onPc },
                },
                { provide: LazySnackBar, useValue: snackBar },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        waited = TestBed.inject(WaitedSearchesService);
        fixture = TestBed.createComponent(SearchWaitComponent);
        const all = {
            term: 'dune',
            playlistId: 'acc-1',
            filters: { live: false, movie: true, series: true },
            excludeHidden: true,
            results: 0,
            busy: false,
            minLength: 3,
            ...inputs,
        };
        for (const [name, value] of Object.entries(all))
            fixture.componentRef.setInput(name, value);
        fixture.detectChanges();
    }

    const el = (id: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${id}"]`);

    beforeEach(() => localStorage.removeItem(WAITED_SEARCHES_STORAGE_KEY));
    afterEach(() => {
        localStorage.removeItem(WAITED_SEARCHES_STORAGE_KEY);
        TestBed.resetTestingModule();
    });

    it('no result: the button and the line saying the search is run again', () => {
        setUp();
        expect(el('search-wait-ask')?.textContent?.trim()).toBe(
            'Me prévenir quand il arrive'
        );
        expect(el('search-wait')?.textContent).toContain(
            'Aurora refait cette recherche à chaque mise à jour du catalogue.'
        );
        expect(el('search-wait-ask')?.querySelector('mat-icon')).not.toBeNull();
    });

    it('its click keeps the search with its account and the filters on screen, says so, and turns into « Ne plus attendre »', () => {
        setUp();
        el('search-wait-ask')?.click();
        fixture.detectChanges();

        expect(waited.searches()).toEqual([
            expect.objectContaining({
                term: 'dune',
                playlistId: 'acc-1',
                types: ['movie', 'series'],
                excludeHidden: true,
            }),
        ]);
        expect(snackBar.open).toHaveBeenCalledWith(
            'Tu seras prévenu : « dune », dès qu’il arrive',
            undefined,
            { duration: 4000 }
        );
        expect(el('search-wait-waiting')?.textContent?.trim()).toBe(
            'Tu seras prévenu dès que « dune » arrive chez ton fournisseur.'
        );
        expect(el('search-wait-ask')).toBeNull();

        el('search-wait-stop')?.click();
        fixture.detectChanges();
        expect(waited.searches()).toEqual([]);
        expect(el('search-wait-ask')).not.toBeNull();
    });

    it('already waited, whatever its accents or case: « Ne plus attendre » at once', () => {
        localStorage.setItem(
            WAITED_SEARCHES_STORAGE_KEY,
            JSON.stringify([
                {
                    term: 'Dûne',
                    playlistId: 'acc-1',
                    types: ['movie'],
                    excludeHidden: false,
                    since: 1,
                },
            ])
        );
        setUp();
        expect(el('search-wait-stop')).not.toBeNull();
    });

    it('shown only with « Aucun résultat »: never with results, a search in flight or failed, a short term, no account, or in a browser', () => {
        for (const inputs of [
            { results: 2 },
            { busy: true },
            { term: 'du' },
            { term: '   ' },
            { playlistId: null },
        ]) {
            setUp(true, inputs);
            expect(el('search-wait')).toBeNull();
            TestBed.resetTestingModule();
        }
        setUp(false);
        expect(el('search-wait')).toBeNull();
    });

    it('in the phone app too, which updates its lists itself (4.47)', () => {
        const phone = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        phone.AuroraPhone = { tell };
        try {
            setUp(false);
            expect(el('search-wait-ask')).not.toBeNull();
            // Android's leave to say it at night, once he wants it (6.2).
            expect(tell).not.toHaveBeenCalled();
            el('search-wait-ask')?.click();
            expect(tell.mock.calls).toEqual([['askNotices']]);
            expect(waited.searches()).toHaveLength(1);
        } finally {
            delete phone.AuroraPhone;
        }
    });

    it('a waited title that arrived, found by his own search, is seen: no toast for it at the next launch', () => {
        localStorage.setItem(
            WAITED_SEARCHES_STORAGE_KEY,
            JSON.stringify([
                {
                    term: 'dune',
                    playlistId: 'acc-1',
                    types: ['movie'],
                    excludeHidden: false,
                    since: 1,
                    arrived: { at: 2, title: 'Dune', count: 1 },
                    seen: false,
                },
            ])
        );
        setUp(true, { results: 0 });
        expect(waited.find('acc-1', 'dune')?.seen).toBe(false);

        fixture.componentRef.setInput('results', 1);
        fixture.detectChanges();
        expect(waited.find('acc-1', 'dune')?.seen).toBe(true);
        expect(el('search-wait')).toBeNull();
    });
});
