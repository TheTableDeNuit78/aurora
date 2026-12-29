import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { readPlayOnArrival } from '@iptvnator/portal/shared/util';
import { type DownloadItem, DownloadsService } from '@iptvnator/services';
import type { DownloadNotice } from '@iptvnator/shared/interfaces';
import { SETTLE_MS, startDownloadNotices } from './download-notices';

const NOTICE = 'DOWNLOADS.NOTICE';
const WATCH = { label: `${NOTICE}.WATCH`, front: true };
const SEE = { label: `${NOTICE}.SEE`, front: true };
const FOLDER = { label: 'DOWNLOADS.OPEN_FOLDER', front: false };
const RETRY = { label: 'DOWNLOADS.RETRY', front: false };

/** A film of the list, unless the test says otherwise. */
function row(
    id: number,
    status: DownloadItem['status'],
    more: Partial<DownloadItem> = {}
): DownloadItem {
    return {
        id,
        playlistId: 'a',
        xtreamId: id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `http://provider/${id}`,
        filePath: `C:/Films/${id}.mkv`,
        status,
        updatedAt: '1',
        ...more,
    };
}

function episode(id: number, status: DownloadItem['status'], series: string) {
    return row(id, status, {
        contentType: 'episode',
        title: `Episode ${id}`,
        metadataSnapshot: {
            version: 1,
            language: 'fr',
            mediaKind: 'series',
            title: series,
        },
    });
}

/** The page on the PC, with `first` as the list read at its launch. */
function start(first: DownloadItem[]) {
    const downloads = signal<DownloadItem[]>([]);
    const hasLoadedDownloads = signal(false);
    const retryTimes = signal<ReadonlyMap<number, number>>(new Map());
    const ok = async () => ({ success: true });
    const service = {
        downloads,
        hasLoadedDownloads,
        retryTimes,
        playDownload: jest.fn(ok),
        revealFile: jest.fn(ok),
        retryDownload: jest.fn(ok),
    };
    const router = {
        url: '/workspace/dashboard',
        navigate: jest.fn<Promise<boolean>, [unknown[], { state: unknown }]>(
            async () => true
        ),
        navigateByUrl: jest.fn(async () => true),
    };
    const translate = {
        // « KEY|value|value »: the key, then each value.
        instant: (key: string, params?: Record<string, unknown>) =>
            [key, ...Object.values(params ?? {})].join('|'),
    };
    /** In front of him, Windows is told nothing. */
    const pc = { inFront: false, gameOver: Promise.resolve(false) };
    const shown: DownloadNotice[] = [];
    let clicked: ((action: number | null) => void) | undefined;
    const stop = jest.fn();
    TestBed.configureTestingModule({
        providers: [
            { provide: DownloadsService, useValue: service },
            { provide: Router, useValue: router },
            { provide: TranslateService, useValue: translate },
        ],
    });
    startDownloadNotices(TestBed.inject(EnvironmentInjector), {
        showDownloadNotice: async (notice) => {
            if (!pc.inFront) shown.push(notice);
            return !pc.inFront;
        },
        whenGameOver: () => pc.gameOver,
        onDownloadNoticeClicked: (callback) => {
            clicked = callback;
            return stop;
        },
    });
    TestBed.tick();
    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const list = async (...rows: DownloadItem[]) => {
        downloads.set(rows);
        hasLoadedDownloads.set(true);
        TestBed.tick();
        await pass(SETTLE_MS);
    };
    const giveUp = async (...waiting: number[]) => {
        retryTimes.set(new Map(waiting.map((id) => [id, 1])));
        TestBed.tick();
        await pass(SETTLE_MS);
    };
    const click = async (action: number | null) => {
        clicked?.(action);
        await pass(0);
    };
    return {
        ready: list(...first),
        list,
        giveUp,
        click,
        shown,
        said: () => shown.map(({ title, body }) => `${title} / ${body}`),
        pc,
        router,
        service,
        stop,
        downloads,
        pass,
    };
}

