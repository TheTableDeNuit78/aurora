import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    Injector,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { TvCastService } from '@iptvnator/services';
import type { CastQueueEntry } from '@iptvnator/shared/interfaces';

/** « 4:05 », « 1:02:09 »: a position on the TV, as a player writes it. */
export function castClock(seconds: number | null | undefined): string {
    const total = Math.max(0, Math.floor(seconds ?? 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = String(total % 60).padStart(2, '0');
    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
        : `${minutes}:${rest}`;
}

/**
 * A jump on the film bar, kept inside the film: never before 0, never past
 * its last second; null for a value that is no number (Hugo, 1 Dec. 2026 at
 * 19:17: « avoir la barre du film et le mettre où exactement où je veux »).
 */
export function castSeekTarget(
    seconds: number,
    durationSeconds: number
): number | null {
    if (!Number.isFinite(seconds)) return null;
    const last = Math.max(0, durationSeconds - 1);
    return Math.floor(Math.min(last, Math.max(0, seconds)));
}

/**
 * How long a jump sent stays on the bar when the TV's status does not reach
 * it: the phone hears the TV every 2 s (`TV_STATUS_ACTIVE_MS`).
 */
export const CAST_SEEK_HOLD_MS = 5000;
/**
 * A status this close to the jump sent shows the TV got there. Under half a
 * step (5 s): a step forward from 641 to 650 is not « reached » by the TV
 * still at 641 (the thumb would fall back one step, then come again).
 */
const CAST_SEEK_REACHED_SECONDS = 4;
/** The film bar's `step` in the template: ← → move it 10 s. */
export const CAST_SEEK_STEP = 10;

/** One line of the bar's « Épisodes » list (C272 a). */
export interface CastEpisodeRow {
    /** Its place in the run: what `{ type: 'episode', index }` sends. */
    index: number;
    label: string;
    seen: boolean;
    /** The watched part in %, for one started and not seen; else null. */
    width: number | null;
}

/** A season of the run; `null` gathers the episodes without one. */
export interface CastSeasonGroup {
    season: number | null;
    rows: CastEpisodeRow[];
}

/**
 * The run cut into its seasons, in the order they come (C272 a; Hugo, 1 Dec.
 * 2026 at 13:49: « voir le nombre d'épisode et les saisons et choisir lequel
 * je veux et voir l'avancement de la serie »). How far he got shows only as a
 * bar and a « Vu »: never a number of what he watched (C90 A).
 */
export function castSeasonGroups(
    queue: readonly CastQueueEntry[]
): CastSeasonGroup[] {
    const groups: CastSeasonGroup[] = [];
    queue.forEach((entry, index) => {
        let group = groups.find((each) => each.season === entry.season);
        if (!group) {
            group = { season: entry.season, rows: [] };
            groups.push(group);
        }
        const progress = entry.progress;
        group.rows.push({
            index,
            label: entry.label,
            seen: entry.seen,
            // Rounded to a tenth: 0.4 × 100 is 40.00000000000001 in JS.
            width:
                entry.seen || progress === null || !Number.isFinite(progress)
                    ? null
                    : Math.round(Math.min(1, Math.max(0, progress)) * 1000) /
                      10,
        });
    });
    return groups;
}

/**
 * The TV's remote in the app (C228 d): while a film or a run of episodes
 * plays on the TV, what plays, where, and its buttons — pause, −10 s, +30 s,
 * the next episode, the run's episodes (C272 a), stop — and the film bar,
 * slid to the very place (Hugo, 1 Dec. 2026 at 19:17). When several TVs
 * answered « Sur la télé », it asks which one first. Nothing here reaches the
 * TV without a click (Hugo, 30 Nov 2026 at 18:28: « n'envoie pas auto des
 * trucs a la tele »). Its code comes only once it has something to show
 * (`TvBarGate`, `startTvBarWatch`), so the launch never carries it.
 */
@Component({
    selector: 'app-tv-cast-bar',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIcon, MatIconButton, TranslatePipe],
    templateUrl: './tv-cast-bar.component.html',
    styleUrl: './tv-cast-bar.component.scss',
})
export class TvCastBarComponent {
    readonly tvCast = inject(TvCastService);

    /** The bar, unless a choice of TV is asked first. */
    readonly playing = computed(() =>
        !this.tvCast.choices() && this.tvCast.active()
            ? this.tvCast.status()
            : null
    );
    readonly paused = computed(() => this.playing()?.state === 'paused');
    /** The second the finger (mouse, keys) aims at on the film bar. */
    readonly aim = signal<number | null>(null);
    /**
     * The jump just sent, on the bar until the TV's status reaches it, so the
     * thumb does not fall back to where the TV was (`CAST_SEEK_HOLD_MS`).
     */
    private readonly sent = signal<number | null>(null);
    private sentTimer: ReturnType<typeof setTimeout> | undefined;
    /** The film bar's length: the known duration, never while starting. */
    readonly seekDuration = computed(() => {
        const status = this.playing();
        if (!status || status.state === 'connecting') return null;
        if (status.state === 'loading') return null;
        const duration = status.durationSeconds ?? 0;
        return Number.isFinite(duration) && duration > 0 ? duration : null;
    });
    /** Where the bar and the time are: the aim, the jump sent, or the TV. */
    readonly shownPosition = computed(() => {
        const position = this.playing()?.positionSeconds ?? 0;
        if (this.seekDuration() === null) return position;
        return this.aim() ?? this.sent() ?? position;
    });
    /**
     * The value bound to the bar: frozen while a finger slides it, so the
     * page never writes under the finger (a value set by a script may cost
     * the slide its `change`). The time and the fill follow the aim.
     */
    readonly barValue = computed(() =>
        this.aim() !== null
            ? this.held()
            : (this.sent() ?? this.playing()?.positionSeconds ?? 0)
    );
    /** `barValue` when the slide began. */
    private readonly held = signal(0);
    /** The played part of the film bar, 0 to 1. */
    readonly seekRatio = computed(() => {
        const duration = this.seekDuration();
        if (duration === null) return 0;
        return Math.min(1, Math.max(0, this.shownPosition() / duration));
    });
    /** What a screen reader says of the film bar: « 20:00 sur 45:00 ». */
    readonly seekText = computed(() => ({
        position: castClock(this.shownPosition()),
        duration: castClock(this.seekDuration()),
    }));
    /** Connecting or loading: the time is not known yet. */
    readonly waitingLabel = computed(() => {
        const state = this.playing()?.state;
        if (state === 'connecting') return 'CAST.BAR.CONNECTING';
        // A finger on the bar while the TV fills its buffer: the time it aims.
        if (state === 'buffering' && this.aim() !== null) return null;
        if (state === 'loading' || state === 'buffering') {
            return 'CAST.BAR.LOADING';
        }
        return null;
    });
    readonly time = computed(() => {
        const status = this.playing();
        if (!status) return '';
        const position = castClock(this.shownPosition());
        return status.durationSeconds
            ? `${position} / ${castClock(status.durationSeconds)}`
            : position;
    });
    readonly hasNext = computed(() => {
        const status = this.playing();
        return !!status && status.index + 1 < status.count;
    });

    /** The run, when it has more than one episode to choose from. */
    readonly queue = computed(() => {
        const queue = this.playing()?.queue;
        return queue && queue.length > 1 ? queue : null;
    });
    /**
     * A boolean on purpose: the status replaced each second brings a new
     * `queue`, and only its coming or going may shut the list.
     */
    readonly hasEpisodes = computed(() => !!this.queue());
    /** « Épisodes » clicked open. */
    readonly episodesOpen = signal(false);
    /** The list on screen: never without a run to show. */
    readonly showEpisodes = computed(
        () => this.hasEpisodes() && this.episodesOpen()
    );
    readonly seasonGroups = computed(() =>
        castSeasonGroups(this.queue() ?? [])
    );
    /** The seasons with a number: « · 2 saisons » from two on. */
    readonly seasonCount = computed(
        () =>
            this.seasonGroups().filter((group) => group.season !== null).length
    );
    /** The season the list shows (see `pickedSeason`). */
    readonly shownSeason = computed(() => {
        const groups = this.seasonGroups();
        const picked = this.pickedSeason();
        const index = this.playing()?.index;
        const playingGroup = groups.find((group) =>
            group.rows.some((row) => row.index === index)
        );
        return (
            groups.find((group) => group.season === picked) ??
            playingGroup ??
            groups[0] ??
            null
        );
    });
    private readonly injector = inject(Injector);
    /**
     * The season in the list: the playing episode's when it opened, then the
     * one clicked — a new status of the TV never moves it. `undefined`: none.
     */
    private readonly pickedSeason = signal<number | null | undefined>(
        undefined
    );
    private readonly episodesPanel =
        viewChild<ElementRef<HTMLElement>>('episodesPanel');
    private readonly episodesButton = viewChild('episodesButton', {
        read: ElementRef<HTMLElement>,
    });

    constructor() {
        // The bar or its run gone (TV stopped, a film): the list comes back
        // closed. An effect, not a linkedSignal: while the bar is gone the
        // template reads nothing of the list, so a linkedSignal would never
        // see the run go and would reopen with it.
        effect(() => {
            if (!this.hasEpisodes()) this.episodesOpen.set(false);
        });
        // The film bar gone mid-slide (TV stopped, loading): the aim drops
        // and nothing leaves. A status that reached the jump sent leads again.
        effect(() => {
            if (this.seekDuration() === null) {
                this.aim.set(null);
                this.holdJump(null);
                return;
            }
            const sent = this.sent();
            const position = this.playing()?.positionSeconds;
            if (
                sent !== null &&
                position !== undefined &&
                Math.abs(position - sent) <= CAST_SEEK_REACHED_SECONDS
            ) {
                this.holdJump(null);
            }
        });
        inject(DestroyRef).onDestroy(() => clearTimeout(this.sentTimer));
    }

    togglePause(): void {
        this.tvCast.control({ type: this.paused() ? 'play' : 'pause' });
    }

    seekBy(seconds: number): void {
        this.tvCast.control({ type: 'seek-by', seconds });
    }

    /** The film bar slid: the time follows; nothing reaches the TV yet. */
    aimAt(value: string): void {
        const target = this.targetOf(value);
        if (target === null) return;
        if (this.aim() === null) this.held.set(this.barValue());
        this.aim.set(target);
    }

    /**
     * The finger lifted: a slide let go where it began sends no `change`, so
     * its aim drops here — on the next turn, after the `change` of the same
     * release, never before it.
     */
    settle(): void {
        setTimeout(() => this.aim.set(null));
    }

    /**
     * The film bar let go (or a key on it): one `seek-to`, unless it ends
     * where the bar already was — within half a step, where the bar rounds
     * the TV's second to its own: a jump for nothing could reload the stream.
     */
    jumpTo(value: string): void {
        const target = this.targetOf(value);
        const from = this.sent() ?? this.playing()?.positionSeconds ?? 0;
        this.aim.set(null);
        if (target === null) return;
        if (Math.abs(target - from) < CAST_SEEK_STEP / 2) return;
        this.tvCast.control({ type: 'seek-to', seconds: target });
        this.holdJump(target);
    }

    next(): void {
        this.tvCast.control({ type: 'next' });
    }

    stop(): void {
        this.tvCast.control({ type: 'stop' });
    }

    toggleEpisodes(): void {
        if (this.episodesOpen()) {
            this.episodesOpen.set(false);
            return;
        }
        const status = this.playing();
        this.pickedSeason.set(
            status ? status.queue?.[status.index]?.season : undefined
        );
        this.episodesOpen.set(true);
        // The playing episode in view and in focus, so Échap closes the list.
        afterNextRender(
            () => {
                const panel = this.episodesPanel()?.nativeElement;
                const current = panel?.querySelector<HTMLElement>(
                    '[aria-current="true"]'
                );
                (current ?? panel)?.focus();
            },
            { injector: this.injector }
        );
    }

    pickSeason(season: number | null): void {
        this.pickedSeason.set(season);
    }

    /** Another episode goes to the TV; the playing one only closes. */
    pickEpisode(index: number): void {
        if (index !== this.playing()?.index) {
            this.tvCast.control({ type: 'episode', index });
        }
        this.closeEpisodes();
    }

    closeEpisodes(): void {
        this.episodesOpen.set(false);
        afterNextRender(() => this.episodesButton()?.nativeElement.focus(), {
            injector: this.injector,
        });
    }

    /** Échap closes the list, not the player or the page behind it. */
    onEpisodesEscape(event: Event): void {
        event.stopPropagation();
        this.closeEpisodes();
    }

    /** The second a value of the film bar aims at, kept inside the film. */
    private targetOf(value: string): number | null {
        const duration = this.seekDuration();
        return duration === null
            ? null
            : castSeekTarget(Number(value), duration);
    }

    /** Shows the jump sent until the TV reaches it, at most a few seconds. */
    private holdJump(target: number | null): void {
        clearTimeout(this.sentTimer);
        this.sentTimer = undefined;
        this.sent.set(target);
        if (target !== null) {
            this.sentTimer = setTimeout(
                () => this.sent.set(null),
                CAST_SEEK_HOLD_MS
            );
        }
    }
}
