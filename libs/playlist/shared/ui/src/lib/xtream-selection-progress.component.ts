import { XtreamSelectedCatalogRefreshService } from '@iptvnator/services/xtream-catalog-refresh';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import { DialogShellComponent } from '@iptvnator/ui/components';

const phaseKeys = {
    'loading-categories': 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING',
    'loading-content': 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING',
    preparing: 'WORKSPACE.SHELL.XTREAM_IMPORT_PREPARING',
    'saving-categories': 'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING',
    'saving-content': 'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING',
    restoring: 'WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_RECENT',
} as const;
const typeKeys = {
    live: 'PORTALS.LIVE_TV',
    movie: 'PORTALS.MOVIES',
    series: 'PORTALS.SERIES',
} as const;

interface XtreamSelectionProgressView {
    /** The provider answers, or this device saves. */
    remote: boolean;
    source: string;
    phase: string;
    detail: string;
    /** « Films : 25 / 100 », the type alone while its size is unknown. */
    progress: string;
    /** 0 to 100, `null` while nothing can be counted. */
    percent: number | null;
}

/**
 * Keeps the editor's dialog open while it fetches the types just ticked, in
 * the look of Aurora's loading screen. It offers no stop: the save it follows
 * cannot be cancelled.
 */
@Component({
    selector: 'app-xtream-selection-progress',
    imports: [DialogShellComponent, TranslatePipe],
    templateUrl: './xtream-selection-progress.component.html',
    styleUrl: './xtream-selection-progress.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamSelectionProgressComponent {
    private readonly refresh = inject(XtreamSelectedCatalogRefreshService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    readonly view = computed<XtreamSelectionProgressView>(() => {
        this.languageTick();
        const state = this.refresh.progress();
        const remote =
            state?.phase === 'loading-categories' ||
            state?.phase === 'loading-content';
        const format = new Intl.NumberFormat(
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
        const current = state?.current ?? 0;
        const total = state?.total ?? 0;
        return {
            remote,
            source: this.translate.instant(
                remote
                    ? 'WORKSPACE.SHELL.XTREAM_IMPORT_REMOTE_BADGE'
                    : 'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
            ),
            phase: this.translate.instant(
                phaseKeys[state?.phase ?? 'preparing']
            ),
            detail: this.translate.instant(
                remote
                    ? 'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_REMOTE'
                    : 'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_LOCAL'
            ),
            percent:
                current > 0 && total > 0
                    ? Math.min(100, Math.round((current / total) * 100))
                    : null,
            progress:
                state?.type && state.total > 0
                    ? this.translate.instant(
                          'WORKSPACE.SHELL.XTREAM_IMPORT_PROGRESS',
                          {
                              type: this.translate.instant(
                                  typeKeys[state.type]
                              ),
                              current: format.format(state.current),
                              total: format.format(state.total),
                          }
                      )
                    : state?.type
                      ? this.translate.instant(typeKeys[state.type])
                      : '',
        };
    });
}
