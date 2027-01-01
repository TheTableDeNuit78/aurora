import {
    Component,
    input,
    output,
    runInInjectionContext,
    type WritableSignal,
} from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import type { DownloadItem } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { PortalInlinePlayerComponent } from '@iptvnator/ui/playback';
import type { DownloadItemAction } from '../download-actions';
import { DownloadManagerActionsService } from '../download-manager-actions.service';
import type { DownloadOfflineDetailComponent } from '../offline-detail/download-offline-detail.component';
import { PcLibrarySagaRowComponent } from '../pc-library/pc-library-saga-row.component';
import { download } from './download-item.fixture';

/** The player's bindings on the sheet; its engines have their own suites. */
@Component({ selector: 'app-portal-inline-player', template: '' })
class StubPlayerComponent {
    readonly playbackSessionKey = input<string>('');
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly overview = input<string | null>(null);
    readonly episodeMetadata = input<unknown>(null);
    readonly seriesTitle = input<string | null>(null);
    readonly seriesNavigation = input<unknown>(null);
    readonly hearTime = input<
        ((event: { currentTime: number; duration: number }) => void) | null
    >(null);
    readonly closed = output<void>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
}

const positions = {
    getPlaybackPosition: jest.fn(),
    savePlaybackPosition: jest.fn(),
};

/** What the suite replaces on the sheet, for these cases and its own. */
export const OFFLINE_PLAYER_STUB = {
    remove: { imports: [PortalInlinePlayerComponent] },
    add: {
        imports: [StubPlayerComponent],
        providers: [
            { provide: PORTAL_PLAYBACK_POSITIONS, useValue: positions },
        ],
    },
};

/** The films of its saga have their own cases, in « Mes fichiers »’s suite. */
@Component({ selector: 'app-pc-library-saga-row', template: '' })
class StubSagaRowComponent {
    readonly filmKey = input.required<string>();
}

/** The same, on the sheet of a film Aurora downloaded: its saga too. */
export const OFFLINE_STUBS = {
    remove: {
        imports: [
            ...OFFLINE_PLAYER_STUB.remove.imports,
            PcLibrarySagaRowComponent,
        ],
    },
    add: {
        imports: [...OFFLINE_PLAYER_STUB.add.imports, StubSagaRowComponent],
        providers: OFFLINE_PLAYER_STUB.add.providers,
    },
};

/** The film whose saga ends the sheet. */
export const sagaOf = ({ debugElement }: ComponentFixture<unknown>) =>
    debugElement
        .queryAll(By.directive(StubSagaRowComponent))
        .map(({ componentInstance }) => componentInstance.filmKey());

/** What these cases read from the suite's fixture, fresh per case. */
export interface OfflinePlaybackState {
    readonly actions: { readonly run: jest.Mock };
    readonly button: (testId: string) => HTMLButtonElement;
    readonly downloads: { readonly downloads: WritableSignal<DownloadItem[]> };
    readonly fixture: ComponentFixture<DownloadOfflineDetailComponent>;
    readonly metadata: { readonly resolve: jest.Mock };
    readonly navigation: { readonly resolveProviderTarget: jest.Mock };
    readonly render: (items: DownloadItem[]) => Promise<void>;
    readonly router: { readonly navigate: jest.Mock };
}

/**
 * Idea 130: a downloaded film or episode plays in the app's own player, on
 * its offline sheet. Registered by the sheet's suite, on its fixture: kept
 * apart so the suite stays under the file-length budget (1200 for tests).
 */
