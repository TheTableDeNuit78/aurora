import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EMPTY, of } from 'rxjs';
import {
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { setCardTitleTranslator } from '@iptvnator/shared/interfaces';
import { UnifiedGridTabComponent } from './unified-grid-tab.component';

const ITEMS: UnifiedCollectionItem[] = [
    {
        uid: 'x:1:movie:1',
        name: 'Blade Runner',
        contentType: 'movie',
        posterUrl: 'blade-runner.jpg',
    } as UnifiedCollectionItem,
    {
        uid: 'x:1:movie:2',
        name: 'Alien',
        contentType: 'movie',
        posterUrl: 'alien.jpg',
    } as UnifiedCollectionItem,
];

describe('UnifiedGridTabComponent posters-only wall', () => {
    let fixture: ComponentFixture<UnifiedGridTabComponent>;
    const prefetch = jest.fn();

    beforeEach(async () => {
        prefetch.mockClear();
        await TestBed.configureTestingModule({
            imports: [UnifiedGridTabComponent],
            providers: [
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles: signal(false) },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: of(),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(UnifiedGridTabComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(UnifiedGridTabComponent);
        fixture.componentRef.setInput('items', ITEMS);
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): pressing a saved Xtream title asks for its sheet at once.
    it('asks ahead for the sheet of the saved title pressed', () => {
        fixture.componentRef.setInput('items', [
            {
                ...ITEMS[0],
                sourceType: 'xtream',
                playlistId: 'playlist-1',
                xtreamId: 7,
                categoryId: 3,
            } as UnifiedCollectionItem,
        ]);
        fixture.detectChanges();

        const press = new Event('pointerdown');
        Object.defineProperty(press, 'button', { value: 0 });
        Object.defineProperty(press, 'isPrimary', { value: true });
        (
            fixture.debugElement.query(By.css('.content-card__activation'))
                .nativeElement as HTMLElement
        ).dispatchEvent(press);

        expect(prefetch.mock.calls).toEqual([
            [
                { kind: 'vod', id: 7, categoryId: 3, playlistId: 'playlist-1' },
                true,
            ],
        ]);
    });

    it('retains the title and removal action while blocking an unavailable favorite', () => {
        const item = {
            ...ITEMS[0],
            catalogStatus: 'missing',
        } as UnifiedCollectionItem;
        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        const selected = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.itemSelected.subscribe(selected);
        fixture.componentInstance.removeItem.subscribe(removed);

        fixture.componentInstance.onCardClick(item);
        fixture.componentInstance.onRemove(item);

        expect(selected).not.toHaveBeenCalled();
        expect(removed).toHaveBeenCalledWith(item);
        expect(fixture.nativeElement.textContent).toContain(
            'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
        );
        expect(fixture.debugElement.query(By.css('.card-info'))).not.toBeNull();
    });

    const cardInfos = () => fixture.debugElement.queryAll(By.css('.card-info'));
    const overlays = () =>
        fixture.debugElement.queryAll(By.css('.cover-title-overlay'));

    it('hides titles behind the overlay, and keeps them visible while a search term filters the collection', () => {
        fixture.detectChanges();
        expect(cardInfos()).toHaveLength(0);
        expect(overlays()).toHaveLength(2);
        // The name the page finds its scroll box by, to keep the place.
        expect(
            fixture.debugElement.query(By.css('[data-collection-list]'))
                .nativeElement.className
        ).toBe('grid-container');

        fixture.componentRef.setInput('searchTerm', 'blade');
        fixture.detectChanges();

        expect(cardInfos()).toHaveLength(1);
        expect(cardInfos()[0].nativeElement.textContent).toContain(
            'Blade Runner'
        );
        expect(overlays()).toHaveLength(0);

        // By the name its card shows too (3R-LISTE-CHERCHE-TITRE-MONTRE-F1).
        setCardTitleTranslator((name) =>
            name === 'Alien' ? 'Le Huitième Passager' : null
        );
        try {
            fixture.componentRef.setInput('searchTerm', 'huitieme');
            fixture.detectChanges();
            expect(cardInfos()).toHaveLength(1);
            expect(cardInfos()[0].nativeElement.textContent).toContain(
                'Le Huitième Passager'
            );
        } finally {
            setCardTitleTranslator(null);
        }

        fixture.componentRef.setInput('searchTerm', '  ');
        fixture.detectChanges();

        expect(cardInfos()).toHaveLength(0);
        expect(overlays()).toHaveLength(2);
    });
});
