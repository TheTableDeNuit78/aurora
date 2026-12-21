import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { UnifiedRecentDataService } from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_SHEET_PREFETCH,
    type PortalSheetTarget,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { HeardFrenchTitles, SettingsStore } from '@iptvnator/services';
import { UnifiedFavoritesSuggestionsComponent } from './unified-favorites-suggestions.component';

// C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a thumbnail of « Tu regardes souvent ça » asks its sheet ahead, as
// the history's cards do — before, it asked nothing.
describe('UnifiedFavoritesSuggestionsComponent — sheets asked ahead (C145 d2)', () => {
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    const row = (
        index: number,
        extra: Partial<UnifiedCollectionItem> = {}
    ): UnifiedCollectionItem => ({
        uid: `xtream::playlist-1::${index}`,
        name: `Film ${index}`,
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'playlist-1',
        playlistName: 'Playlist One',
        xtreamId: index,
        categoryId: 5,
        posterUrl: null,
        ...extra,
    });

    const render = async (rows: UnifiedCollectionItem[]) => {
        const asked: [PortalSheetTarget, boolean][] = [];
        await TestBed.configureTestingModule({
            imports: [
                UnifiedFavoritesSuggestionsComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems: jest.fn(async () => rows) },
                },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: signal(false) },
                },
                { provide: HeardFrenchTitles, useValue: { has: () => false } },
                {
                    provide: PORTAL_SHEET_PREFETCH,
                    useValue: {
                        prefetch: (
                            target: PortalSheetTarget,
                            urgent: boolean
                        ) => asked.push([target, urgent]),
                    },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(
            UnifiedFavoritesSuggestionsComponent
        );
        fixture.componentRef.setInput('scope', 'all');
        fixture.detectChanges();
        for (let turn = 0; turn < 4; turn++) {
            await fixture.whenStable();
            await Promise.resolve();
            fixture.detectChanges();
        }
        const thumbnails = [
            ...(fixture.nativeElement as HTMLElement).querySelectorAll(
                '.fav-suggestions__item'
            ),
        ] as HTMLElement[];
        return { asked, thumbnails };
    };

    const press = (element: HTMLElement) => {
        const event = new Event('pointerdown');
        Object.defineProperty(event, 'button', { value: 0 });
        Object.defineProperty(event, 'isPrimary', { value: true });
        element.dispatchEvent(event);
    };

    it("asks a film's or series' sheet with its own playlist after 0.15 s of hover, at once when pressed; a channel asks nothing", async () => {
        const { asked, thumbnails } = await render([
            row(1),
            row(2, { contentType: 'series', playlistId: 'playlist-2' }),
            row(3, { contentType: 'live' }),
        ]);
        expect(thumbnails).toHaveLength(3);
        jest.useFakeTimers();

        thumbnails[0].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(150);
        press(thumbnails[1]);
        press(thumbnails[2]);

        expect(asked).toEqual([
            [
                { kind: 'vod', id: 1, categoryId: 5, playlistId: 'playlist-1' },
                false,
            ],
            [
                {
                    kind: 'series',
                    id: 2,
                    categoryId: 5,
                    playlistId: 'playlist-2',
                },
                true,
            ],
        ]);
    });
});
