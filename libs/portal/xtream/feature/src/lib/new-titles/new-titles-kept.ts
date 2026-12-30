import { DestroyRef, inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    createBrowserUserDataStorage,
    DatabaseService,
    readXtreamNewTitlesList,
    XTREAM_NEW_TITLES_LIST_EVENT,
    XtreamNewTitlesLanguage,
    type XtreamNewTitlesList,
} from '@iptvnator/services';
import { readPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import { phoneApp } from '@iptvnator/shared/interfaces';
import {
    loadPhoneNewTitles,
    loadXtreamNewTitles,
    type XtreamNewTitlesShown,
} from './xtream-new-titles-load';

function said(shown: XtreamNewTitlesShown): string {
    const { movies, series, categoryNames, seriesCategoryNames } = shown;
    return JSON.stringify([
        movies,
        series,
        [...(categoryNames ?? [])],
        [...(seriesCategoryNames ?? [])],
    ]);
}

/**
 * The titles the page showed last, of one list: opened again, it draws them in
 * its first picture, and reads the database all the same. It came empty at
 * each visit, a Back from a sheet too
 * (5-NOUVEAUTES-REVENUE-DES-LA-1RE-IMAGE-F4).
 *
 * Its first visit too (5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7): read once
 * clicked, its first cards came after 149 ms, and 49 to 64 ms with its titles
 * at hand (23 and 24 Dec 2026). So `follow` reads them ahead, at rest: those
 * of the list there is, then those of each list an update brings.
 */
@Injectable({ providedIn: 'root' })
export class NewTitlesKept {
    private readonly db = inject(DatabaseService);
    private readonly language = inject(XtreamNewTitlesLanguage);
    private readonly source = inject(XTREAM_DATA_SOURCE, { optional: true });
    private readonly destroyRef = inject(DestroyRef);
    private readonly playlists = toSignal(
        inject(Store).select(selectAllPlaylistsMeta),
        { initialValue: [] }
    );
    private kept: { key: string; shown: XtreamNewTitlesShown } | null = null;
    private reading: {
        key: string;
        answer: Promise<XtreamNewTitlesShown>;
    } | null = null;
    private following = false;

    last(list: XtreamNewTitlesList | null): XtreamNewTitlesShown | null {
        return this.lastOf(this.keyOf(list));
    }

    /**
     * The database's answer; the kept one if it says the same: nothing is
     * drawn again. Asked while the same is being read: that reading's.
     */
    read(list: XtreamNewTitlesList | null): Promise<XtreamNewTitlesShown> {
        const key = this.keyOf(list);
        if (this.reading?.key === key) return this.reading.answer;
        const answer: Promise<XtreamNewTitlesShown> = this.ask(
            list,
            key
        ).finally(() => {
            if (this.reading?.answer === answer) this.reading = null;
        });
        this.reading = { key, answer };
        return answer;
    }

    /** Reads ahead from now on, each time once `idle` says the page rests. */
    follow(idle: () => Promise<void>): void {
        if (this.following) return;
        this.following = true;
        const prepare = () =>
            // The click reads them again.
            void this.prepare(idle).catch(() => undefined);
        globalThis.addEventListener?.(XTREAM_NEW_TITLES_LIST_EVENT, prepare);
        this.destroyRef.onDestroy(() =>
            globalThis.removeEventListener?.(
                XTREAM_NEW_TITLES_LIST_EVENT,
                prepare
            )
        );
        prepare();
    }

    private async prepare(idle: () => Promise<void>): Promise<void> {
        await idle();
        const list = readXtreamNewTitlesList(globalThis.localStorage);
        if (!list || this.last(list)) return;
        const shown = await this.read(list);
        // A reading that failed finds nothing either: the page would say so.
        const none = shown.movies.length + shown.series.length === 0;
        if (none && this.kept?.shown === shown) this.kept = null;
    }

    private async ask(
        list: XtreamNewTitlesList | null,
        key: string
    ): Promise<XtreamNewTitlesShown> {
        const answer = await (phoneApp()
            ? loadPhoneNewTitles(this.source, list)
            : loadXtreamNewTitles(this.db, list, (playlistId, titles) =>
                  this.language.rule(playlistId, titles)
              ));
        const last = this.lastOf(key);
        const shown = last && said(last) === said(answer) ? last : answer;
        this.kept = { key, shown };
        return shown;
    }

    private lastOf(key: string): XtreamNewTitlesShown | null {
        return this.kept?.key === key ? this.kept.shown : null;
    }

    /** One list, under what its page shows of it now. */
    private keyOf(list: XtreamNewTitlesList | null): string {
        // The list still names an account deleted since.
        const there = new Set(this.playlists().map(({ _id }) => _id));
        const accounts =
            list?.accounts.filter(({ playlistId }) => there.has(playlistId)) ??
            [];
        const under = [this.language.follows(), accounts.length];
        // The PC's `follows` counts the categories he hid; the phone keeps them.
        if (phoneApp()) under.push(...accounts.map(categoriesChosen));
        return [list?.at, ...under].join('|');
    }
}

/** What he hid, or showed by hand, of an account's categories on this phone. */
function categoriesChosen({ playlistId }: { playlistId: string }): string {
    const storage = createBrowserUserDataStorage();
    return JSON.stringify([
        readPhoneCategories(storage, playlistId, 'movies'),
        readPhoneCategories(storage, playlistId, 'series'),
    ]);
}
