import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
 * part fait le faire »): under the buttons, the old sheet's small line —
 * « 1 piste de sous-titres sera téléchargée avec le film » — said only where
 * it is true: on the PC, for a film it can download and has not yet.
 */
describe('VodDetailsRouteComponent — the subtitles that come with a download', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();

    beforeEach(async () => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        await configureVodDetailsRouteTestBed(stubs);
        stubs.currentPlaylist.set({ id: 'playlist-1' });
    });

    afterEach(() => {
        restoreLogging?.();
    });

    /**
     * A film with only its name is the list's fallback sheet; one with a plot
     * is the full sheet. Both offer « Télécharger », so both say the line.
     */
    function film(
        subtitles: unknown[],
        info: Record<string, unknown> = { name: 'Movie' }
    ): XtreamVodDetails {
        return {
            info,
            movie_data: {
                stream_id: 650020,
                name: 'Movie',
                container_extension: 'mkv',
                subtitles,
            },
        } as unknown as XtreamVodDetails;
    }

    async function note(): Promise<string | null> {
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
        for (let i = 0; i < 2; i++) {
            fixture.detectChanges();
            await fixture.whenStable();
        }
        const line = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="vod-subtitles-download-note"]'
        );
        return line ? (line.textContent ?? '').trim() : null;
    }

    const FR = { language: 'fr', url: 'https://cdn.example/fr.srt' };
    const EN = { language: 'en', url: 'https://cdn.example/en.srt' };

    function shown(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    it('says it in the full sheet, under its credits', async () => {
        stubs.downloadsAvailable.set(true);
        stubs.selectedItem.set(
            film([FR, EN], { name: 'Movie', plot: 'A film.' })
        );
        expect(await note()).toBe('DOWNLOADS.SUBTITLES_WITH_FILM');
        expect(
            shown().querySelector('[data-testid="xtream-vod-fallback"]')
        ).toBeNull();
    });

    it('says how many will come, one or several, on the PC — the list’s fallback sheet too', async () => {
        stubs.downloadsAvailable.set(true);
        stubs.selectedItem.set(film([FR, EN, FR]));
        expect(await note()).toBe('DOWNLOADS.SUBTITLES_WITH_FILM');
        expect(
            shown().querySelector('[data-testid="xtream-vod-fallback"]')
        ).not.toBeNull();
        expect(
            shown().querySelector('[data-testid="vod-download-start"]')
        ).not.toBeNull();

        stubs.selectedItem.set(film([FR]));
        fixture.detectChanges();
        expect(
            (fixture.nativeElement as HTMLElement)
                .querySelector('[data-test-id="vod-subtitles-download-note"]')
                ?.textContent?.trim()
        ).toBe('DOWNLOADS.SUBTITLES_WITH_FILM_ONE');
    });

    it('says nothing off the PC, without a subtitle to send, or once the film is on the disk', async () => {
        stubs.downloadsAvailable.set(false);
        stubs.selectedItem.set(film([FR]));
        expect(await note()).toBeNull();

        stubs.downloadsAvailable.set(true);
        stubs.selectedItem.set(film([{ language: 'fr' }]));
        expect(await note()).toBeNull();

        stubs.selectedItem.set(film([FR]));
        stubs.isDownloaded.mockReturnValue(true);
        expect(await note()).toBeNull();
    });
});