/** Idea 150: Windows says the end of the downloads, with buttons. */
describe('startDownloadNotices', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('says a film by its name once the queue is over, to watch or to find', async () => {
        const page = start([row(1, 'downloading')]);
        await page.ready;
        page.downloads.set([row(1, 'completed')]);
        TestBed.tick();
        await page.pass(SETTLE_MS - 1);
        expect(page.shown).toEqual([]);

        await page.pass(1);

        expect(page.shown).toEqual([
            {
                title: `${NOTICE}.FILM`,
                body: 'Film 1',
                actions: [WATCH, FOLDER],
            },
        ]);
        // Read again unchanged, the list has nothing more to say.
        await page.list(row(1, 'completed'));
        expect(page.shown).toHaveLength(1);
    });

    it('names an episode by its series, a replay as a programme', async () => {
        const page = start([episode(1, 'downloading', 'Dark')]);
        await page.ready;

        await page.list(episode(1, 'completed', 'Dark'));
        await page.click(null);
        await page.list(
            episode(1, 'completed', 'Dark'),
            row(2, 'queued', { contentType: 'catchup' })
        );
        await page.list(
            episode(1, 'completed', 'Dark'),
            row(2, 'completed', { contentType: 'catchup' })
        );

        expect(page.said()).toEqual([
            `${NOTICE}.EPISODE / Dark — Episode 1`,
            `${NOTICE}.REPLAY / Film 2`,
        ]);
        // No sheet of the app plays a replay: Windows opens it, alone.
        expect(page.shown[1].actions[0]).toEqual({ ...WATCH, front: false });
    });

    it('says a whole queue once, each series named once, the first three names', async () => {
        const waiting = [1, 2, 3].map((id) => episode(id, 'queued', 'Dark'));
        const done = [1, 2, 3].map((id) => episode(id, 'completed', 'Dark'));
        const page = start([
            ...waiting,
            ...[4, 5, 6].map((id) => row(id, 'queued')),
        ]);
        await page.ready;

        await page.list(...done, row(4, 'completed'), row(5, 'queued'));
        expect(page.shown).toEqual([]);
        await page.list(
            ...done,
            ...[4, 5].map((id) => row(id, 'completed')),
            row(6, 'downloading')
        );
        expect(page.shown).toEqual([]);
        await page.list(
            ...done,
            ...[4, 5, 6].map((id) => row(id, 'completed'))
        );

        expect(page.shown).toEqual([
            {
                title: `${NOTICE}.MANY|6`,
                body: 'Dark, Film 4, Film 5…',
                actions: [SEE, FOLDER],
            },
        ]);
    });

    it('says neither what was over before this launch nor what a restored list brings', async () => {
        const page = start([row(1, 'completed'), row(2, 'failed')]);
        await page.ready;

        await page.list(
            row(1, 'completed'),
            row(2, 'failed'),
            row(3, 'completed')
        );

        expect(page.shown).toEqual([]);
        // Failed at once, before any list showed it on its way: it is new.
        await page.list(row(1, 'completed'), row(4, 'failed'));
        expect(page.said()).toEqual([`${NOTICE}.FAILED_ONE / Film 4`]);
    });

    it('says a failure only once nothing tries it again on its own', async () => {
        const film = row(1, 'completed');
        const page = start([row(1, 'downloading')]);
        await page.ready;
        await page.list(film);
        page.service.retryTimes.set(new Map([[2, 60_000]]));

        await page.list(film, row(2, 'downloading'));
        await page.list(film, row(2, 'failed'));
        await page.list(film, row(2, 'downloading'));
        await page.list(film, row(2, 'failed', { updatedAt: '2' }));
        // The film said is not said again for it.
        expect(page.said()).toEqual([`${NOTICE}.FILM / Film 1`]);

        await page.giveUp();

        expect(page.said().slice(1)).toEqual([
            `${NOTICE}.BOTH / ${NOTICE}.BOTH_BODY|1|1`,
        ]);
    });

    it('says how many made it and how many did not, with a way to each', async () => {
        const page = start([1, 2, 3].map((id) => row(id, 'queued')));
        await page.ready;

        await page.list(
            row(1, 'completed'),
            row(2, 'failed'),
            row(3, 'completed')
        );

        expect(page.shown).toEqual([
            {
                title: `${NOTICE}.BOTH`,
                body: `${NOTICE}.BOTH_BODY|2|1`,
                actions: [SEE, RETRY],
            },
        ]);
        // Several failures alone: their names, one button.
        await page.click(null);
        await page.list(row(4, 'failed'), row(5, 'failed'));
        expect(page.shown[1]).toEqual({
            title: `${NOTICE}.FAILED_MANY|2`,
            body: 'Film 4, Film 5',
            actions: [RETRY],
        });
    });

    it('adds what ends before he comes back, and starts again once he was here', async () => {
        const done = (...ids: number[]) =>
            ids.map((id) => row(id, 'completed'));
        const page = start([row(1, 'queued')]);
        await page.ready;
        await page.list(...done(1));
        await page.list(...done(1), row(2, 'queued'));
        await page.list(...done(1, 2));
        await page.list(...done(1, 2), row(3, 'queued'), row(4, 'queued'));
        await page.list(...done(1, 2, 3), row(4, 'queued'));
        // Film 3 has not been said yet: only the two before are forgotten.
        window.dispatchEvent(new Event('focus'));

        await page.list(...done(1, 2, 3, 4));

        expect(page.said()).toEqual([
            `${NOTICE}.FILM / Film 1`,
            `${NOTICE}.MANY|2 / Film 1, Film 2`,
            `${NOTICE}.MANY|2 / Film 3, Film 4`,
        ]);
    });

    it('leaves to Aurora what ends in front of him, and to the notice before its own click', async () => {
        const page = start([row(1, 'downloading')]);
        await page.ready;
        await page.list(row(1, 'completed'));
        page.pc.inFront = true;

        await page.list(row(1, 'completed'), row(2, 'queued'));
        await page.list(row(1, 'completed'), row(2, 'completed'));
        // The first is still in the notification centre: its « Regarder ».
        await page.click(0);

        expect(page.said()).toEqual([`${NOTICE}.FILM / Film 1`]);
        expect(page.router.navigate.mock.calls.map(([path]) => path)).toEqual([
            ['/workspace', 'downloads', '1'],
        ]);
        // Seen in Aurora, a film does not join the next notice.
        await page.list(row(3, 'queued'));
        await page.list(row(3, 'completed'));
        page.pc.inFront = false;
        await page.list(row(3, 'completed'), row(4, 'queued'));
        await page.list(row(3, 'completed'), row(4, 'completed'));
        expect(page.said().slice(1)).toEqual([`${NOTICE}.FILM / Film 4`]);
    });

    it('plays the film on its sheet, an old format in Windows’ own player', async () => {
        const page = start([row(1, 'queued')]);
        await page.ready;
        await page.list(row(1, 'completed'), row(2, 'queued'));
        await page.list(row(1, 'completed'), row(2, 'canceled'));
        await page.click(0);

        const [path, { state }] = page.router.navigate.mock.calls[0];
        expect(path).toEqual(['/workspace', 'downloads', '1']);
        expect(state).toMatchObject({ returnUrl: '/workspace/dashboard' });
        expect(readPlayOnArrival(state)).toBe(true);
        expect(page.service.playDownload).not.toHaveBeenCalled();

        const old = { filePath: 'C:/Films/2.avi' };
        await page.list(row(2, 'downloading', old));
        await page.list(row(2, 'completed', old));
        expect(page.shown[1].actions).toEqual([
            { ...WATCH, front: false },
            FOLDER,
        ]);
        await page.click(0);
        expect(page.service.playDownload.mock.calls).toEqual([[old.filePath]]);

        // Deleted before the click: the list of what is on the disk.
        await page.list(row(3, 'downloading'));
        await page.list(row(3, 'completed'));
        await page.list();
        await page.click(0);
        expect(page.router.navigateByUrl.mock.calls).toEqual([
            ['/workspace/downloads?view=disk'],
        ]);
        expect(page.router.navigate).toHaveBeenCalledTimes(1);
    });

    it('opens the folder, and tries each failure again', async () => {
        const page = start([1, 2, 3].map((id) => row(id, 'queued')));
        await page.ready;
        await page.list(
            row(1, 'completed'),
            row(2, 'failed'),
            row(3, 'failed')
        );

        await page.click(1);

        expect(page.service.retryDownload.mock.calls).toEqual([[2], [3]]);
        // Failed again before any list showed it on its way.
        await page.list(row(2, 'failed', { updatedAt: '2' }), row(3, 'queued'));
        await page.list(row(2, 'failed', { updatedAt: '2' }));
        expect(page.said()[1]).toBe(`${NOTICE}.FAILED_ONE / Film 2`);
        await page.list(row(4, 'queued'));
        await page.list(row(4, 'completed'));
        await page.click(1);
        expect(page.service.revealFile.mock.calls).toEqual([
            ['C:/Films/4.mkv'],
        ]);
        expect(page.router.navigateByUrl).not.toHaveBeenCalled();
        // Answered, a notice has nothing more to do.
        await page.click(1);
        expect(page.service.revealFile).toHaveBeenCalledTimes(1);
    });

    it('opens the downloads beside its buttons: what is on the disk, or what failed', async () => {
        const page = start([row(1, 'queued')]);
        await page.ready;
        await page.list(row(1, 'completed'));
        await page.click(null);
        await page.list(row(1, 'completed'), row(2, 'failed'));
        await page.click(null);

        expect(page.router.navigateByUrl.mock.calls).toEqual([
            ['/workspace/downloads?view=disk'],
            ['/workspace/downloads?view=active'],
        ]);
    });

    it('does not wait for the queue a busy account holds back', async () => {
        const page = start([row(1, 'downloading'), row(2, 'queued')]);
        await page.ready;

        await page.list(
            row(1, 'completed'),
            row(2, 'queued', { errorMessage: 'DOWNLOAD_WAITS_FOR_PLACE' })
        );

        expect(page.said()).toEqual([`${NOTICE}.FILM / Film 1`]);
    });

    // Idea 148, « Pendant un jeu, Aurora se fait oublier ».
    it('says nothing over a game, then all of it once, at its end', async () => {
        const page = start([row(1, 'downloading')]);
        await page.ready;
        let over: (waited: boolean) => void = () => undefined;
        page.pc.gameOver = new Promise((resolve) => (over = resolve));

        await page.list(row(1, 'completed'));
        await page.list(row(1, 'completed'), row(2, 'downloading'));
        await page.list(row(1, 'completed'), row(2, 'completed'));
        expect(page.shown).toEqual([]);

        over(true);
        await page.pass(0);
        expect(page.said()).toEqual([`${NOTICE}.MANY|2 / Film 1, Film 2`]);
    });

    it('stops with the app, and does nothing without the PC', async () => {
        const page = start([row(1, 'downloading')]);
        await page.ready;
        page.downloads.set([row(1, 'completed')]);
        TestBed.tick();
        TestBed.resetTestingModule();
        await page.pass(SETTLE_MS);

        expect(page.stop).toHaveBeenCalledTimes(1);
        expect(page.shown).toEqual([]);

        const get = jest.fn();
        startDownloadNotices({ get } as unknown as EnvironmentInjector, {});
        expect(get).not.toHaveBeenCalled();
    });

    it('has its words in French and in English', () => {
        const roots = [process.cwd(), resolve(process.cwd(), '../..')];
        const root =
            roots.find((candidate) =>
                existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
            ) ?? roots[0];
        const words = (language: 'fr' | 'en') =>
            JSON.parse(
                readFileSync(
                    join(root, `apps/web/src/assets/i18n/${language}.json`),
                    'utf8'
                )
            ).DOWNLOADS.NOTICE as Record<string, string>;

        expect(words('fr')).toEqual({
            FILM: 'Ton film est téléchargé',
            EPISODE: 'Ton épisode est téléchargé',
            REPLAY: 'Ton émission est téléchargée',
            MANY: '{{count}} téléchargements sont finis',
            FAILED_ONE: 'Le téléchargement a échoué',
            FAILED_MANY: '{{count}} téléchargements ont échoué',
            BOTH: 'Tes téléchargements sont finis',
            BOTH_BODY: 'Réussis\u00a0: {{done}} · Ratés\u00a0: {{failed}}',
            WATCH: 'Regarder',
            SEE: 'Voir',
        });
        expect(Object.keys(words('en'))).toEqual(Object.keys(words('fr')));
    });
});
