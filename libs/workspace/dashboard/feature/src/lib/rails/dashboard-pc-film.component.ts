import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    filmSheetState,
    keepFilmSecond,
    PORTAL_PLAYBACK_POSITIONS,
    withPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import {
    LazySnackBar,
    PcFilmService,
    PhoneFilmService,
} from '@iptvnator/services';
import type { AuroraPcFilm } from '@iptvnator/shared/interfaces/aurora-pc-film';

/** Between two reads of what the PC plays, while the page is in front. */
const READ_EVERY_MS = 15_000;
/** The server not heard: as the page opens, it may not be checked yet. */
const READ_AGAIN_MS = 2_000;
/** That soon only so many times: then the PC is off. */
const READ_AGAIN_TIMES = 5;

const ON_THE_PC = {
    icon: 'desktop_windows',
    where: 'WORKSPACE.DASHBOARD.PC_FILM',
    gone: 'WORKSPACE.DASHBOARD.PC_FILM_GONE',
    away: 'CAST.PC_AWAY',
};
const ON_THE_PHONE = {
    icon: 'smartphone',
    where: 'WORKSPACE.DASHBOARD.PHONE_FILM',
    gone: 'WORKSPACE.DASHBOARD.PHONE_FILM_GONE',
    away: 'WORKSPACE.DASHBOARD.PHONE_FILM_AWAY',
};

/**
 * Idea 174 (Hugo's): « Sur ton PC : le titre — Continuer ici ». A film or an
 * episode plays on the PC: the phone's Home says so at its top, and one touch
 * closes it there and plays it here, from the same second, by its sheet's own
 * « Lire » (`PcFilmService`). And on the PC's Home, « Sur ton téléphone », the
 * same way (`PhoneFilmService`).
 */
@Component({
    selector: 'lib-dashboard-pc-film',
    imports: [MatButtonModule, MatIcon, TranslatePipe],
    template: `
        @if (film(); as film) {
            <div
                class="dashboard-pc-film"
                role="status"
                data-test-id="dashboard-pc-film"
            >
                @if (film.image && film.image !== lostImage()) {
                    <img
                        class="dashboard-pc-film__image"
                        alt=""
                        decoding="async"
                        [src]="film.image"
                        (error)="lostImage.set(film.image)"
                    />
                } @else {
                    <mat-icon aria-hidden="true" [svgIcon]="words.icon" />
                }
                <div class="dashboard-pc-film__copy">
                    <span>{{ words.where | translate }}</span>
                    <strong>{{ film.title }}</strong>
                </div>
                <button
                    mat-flat-button
                    class="dashboard-pc-film__continue"
                    type="button"
                    data-test-id="dashboard-pc-film-continue"
                    [disabled]="busy()"
                    (click)="goOn()"
                >
                    {{
                        (busy()
                            ? 'WORKSPACE.DASHBOARD.PC_FILM_BUSY'
                            : 'WORKSPACE.DASHBOARD.PC_FILM_CONTINUE'
                        ) | translate
                    }}
                </button>
            </div>
        }
    `,
    styleUrl: './dashboard-pc-film.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPcFilmComponent {
    private readonly pc = inject(PcFilmService);
    private readonly from = this.pc.available
        ? this.pc
        : inject(PhoneFilmService);
    protected readonly words = this.pc.available ? ON_THE_PC : ON_THE_PHONE;
    private readonly positions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly router = inject(Router);
    private readonly snackBar = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);

    /**
     * The film asked for: its card holds its place until its sheet shows here,
     * though the other device closed it at once.
     */
    private readonly asked = signal<AuroraPcFilm | null>(null);
    protected readonly film = computed(() => this.asked() ?? this.from.film());
    /** The other device is asked: the button waits. */
    protected readonly busy = computed(() => this.asked() !== null);
    /** A picture that did not come: the icon in its place. */
    protected readonly lostImage = signal<string | undefined>(undefined);

    constructor() {
        // On the PC, its server says it: nothing to ask.
        if (!this.pc.available) return;
        const page = inject(DOCUMENT);
        const host: HTMLElement = inject(ElementRef).nativeElement;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let unheard = 0;
        let over = false;
        const read = async () => {
            clearTimeout(timer);
            const heard = this.busy() || (await this.pc.refresh());
            unheard = heard ? 0 : unheard + 1;
            if (over) return;
            clearTimeout(timer);
            timer = setTimeout(
                next,
                heard || unheard > READ_AGAIN_TIMES
                    ? READ_EVERY_MS
                    : READ_AGAIN_MS
            );
        };
        const next = () => {
            // Hidden, nothing is read: its return reads at once. Kept aside
            // under another page, it waits.
            if (page.visibilityState === 'hidden') return;
            if (host.isConnected) void read();
            else timer = setTimeout(next, READ_EVERY_MS);
        };
        const back = () => {
            if (page.visibilityState !== 'visible') return;
            clearTimeout(timer);
            next();
        };
        page.addEventListener('visibilitychange', back);
        inject(DestroyRef).onDestroy(() => {
            over = true;
            clearTimeout(timer);
            page.removeEventListener('visibilitychange', back);
        });
        void read();
    }

    /** « Continuer ici »: closed over there, then its sheet plays it here. */
    protected async goOn(): Promise<void> {
        if (this.busy()) return;
        this.asked.set(this.from.film());
        try {
            const film = await this.from.take();
            if (!film) {
                this.say(this.words.gone);
                return;
            }
            await keepFilmSecond(this.positions, film);
            await this.router.navigateByUrl(film.url, {
                state: withPlayOnArrival(filmSheetState(film.state)),
            });
            this.from.gone();
        } catch {
            this.say(this.words.away);
        } finally {
            this.asked.set(null);
        }
    }

    private say(key: string): void {
        void this.snackBar.open(this.translate.instant(key), undefined, {
            duration: 5000,
        });
    }
}
