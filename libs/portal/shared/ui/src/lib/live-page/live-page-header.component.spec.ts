import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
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
        [guideCount]="guide()"
        [favorites]="favorites()"
    />`,
})
class HostComponent {
    readonly channels = signal<readonly LivePageHeaderChannel[]>([]);
    readonly guide = signal<number | null | undefined>(undefined);
    readonly favorites = signal(0);
}

describe('LivePageHeaderComponent', () => {
    let fixture: ComponentFixture<HostComponent>;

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
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), HostComponent],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHELL: { BAR: { LIVE: 'Direct' } },
                LIVE_HEADER: {
                    CHANNELS: '{{total}} chaînes · {{guide}} avec programme',
                    TOTAL: '{{total}} chaînes',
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
    });

    // The count is the page's to give (an Xtream account's:
    // `xtream-guide-favorites.spec.ts`).
    it('adds the favourite channels in blue, and follows them and the list', async () => {
        fixture.componentInstance.favorites.set(1200);
        await settle();

        const count = new Intl.NumberFormat('fr').format(1200);
        expect(text('live-page-counts')?.trim()).toBe(
            `3 chaînes · 2 avec programme · ${count} dans tes favoris`
        );
        expect(text('live-page-favorites')).toBe(`· ${count} dans tes favoris`);

        fixture.componentInstance.favorites.set(0);
        fixture.componentInstance.channels.set([{ epg_channel_id: 'a' }]);
        await settle();
        expect(text('live-page-counts')?.trim()).toBe(
            '1 chaînes · 1 avec programme'
        );
        expect(text('live-page-favorites')).toBeNull();
    });

    // A Stalker portal names no guide channel: « 0 avec programme » would be
    // false beside tiles showing their programme.
    it('says nothing of the guide where the account cannot tell', async () => {
        fixture.componentInstance.channels.set([{}, {}]);
        fixture.componentInstance.guide.set(null);
        await settle();
        expect(text('live-page-counts')?.trim()).toBe('2 chaînes');

        fixture.componentInstance.guide.set(1);
        await settle();
        expect(text('live-page-counts')?.trim()).toBe(
            '2 chaînes · 1 avec programme'
        );
    });
});
