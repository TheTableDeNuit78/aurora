import {
    ChangeDetectionStrategy,
    Component,
    inject,
    input,
    ViewEncapsulation,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsNavigationFacade } from './settings-navigation.facade';
import { SettingsOverviewCard, settingsCountKey } from './settings-overview';

/**
 * The summary's cards, one per section: its icon, its size, what differs
 * from the defaults there (mock-up reglages.html, frame 1). A card opens its
 * section.
 *
 * Rendered by `SettingsComponent`, whose page-scoped navigation it shares.
 * Not encapsulated, like the page: its sheet holds the rules that lived in
 * the page's sheet, unchanged, and the host takes no box of its own.
 */
@Component({
    selector: 'app-settings-overview-cards',
    templateUrl: './settings-overview-cards.component.html',
    styleUrl: './settings-overview-cards.component.scss',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'settings-overview-cards' },
    imports: [MatIconModule, TranslateModule],
})
export class SettingsOverviewCardsComponent {
    private readonly navigation = inject(SettingsNavigationFacade);

    readonly cards = input.required<readonly SettingsOverviewCard[]>();

    readonly countKey = settingsCountKey;

    openSection(sectionId: string): void {
        this.navigation.openSection(sectionId);
    }
}
