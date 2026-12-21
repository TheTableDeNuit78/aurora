import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    HostListener,
    inject,
    input,
    viewChild,
    ViewEncapsulation,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { SettingsNavigationFacade } from './settings-navigation.facade';
import {
    SETTINGS_SECTION_SUBTITLES,
    SettingsOverview,
    settingsCountKey,
    settingsPhoneIcon,
} from './settings-overview';
import { SettingsSearchFacade } from './settings-search.facade';
import { SettingsSection } from './settings.models';

/**
 * The settings page's own header, with no side panel (mock-up
 * reglages.html, ideas 2 and 3, validated by Hugo on 17 Nov 2026 at 13:22):
 * on the summary, « Réglages » centred, its count and the wide field the
 * cursor waits in (frame 1); on a section, the title that leads back to the
 * summary, the « Chercher dans N réglages » field and every section as pills
 * (frame 2).
 *
 * Rendered by `SettingsComponent`, whose page-scoped facades it shares. Not
 * encapsulated, like the page: its sheet holds the rules that lived in the
 * page's sheet, unchanged, and the host takes no box of its own.
 */
@Component({
    selector: 'app-settings-page-head',
    templateUrl: './settings-page-head.component.html',
    styleUrl: './settings-page-head.component.scss',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'settings-page-head' },
    imports: [MatIconModule, TranslateModule],
})
export class SettingsPageHeadComponent {
    private readonly navigation = inject(SettingsNavigationFacade);
    private readonly settingsCtx = inject(SettingsContextService);
    readonly search = inject(SettingsSearchFacade);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);

    /** « N réglages en M sections · K changés », built by the page. */
    readonly overview = input.required<SettingsOverview>();

    readonly activeSection = this.navigation.activeSection;
    readonly isOverview = this.navigation.isOverview;

    /** Search counts and staged edits per section, for the pills. */
    readonly matchCounts = this.settingsCtx.matchCounts;
    readonly dirtySections = this.settingsCtx.dirtySections;

    /** Settings the shown page holds, for its pill (« Apparence 9 »). */
    readonly activeSectionSize = computed(
        () => this.settingsCtx.sectionSizes()?.[this.activeSection()] ?? 0
    );

    readonly countKey = settingsCountKey;

    /** A phone held upright, following it when it turns. */
    readonly phone = touchPhone();

    /**
     * The open section's line of the summary, for its head on a phone: its
     * icon, its name and what changed there (the phone's mock-up,
     * notes/maquettes-appareils/maquettes/reglages.html:114-166, `.sec-tete`).
     * None for a section the summary does not offer.
     */
    readonly activeCard = computed(
        () =>
            this.overview().cards.find(
                (card) => card.id === this.activeSection()
            ) ?? null
    );

    /** The line under that head (`.sec-sous`), when the section has one. */
    readonly subtitleKey = computed(
        () => SETTINGS_SECTION_SUBTITLES[this.activeSection()] ?? null
    );

    readonly phoneIcon = settingsPhoneIcon;

    /** The summary's wide field: the cursor waits in it (frame 1). */
    private readonly overviewSearch =
        viewChild<ElementRef<HTMLInputElement>>('overviewSearch');

    constructor() {
        // Arriving on the summary, typing searches at once: « le curseur déjà
        // dedans » (mock-up reglages.html, frame 1). Not on a phone held
        // upright: there the field waits for a touch, its keyboard closed
        // (the phone's mock-up, reglages.html:67-70).
        effect(() => {
            const field = this.overviewSearch()?.nativeElement;
            if (field && !this.phone()) {
                field.focus({ preventScroll: true });
            }
        });
    }

    get sectionNav(): SettingsSection[] {
        return this.navigation.sectionNav;
    }

    openSection(sectionId: string): void {
        this.navigation.openSection(sectionId);
    }

    onSearchInput(event: Event): void {
        this.search.setQuery((event.target as HTMLInputElement).value);
    }

    /**
     * Enter opens the best match, as the header's field did here before
     * the page took the search over (defect #20).
     */
    onSearchEnter(event: Event): void {
        this.search.openBestMatch((event.target as HTMLInputElement).value);
    }

    /**
     * Ctrl/Cmd+F lands in this page's field, its text selected (defect #20:
     * on Settings the bar has no field of its own, mock-up reglages.html).
     * Like the shell elsewhere, only in the desktop app — the browser keeps
     * its own find —, and never over another field, an inert page (the
     * phone drawer) or an overlay with a backdrop.
     */
    @HostListener('document:keydown', ['$event'])
    onFindShortcut(event: KeyboardEvent): void {
        const host = this.hostElement.nativeElement;
        const field = host.querySelector<HTMLInputElement>(
            '[data-test-id="settings-page-search"]'
        );
        if (
            !field ||
            event.defaultPrevented ||
            !this.runtime.isElectron ||
            !(event.ctrlKey || event.metaKey) ||
            event.altKey ||
            event.shiftKey ||
            event.key.toLowerCase() !== 'f' ||
            (event.target !== field && isEditable(event.target)) ||
            host.closest('[inert]') ||
            host.ownerDocument.querySelector('.cdk-overlay-backdrop')
        ) {
            return;
        }
        event.preventDefault();
        field.focus();
        field.select();
    }
}

function isEditable(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
            ['input', 'textarea', 'select'].includes(
                target.tagName.toLowerCase()
            ))
    );
}
