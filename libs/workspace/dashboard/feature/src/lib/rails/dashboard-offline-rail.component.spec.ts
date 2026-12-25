import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    DownloadItem,
    DownloadsService,
    NetworkStatusService,
    SettingsStore,
} from '@iptvnator/services';
import {
    DashboardDataService,
    DashboardProviderStatusService,
    DashboardProviderVerdict,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    DASHBOARD_OFFLINE_RAIL_LIMIT,
    DashboardOfflineRailComponent,
    dashboardOfflineCard,
    dashboardOfflineItems,
} from './dashboard-offline-rail.component';

// 4-26 (idea 6; Hugo, 9 Dec 2026 at 20:50: « Sans internet (ou fournisseur en
// panne), une rangée en tête de l'Accueil montre ce qui est téléchargé, et le
// catalogue se recharge seul quand internet revient. »).

function download(id: number, extra: Partial<DownloadItem> = {}): DownloadItem {
    return {
        id,
        playlistId: 'p1',
        xtreamId: id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `http://provider/${id}.mkv`,
        filePath: `C:/Films/${id}.mkv`,
        fileAvailability: 'available',
        status: 'completed',
        updatedAt: `2026-12-${String(10 + id).padStart(2, '0')}T10:00:00Z`,
        ...extra,
    };
}

describe('dashboardOfflineItems', () => {
    it('keeps the finished downloads whose file is there, the newest first', () => {
        const items = dashboardOfflineItems([
            download(1),
            download(2, { status: 'downloading' }),
            download(3, { fileAvailability: 'missing' }),
            download(4, { filePath: undefined }),
            download(5, { status: 'failed' }),
            download(6),
            download(7, { fileAvailability: undefined }),
        ]);
        expect(items.map((item) => item.id)).toEqual([7, 6, 1]);
    });

    it('stops at 24 cards, as the old Aurora', () => {
        const many = Array.from({ length: 30 }, (_, i) =>
            download(i + 1, { updatedAt: new Date(i * 1000).toISOString() })
        );
        const items = dashboardOfflineItems(many);
        expect(items).toHaveLength(DASHBOARD_OFFLINE_RAIL_LIMIT);
        expect(items[0].id).toBe(30);
    });
});

describe('dashboardOfflineCard', () => {
    const translate = (key: string, params?: Record<string, number>) =>
        `${key}:${JSON.stringify(params ?? {})}`;

    it('a film: its title, its poster, its offline sheet behind ⋮', () => {
        const card = dashboardOfflineCard(
            download(4, { posterUrl: 'http://img/4.jpg' }),
            translate
        );
        expect(card).toMatchObject({
            id: 'download:4',
            title: 'Film 4',
            imageUrl: 'http://img/4.jpg',
            icon: 'movie',
            link: ['/workspace/downloads', '4'],
            episodeBadge: null,
        });
        expect(card.actions?.map((action) => action.id)).toEqual([
            'open-detail',
        ]);
        // Kept on this PC (idea 138): there without Internet.
        const kept = dashboardOfflineCard(
            download(4, {
                posterUrl: 'http://img/4.jpg',
                keptImages: { 'http://img/4.jpg': 'file:///kept/4' },
            }),
            translate
        );
        expect(kept.imageUrl).toBe('file:///kept/4');
    });

    it('an episode: the series name, the episode under it, its S·E badge', () => {
        const card = dashboardOfflineCard(
            download(5, {
                contentType: 'episode',
                title: 'Le retour',
                seasonNumber: 2,
                episodeNumber: 3,
                metadataSnapshot: {
                    version: 1,
                    language: 'fr',
                    mediaKind: 'series',
                    title: 'La série',
                },
            } as Partial<DownloadItem>),
            translate
        );
        expect(card.title).toBe('La série');
        expect(card.subtitle).toBe('Le retour');
        expect(card.icon).toBe('tv');
        expect(card.episodeBadge).toBe(
            'WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE:{"season":2,"episode":3}'
        );
    });
});

