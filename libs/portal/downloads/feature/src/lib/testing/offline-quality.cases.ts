import type { WritableSignal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import {
    CrossPortalSimilarService,
    type DownloadItem,
} from '@iptvnator/services';
import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import type { DownloadOfflineDetailComponent } from '../offline-detail/download-offline-detail.component';
import type { PcLibraryBetter } from '../pc-library/pc-library-better-quality';
import { PcLibraryBetterQualityService } from '../pc-library/pc-library-better-quality.service';
import { deferred, download } from './download-item.fixture';

const offer = jest.fn();

/** His provider's better copy, on the sheet: the search has its own suite. */
export const OFFLINE_QUALITY_PROVIDERS = [
    { provide: PcLibraryBetterQualityService, useValue: { offer } },
    {
        provide: CrossPortalSimilarService,
        useValue: {
            buildLink: ({ match }: PcLibraryBetter) => [
                '/account',
                `film-${match.xtreamId}`,
            ],
        },
    },
];

/** What these cases read from the suite's fixture, fresh per case. */
export interface OfflineQualityState {
    readonly button: (testId: string) => HTMLButtonElement;
    readonly downloads: { readonly downloads: WritableSignal<DownloadItem[]> };
    readonly fixture: ComponentFixture<DownloadOfflineDetailComponent>;
    readonly metadata: { readonly resolve: jest.Mock };
    readonly render: (items: DownloadItem[]) => Promise<void>;
    readonly router: { readonly navigate: jest.Mock; readonly url: string };
}

/**
 * The quality of a film Aurora downloaded, and a better one (Hugo, 25 Dec
 * 2026 at 20:04). Registered by the sheet's suite, on its fixture, as the
 * cases of its player are: the suite is at the file-length budget.
 */
export function registerOfflineQualityCases(
    state: () => OfflineQualityState
): void {
    describe("a film's quality, and a better one", () => {
        const bridge = window.electron;
        const videoSize = jest.fn();
        const page = (title: string, tmdbId?: number) =>
            ({
                language: 'fr',
                mediaKind: 'movie',
                title,
                tmdbId,
                version: 1,
            }) as DownloadMetadataSnapshot;
        const quality = () =>
            (state().fixture.nativeElement as HTMLElement)
                .querySelector('[data-test-id="offline-quality"]')
                ?.textContent?.trim();
        /** The list comes again, as another download goes on. */
        const goOn = async (...items: DownloadItem[]) => {
            state().downloads.downloads.set([
                ...items.map((item) => ({ ...item })),
                download(18, { bytesDownloaded: 5, status: 'downloading' }),
            ]);
            await state().fixture.whenStable();
        };

        beforeEach(() => {
            offer.mockReset().mockResolvedValue(null);
            videoSize.mockReset().mockResolvedValue(null);
            window.electron = {
                ...bridge,
                downloadsVideoSize: videoSize,
            } as typeof window.electron;
        });

        afterEach(() => {
            window.electron = bridge;
        });

        it('says it, read in its file, then offers his provider’s better copy last', async () => {
            const answer = deferred<DownloadMetadataSnapshot>();
            state().metadata.resolve.mockReturnValueOnce(answer.promise);
            videoSize.mockResolvedValue({ height: 576, width: 720 });
            offer.mockResolvedValue({
                match: { xtreamId: 8 },
                quality: '4K',
                stated: false,
            });
            const title = 'FR - Dune (2021)';
            const movie = download(17, {
                metadataSnapshot: page(title),
                title,
            });
            await state().render([movie]);
            expect(quality()).toBe('576p');
            // Its account's name is often wrong: the search waits for its page.
            expect(offer).not.toHaveBeenCalled();
            answer.resolve(page('Dune : Première partie', 438631));
            await answer.promise;
            await state().fixture.whenStable();
            expect(offer.mock.calls).toEqual([
                [
                    expect.objectContaining({
                        copy: 'playlist-a:1017',
                        lines: 576,
                        titles: ['Dune : Première partie', title],
                        tmdbId: 438631,
                        year: 2021,
                    }),
                ],
            ]);
            await state().fixture.whenStable();
            // After « ⋯ »: it comes later, and moves no button.
            const { button, router } = state();
            const better = button('pc-library-better');
            expect(better.textContent).toContain('Listed in 4K');
            expect(
                button('movie-overflow').compareDocumentPosition(better)
            ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
            await goOn(movie);
            expect(offer).toHaveBeenCalledTimes(1);
            better.click();
            expect(router.navigate.mock.calls).toEqual([
                [['/account', 'film-8'], { state: { returnUrl: router.url } }],
            ]);
            // Its sheet opened again says it at once.
            state().fixture.destroy();
            await state().render([movie]);
            expect(quality()).toBe('576p');
            expect(videoSize.mock.calls).toEqual([[movie.filePath]]);
        });

        it('says nothing of a series, nor of a film the PC cannot read', async () => {
            const { render } = state();
            await render([
                download(17, {
                    contentType: 'episode',
                    episodeNumber: 1,
                    seasonNumber: 1,
                    seriesXtreamId: 77,
                }),
            ]);
            expect(videoSize).not.toHaveBeenCalled();
            state().fixture.destroy();
            // Not read: nothing says a copy is better, and its file is not
            // opened again each time another download goes on.
            await render([download(17)]);
            await goOn(download(17));
            expect(videoSize).toHaveBeenCalledTimes(1);
            state().fixture.destroy();
            // An older preload.
            window.electron = {} as typeof window.electron;
            await render([download(17)]);
            expect(state().button('offline-play')).toBeTruthy();
            expect(quality()).toBeUndefined();
            expect(offer).not.toHaveBeenCalled();
        });
    });
}
