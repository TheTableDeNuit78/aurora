import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import type { DownloadSeriesCardViewModel } from './download-library.viewmodel';
import { DownloadedSeriesDialogComponent } from './downloaded-series-dialog.component';

const TRANSLATIONS = {
    CLOSE: 'Close',
    CLOSE_DIALOG: 'Close dialog',
    DOWNLOADS: {
        COPY_URL: 'Copy download URL',
        EPISODE_COUNT_ONE: '1 episode',
        EPISODE_COUNT_OTHER: '{{count}} episodes',
        PLAY: 'Play',
        REMOVE_FROM_DISK: 'Remove from disk',
        REMOVE_FROM_MANAGER: 'Remove from manager',
        REVEAL: 'Show in folder',
        THROUGHPUT: {
            UNIT: { B: 'B', KB: 'KB', MB: 'MB', GB: 'GB', TB: 'TB' },
        },
    },
    PORTALS: { DETAIL: { EPISODE_NUMBER: 'Episode {{episode}}' } },
};

function episode(overrides: Partial<DownloadItem>): DownloadItem {
    return {
        id: 31,
        playlistId: 'playlist-series',
        xtreamId: 501,
        contentType: 'episode',
        seriesXtreamId: 88,
        seasonNumber: 1,
        episodeNumber: 1,
        title: 'Signal House - S01E01 - Arrival',
        url: 'https://media.example.test/episode',
        status: 'completed',
        bytesDownloaded: 1_500_000,
        ...overrides,
    };
}

const MEMBERS = [
    episode({ id: 31 }),
    episode({
        id: 32,
        xtreamId: 502,
        episodeNumber: 3,
        title: 'Signal House - S01E03 - Relay',
    }),
    episode({
        id: 33,
        xtreamId: 503,
        seasonNumber: 2,
        episodeNumber: 1,
        title: 'Signal House - S02E01 - Return',
    }),
] as const;

const GROUP: DownloadSeriesCardViewModel = {
    kind: 'series',
    key: 'series:playlist-series:88',
    representative: MEMBERS[2],
    members: MEMBERS,
    seriesXtreamId: 88,
    title: 'Signal House',
    posterUrl: 'https://media.example.test/signal-house.jpg',
    newestTimestamp: 3,
    sourceName: 'Series source',
    trackedBytes: 4_500_000,
    firstSeason: 1,
    lastSeason: 2,
};