describe('DashboardOfflineRailComponent', () => {
    const online = signal(true);
    const downloads = signal<DownloadItem[]>([]);
    const available = signal(true);
    const verdicts = signal<ReadonlyMap<string, DashboardProviderVerdict>>(
        new Map()
    );
    const playlists = signal([{ _id: 'p1' }]);
    let downloadsService: {
        downloads: typeof downloads;
        isAvailable: typeof available;
        loadDownloads: jest.Mock;
        playDownload: jest.Mock;
    };
    let status: { verdicts: typeof verdicts; check: jest.Mock };
    let snackBar: { open: jest.Mock };
    let fixture: ComponentFixture<DashboardOfflineRailComponent>;

    async function render(): Promise<HTMLElement> {
        downloadsService = {
            downloads,
            isAvailable: available,
            loadDownloads: jest.fn().mockResolvedValue(undefined),
            playDownload: jest.fn().mockResolvedValue({ success: true }),
        };
        status = { verdicts, check: jest.fn().mockResolvedValue(undefined) };
        snackBar = { open: jest.fn() };
        await TestBed.configureTestingModule({
            imports: [DashboardOfflineRailComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: NetworkStatusService, useValue: { online } },
                { provide: DownloadsService, useValue: downloadsService },
                { provide: DashboardProviderStatusService, useValue: status },
                { provide: DashboardDataService, useValue: { playlists } },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(false) },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(DashboardOfflineRailComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        return fixture.nativeElement as HTMLElement;
    }

    const byTestId = (el: HTMLElement, id: string) =>
        el.querySelector(`[data-test-id="${id}"]`);
    const cardLinks = (el: HTMLElement) =>
        Array.from(
            el.querySelectorAll<HTMLElement>(
                '[data-test-id="dashboard-offline-rail-card-link"]'
            )
        );
    // A click awaits the play, then the list read again, before its word:
    // one turn of the event loop lets every awaited step land.
    const settle = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();
    };

    // jsdom has neither; the rail observes its track and settles it on the
    // next frame (as dashboard-rail-sheet-prefetch.spec.ts does).
    const scrollTo = Element.prototype.scrollTo;
    beforeEach(() => {
        (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
            class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
        Element.prototype.scrollTo = jest.fn();
        online.set(true);
        downloads.set([download(1), download(2)]);
        available.set(true);
        verdicts.set(new Map());
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        Element.prototype.scrollTo = scrollTo;
    });

    it('online, every provider answering: nothing at all', async () => {
        const el = await render();
        expect(byTestId(el, 'dashboard-offline')).toBeNull();
    });

    it('offline: the downloads head the page, the newest first, with the line that the rest comes back', async () => {
        online.set(false);
        const el = await render();
        expect(byTestId(el, 'dashboard-offline-rail')).not.toBeNull();
        expect(cardLinks(el).map((link) => link.textContent)).toEqual([
            expect.stringContaining('Film 2'),
            expect.stringContaining('Film 1'),
        ]);
        expect(byTestId(el, 'dashboard-offline-note')?.textContent).toContain(
            'WORKSPACE.DASHBOARD.OFFLINE_NOTE'
        );
    });

    it('offline with nothing downloaded: one sentence, and the line', async () => {
        online.set(false);
        downloads.set([]);
        const el = await render();
        expect(byTestId(el, 'dashboard-offline-rail')).toBeNull();
        expect(byTestId(el, 'dashboard-offline-empty')).not.toBeNull();
        expect(byTestId(el, 'dashboard-offline-note')).not.toBeNull();
    });

    it('a provider that does not answer: the rail if there is something to watch, without the line', async () => {
        verdicts.set(
            new Map([
                [
                    'p1',
                    {
                        problem: 'unavailable',
                        expiresAtSeconds: null,
                        at: 0,
                        connection: '',
                    },
                ],
            ])
        );
        const el = await render();
        expect(byTestId(el, 'dashboard-offline-rail')).not.toBeNull();
        expect(byTestId(el, 'dashboard-offline-note')).toBeNull();

        downloads.set([]);
        await settle();
        expect(byTestId(el, 'dashboard-offline')).toBeNull();
    });

    it('an expired account is not a provider down: nothing', async () => {
        verdicts.set(
            new Map([
                [
                    'p1',
                    {
                        problem: 'expired',
                        expiresAtSeconds: null,
                        at: 0,
                        connection: '',
                    },
                ],
            ])
        );
        const el = await render();
        expect(byTestId(el, 'dashboard-offline')).toBeNull();
    });

    it('where downloads do not exist (the browser): nothing, even offline', async () => {
        online.set(false);
        available.set(false);
        const el = await render();
        expect(byTestId(el, 'dashboard-offline')).toBeNull();
        expect(downloadsService.loadDownloads).not.toHaveBeenCalled();
    });

    it('one click plays it in its offline sheet, by the keyboard too; Windows what has none or is not read', async () => {
        online.set(false);
        const el = await render();
        const navigate = jest
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        const [first, second] = cardLinks(el);
        expect(first.getAttribute('role')).toBe('button');
        expect(first.getAttribute('tabindex')).toBe('0');
        expect(first.hasAttribute('href')).toBe(false);

        first.click();
        second.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        await settle();
        // Idea 130: the sheet has the app's own player.
        const state = { playOnArrival: true, returnUrl: '/' };
        expect(navigate.mock.calls).toEqual([
            [['/workspace/downloads', '2'], { state }],
            [['/workspace/downloads', '1'], { state }],
        ]);
        expect(downloadsService.playDownload).not.toHaveBeenCalled();

        downloads.set([
            download(3, { filePath: 'C:/Films/3.avi' }),
            download(4, {
                contentType: 'catchup',
                filePath: 'C:/Films/4.ts',
            }),
        ]);
        await settle();
        for (const link of cardLinks(el)) link.click();
        await settle();
        expect(downloadsService.playDownload.mock.calls).toEqual([
            ['C:/Films/4.ts'],
            ['C:/Films/3.avi'],
        ]);
        expect(navigate).toHaveBeenCalledTimes(2);
    });

    it('a file gone from the disk: the list read again and a word, as Downloads says it', async () => {
        online.set(false);
        downloads.set([download(1, { filePath: 'C:/Films/1.avi' })]);
        const el = await render();
        downloadsService.loadDownloads.mockClear();
        downloadsService.playDownload.mockResolvedValue({
            success: false,
            error: 'File not found',
        });
        cardLinks(el)[0].click();
        await settle();
        expect(downloadsService.loadDownloads).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'DOWNLOADS.FILE_NOT_FOUND',
            undefined,
            { duration: 3000 }
        );
    });

    it('⋮ « Ouvrir les détails » opens the offline sheet', async () => {
        online.set(false);
        await render();
        const navigate = jest
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        const card = fixture.componentInstance.cards()[0];
        const action = card.actions?.[0];
        if (!action) throw new Error('the card has no ⋮ action');
        fixture.componentInstance.onAction({ card, action });
        expect(navigate).toHaveBeenCalledWith(['/workspace/downloads', '2']);
    });

    it('going offline reads the list again; the network back asks the providers again at once', async () => {
        await render();
        expect(downloadsService.loadDownloads).not.toHaveBeenCalled();
        expect(status.check).not.toHaveBeenCalled();

        online.set(false);
        await settle();
        expect(downloadsService.loadDownloads).toHaveBeenCalledTimes(1);
        expect(status.check).not.toHaveBeenCalled();

        online.set(true);
        await settle();
        expect(status.check).toHaveBeenCalledWith(playlists(), {
            fresh: true,
        });
    });
});
