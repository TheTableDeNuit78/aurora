import { CommonModule } from '@angular/common';
import {
    Component,
    input,
    output,
    ViewEncapsulation,
    ChangeDetectionStrategy,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import {
    DASHBOARD_RAIL_DEFAULT_ORDER,
    type DashboardRailKey,
    normalizeDashboardRailOrder,
    normalizeDashboardRailsSettings,
} from '@iptvnator/shared/interfaces';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { SettingChangedDirective } from './setting-changed.directive';
import { SettingsOrderListComponent } from './settings-order-list.component';

/** Each rail of Home by the name its switch has. */
const DASHBOARD_RAIL_LABEL_KEYS: Readonly<Record<DashboardRailKey, string>> = {
    continueWatching: 'SETTINGS.DASHBOARD_RAIL_CONTINUE',
    recentlyWatchedLive: 'SETTINGS.DASHBOARD_RAIL_RECENT_LIVE',
    upcomingEpisodes: 'SETTINGS.DASHBOARD_RAIL_UPCOMING',
    liveFavorites: 'SETTINGS.DASHBOARD_RAIL_LIVE_FAVORITES',
    favoriteMoviesAndSeries: 'SETTINGS.DASHBOARD_RAIL_FAVORITE_VOD',
    xtreamRecentlyAdded: 'SETTINGS.DASHBOARD_RAIL_XTREAM_ADDED',
    tmdbRecommendations: 'SETTINGS.DASHBOARD_RAIL_TMDB_RECOMMENDATIONS',
    tmdbTrending: 'SETTINGS.DASHBOARD_RAIL_TMDB_TRENDING',
};

@Component({
    selector: 'app-settings-dashboard-section',
    imports: [
        SettingChangedDirective,
        SettingsOrderListComponent,
        CommonModule,
        MatIconModule,
        MatSlideToggleModule,
        ReactiveFormsModule,
        TranslateModule,
    ],
    templateUrl: './settings-dashboard-section.component.html',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styles: [':host { display: contents; }'],
})
export class SettingsDashboardSectionComponent {
    readonly form = input.required<FormGroup>();
    /** The new order of Home's rails (idea 195), staged by the facade. */
    readonly railOrderChange = output<DashboardRailKey[]>();

    readonly railLabelKeys = DASHBOARD_RAIL_LABEL_KEYS;
    readonly railOrigin = DASHBOARD_RAIL_DEFAULT_ORDER;

    constructor() {
        // Parent patches (Discard, backup import) change the form outside
        // this OnPush section's events.
        markSectionForCheckOnFormEvents(this.form);
    }

    railOrder(): DashboardRailKey[] {
        return normalizeDashboardRailOrder(
            this.form().value.dashboardRailOrder
        );
    }

    /** The rails switched on, as staged; none once Home is switched off. */
    shownRails(): DashboardRailKey[] {
        const { showDashboard, dashboardRails } = this.form().value;
        if (showDashboard === false) return [];
        const switches = normalizeDashboardRailsSettings(dashboardRails);
        return this.railOrder().filter((key) => switches[key]);
    }
}
