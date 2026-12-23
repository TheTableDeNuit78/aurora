import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SeasonDownloadCoordinator } from '@iptvnator/portal/shared/data-access';
import {
    DownloadFileDeletionService,
    DownloadsService,
} from '@iptvnator/services';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { NEVER } from 'rxjs';
import type { ConfirmDialogData } from '../confirm-dialog/confirm-dialog.component';
import { DialogService } from '../confirm-dialog/dialog.service';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import {
    SeasonDownloadPresenter,
    seasonQueueResultKey,
} from './season-download-presenter';

// 4.4, points 14, 16 and 17 (Hugo, 24 Nov 2026 at 20:23: « commence par la
// série 1 »): the season list says what the old sheet said
// (notes/ecrans-ancien/fiche-serie.md). The French follows it word for word;
// the English keeps IPTVnator's words (the old sheet had no English), so its
// e2e still read the counts they check (« Mark season as watched (8) »).

function strings(language: 'fr' | 'en') {
    // From the workspace root: the ESM runner has no `__dirname`.
    return JSON.parse(
        readFileSync(
            resolve(process.cwd(), `apps/web/src/assets/i18n/${language}.json`),
            'utf8'
        )
    ) as {
        DOWNLOADS: Record<string, string>;
        XTREAM: Record<string, string>;
    };
}

function fill(text: string, values: Record<string, number>): string {
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(values[name])
    );
}

