import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import type { TmdbEnrichedCastMember } from '@iptvnator/shared/interfaces';
import { SheetPrefetchDirective } from '../sheet-prefetch/sheet-prefetch.directive';
import { buildCastCrewEntries, type CastCrewEntry } from './cast-crew.util';
import { DetailRailComponent } from './detail-rail.component';

/** Scrolls the page to the Cast & crew row ("and more" in the credits). */
export function scrollToCastCrewRow(): void {
    document
        .getElementById('detail-cast-crew')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * "Cast & crew" row under the hero: 72px round avatars with the full name
 * and the character (or "Director"), the director first, initials when a
 * person has no photo. A click on a person with a TMDB id opens the actor
 * page through the host; a host without one renders plain entries.
 */
@Component({
    selector: 'app-cast-crew-row',
    imports: [DetailRailComponent, SheetPrefetchDirective, TranslatePipe],
    templateUrl: './cast-crew-row.component.html',
    styleUrl: './cast-crew-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '[class.cast-crew--names-only]': 'namesOnly()' },
})
export class CastCrewRowComponent {
    readonly cast = input<readonly TmdbEnrichedCastMember[]>([]);
    readonly directors = input<readonly TmdbEnrichedCastMember[]>([]);
    /** The translation key of its title. */
    readonly heading = input('PORTALS.DETAIL.CAST_AND_CREW');
    readonly headingId = input<string | null>('detail-cast-crew');
    /** False when the host has no actor page: nobody becomes a button that does nothing. */
    readonly interactive = input(true);

    readonly personSelected = output<TmdbEnrichedCastMember>();
    /**
     * 5-FICHES-ACTEUR-AVANT-LE-CLIC-F4: the person rested on for 0.15 s, or
     * pressed: their page can be asked before the click that opens it.
     */
    readonly personPrefetch = output<TmdbEnrichedCastMember>();

    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();

    /**
     * The "Director" role and TMDB's own role words are worded per language:
     * the tick re-runs this.
     */
    readonly entries = computed<CastCrewEntry[]>(() => {
        this.languageTick();
        return buildCastCrewEntries(
            this.cast(),
            this.directors(),
            this.translate.instant('XTREAM.DIRECTOR'),
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    // THROWAWAY (window 6): the way the measure asks for, while it runs.
    private readonly settled = signal<readonly CastCrewEntry[] | null>(null);
    readonly built = computed(() => {
        const all = this.entries();
        const settled = this.settled();
        const way =
            (globalThis as unknown as { __rows?: string }).__rows ?? 'now';
        return way === 'now' || (way === 'again' && settled === all)
            ? all
            : all.slice(0, 24);
    });
    private readonly later = effect(() => {
        const all = this.entries();
        requestAnimationFrame(() => setTimeout(() => this.settled.set(all)));
    });

    /**
     * Nobody has a photo nor a page: the provider's own names, without TMDB.
     * On a phone, where nothing hovers, their round initials looked like
     * buttons that do nothing (the mobile app, 3.41; Hugo, 23 Dec 2026 at
     * 02:54: « Quand je clique sur les acteurs, ça fait rien »).
     */
    readonly namesOnly = computed(
        () =>
            !this.entries().some(
                (entry) => entry.profileUrl || this.isClickable(entry)
            )
    );

    isClickable(entry: CastCrewEntry): boolean {
        return this.interactive() && !!entry.member.tmdbPersonId;
    }

    select(entry: CastCrewEntry): void {
        if (this.isClickable(entry)) {
            this.personSelected.emit(entry.member);
        }
    }
}
