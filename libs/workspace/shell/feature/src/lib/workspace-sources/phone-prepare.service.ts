import { inject, Injectable, Injector, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    DataService,
    resetHostConnectivityGuard,
    XTREAM_NEW_TITLES_KEYS,
    XTREAM_NEW_TITLES_TOAST_MS,
    xtreamNewTitlesText,
} from '@iptvnator/services';
import {
    normalizeXtreamContentTypes,
    phoneApp,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { pcCatalogueUrl } from './pc-catalogue-counts';

/**
 * `XTREAM_CATALOG_SORT_STATE` of `@iptvnator/portal/xtream/feature`, kept equal
 * by the spec: written here, those screens stay out of this one's code.
 */
const CATALOG_SORT_STATE = 'xtreamCatalogSort';

/**
 * Whether « Préparer » asks the provider itself: in the phone app, for an
 * Xtream account no PC's server feeds. A phone's web page has its PC for that
 * (Hugo's choice, 22 Dec 2026 at 16:29).
 */
export const phonePrepares = (
    account: Pick<PlaylistMeta, '_id' | 'serverUrl'>
): boolean =>
    !!account.serverUrl && phoneApp() !== null && !pcCatalogueUrl(account);

/**
 * « Préparer » in the phone app (4.15), and « Rafraîchir » of its Films, Séries
 * and Direct (#3070): the provider's lists asked again at once
 * (`provider-catalog-now`), then said as on the PC (`sayXtreamUpdated`).
 * It goes on when he leaves the page, which shows it still busy on his return.
 */
@Injectable({ providedIn: 'root' })
export class PhonePrepareService {
    private readonly injector = inject(Injector);
    private readonly translate = inject(TranslateService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly preparing = signal<ReadonlySet<string>>(new Set());

    isPreparing(id: string): boolean {
        return this.preparing().has(id);
    }

    async prepare(account: PlaylistMeta): Promise<void> {
        const id = account._id;
        if (this.isPreparing(id)) return;
        const types = normalizeXtreamContentTypes(account.xtreamContentTypes);
        if (types.length === 0) {
            this.say('NOTHING_SELECTED', account, 6000);
            return;
        }
        this.preparing.update((ids) => new Set(ids).add(id));
        this.say('UPDATING', account, 2000);
        try {
            // He asks for a real attempt, as on the PC: a provider the guard has
            // set aside after two silences would refuse these lists unasked.
            await resetHostConnectivityGuard(
                this.injector.get(DataService),
                account.serverUrl
            );
            const lists = await this.injector
                .get(PwaXtreamDataSource)
                .prepareKeptLists(id, types);
            if (lists?.shorter) this.say('SHRUNK', account, 6000);
            // « Gardé tel quel » is said only when no list came (#3070).
            else if (lists?.partly) this.say('NOT_READ_PARTLY', account, 8000);
            else if (!lists?.whole) this.say('NOT_READ', account, 6000);
            else this.sayUpdated(account, lists.movies, lists.series);
        } finally {
            this.preparing.update(
                (ids) => new Set([...ids].filter((other) => other !== id))
            );
        }
    }

    /**
     * « Voir » opens Films, or Séries when only series came, the newest first:
     * the PC's page of new titles reads its database, which a phone has not.
     */
    private sayUpdated(
        account: PlaylistMeta,
        movies: number,
        series: number
    ): void {
        const titles = xtreamNewTitlesText(this.translate, { movies, series });
        if (!titles) {
            this.say('UPDATED', account, 3000);
            return;
        }
        this.snackBar
            .open(
                this.text('UPDATED_NEW', account, titles),
                this.translate.instant(`${XTREAM_NEW_TITLES_KEYS}.VIEW`),
                { duration: XTREAM_NEW_TITLES_TOAST_MS }
            )
            .onAction()
            .subscribe(
                () =>
                    void this.injector
                        .get(Router)
                        .navigate(
                            [
                                '/workspace',
                                'xtreams',
                                account._id,
                                movies > 0 ? 'vod' : 'series',
                            ],
                            { state: { [CATALOG_SORT_STATE]: 'date-desc' } }
                        )
            );
    }

    private say(key: string, account: PlaylistMeta, duration: number): void {
        this.snackBar.open(this.text(key, account), undefined, { duration });
    }

    /** The words the PC's own « Préparer » says. */
    private text(key: string, account: PlaylistMeta, titles = ''): string {
        return this.translate.instant(
            `HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.${key}`,
            { name: account.title, titles }
        );
    }
}
