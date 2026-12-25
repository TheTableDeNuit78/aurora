import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    computed,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
    viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule } from '@ngx-translate/core';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../menu-item-radio/menu-item-radio.directive';
import { SheetPrefetchDirective } from '../sheet-prefetch/sheet-prefetch.directive';
import { phoneUpright } from './phone-upright';

/** Up to this many seasons the picker is a row of chips, beyond it a menu. */
export const MAX_SEASON_CHIPS = 4;

/**
 * Whether the seasons show as a menu rather than a row of tabs: past
 * `MAX_SEASON_CHIPS` with a mouse, never on a phone held upright, whose row
 * scrolls sideways under a finger (3R-TEL-FICHE-SERIE-F5, fiche-serie.html:
 * « le choix de la saison, qui défile de côté »).
 */
export function usesSeasonMenu(seasonCount: number, phone: boolean): boolean {
    return !phone && seasonCount > MAX_SEASON_CHIPS;
}
let nextSeasonTabsId = 0;

/** A season whose episodes are not in yet: `loading` now, `unloaded` until asked. */
export type SeasonCountLoadState = 'loading' | 'unloaded';

/** Where the line under the chosen season sits, in px inside the track. */
export interface SeasonTabsLine {
    readonly left: number;
    readonly top: number;
    readonly width: number;
}

/**
 * Season selector for the season container: a chip row ("Season 1 · 2 · 3")
 * for up to 4 seasons, a menu button beyond that, and a "back to playing
 * episode" chip when the currently playing episode belongs to a different
 * season. The threshold is the season count, not the available width.
 *
 * Neither form shows a season poster: the chips are a compact tab strip and
 * the menu rows carry "N episodes" instead (never how many were watched:
 * Hugo, 20 Nov 2026 at 04:11), which tells a long run of "Season 7 …
 * Season 14" apart better than a column of near-identical thumbnails.
 */
@Component({
    selector: 'app-season-tabs',
    templateUrl: './season-tabs.component.html',
    styleUrls: ['./season-tabs.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButtonModule,
        MatIcon,
        MatMenuModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        SheetPrefetchDirective,
        TranslateModule,
    ],
})
export class SeasonTabsComponent {
    readonly panelId = `season-panel-${nextSeasonTabsId++}`;
    private readonly tabs = viewChildren<ElementRef<HTMLButtonElement>>('tab');
    private readonly root = viewChild.required<ElementRef<HTMLElement>>('root');
    private readonly track = viewChild<ElementRef<HTMLElement>>('track');
    readonly tabStop = computed(() =>
        this.seasonKeys().includes(this.selectedSeason() ?? '')
            ? this.selectedSeason()
            : this.seasonKeys()[0]
    );
    readonly selectedTabId = computed(() =>
        this.useDropdown() || !this.tabStop()
            ? null
            : this.tabId(this.tabStop() ?? '')
    );
    /** Season keys, already sorted in display order. */
    // The owning panel queries its labels before Angular binds this child's inputs.
    readonly seasonKeys = input<string[]>([]);
    readonly selectedSeason = input<string | undefined>(undefined);
    readonly episodeCounts = input<Record<string, number>>({});
    readonly watchedCounts = input<Record<string, number>>({});
    /**
     * Seasons whose episode list is still a portal request away (lazy
     * Stalker VOD): their count is unknown, not zero, so the menu row shows
     * none until the portal answers.
     */
    readonly seasonLoadStates = input<Readonly<
        Record<string, SeasonCountLoadState>
    > | null>(null);
    /** Season key of the episode currently playing inline, if any. */
    readonly playingSeasonKey = input<string | null>(null);
    /**
     * `pills`: IPTVnator's chips (the fullscreen episode panel). `text`: the
     * old series sheet's words over a line that slides to the chosen one.
     */
    readonly look = input<'pills' | 'text'>('pills');

    readonly seasonSelected = output<string>();
    /**
     * 5-FICHES-SAISON-CHOISIE-AVANT-LE-CLIC-F4: another season rested on for
     * 0.15 s or pressed, before the click that chooses it; its host has its
     * names and images fetched.
     */
    readonly seasonPrefetch = output<string>();
    readonly backToPlayingRequested = output<void>();

    /**
     * The line under the chosen season (`look="text"`), in px inside the
     * root; null until placed.
     */
    readonly line = signal<SeasonTabsLine | null>(null);

    /** A phone held upright: its seasons are the mock-up's pills, or a title. */
    readonly phone = phoneUpright();

    /**
     * 5-FICHE-PLACES-LUES-AVANT-L-IMAGE-F5: whether the browser has told the
     * row's size. It first does once it has laid the page out, before it
     * draws it: read earlier, while the sheet is being built, the tabs'
     * places cost one layout more.
     */
    private sized = typeof ResizeObserver === 'undefined';
    private readonly changes = inject(ChangeDetectorRef);

