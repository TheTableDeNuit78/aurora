import { DestroyRef, effect, type EnvironmentInjector } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { withPlayOnArrival } from '@iptvnator/portal/shared/util';
import { type DownloadItem, DownloadsService } from '@iptvnator/services';
import {
    type DownloadNotice,
    type ElectronBridgeApi,
    playsOnItsSheet,
} from '@iptvnator/shared/interfaces';

const TEXT = 'DOWNLOADS.NOTICE';
/**
 * From the end of the queue to the notice: the watch of the failed downloads
 * (idea 136) has by then said which ones start again on their own.
 */
export const SETTLE_MS = 2_000;
const NAMES_SHOWN = 3;
/** The engine's word on a row that waits for its account's place. */
const WAITS_FOR_PLACE = /^DOWNLOAD_WAITS_FOR_PLACE\b/;

type Button = 'watch' | 'folder' | 'retry' | 'see';

type Say = {
    instant(key: string, params?: Record<string, string | number>): unknown;
};

/** What ended, as one notice says it. */
export interface EndedDownloads {
    readonly done: readonly DownloadItem[];
    readonly failed: readonly DownloadItem[];
}

/** Nothing comes any more, or only once his film leaves the account. */
export function queueAtRest(list: readonly DownloadItem[]): boolean {
    if (list.some(({ status }) => status === 'downloading')) return false;
    const queued = list.filter(({ status }) => status === 'queued');
    return (
        queued.length === 0 ||
        queued.some(({ errorMessage }) =>
            WAITS_FOR_PLACE.test(errorMessage ?? '')
        )
    );
}

/** The downloads that ended while Aurora was not in front of him. */
export class DownloadEndings {
    /** Each row's end in the list before; `null` until a first one is read. */
    private before: ReadonlyMap<number, string> | null = null;
    /** Each one ended, and whether a notice has said it. */
    private readonly ended = new Map<number, boolean>();

    /** To call with each list read. The first says what is not news. */
    follow(list: readonly DownloadItem[]): void {
        const before = this.before;
        const now = new Map(list.map((item) => [item.id, endOf(item)]));
        this.before = now;
        for (const [id, end] of now) {
            if (!end) this.ended.delete(id);
            else if (before && before.get(id) !== end) {
                // A row never seen that is already here came with a list
                // restored, not from a download; one that failed at once did.
                if (before.has(id) || end !== 'completed') {
                    this.ended.set(id, false);
                }
            }
        }
    }

    hasNews(): boolean {
        return [...this.ended.values()].includes(false);
    }

    /**
     * All that ended since he was last here, or `null` without anything new.
     * Not a failed one that starts again on its own.
     */
    take(
        list: readonly DownloadItem[],
        retried: ReadonlyMap<number, number>
    ): EndedDownloads | null {
        const told = list.filter(
            ({ id }) => this.ended.has(id) && !retried.has(id)
        );
        if (!told.some(({ id }) => !this.ended.get(id))) return null;
        for (const { id } of told) this.ended.set(id, true);
        return {
            done: told.filter(({ status }) => status === 'completed'),
            failed: told.filter(({ status }) => status === 'failed'),
        };
    }

    /** He is in Aurora: what was said is no longer said again. */
    forgetSaid(): void {
        for (const [id, said] of this.ended) {
            if (said) this.ended.delete(id);
        }
    }
}

/** Empty while it has not ended; a failure is a new one with its date. */
function endOf(item: DownloadItem): string {
    if (item.status === 'completed') return 'completed';
    return item.status === 'failed' ? `failed ${item.updatedAt ?? ''}` : '';
}

/** What the notice says, with the button behind each of its actions. */
export function downloadNotice(
    translate: Say,
    { done, failed }: EndedDownloads
): { notice: DownloadNotice; buttons: readonly Button[] } {
    const say = (key: string, params?: Record<string, string | number>) =>
        String(translate.instant(key, params));
    const all = [...done, ...failed];
    const one = all.length === 1 ? all[0] : null;
    let title: string;
    let buttons: Button[];
    if (done.length && failed.length) {
        title = say(`${TEXT}.BOTH`);
        buttons = ['see', 'retry'];
    } else if (failed.length) {
        title = one
            ? say(`${TEXT}.FAILED_ONE`)
            : say(`${TEXT}.FAILED_MANY`, { count: failed.length });
        buttons = ['retry'];
    } else {
        title = one
            ? say(`${TEXT}.${DONE_KEYS[one.contentType] ?? 'FILM'}`)
            : say(`${TEXT}.MANY`, { count: done.length });
        buttons = [one ? 'watch' : 'see', 'folder'];
    }
    const labels: Record<Button, string> = {
        watch: say(`${TEXT}.WATCH`),
        folder: say('DOWNLOADS.OPEN_FOLDER'),
        retry: say('DOWNLOADS.RETRY'),
        see: say(`${TEXT}.SEE`),
    };
    return {
        notice: {
            title,
            body:
                done.length && failed.length
                    ? say(`${TEXT}.BOTH_BODY`, {
                          done: done.length,
                          failed: failed.length,
                      })
                    : one
                      ? nameOf(one)
                      : namesOf(all),
            actions: buttons.map((button) => ({
                label: labels[button],
                // The Explorer, another player or a try need no Aurora.
                front:
                    button === 'see' ||
                    (button === 'watch' && !!one && playsOnItsSheet(one)),
            })),
        },
        buttons,
    };
}

