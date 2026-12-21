import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    Injector,
    input,
    Signal,
    ViewEncapsulation,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { MiniPlayerKeepClearDirective } from '@iptvnator/ui/components/mini-player-keep-clear';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { Store } from '@ngrx/store';
import {
    SETTINGS_NAV_GROUPS,
    SettingsNavGroup,
} from '@iptvnator/workspace/shell/util/settings-search';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsNavigationFacade } from './settings-navigation.facade';
import {
    SettingsOverviewCard,
    settingsCountKey,
    settingsPhoneIcon,
} from './settings-overview';

/** A titled box of lines on the phone; no title for the ungrouped ones. */
export interface SettingsOverviewPhoneGroup {
    readonly id: string;
    readonly labelKey: string | null;
    readonly cards: readonly SettingsOverviewCard[];
    /** « Bibliothèque » ends on « Comptes », even without a section. */
    readonly accounts: boolean;
}

/**
 * The phone mock-up's order (reglages.html:72-107): Application, Appareils,
 * Bibliothèque (with « Comptes »), then Données, which it does not draw but
 * the phone keeps. The PC's navigation puts Bibliothèque before Appareils.
 */
const PHONE_GROUP_ORDER: readonly SettingsNavGroup[] = [
    'app',
    'devices',
    'library',
    'data',
];

/**
 * On the phone, « Connexion au PC » (the server's section) is a device: the
 * mock-up puts it under « Appareils », drawn as a PC and a phone
 * (reglages.html:91-97, T-REGLAGES-APPAREILS). The PC's navigation keeps it
 * under « Données », with its arrows (its icon: `settingsPhoneIcon`).
 */
const PHONE_SECTION_GROUP: Readonly<Record<string, SettingsNavGroup>> = {
    server: 'devices',
};

/**
 * The summary's cards, one per section: its icon, its size, what differs
 * from the defaults there (mock-up reglages.html, frame 1). A card opens its
 * section. On a phone held upright, a line after them opens Comptes (M1).
 *
 * On a phone held upright, the phone's mock-up instead
 * (notes/maquettes-appareils/maquettes/reglages.html:72-107, T-REGLAGES):
 * a line per section in a box under its group's title, « Comptes » last in
 * « Bibliothèque » (Hugo, 7 Dec 2026 at 19:53: « fait les autres ecrans de
 * telephone » ; 21:10: « termine aussi toute la maquette du téléphone »).
 * The PC, even in a narrow window, keeps the grid.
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
    imports: [
        MatIconModule,
        MiniPlayerKeepClearDirective,
        RouterLink,
        TranslateModule,
    ],
})
export class SettingsOverviewCardsComponent {
    private readonly navigation = inject(SettingsNavigationFacade);

    readonly cards = input.required<readonly SettingsOverviewCard[]>();

    /** A phone held upright, following it when it turns. */
    readonly phone = touchPhone();

    /**
     * The phone's boxes: a group without a line is left out, except
     * « Bibliothèque » (« Comptes »); a section without a known group (none
     * today) goes to a last box without a title, so none is lost.
     */
    readonly groups = computed<readonly SettingsOverviewPhoneGroup[]>(() => {
        const cards = this.cards().map((card) => ({
            ...card,
            icon: settingsPhoneIcon(card),
            group: PHONE_SECTION_GROUP[card.id] ?? card.group,
        }));
        const groups: SettingsOverviewPhoneGroup[] = [];
        for (const id of PHONE_GROUP_ORDER) {
            const inGroup = cards.filter((card) => card.group === id);
            if (inGroup.length > 0 || id === 'library') {
                groups.push({
                    id,
                    labelKey:
                        SETTINGS_NAV_GROUPS.find((group) => group.id === id)
                            ?.labelKey ?? null,
                    cards: inGroup,
                    accounts: id === 'library',
                });
            }
        }
        const ungrouped = cards.filter(
            (card) => !PHONE_GROUP_ORDER.some((id) => id === card.group)
        );
        if (ungrouped.length > 0) {
            groups.push({
                id: '',
                labelKey: null,
                cards: ungrouped,
                accounts: false,
            });
        }
        return groups;
    });

    readonly countKey = settingsCountKey;

    private readonly injector = inject(Injector);
    private phoneSources?: {
        readonly sync: SourceSyncService;
        readonly accounts: Signal<readonly unknown[]>;
    };

    /**
     * Read on the phone only, at its first line: the PC's summary never asks
     * for the sync or the accounts (nor do the PC's tests provide them).
     */
    private sources() {
        return (this.phoneSources ??= {
            sync: this.injector.get(SourceSyncService),
            accounts: this.injector
                .get(Store)
                .selectSignal(selectAllPlaylistsMeta),
        });
    }

    /**
     * « 1 réglage · relié » under « Connexion au PC » (reglages.html:95):
     * whether the phone reaches the PC's server now. Nothing when the phone
     * keeps its own library (no server chosen).
     */
    readonly pcLinkKey = computed<string | null>(() => {
        if (!this.phone()) return null;
        const { sync } = this.sources();
        if (!sync.connection) return null;
        return sync.state() === 'connected'
            ? 'SETTINGS.OVERVIEW_PC_LINKED'
            : 'SETTINGS.OVERVIEW_PC_UNLINKED';
    });

    /**
     * « 1 compte, celui de ton PC » under « Comptes » (reglages.html:104):
     * the accounts the phone sees, said to be the PC's when it goes through
     * the PC's server (its accounts are then the PC's own).
     */
    readonly accountsLine = computed<{
        readonly key: string;
        readonly count: number;
    } | null>(() => {
        if (!this.phone()) return null;
        const { sync, accounts } = this.sources();
        const count = accounts().length;
        if (count === 0) {
            return { key: 'SETTINGS.OVERVIEW_ACCOUNTS_NONE', count };
        }
        return {
            key: settingsCountKey(
                sync.connection
                    ? 'SETTINGS.OVERVIEW_PC_ACCOUNTS'
                    : 'SETTINGS.OVERVIEW_ACCOUNTS',
                count
            ),
            count,
        };
    });

    openSection(sectionId: string): void {
        this.navigation.openSection(sectionId);
    }
}
