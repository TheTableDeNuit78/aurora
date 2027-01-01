import {
    DestroyRef,
    Directive,
    Signal,
    computed,
    effect,
    forwardRef,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import type { EpgProgramActivationEvent } from '@iptvnator/ui/epg';
import { InlinePlayerLock } from '../portal-inline-player/inline-player-lock';
import { InlinePlayerMiniLink } from '../portal-inline-player/inline-player-mini-link';
import { InlinePlayerPhone } from '../portal-inline-player/inline-player-phone';
import { InlinePlayerPull } from '../portal-inline-player/inline-player-pull';
import { segmentsEnd } from '../player-controls/controls-timeline';
import type { PlayerTimelineSegment } from '../player-controls/player-controls.model';
import {
    PLAYER_LIVE_PROGRAMME,
    type PlayerLiveProgrammeHost,
} from '../player-controls/player-live-programme';
import {
    LiveMiniView,
    LivePlayerProgramme,
    LivePlayerReading,
    liveMiniView,
    programmeAfter,
    programmeOnClock,
} from './live-player-desktop';

/** The PC mini's clock: its programme's bar and time move each second. */
const DESKTOP_CLOCK_MS = 1000;

/**
 * A phone, for the player (the fiches' two queries): what the directive's
 * `active` reads, for a host that lays its page out before the player is
 * drawn (Direct keeps its tiles under the big player: the same ones under
 * the mini). Followed until the caller is destroyed; an injection context.
 */
export function playerPhoneMedia(): Signal<boolean> {
    const phone = new InlinePlayerPhone();
    inject(DestroyRef).onDestroy(() => phone.dispose());
    return phone.active.asReadonly();
}

/**
 * 3R-TEL-LECTEUR-DIRECT-F5 and 3R-TEL-MINI-DIRECT-F5 — Direct's player on a
 * phone. Set on the element that holds Direct's `app-web-player-view` (its
 * `.video-player`), with `app-live-player-phone-chrome` inside it.
 *
 * On a phone (the fiches' two queries, `inline-player-phone.ts`), a channel
 * plays on the whole black screen as `lecteur.html`'s « Direct » view
 * (l. 699-738: ‹, the channel's name, the controls' DIRECT); its ‹ or
 * Android's back makes it the mini (`mini-lecteur.html`, its « Direct »
 * state), over the channels, as the fiches' player does (`MiniPlayerService`,
 * the same `<video>` going on). `player-shell--phone` is the fiches' own mark:
 * the controls' phone dock (`player-controls-phone.scss`) and the shell
 * (`styles.scss`) read it. While Direct's guide docks the player on a phone
 * (`off`), nothing.
 *
 * 4b-1 — on a PC (a mouse), a channel that plays stays in its page as before
 * (no class); leaving Direct (the top bar, a link) makes it the PC's mini
 * (`notes/maquettes-validees/mini.html`, frame 1), as the fiches' player:
 * the programme on air, the channel under it, the programme's bar and time,
 * the « Direct » pill (`live-player-desktop.ts`). Changing Direct's category
 * is the same page: no mini.
 *
 * 5-BARRE-PROGRAMME-F5 — the big player inside it draws the programme on air
 * on its bar (`onAir`), on a PC as on a phone.
 */
@Directive({
    selector: '[appLivePlayerPhone]',
    exportAs: 'livePlayerPhone',
    providers: [
        {
            provide: PLAYER_LIVE_PROGRAMME,
            useExisting: forwardRef(() => LivePlayerPhoneDirective),
        },
    ],
    host: {
        '[class.live-player-phone]': 'active()',
        '[class.player-shell--phone]': 'active()',
        '[class.live-player-phone--mini]': 'phoneMini()',
        '[class.live-player-desktop--mini]': 'desktopMini()',
        '[class.live-player-desktop--lifted]': 'miniLink.lifted()',
        '[class.live-player-desktop--moving]': 'miniLink.moving()',
        '[class.player-shell--locked]': 'lock.locked()',
        '[class.live-player-phone--diagnostic]':
            'active() && !mini() && phone.chrome().diagnostic',
        '[style.left.px]': 'miniLink.box()?.x',
        '[style.top.px]': 'miniLink.box()?.y',
        '[style.width.px]': 'miniLink.box()?.width',
        '[style.height.px]': 'miniLink.height()',
        '[attr.data-testid]': "mini() ? 'mini-player' : null",
    },
})
export class LivePlayerPhoneDirective implements PlayerLiveProgrammeHost {
    /** The stream playing; another one tapped under the mini plays big. */
    readonly stream = input('', { alias: 'appLivePlayerPhone' });
    /** The channel's name, on top of the big player. */
    readonly title = input('', { alias: 'livePlayerTitle' });
    /** Its logo, before its name in a programme's sheet (4.58). */
    readonly logo = input('', { alias: 'livePlayerLogo' });
    /** Direct's guide docks the player in its strip: never full screen. */
    readonly off = input(false, { alias: 'livePlayerPhoneOff' });
    /** 4b-1 — what is on now (the guide), for the PC's mini; null: none. */
    readonly programme = input<LivePlayerProgramme | null>(null, {
        alias: 'livePlayerProgramme',
    });
    /** The channel's programmes: the big phone player says what comes next. */
    readonly schedule = input<readonly LivePlayerProgramme[]>([], {
        alias: 'livePlayerSchedule',
    });
    /** The guide's offset (minutes), as its own views shift the times. */
    readonly epgOffset = input(0, { alias: 'livePlayerEpgOffset' });
    /** A programme of the archive plays back (catch-up): no « Direct ». */
    readonly archive = input(false, { alias: 'livePlayerArchive' });
    /** That archive's programmes, as the big player's bar has them. */
    readonly segments = input<readonly PlayerTimelineSegment[] | null>(null, {
        alias: 'livePlayerSegments',
    });
    /**
     * 6.5 — how many days its provider keeps this channel's programmes (0:
     * none), and whether one of them can be downloaded: their sheets then
     * lead from one to the next, a phone having no view of the guide.
     */
    readonly archiveDays = input(0, { alias: 'livePlayerArchiveDays' });
    readonly archiveDownloads = input(false, {
        alias: 'livePlayerArchiveDownloads',
    });
    /** Asked on the sheet of a past programme: as the guide's own views say it. */
    readonly programmeAsked = output<EpgProgramActivationEvent>({
        alias: 'livePlayerProgrammeAsked',
    });
    /**
     * ‹ where no mini can take it, and the mini's ✕ (`MiniPlayerClient.close`):
     * the host stops its channel, as its own back does.
     */
    readonly closed = output<void>({ alias: 'livePlayerClosed' });

    /** The programme on air for the big player's bar; none for an archive. */
    readonly onAir = computed(() =>
        this.archive()
            ? null
            : programmeOnClock(this.programme(), this.epgOffset())
    );
    /** 3.35, « Ensuite 20:55 · Météo »: what follows it, by the schedule. */
    readonly next = computed(() =>
        programmeAfter(this.schedule(), this.onAir(), this.epgOffset())
    );

    readonly phone = new InlinePlayerPhone();
    /** Full screen on a phone: a stream, and not docked by the guide. */
    readonly active = computed(
        () => this.phone.active() && !!this.stream() && !this.off()
    );
    /**
     * 4b-1 — a channel playing on a PC: lent to the mini-player while it is
     * in its page, the mini when the page is left (the guide's strip too).
     */
    readonly desktopActive = computed(
        () => this.miniLink.onDesktop && !this.phone.active() && !!this.stream()
    );
    readonly miniLink: InlinePlayerMiniLink = new InlinePlayerMiniLink(
        () => this.active() || this.desktopActive(),
        () => this.stream(),
        () => this.closed.emit(),
        () => true
    );
    /**
     * This channel is the small one, over the app: the phone's, or the PC's
     * once Direct is left (4b-1). Xtream's own Back (S2-3a, `playerMini`)
     * stands aside for it: the history's Back acts, and brings Direct back
     * with its channel big (`MiniPlayerService.settle`).
     */
    readonly mini = this.miniLink.mini;
    /** The PC's mini (4b-1): its own top, row and four corners. */
    readonly desktopMini = this.miniLink.desktopMini;
    /** The phone's mini: its own sheet (`live-player-phone--mini`). */
    readonly phoneMini = computed(() => this.mini() && !this.desktopMini());
    /**
     * 3R-TEL-LECTEUR-DIRECT-CADENAS-F5 — the fiches' screen lock
     * (3R-TEL-LECTEUR-VERROU, `inline-player-lock.ts`), in the corner of the
     * big player (lecteur.html:711, the « Direct » view's first button). It
     * falls in the mini, on close and on the error card; the channel plays on.
     */
    readonly lock = new InlinePlayerLock(() => this.active() && !this.mini());
    private readonly pull = new InlinePlayerPull(this.lock, () => this.back());

    private readonly now = signal(Date.now());
    private readonly reading = signal<LivePlayerReading | null>(null);
    /** The PC mini's top: programme, channel, bar, time, pill. */
    readonly desktopView: Signal<LiveMiniView> = computed(() =>
        liveMiniView({
            channel: this.title(),
            programme: this.programme(),
            archive: this.archive(),
            nowMs: this.now(),
            offsetMinutes: this.epgOffset(),
            reading: this.reading(),
            archiveEndSeconds: segmentsEnd(this.segments()),
        })
    );

    constructor() {
        // The top row fades with the controls and takes its own place above
        // the error card, as the fiches' does; the lock follows the same card.
        effect((onCleanup) => {
            if (this.active()) {
                const stopPhone = this.phone.watch(this.miniLink.element);
                const stopLock = this.lock.watch(this.miniLink.element);
                const stopPull = this.pull.watch(this.miniLink.element);
                onCleanup(() => {
                    stopPhone();
                    stopLock();
                    stopPull();
                });
            }
        });
        effect(() => {
            if (!this.lock.available()) {
                this.lock.release();
            }
        });
        // Locked, Android's back only shows the round, as the fiches'
        // (3R-TEL-CADENAS-BOUTONS-F5, `MiniPlayerService.holdBack`).
        effect(() => {
            const locked = this.lock.locked();
            untracked(() =>
                this.miniLink.holdBack(locked ? () => this.lock.touch() : null)
            );
        });
        // 4b-1 — the PC's mini only: a clock for the programme's bar, and
        // the `<video>`'s own reading (an archive plays as a film).
        effect((onCleanup) => {
            if (!this.desktopMini()) {
                return;
            }
            onCleanup(untracked(() => this.followDesktopMini()));
        });
        inject(DestroyRef).onDestroy(() => {
            this.phone.dispose();
            this.lock.dispose();
        });
    }

    /** The phone's ‹: small rather than stopped. */
    back(): void {
        if (!this.miniLink.shrink()) {
            this.closed.emit();
        }
    }

    /** The round touched: unlocked, the controls shown. */
    unlock(): void {
        this.lock.unlock(this.miniLink.element);
    }

    /** While the PC's mini shows: its clock and its reading; the stop. */
    private followDesktopMini(): () => void {
        const element = this.miniLink.element;
        const read = (): void => {
            const video = element.querySelector('video');
            this.reading.set(
                video
                    ? {
                          current: video.currentTime,
                          duration: video.duration,
                          ended: video.ended,
                      }
                    : null
            );
        };
        const tick = (): void => this.now.set(Date.now());
        read();
        tick();
        const timer = setInterval(tick, DESKTOP_CLOCK_MS);
        element.addEventListener('timeupdate', read, true);
        element.addEventListener('durationchange', read, true);
        element.addEventListener('ended', read, true);
        return () => {
            clearInterval(timer);
            element.removeEventListener('timeupdate', read, true);
            element.removeEventListener('durationchange', read, true);
            element.removeEventListener('ended', read, true);
        };
    }
}
