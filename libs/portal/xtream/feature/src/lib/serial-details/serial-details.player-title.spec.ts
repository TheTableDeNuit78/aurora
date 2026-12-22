import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { SerialDetailsComponent } from './serial-details.component';
import {
    configureSerialDetailsTestBed,
    createSerialDetailsStubs,
    resetSerialDetailsStubs,
} from './serial-details.harness';
import { StubPortalInlinePlayerComponent } from './serial-details.test-stubs';

/**
 * 3R-LECTEUR-TITRE-SERIE (5 Dec 2026): seen in the exe on 5 Dec at 01:22 —
 * the sheet said one name, its player the provider's. The player says the
 * sheet's name (the `h1`: TMDB's title, without « FR - »), and gets the
 * provider's own, the one its episodes repeat, to take it off them.
 */
describe('SerialDetailsComponent — the player says the sheet’s name', () => {
    let fixture: ComponentFixture<SerialDetailsComponent>;
    const stubs = createSerialDetailsStubs();

    beforeEach(async () => {
        window.history.replaceState({}, '', window.location.href);
        resetSerialDetailsStubs(stubs);
        await configureSerialDetailsTestBed(stubs);
        fixture = TestBed.createComponent(SerialDetailsComponent);
    });

    afterEach(() => {
        window.history.replaceState({}, '', window.location.href);
        fixture?.destroy();
    });

    /** The harness' series, under the names given. */
    function nameSeries(info: Record<string, unknown>): void {
        const base = stubs.selectedItem() as { info: Record<string, unknown> };
        stubs.selectedItem.set({ ...base, info: { ...base.info, ...info } });
    }

    function play(): void {
        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'http://xtream.example/series/user/pass/1003.mkv',
            title: 'FR - Money Heist - S01E03 - Le braquage',
            contentInfo: {
                playlistId: 'xtream-1',
                contentXtreamId: 1001,
                contentType: 'episode',
                seriesXtreamId: 103,
                seasonNumber: 1,
                episodeNumber: 1,
            },
        });
        fixture.detectChanges();
    }

    function player(): StubPortalInlinePlayerComponent {
        return fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
    }

    function heading(): string | null | undefined {
        return fixture.nativeElement.querySelector('h1')?.textContent;
    }

    it("gives its player the h1's name and the provider's own", async () => {
        nameSeries({
            name: 'FR - Money Heist',
            tmdb_title: 'La casa de papel',
        });
        fixture.detectChanges();
        await fixture.whenStable();
        play();

        expect(
            fixture.nativeElement.querySelector('h1')?.textContent
        ).toContain('La casa de papel');
        expect(player().seriesTitle()).toBe('La casa de papel');
        expect(player().seriesProviderName()).toBe('FR - Money Heist');
    });

    it('follows the h1 while TMDB’s title is on its way, then once it came', async () => {
        nameSeries({ name: 'FR - Money Heist' });
        fixture.detectChanges();
        await fixture.whenStable();
        play();

        expect(heading()).toContain('Money Heist');
        expect(heading()).not.toContain('FR -');
        expect(player().seriesTitle()).toBe('Money Heist');
        expect(player().seriesProviderName()).toBe('FR - Money Heist');

        nameSeries({ tmdb_title: 'La casa de papel' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(heading()).toContain('La casa de papel');
        expect(player().seriesTitle()).toBe('La casa de papel');
        expect(player().seriesProviderName()).toBe('FR - Money Heist');
    });

    it("changes nothing when the sheet's name is the provider's", async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        play();

        expect(heading()).toContain('Series One');
        expect(player().seriesTitle()).toBe('Series One');
        expect(player().seriesProviderName()).toBe('Series One');
    });
});