describe('DownloadedSeriesDialogComponent', () => {
    let fixture: ComponentFixture<DownloadedSeriesDialogComponent>;
    let component: DownloadedSeriesDialogComponent;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadedSeriesDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [{ provide: MAT_DIALOG_DATA, useValue: GROUP }],
        }).compileComponents();

        TestBed.inject(TranslateService).setTranslation('en', TRANSLATIONS);
        TestBed.inject(TranslateService).use('en');
        fixture = TestBed.createComponent(DownloadedSeriesDialogComponent);
        component = fixture.componentInstance;
        await fixture.whenStable();
    });

    function rows(): HTMLElement[] {
        return Array.from(
            fixture.nativeElement.querySelectorAll(
                '[data-test-id^="downloaded-series-episode-"]'
            )
        );
    }

    function button(row: ParentNode, label: string): HTMLButtonElement {
        const result = Array.from(row.querySelectorAll('button')).find(
            (candidate) => candidate.getAttribute('aria-label') === label
        );
        if (!result) {
            throw new Error(`Missing button: ${label}`);
        }
        return result as HTMLButtonElement;
    }

    async function click(element: HTMLElement): Promise<void> {
        element.click();
        await fixture.whenStable();
    }

    it('renders members in view-model order with their episode identities', () => {
        expect(rows().map((row) => row.getAttribute('data-test-id'))).toEqual([
            'downloaded-series-episode-31',
            'downloaded-series-episode-32',
            'downloaded-series-episode-33',
        ]);
        expect(rows()[0].textContent).toContain('S01E01');
        expect(rows()[1].textContent).toContain('S01E03');
        expect(rows()[2].textContent).toContain('S02E01');
    });

    /** « S01E01 · Arrival », as written. */
    function names(): (string | undefined)[] {
        return rows().map((row) =>
            row
                .querySelector('.downloaded-series-dialog__name')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        );
    }

    // 3R-ECRANS-IPTVNATOR-TOUS-SUPPRIMER-OU-REFAIRE-F5 (9/n): each row said
    // « S01E01 » in a pill, then « Signal House - S01E01 - Arrival ».
    it('names an episode without the series nor its code', () => {
        expect(names()).toEqual([
            'S01E01 · Arrival',
            'S01E03 · Relay',
            'S02E01 · Return',
        ]);
    });

    it('says « Episode N » without a name, the title without a number', () => {
        fixture.componentRef.setInput('members', () => [
            episode({ id: 41, episodeNumber: 4, title: 'Signal House S01E04' }),
            episode({
                id: 42,
                seasonNumber: undefined,
                episodeNumber: undefined,
                title: 'Signal House - The making of',
            }),
        ]);
        fixture.detectChanges();
        expect(names()).toEqual([
            'S01E04 · Episode 4',
            'Signal House - The making of',
        ]);
    });

    it('writes « Play » in a word, the three other actions as icons', () => {
        const actions = Array.from(
            rows()[0].querySelectorAll(
                '.downloaded-series-dialog__actions button'
            ),
            (action) =>
                action.querySelector('mat-icon')?.getAttribute('svgIcon') ??
                action.textContent?.trim()
        );
        expect(actions).toEqual([
            'Play',
            'folder_open',
            'content_copy',
            'delete_outline',
        ]);
    });

    it('shows no folder on the phone, which has none (6.3)', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            fixture = TestBed.createComponent(DownloadedSeriesDialogComponent);
            await fixture.whenStable();
            expect(
                Array.from(rows()[0].querySelectorAll('mat-icon'), (icon) =>
                    icon.getAttribute('svgIcon')
                )
            ).toEqual(['content_copy', 'delete_outline']);
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('writes each size in the language shown (défaut croisé #19)', () => {
        const size = () =>
            rows()[0]
                .querySelector('.downloaded-series-dialog__size')
                ?.textContent?.trim();
        expect(size()).toBe('1.4\u00a0MB');

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            ...TRANSLATIONS,
            DOWNLOADS: {
                ...TRANSLATIONS.DOWNLOADS,
                THROUGHPUT: {
                    UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
                },
            },
        });
        translate.use('fr');
        fixture.detectChanges();

        expect(size()).toBe('1,4\u00a0Mo');
    });

    it('uses episode-only badges for legacy members of a flat collection', () => {
        const mixed = MEMBERS.map((member, index) =>
            index
                ? member
                : {
                      ...member,
                      metadataSnapshot: {
                          version: 1 as const,
                          language: 'en',
                          mediaKind: 'series' as const,
                          title: 'Signal House',
                          episode: {
                              seasonNumber: 1,
                              episodeNumber: 1,
                              seasonUnknown: true,
                          },
                      },
                  }
        );
        fixture.componentRef.setInput('members', () => mixed);
        fixture.detectChanges();
        expect(
            rows().map((row) =>
                row
                    .querySelector('.downloaded-series-dialog__number')
                    ?.textContent?.trim()
            )
        ).toEqual(['E01', 'E03', 'E01']);
    });

    it('closes through the shell header button, named for assistive tech', () => {
        const closeButton = fixture.nativeElement.querySelector(
            '.app-dialog__close'
        ) as HTMLButtonElement | null;

        expect(closeButton?.getAttribute('aria-label')).toBe('Close dialog');
    });

    it('includes the concrete episode identity in every action name', () => {
        rows().forEach((row, index) => {
            const identity = ['S01E01', 'S01E03', 'S02E01'][index];
            const labels = Array.from(
                row.querySelectorAll(
                    '.downloaded-series-dialog__actions button'
                )
            ).map((candidate) => candidate.getAttribute('aria-label'));

            expect(labels).toHaveLength(4);
            expect(labels.every((label) => label?.includes(identity))).toBe(
                true
            );
        });
    });

    it('emits play, reveal, copy, and remove with the selected member', async () => {
        const selected = MEMBERS[1];
        const row = rows()[1];
        const actions: unknown[] = [];
        component.itemAction.subscribe((action) => actions.push(action));

        await click(
            button(row, 'Play: S01E03 — Signal House - S01E03 - Relay')
        );
        await click(
            button(
                row,
                'Show in folder: S01E03 — Signal House - S01E03 - Relay'
            )
        );
        await click(
            button(
                row,
                'Copy download URL: S01E03 — Signal House - S01E03 - Relay'
            )
        );
        await click(
            button(
                row,
                'Remove from disk: S01E03 — Signal House - S01E03 - Relay'
            )
        );

        expect(actions).toEqual([
            { type: 'play', item: selected },
            { type: 'reveal', item: selected },
            { type: 'copy-url', item: selected },
            { type: 'remove', item: selected },
        ]);
    });

    it('disables and guards every command for a pending episode until it settles', async () => {
        const pendingIds = signal<ReadonlySet<number>>(new Set([32]));
        fixture.componentRef.setInput('pendingIds', pendingIds);
        await fixture.whenStable();
        const actions: unknown[] = [];
        component.itemAction.subscribe((action) => actions.push(action));

        expect(
            Array.from(rows()[1].querySelectorAll('button')).every(
                ({ disabled }) => disabled
            )
        ).toBe(true);
        expect(rows()[1].getAttribute('aria-busy')).toBe('true');
        expect(
            Array.from(rows()[0].querySelectorAll('button')).every(
                ({ disabled }) => !disabled
            )
        ).toBe(true);
        await click(
            button(rows()[1], 'Play: S01E03 — Signal House - S01E03 - Relay')
        );
        expect(actions).toEqual([]);
        (
            component as unknown as {
                emitAction(type: 'play', item: DownloadItem): void;
            }
        ).emitAction('play', MEMBERS[1]);
        expect(actions).toEqual([]);

        pendingIds.set(new Set());
        await fixture.whenStable();
        await click(
            button(rows()[1], 'Play: S01E03 — Signal House - S01E03 - Relay')
        );
        expect(actions).toEqual([{ type: 'play', item: MEMBERS[1] }]);
    });

    it('removes episodes when the authoritative group membership changes', async () => {
        const members = signal<readonly DownloadItem[]>(MEMBERS);
        const pendingIds = signal<ReadonlySet<number>>(new Set([32]));
        fixture.componentRef.setInput('members', members);
        fixture.componentRef.setInput('pendingIds', pendingIds);
        await fixture.whenStable();

        expect(rows()).toHaveLength(3);
        expect(rows()[1].getAttribute('aria-busy')).toBe('true');

        members.set([MEMBERS[0], MEMBERS[2]]);
        pendingIds.set(new Set());
        await fixture.whenStable();

        expect(rows().map((row) => row.getAttribute('data-test-id'))).toEqual([
            'downloaded-series-episode-31',
            'downloaded-series-episode-33',
        ]);
        expect(fixture.nativeElement.textContent).toContain('2 episodes');
        expect(fixture.nativeElement.textContent).not.toContain('S01E03');
    });
});
