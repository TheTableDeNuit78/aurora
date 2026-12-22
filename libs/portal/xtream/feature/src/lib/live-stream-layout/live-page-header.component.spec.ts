import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { FavoritesService } from '@iptvnator/portal/xtream/data-access';
import {
    countChannelsWithGuide,
    formatLiveCount,
    LivePageHeaderComponent,
    type LivePageHeaderChannel,
} from './live-page-header.component';

/**
 * T12 D2: the old Aurora's Direct header (`notes/ecrans-ancien/direct.md`
 * § 1) — « Direct », « 20 979 chaînes · 5 265 avec programme », and « · 12
 * dans tes favoris » in blue while there are any.
 */
describe('countChannelsWithGuide', () => {
    it('counts the channels naming a guide channel, as the old « avec programme »', () => {
        expect(
            countChannelsWithGuide([
                { epg_channel_id: 'tf1.fr' },
                { epg_channel_id: '' },
                { epg_channel_id: '   ' },
                { epg_channel_id: null },
                {},
                { epg_channel_id: 'france2.fr' },
            ])
        ).toBe(2);
    });
});

describe('formatLiveCount', () => {
    it('groups thousands as the language does', () => {
        expect(formatLiveCount(20979, 'fr')).toBe(
            new Intl.NumberFormat('fr').format(20979)
        );
        expect(formatLiveCount(20979, 'fr')).not.toBe('20979');
        expect(formatLiveCount(20979, 'en')).toBe('20,979');
    });

    it('writes the plain number for a code Intl refuses', () => {
        expect(formatLiveCount(20979, 'not a locale!')).toBe('20979');
    });
});

@Component({
    imports: [LivePageHeaderComponent],
    template: `<app-live-page-header
        [channels]="channels()"
        [playlistId]="playlistId()"
    />`,
})
class HostComponent {
    readonly channels = signal<readonly LivePageHeaderChannel[]>([]);
    readonly playlistId = signal<string | undefined>('account-1');
}

describe('LivePageHeaderComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let favorites: unknown[];
    const getFavorites = jest.fn(() => of(favorites));

    const text = (selector: string): string | null =>
        (
            fixture.nativeElement.querySelector(
                `[data-test-id="${selector}"]`
            ) as HTMLElement | null
        )?.textContent ?? null;

    const settle = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    };

    beforeEach(async () => {
        favorites = [];
        getFavorites.mockClear();
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), HostComponent],
            providers: [
                { provide: FavoritesService, useValue: { getFavorites } },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHELL: { BAR: { LIVE: 'Direct' } },
                LIVE_HEADER: {
                    CHANNELS: '{{total}} chaînes · {{guide}} avec programme',
                    FAVORITES: '· {{count}} dans tes favoris',
                },
            },
        });
        translate.use('fr');
        fixture = TestBed.createComponent(HostComponent);
        fixture.componentInstance.channels.set([
            { epg_channel_id: 'tf1.fr' },
            { epg_channel_id: '' },
            { epg_channel_id: 'france2.fr' },
        ]);
    });

    it('titles the page « Direct » and counts its channels and those with a guide', async () => {
        await settle();

        expect(text('live-page-title')?.trim()).toBe('Direct');
        expect(text('live-page-counts')?.trim()).toBe(
            '3 chaînes · 2 avec programme'
        );
        // No favourite: the blue part is not there at all.
        expect(text('live-page-favorites')).toBeNull();
        expect(getFavorites).toHaveBeenCalledWith('account-1', false);
    });

    it('adds the favourite channels in blue, live and still in the catalogue only', async () => {
        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
            { type: 'live', content_id: 2, xtream_id: 12, category_id: 1 },
            // The same stream twice (two copies) counts once.
            { type: 'live', content_id: 3, xtream_id: 12, category_id: 2 },
            { type: 'movie', content_id: 4, xtream_id: 13, category_id: 1 },
            {
                type: 'live',
                content_id: 5,
                xtream_id: 14,
                category_id: 1,
                catalog_status: 'missing',
            },
        ];
        await settle();

        expect(text('live-page-counts')?.trim()).toBe(
            '3 chaînes · 2 avec programme · 2 dans tes favoris'
        );
        expect(text('live-page-favorites')).toBe('· 2 dans tes favoris');
    });

    it('reads the favourites again when one changes, and follows the list', async () => {
        await settle();
        expect(text('live-page-favorites')).toBeNull();

        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
        ];
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await settle();
        expect(text('live-page-favorites')).toBe('· 1 dans tes favoris');

        fixture.componentInstance.channels.set([{ epg_channel_id: 'a' }]);
        await settle();
        expect(text('live-page-counts')?.trim()).toBe(
            '1 chaînes · 1 avec programme · 1 dans tes favoris'
        );
    });

    it('counts no favourite without an account', async () => {
        fixture.componentInstance.playlistId.set(undefined);
        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
        ];
        await settle();

        expect(getFavorites).not.toHaveBeenCalled();
        expect(text('live-page-favorites')).toBeNull();
    });
});