    constructor() {
        // Placed after each render that changes the choice, the seasons, the
        // look or the row beside them — the chosen word is already 600, so it
        // is measured as drawn — and whenever the row or the tabs change size
        // (fonts, window, a wrap).
        afterRenderEffect(() => {
            this.selectedSeason();
            this.seasonKeys();
            this.episodeCounts();
            this.watchedCounts();
            this.seasonLoadStates();
            this.showBackToPlaying();
            this.look();
            this.tabs();
            if (this.sized) untracked(() => this.measureLine());
        });
        let observer: ResizeObserver | null = null;
        afterRenderEffect(() => {
            const root = this.root().nativeElement;
            const track = this.track()?.nativeElement;
            const text = this.look() === 'text';
            observer?.disconnect();
            observer = null;
            if (track && text && typeof ResizeObserver !== 'undefined') {
                observer = new ResizeObserver(() => {
                    this.sized = true;
                    const before = this.line();
                    this.measureLine();
                    // In this very image, not in the next one.
                    if (this.line() !== before) this.changes.detectChanges();
                });
                observer.observe(root);
                observer.observe(track);
            }
        });
        inject(DestroyRef).onDestroy(() => observer?.disconnect());
        // On a phone, once the choice or the seasons change: the chosen pill
        // brought into its row (a season chosen for the viewer may lie past
        // the screen's edge).
        afterRenderEffect(() => {
            this.selectedSeason();
            this.seasonKeys();
            this.tabs();
            if (this.phone()) untracked(() => this.revealChosenTab());
        });
    }

    /**
     * Scrolls the phone's row of pills sideways just enough for the chosen
     * one to show whole inside its padding; the page itself never moves.
     */
    revealChosenTab(): void {
        const index = this.seasonKeys().indexOf(this.selectedSeason() ?? '');
        const tab = this.tabs()[index]?.nativeElement;
        const track = this.track()?.nativeElement;
        if (!tab || !track) return;
        const row = track.getBoundingClientRect();
        const box = tab.getBoundingClientRect();
        const style = getComputedStyle(track);
        const start = row.left + (parseFloat(style.paddingLeft) || 0);
        const end = row.right - (parseFloat(style.paddingRight) || 0);
        if (box.left < start) {
            track.scrollLeft -= start - box.left;
        } else if (box.right > end) {
            track.scrollLeft += box.right - end;
        }
    }

    /**
     * Puts the line under the chosen word, between its 12 px insides; none on
     * a phone, where the chosen pill shows itself.
     */
    measureLine(): void {
        const index = this.seasonKeys().indexOf(this.selectedSeason() ?? '');
        const tab = this.tabs()[index]?.nativeElement;
        if (
            this.look() !== 'text' ||
            this.useDropdown() ||
            this.phone() ||
            !tab
        ) {
            if (this.line() !== null) this.line.set(null);
            return;
        }
        const box = tab.getBoundingClientRect();
        const origin = this.root().nativeElement.getBoundingClientRect();
        const next: SeasonTabsLine = {
            left: box.left - origin.left + 12,
            top: box.top - origin.top + box.height - 3,
            width: Math.max(0, box.width - 24),
        };
        const current = this.line();
        if (
            !current ||
            current.left !== next.left ||
            current.top !== next.top ||
            current.width !== next.width
        ) {
            this.line.set(next);
        }
    }

    readonly useDropdown = computed(() =>
        usesSeasonMenu(this.seasonKeys().length, this.phone())
    );

    readonly showBackToPlaying = computed(() => {
        const playing = this.playingSeasonKey();
        return playing !== null && playing !== this.selectedSeason();
    });

    /** False while the season's episode list is still on its way. */
    isCountKnown(seasonKey: string): boolean {
        return !this.seasonLoadStates()?.[seasonKey];
    }

    isSeasonCompleted(seasonKey: string): boolean {
        const total = this.episodeCounts()[seasonKey] ?? 0;
        return total > 0 && (this.watchedCounts()[seasonKey] ?? 0) >= total;
    }

    selectSeason(seasonKey: string): void {
        if (seasonKey !== this.selectedSeason()) {
            this.seasonSelected.emit(seasonKey);
        }
    }

    tabId(key: string): string {
        return `${this.panelId}-tab-${key}`;
    }

    onTabKeydown(event: KeyboardEvent, key: string): void {
        if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
        )
            return;
        const keys = this.seasonKeys();
        const index = keys.indexOf(key);
        const rtl =
            getComputedStyle(event.currentTarget as HTMLElement).direction ===
            'rtl';
        let next: number;
        switch (event.key) {
            case 'ArrowRight':
                next = index + (rtl ? -1 : 1);
                break;
            case 'ArrowLeft':
                next = index + (rtl ? 1 : -1);
                break;
            case 'Home':
                next = 0;
                break;
            case 'End':
                next = keys.length - 1;
                break;
            default:
                return;
        }
        event.preventDefault();
        event.stopPropagation();
        next = (next + keys.length) % keys.length;
        const tabs = this.tabs();
        // A fast Tab must see the new stop before Angular renders the selection.
        tabs.forEach((tab, index) => {
            tab.nativeElement.tabIndex = index === next ? 0 : -1;
        });
        if (next !== index) this.seasonSelected.emit(keys[next]);
        tabs[next]?.nativeElement.focus();
    }
}