describe('seasonQueueResultKey', () => {
    it('says only what was added when nothing was skipped nor failed', () => {
        expect(seasonQueueResultKey({ added: 3, skipped: 0, failed: 0 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT'
        );
    });

    it('adds the skipped count when some were skipped', () => {
        expect(seasonQueueResultKey({ added: 2, skipped: 2, failed: 0 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_SKIPPED'
        );
    });

    it('adds the failures, with or without skipped ones', () => {
        expect(seasonQueueResultKey({ added: 1, skipped: 0, failed: 1 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_FAILURES'
        );
        expect(seasonQueueResultKey({ added: 1, skipped: 2, failed: 1 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_FAILURES'
        );
    });
});

describe('The season list, in French, as the old sheet', () => {
    const fr = strings('fr');

    it('says « 3 épisode(s) ajouté(s) à la file » (fiche-serie.md:89)', () => {
        const counts = { added: 3, skipped: 2, failed: 1 };
        expect(fill(fr.DOWNLOADS['SEASON_QUEUE_RESULT'], counts)).toBe(
            '3 épisode(s) ajouté(s) à la file'
        );
        expect(
            fill(fr.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_SKIPPED'], counts)
        ).toBe('3 épisode(s) ajouté(s) à la file · 2 ignoré(s)');
        expect(
            fill(fr.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_FAILURES'], counts)
        ).toBe('3 épisode(s) ajouté(s) à la file · 2 ignoré(s) · 1 échoué(s)');
    });

    it('writes « sur le disque » in lower case (fiche-serie.md:78, 400-401)', () => {
        expect(fr.DOWNLOADS['ON_DISK']).toBe('sur le disque');
    });

    it('offers « Marquer vue » / « Marquer non vue » (fiche-serie.md:54)', () => {
        expect(fr.XTREAM['MARK_SEASON_WATCHED']).toBe('Marquer vue');
        expect(fr.XTREAM['MARK_SEASON_UNWATCHED']).toBe('Marquer non vue');
    });
});

describe('The season list, in English, keeps IPTVnator’s words', () => {
    const en = strings('en');

    it('says the skipped count as before', () => {
        const counts = { added: 2, skipped: 2, failed: 1 };
        expect(
            fill(en.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_SKIPPED'], counts)
        ).toBe('Added 2 · Skipped 2');
        expect(
            fill(en.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_FAILURES'], counts)
        ).toBe('Added 2 · Skipped 2 · Failed 1');
        expect(en.DOWNLOADS['ON_DISK']).toBe('On disk');
        expect(en.XTREAM['MARK_SEASON_WATCHED']).toBe(
            'Mark season as watched ({{count}})'
        );
    });
});

/**
 * Idea 141: « Toute la série (62) » in « Télécharger ▾ », through the
 * presenter both series sheets (Xtream, Stalker) build.
 */
describe('The whole series in one press (idea 141)', () => {
    /** 2000 kb/s for forty minutes. */
    const BYTES = 600_000_000;
    const SCANNED = { bitrate: 2000, duration: '00:40:00' };

    function episode(id: string, info: unknown = SCANNED) {
        return { id, title: id, info } as unknown as XtreamSerieEpisode;
    }

    const SEASONS = {
        '0': [episode('special')],
        '1': [episode('1-1'), episode('1-2')],
        '2': [episode('2-1')],
        '3': [],
    };
    const EVERYTHING = ['1-1', '1-2', '2-1', 'special'];

    const seasons = signal<Record<string, XtreamSerieEpisode[]>>(SEASONS);
    const hasUnloadedSeasons = signal(false);
    const downloadsEnabled = signal(true);
    const onDisk = signal<ReadonlySet<string>>(new Set());
    const createCandidate = jest.fn(
        (item: XtreamSerieEpisode) =>
            ({ identity: item.id, prepare: jest.fn() }) as never
    );
    const enqueueSeason = jest.fn();
    const ask = jest.fn<Promise<void>, [ConfirmDialogData]>();
    const downloadsDiskSpace = jest.fn();
    const bridge = window as unknown as { electron?: unknown };
    const electron = bridge.electron;
    let presenter: SeasonDownloadPresenter;

    beforeEach(() => {
        seasons.set(SEASONS);
        hasUnloadedSeasons.set(false);
        downloadsEnabled.set(true);
        onDisk.set(new Set());
        createCandidate.mockClear();
        enqueueSeason
            .mockReset()
            .mockResolvedValue({ added: 4, skipped: 0, failed: 0 });
        ask.mockReset().mockResolvedValue(undefined);
        downloadsDiskSpace.mockReset().mockResolvedValue({ freeBytes: null });
        bridge.electron = { downloadsDiskSpace };
        TestBed.configureTestingModule({
            providers: [
                SeasonDownloadPresenter,
                {
                    provide: SeasonDownloadCoordinator,
                    useValue: {
                        isPending: () => false,
                        resolveDownload: (identity: string) => ({
                            kind: onDisk().has(identity)
                                ? 'conflict'
                                : 'missing',
                        }),
                        isEligible: ({ identity }: { identity: unknown }) =>
                            !onDisk().has(identity as string),
                        enqueueSeason,
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: signal(true),
                        hasLoadedDownloads: () => true,
                        hasAuthoritativeDownloadList: () => true,
                        downloads: signal([]),
                    },
                },
                { provide: DownloadFileDeletionService, useValue: {} },
                { provide: LazyMatDialog, useValue: {} },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: ask },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            params ? `${key} ${JSON.stringify(params)}` : key,
                        onLangChange: NEVER,
                        onDefaultLangChange: NEVER,
                        onTranslationChange: NEVER,
                        currentLang: 'en',
                    },
                },
            ],
        });
        presenter = TestBed.inject(SeasonDownloadPresenter);
        presenter.connect({
            adapter: signal({ createCandidate }),
            downloadsEnabled,
            isLoading: signal(false),
            selectedEpisodes: signal(SEASONS['1']),
            selectedSeason: signal('1'),
            seasons,
            hasUnloadedSeasons,
        });
    });

    afterEach(() => {
        bridge.electron = electron;
    });

    const row = () => presenter.menuExtras().series;
    const asked = () => ask.mock.calls[0][0];
    const queued = () =>
        enqueueSeason.mock.calls[0][0].map(
            (candidate: { identity: string }) => candidate.identity
        );
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('asks with the size, then takes every season in its order, the specials last', async () => {
        expect(presenter.series.offer()).toEqual({
            count: 4,
            bytes: 4 * BYTES,
            disabled: false,
        });
        expect(row()).toMatchObject({ count: 4, disabled: false, busy: false });
        expect(row()?.size).toContain('DOWNLOADS.ABOUT_SIZE');
        expect(row()?.size).toContain('2.2\u00a0DOWNLOADS.THROUGHPUT.UNIT.GB');
        // Beside the season's row: its own two episodes.
        expect(presenter.menuExtras().downloadSize).toContain('1.1\u00a0');

        await presenter.series.start();
        expect(asked().title).toBe('DOWNLOADS.SERIES_ASK.TITLE');
        expect(asked().message).toContain('DOWNLOADS.SERIES_ASK.SIZE');
        expect(asked().message).toContain('"count":4');
        expect(enqueueSeason).not.toHaveBeenCalled();

        asked().onConfirm();
        await flush();
        expect(queued()).toEqual(EVERYTHING);
        expect(row()?.busy).toBe(false);
    });

    it.each([
        ['enough room', 3 * BYTES * 2, 'DOWNLOADS.SERIES_ASK.ROOM'],
        ['too little room', 3 * BYTES, 'DOWNLOADS.SERIES_ASK.NO_ROOM'],
        ['a room nobody knows', null, null],
    ])('says the room left on the disk: %s', async (_what, freeBytes, key) => {
        downloadsDiskSpace.mockResolvedValue({ freeBytes });
        await presenter.series.start();
        const said = asked().message.match(/SERIES_ASK\.(NO_)?ROOM/);
        expect(said ? `DOWNLOADS.${said[0]}` : null).toBe(key);
    });

    it('asks without a size when most episodes have none, on an app that tells no room', async () => {
        bridge.electron = {};
        seasons.set({
            '1': [episode('1-1'), episode('1-2', [])],
            '2': [episode('2-1', {})],
        });
        expect(row()).toMatchObject({ count: 3, size: null });
        await presenter.series.start();
        expect(asked().message).toBe('DOWNLOADS.SERIES_ASK.COUNT {"count":3}');
    });

    it('takes the only episode left without a question, and nothing once all are there', async () => {
        onDisk.set(new Set(['1-1', '1-2', 'special']));
        await presenter.series.start();
        expect(ask).not.toHaveBeenCalled();
        expect(enqueueSeason).toHaveBeenCalledTimes(1);

        onDisk.set(new Set(EVERYTHING));
        expect(row()).toMatchObject({ count: 0, disabled: true });
        await presenter.series.start();
        expect(enqueueSeason).toHaveBeenCalledTimes(1);
    });

    it.each<[string, () => void]>([
        ['with a single season', () => seasons.set({ '1': SEASONS['1'] })],
        ['before each season is read', () => hasUnloadedSeasons.set(true)],
        ['where downloads are not shown', () => downloadsEnabled.set(false)],
    ])('has no row %s', async (_when, given) => {
        given();
        expect(row()).toBeNull();
        await presenter.series.start();
        expect(ask).not.toHaveBeenCalled();
    });

    it('waits while a season is queued, even one started behind the question', async () => {
        await presenter.series.start();
        let answer!: (result: unknown) => void;
        enqueueSeason.mockReturnValue(
            new Promise((resolve) => (answer = resolve))
        );
        const season = presenter.enqueueSeason();
        expect(row()).toMatchObject({ disabled: true, busy: false });
        await presenter.series.start();
        expect(ask).toHaveBeenCalledTimes(1);
        asked().onConfirm();
        expect(enqueueSeason).toHaveBeenCalledTimes(1);

        answer({ added: 2, skipped: 0, failed: 0 });
        await season;
        asked().onConfirm();
        expect(enqueueSeason).toHaveBeenCalledTimes(2);
        expect(row()).toMatchObject({ disabled: true, busy: true });
        expect(presenter.batchRunning()).toBe(true);
    });

    // The downloads' list changes twice a second while one runs, and a long
    // series has a thousand episodes.
    it('does not build the series again when a download moves', () => {
        const builtOfSeason2 = () =>
            createCandidate.mock.calls.filter(([{ id }]) => id === '2-1')
                .length;
        expect(presenter.menuExtras().downloadSize).toContain('UNIT.GB');
        const built = builtOfSeason2();
        expect(built).toBeGreaterThan(0);
        onDisk.set(new Set(['1-1']));
        expect(row()?.count).toBe(3);
        expect(builtOfSeason2()).toBe(built);
        // The season's own row weighs what is left of it: one of its two.
        expect(presenter.menuExtras().downloadSize).toContain('UNIT.MB');
    });
});