const DONE_KEYS: Partial<Record<DownloadItem['contentType'], string>> = {
    episode: 'EPISODE',
    catchup: 'REPLAY',
};

function seriesOf(item: DownloadItem): string {
    const snapshot = item.metadataSnapshot;
    return item.contentType === 'episode' && snapshot?.mediaKind === 'series'
        ? (snapshot.title?.trim() ?? '')
        : '';
}

function nameOf(item: DownloadItem): string {
    const series = seriesOf(item);
    return series && series !== item.title
        ? `${series} — ${item.title}`
        : item.title;
}

/** A season is named once, by its series. */
function namesOf(items: readonly DownloadItem[]): string {
    const names = [
        ...new Set(items.map((item) => seriesOf(item) || item.title)),
    ];
    const shown = names.slice(0, NAMES_SHOWN).join(', ');
    return names.length > NAMES_SHOWN ? `${shown}…` : shown;
}

/**
 * Idea 150: Windows says the end of the downloads when Aurora is not in front
 * of him (the PC judges, it sees the real window) — once for the whole queue,
 * with « Regarder », « Ouvrir le dossier » or « Réessayer ». What ends before
 * he comes back joins the notice, which the newer one replaces. Loaded after
 * the launch, on the PC alone.
 */
export function startDownloadNotices(
    injector: EnvironmentInjector,
    electron:
        | Pick<
              ElectronBridgeApi,
              'showDownloadNotice' | 'onDownloadNoticeClicked' | 'whenGameOver'
          >
        | undefined = window.electron
): void {
    const show = electron?.showDownloadNotice;
    const onClicked = electron?.onDownloadNoticeClicked;
    if (!show || !onClicked) return;
    const downloads = injector.get(DownloadsService);
    const router = injector.get(Router);
    const translate = injector.get(TranslateService);
    const endings = new DownloadEndings();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown: (EndedDownloads & { buttons: readonly Button[] }) | null = null;

    const say = async () => {
        // Idea 148: nothing over his game.
        await electron?.whenGameOver?.();
        const list = downloads.downloads();
        if (!queueAtRest(list)) return;
        const ended = endings.take(list, downloads.retryTimes());
        if (!ended) return;
        const { notice, buttons } = downloadNotice(translate, ended);
        // Before it shows: no click can come first.
        const before = shown;
        shown = { ...ended, buttons };
        if (await show(notice).catch(() => false)) return;
        // He is in Aurora, which shows them itself; the notice before may
        // still be in the notification centre, and its click is its own.
        shown = before;
        endings.forgetSaid();
    };

    const watch = async ({ id }: DownloadItem) => {
        // Its row now: moved or deleted since, its path would be wrong.
        const item = downloads.downloads().find((row) => row.id === id);
        if (!item?.filePath) return see('disk');
        if (!playsOnItsSheet(item)) {
            await downloads.playDownload(item.filePath);
            return;
        }
        await router.navigate(['/workspace', 'downloads', String(id)], {
            state: withPlayOnArrival({ returnUrl: router.url }),
        });
    };
    const see = async (tab: 'active' | 'disk') => {
        await router.navigateByUrl(`/workspace/downloads?view=${tab}`);
    };
    const clicked = async (action: number | null) => {
        const said = shown;
        shown = null;
        if (!said) return;
        endings.forgetSaid();
        const button = action === null ? 'see' : said.buttons[action];
        if (button === 'watch') {
            await watch(said.done[0]);
        } else if (button === 'folder') {
            const file = said.done.find(({ filePath }) => filePath)?.filePath;
            if (file) await downloads.revealFile(file);
        } else if (button === 'retry') {
            for (const { id } of said.failed) await downloads.retryDownload(id);
        } else {
            await see(said.failed.length ? 'active' : 'disk');
        }
    };

    const stopListening = onClicked((action) => {
        clicked(action).catch((error) =>
            console.error('[Downloads] The notice did nothing:', error)
        );
    });
    const onFocus = () => endings.forgetSaid();
    window.addEventListener('focus', onFocus);
    effect(
        () => {
            const list = downloads.downloads();
            // A try given up changes the times alone.
            downloads.retryTimes();
            if (!downloads.hasLoadedDownloads()) return;
            endings.follow(list);
            if (!endings.hasNews() || !queueAtRest(list)) return;
            clearTimeout(timer);
            timer = setTimeout(() => void say(), SETTLE_MS);
        },
        { injector }
    );
    injector.get(DestroyRef).onDestroy(() => {
        clearTimeout(timer);
        stopListening();
        window.removeEventListener('focus', onFocus);
    });
}