export function registerOfflinePlaybackCases(
    state: () => OfflinePlaybackState
): void {
    describe('played in the app (idea 130)', () => {
        const here = (path: string) =>
            `http://127.0.0.1:50000/film/AAAAAAAAAAAAAAAAAAAAAAAA/${path.split('/').pop()}`;
        const openDownloadHere = jest.fn();
        const playDownload = jest.fn();

        beforeEach(() => {
            openDownloadHere.mockReset();
            openDownloadHere.mockImplementation(async (path: string) => ({
                success: true,
                url: here(path),
            }));
            playDownload.mockReset();
            playDownload.mockResolvedValue({ success: true });
            positions.getPlaybackPosition.mockReset();
            positions.getPlaybackPosition.mockResolvedValue(null);
            positions.savePlaybackPosition.mockReset();
            Object.assign(state().downloads, {
                openDownloadHere,
                playDownload,
            });
        });

        const settle = async () => {
            for (let turn = 0; turn < 3; turn += 1) {
                await new Promise((resolve) => setTimeout(resolve));
                await state().fixture.whenStable();
            }
        };
        const player = (): StubPlayerComponent | undefined =>
            state().fixture.debugElement.query(
                By.directive(StubPlayerComponent)
            )?.componentInstance;
        const press = async (testId: string) => {
            state().button(testId).click();
            await settle();
        };

        /** The sheet with the page's real actions, on its own player. */
        async function open(items: DownloadItem[]): Promise<void> {
            await state().render(items);
            const real = runInInjectionContext(
                state().fixture.debugElement.injector,
                () => new DownloadManagerActionsService()
            );
            state().actions.run.mockImplementation(
                (action: DownloadItemAction) => real.run(action)
            );
        }

        it('goes on with a film where it was left, keeps where it is, and closes', async () => {
            positions.getPlaybackPosition.mockResolvedValue({
                contentType: 'vod',
                contentXtreamId: 1_017,
                durationSeconds: 5_400,
                positionSeconds: 120,
            });
            await open([download(17)]);
            expect(player()).toBeUndefined();

            await press('offline-play');
            expect(positions.getPlaybackPosition).toHaveBeenCalledWith(
                'playlist-a',
                1_017,
                'vod'
            );
            expect(player()?.playback()).toEqual(
                expect.objectContaining({
                    contentInfo: {
                        contentType: 'vod',
                        contentXtreamId: 1_017,
                        playlistId: 'playlist-a',
                    },
                    localFile: '/downloads/17.mp4',
                    // Idea 174: where its phone goes on with it.
                    sheetUrl: '/workspace/xtreams/playlist-a/vod/7/1017',
                    startTime: 120,
                    streamUrl: here('/downloads/17.mp4'),
                })
            );
            expect(playDownload).not.toHaveBeenCalled();
            // The key of its sheet on the account: the sound chosen on either
            // is kept for both, and for the next launch at another address.
            expect(player()?.playbackSessionKey()).toBe(
                createPlaybackSessionKey({
                    kind: 'vod',
                    sourceId: 'playlist-a',
                    contentId: 1_017,
                })
            );

            player()?.hearTime()?.({ currentTime: 125, duration: 5_400 });
            expect(positions.savePlaybackPosition).toHaveBeenCalledWith(
                'playlist-a',
                expect.objectContaining({
                    contentXtreamId: 1_017,
                    positionSeconds: 125,
                })
            );

            // The head folds away: the player has its place.
            const sheet: HTMLElement = state().fixture.nativeElement;
            const watching = () => sheet.querySelector('.shell-host--watch');
            expect(watching()).not.toBeNull();
            // Escape, as « Back »: the player closes, the sheet stays.
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    bubbles: true,
                    cancelable: true,
                    key: 'Escape',
                })
            );
            await settle();
            expect(player()).toBeUndefined();
            expect(watching()).toBeNull();
            expect(state().router.navigate).not.toHaveBeenCalled();
        });

        it('plays all the same when no other device has its sheet, and says so (idea 174)', async () => {
            const { resolveProviderTarget } = state().navigation;
            const sheets = [
                // Its account is gone; it cannot be read; a Stalker one.
                () => Promise.resolve(null),
                () => Promise.reject(new Error('unreadable')),
                () =>
                    Promise.resolve({
                        link: ['/workspace', 'stalker', 'playlist-a', 'vod'],
                    }),
            ];
            await open([download(17)]);
            for (const sheet of sheets) {
                resolveProviderTarget.mockImplementation(sheet);
                await press('offline-play');
                expect(player()?.playback()).toEqual(
                    expect.objectContaining({
                        sheetUrl: null,
                        streamUrl: here('/downloads/17.mp4'),
                    })
                );
                player()?.closed.emit();
                await settle();
                expect(player()).toBeUndefined();
            }
        });

        it('leaves to Windows what the app does not read, and any film on demand', async () => {
            await open([download(17, { filePath: '/downloads/17.avi' })]);
            await press('offline-play');
            expect(playDownload).toHaveBeenCalledWith('/downloads/17.avi');
            await press('movie-overflow');
            const outside = '[data-test-id="movie-play-outside"]';
            expect(document.body.querySelector(outside)).toBeNull();

            state().downloads.downloads.set([download(17)]);
            await settle();
            await press('movie-play-outside');
            expect(playDownload).toHaveBeenLastCalledWith('/downloads/17.mp4');
            expect(openDownloadHere).not.toHaveBeenCalled();
            expect(player()).toBeUndefined();
        });

        // 6.3: nothing is left in either « ⋯ » without a folder nor another player.
        it('has no « ⋯ » on the phone, for a film nor for an episode', async () => {
            const episode = download(17, {
                contentType: 'episode',
                seriesXtreamId: 77,
                seasonNumber: 1,
                episodeNumber: 1,
            });
            for (const [item, play] of [
                [download(17), 'offline-play'],
                [episode, 'episode-play-17'],
            ] as const) {
                const app = globalThis as { AuroraPhone?: unknown };
                app.AuroraPhone = { tell: jest.fn(), downloads: {} };
                try {
                    await state().render([item]);
                    expect(state().button(play)).toBeTruthy();
                    const sheet: HTMLElement = state().fixture.nativeElement;
                    expect(
                        sheet.querySelector(
                            '[data-testid*="overflow"], [data-test-id*="overflow"]'
                        )
                    ).toBeNull();
                    state().fixture.destroy();
                } finally {
                    delete app.AuroraPhone;
                }
            }
        });

        // 6.5: the phone keeps a programme watched again, and has no other
        // player for it. Its number is its channel's: a film may have it too.
        it('plays a replay on the phone, on a sheet that asks nothing of a film', async () => {
            const app = globalThis as { AuroraPhone?: unknown };
            app.AuroraPhone = { tell: jest.fn(), downloads: {} };
            try {
                await open([
                    download(17, {
                        contentType: 'catchup',
                        title: 'UK - the election (2026)',
                        filePath: '17/UK - the election (2026).ts',
                        catchup: {
                            channelName: 'Channel One',
                            startTimestamp: 1_800_000_000,
                            stopTimestamp: 1_800_003_600,
                        },
                    }),
                ]);
                const sheet: HTMLElement = state().fixture.nativeElement;
                expect(sheet.querySelector('h1')?.textContent).toContain(
                    'UK - the election (2026)'
                );
                expect(
                    sheet.querySelector('[data-test-id="offline-aired"]')
                        ?.textContent
                ).toMatch(
                    /Channel One ·\s+Jan 15, 2027,\s+\d+:\d\d\s[AP]M\s*$/
                );
                expect(
                    sheet.querySelector('[data-test-id="offline-file-size"]')
                ).not.toBeNull();
                expect(
                    sheet.querySelector(
                        '[data-testid="view-in-portal"], [data-test-id="view-in-portal"]'
                    )
                ).toBeNull();
                expect(state().metadata.resolve).not.toHaveBeenCalled();

                await press('offline-play');
                expect(playDownload).not.toHaveBeenCalled();
                expect(positions.getPlaybackPosition).not.toHaveBeenCalled();
                expect(player()?.playback()).toEqual(
                    expect.objectContaining({
                        localFile: '17/UK - the election (2026).ts',
                        title: 'UK - the election (2026)',
                    })
                );
                expect(player()?.playback()?.contentInfo).toBeUndefined();
                expect(player()?.playbackSessionKey()).toBe(
                    createPlaybackSessionKey({
                        kind: 'vod',
                        sourceId: 'playlist-a',
                        contentId: '1017@1800000000',
                    })
                );
            } finally {
                delete app.AuroraPhone;
            }
        });

        it('goes on to the next episode by its number, never over one not on the disk', async () => {
            const episode = (id: number, episodeNumber: number) =>
                download(id, {
                    contentType: 'episode',
                    seriesXtreamId: 77,
                    seasonNumber: 1,
                    episodeNumber,
                });
            await open([episode(17, 1), episode(18, 2), episode(19, 4)]);
            const playing = () =>
                player()?.playback()?.contentInfo?.contentXtreamId;
            /** As on the account's sheet: the series is in it (idea 35). */
            const keyOf = (contentId: number, episodeNumber: number) =>
                createPlaybackSessionKey({
                    kind: 'episode',
                    sourceId: 'playlist-a',
                    contentId,
                    seriesId: 77,
                    seasonNumber: 1,
                    episodeNumber,
                });

            await press('episode-play-17');
            expect(playing()).toBe(1_017);
            expect(player()?.playbackSessionKey()).toBe(keyOf(1_017, 1));
            expect(player()?.seriesNavigation()).toEqual({
                autoplayEnabled: true,
                canNext: true,
                canPrevious: false,
            });

            player()?.playbackEnded.emit();
            await settle();
            expect(playing()).toBe(1_018);
            expect(player()?.playbackSessionKey()).toBe(keyOf(1_018, 2));
            expect(player()?.seriesNavigation()).toEqual({
                autoplayEnabled: true,
                canNext: false,
                canPrevious: true,
            });

            player()?.playbackEnded.emit();
            await settle();
            expect(playing()).toBe(1_018);

            player()?.previousEpisodeRequested.emit();
            await settle();
            expect(playing()).toBe(1_017);
        });

        it('plays by itself once when « Lire » opened it, never when the list is read again', async () => {
            Object.assign(state().router, {
                currentNavigation: () => ({
                    extras: { state: { playOnArrival: true } },
                }),
            });
            await state().render([]);
            const { run } = state().actions;
            expect(run).not.toHaveBeenCalled();

            for (const title of ['Signal', 'Signal, renamed']) {
                state().downloads.downloads.set([download(17, { title })]);
                await settle();
            }
            expect(run).toHaveBeenCalledTimes(1);
            expect(run).toHaveBeenCalledWith({
                type: 'play',
                item: expect.objectContaining({ id: 17 }),
            });
        });
    });
}
