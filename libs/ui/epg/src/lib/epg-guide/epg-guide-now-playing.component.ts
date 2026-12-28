import { DatePipe } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    input,
    OnDestroy,
    OnInit,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { FailedUntilBack, injectTranslationTick } from '@iptvnator/services';
import { onWallClock } from '@iptvnator/shared/epg';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { EpgGuideDialogAction } from '../epg-item-description/epg-item-description.component';
import { getProgramTimeMs } from '../epg-program.utils';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import { EPG_GUIDE_SOURCE, type EpgGuideChannel } from './epg-guide-source';

/**
 * Set to `1` by the stylesheet's container query when the strip is tall
 * enough for the sheet beside the image (`epg-guide-now-playing.component.scss`):
 * the component reads the layout CSS chose rather than guessing it.
 */
const TALL_SHEET_PROPERTY = '--epg-guide-sheet-tall';

/**
 * Info block of the docked player strip while the guide is open: channel,
 * current programme, progress, Close and Collapse. The host renders it next to
 * the player because the strip itself is host layout.
 */
@Component({
    selector: 'app-epg-guide-now-playing',
    imports: [DatePipe, MatButtonModule, MatIconModule, TranslatePipe],
    templateUrl: './epg-guide-now-playing.component.html',
    styleUrl: './epg-guide-now-playing.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgGuideNowPlayingComponent implements OnInit, OnDestroy {
    readonly channelName = input('');
    readonly program = input<EpgProgram | null>(null);
    readonly offsetMinutes = input(0);
    readonly collapsed = input(false);
    /**
     * Whether the strip offers its Collapse/Expand toggle. False where the
     * strip is already at its minimum — the external-player dock has no video
     * to collapse away, so the button would only write a preference the user
     * cannot see the effect of.
     */
    readonly collapsible = input(true);
    /** The channel's logo, before its name in the tall sheet (`.sur .logo`). */
    readonly channelLogo = input('');
    /**
     * The playing channel's programmes, which the host already loaded, so the
     * tall sheet can say what comes next (`.i2-fiche .actions .ens`).
     */
    readonly schedule = input<readonly EpgProgram[]>([]);
    /**
     * The host still loads the playing channel's programmes (#17): no
     * programme yet is not « no programme information ».
     */
    readonly loading = input(false);

    readonly closeRequested = output<void>();
    readonly collapsedChange = output<boolean>();

    private readonly sheet = inject(EpgGuideSheetService);
    /** The guide's host, which can replay what plays from its start (#27). */
    private readonly source = inject(EPG_GUIDE_SOURCE, { optional: true });
    // On a Material button, the reference names its MatButton: the element.
    private readonly closeGuideButton = viewChild('closeGuide', {
        read: ElementRef<HTMLElement>,
    });
    private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly nowMs = signal(Date.now());
    private stopClock?: () => void;
    private resizeObserver?: ResizeObserver;
    /** Set while this strip is drawn tall and offers the guide its sheet. */
    private leaveSheet?: () => void;
    private readonly tall = signal(false);
    /** The logo addresses that failed to load. */
    private readonly brokenLogos = new FailedUntilBack();

    /**
     * C65 A (4): the programme picked in the guide, shown here instead of the
     * one that plays — only by a strip drawn tall, the one that offered it.
     */
    readonly entry = computed(() => (this.tall() ? this.sheet.entry() : null));
    readonly shownProgram = computed(
        (): EpgProgram | null => this.entry()?.data ?? this.program()
    );
    readonly shownChannelName = computed(() => {
        const entry = this.entry();
        if (!entry) return this.channelName();
        const data = entry.data;
        return data.channelName || data.channel_name || data.display_name || '';
    });
    private readonly shownLogo = computed(() => {
        const entry = this.entry();
        return entry
            ? entry.data.channelLogo?.trim() || entry.data.iconUrl?.trim() || ''
            : this.channelLogo().trim();
    });
    private readonly shownSchedule = computed(
        () => this.entry()?.schedule ?? this.schedule()
    );

    /** The shown channel's logo; none if it has none or it failed to load. */
    readonly logoAddresses = computed(() => {
        const url = this.shownLogo();
        return url && !this.brokenLogos.has(url) ? [url] : [];
    });
    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    readonly startMs = computed(() => this.boundary('start'));
    readonly stopMs = computed(() => this.boundary('stop'));
    readonly isOnNow = computed(() => {
        const start = this.startMs();
        const stop = this.stopMs();
        const now = this.nowMs();
        return start !== null && stop !== null && start <= now && now < stop;
    });
    readonly progress = computed(() => {
        const start = this.startMs();
        const stop = this.stopMs();
        if (start === null || stop === null || stop <= start) {
            return null;
        }
        const pct = ((this.nowMs() - start) / (stop - start)) * 100;
        return Math.min(100, Math.max(0, pct));
    });
    /**
     * The bar of a picked programme says how far it is, so only while it is
     * on; the playing one keeps it as before (a catch-up shows its end).
     */
    readonly showProgress = computed(
        () => this.progress() !== null && (!this.entry() || this.isOnNow())
    );
    /**
     * The day before the hours when a programme picked in the guide is not on
     * today, as the dialog said it; the playing one keeps its line as before.
     */
    readonly otherDayMs = computed(() => {
        const start = this.startMs();
        if (start === null || !this.entry()) return null;
        return new Date(start).toDateString() ===
            new Date(this.nowMs()).toDateString()
            ? null
            : start;
    });
    /**
     * « il reste 1 h 03 » of the Idée 2 sheet (`.i2-fiche .sur`), while the
     * programme is on: whole minutes rounded up, so the last one still reads
     * « 1 min » rather than nothing.
     */
    readonly remaining = computed(
        (): { key: string; params: Record<string, string | number> } | null => {
            const stop = this.stopMs();
            if (stop === null || !this.isOnNow()) {
                return null;
            }
            const minutes = Math.max(
                1,
                Math.ceil((stop - this.nowMs()) / 60_000)
            );
            if (minutes < 60) {
                return { key: 'EPG.GUIDE.LEFT_MINUTES', params: { minutes } };
            }
            const hours = Math.floor(minutes / 60);
            const rest = minutes % 60;
            return rest === 0
                ? { key: 'EPG.GUIDE.LEFT_HOURS', params: { hours } }
                : {
                      key: 'EPG.GUIDE.LEFT_HOURS_MINUTES',
                      params: { hours, minutes: String(rest).padStart(2, '0') },
                  };
        }
    );

    /**
     * « Ensuite 22:15 · Nova Soir »: the earliest programme of the schedule
     * that starts when the one on now ends. Only while it is on now — after a
     * catch-up programme, « next » would be in the past.
     */
    readonly nextProgram = computed(
        (): { program: EpgProgram; startMs: number } | null => {
            const stop = this.stopMs();
            if (stop === null || !this.isOnNow()) {
                return null;
            }
            const offset = this.offsetMinutes();
            let next: { program: EpgProgram; startMs: number } | null = null;
            for (const program of this.shownSchedule()) {
                const startMs = getProgramTimeMs(
                    program.start,
                    program.startTimestamp,
                    offset
                );
                // Feeds overlap by a few seconds at times: a minute of slack.
                if (!Number.isFinite(startMs) || startMs < stop - 60_000) {
                    continue;
                }
                if (!next || startMs < next.startMs) {
                    next = { program, startMs };
                }
            }
            return next;
        }
    );

    /**
     * #27 (seen by the fenêtre 4, 22 Nov 2026 at 20:33): a click on the
     * programme on air in the guide tunes its channel, so the sheet shows
     * what plays — and offers « Revoir depuis le début », as the I key's
     * sheet does (idea 17), while the playing channel's programme on air
     * can be replayed out of its archive. Never while it already replays.
     */
    readonly startOverTarget = computed(
        (): { channel: EpgGuideChannel; program: EpgProgram } | null => {
            const source = this.source;
            const program = this.program();
            if (
                !source?.catchUp?.startOver ||
                this.entry() ||
                !program ||
                !this.isOnNow() ||
                source.livePlayback?.() === false
            )
                return null;
            const id = source.activeChannelId();
            const channel = id
                ? source.channels().find((row) => row.id === id)
                : undefined;
            return channel && source.catchUp.canStartOver?.(channel, program)
                ? { channel, program }
                : null;
        }
    );

    constructor() {
        // Each programme shown is judged by the clock of now, not by its last
        // tick (up to 30 s old): picked in the guide, whose own clock may be
        // newer, as on now, or taking over from the one that ended, it shows
        // its bar and what is left at once.
        effect(() => {
            this.shownProgram();
            untracked(() => this.nowMs.set(Date.now()));
        });
        // Idea 57: the guide may open on a programme, before the observer's
        // first word: drawn tall, the strip offers its sheet at once.
        afterNextRender(() => {
            if (this.readTall()) this.setTallSheet(true);
        });
    }

    onLogoError(): void {
        this.brokenLogos.add(this.shownLogo());
    }

    ngOnInit(): void {
        this.stopClock = onWallClock(30_000, () => this.nowMs.set(Date.now()));
        // The strip's height decides the layout (a container query); the
        // observer fires once on start, then on every collapse or resize.
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() =>
                this.setTallSheet(this.readTall())
            );
            this.resizeObserver.observe(this.hostElement.nativeElement);
        }
    }

    ngOnDestroy(): void {
        this.stopClock?.();
        this.resizeObserver?.disconnect();
        this.setTallSheet(false);
    }

    /**
     * C65 A (4): drawn tall, the strip offers the guide its sheet, so a
     * programme picked there opens here instead of in the dialog; drawn
     * compact, it takes the offer back and the dialog comes back with it.
     */
    setTallSheet(tall: boolean): void {
        if (tall === !!this.leaveSheet) return;
        if (tall) this.leaveSheet = this.sheet.attach();
        else {
            this.leaveSheet?.();
            this.leaveSheet = undefined;
        }
        this.tall.set(tall);
    }

    /** « Regarder Nova Info » or « Regarder depuis le début ». */
    choose(action: EpgGuideDialogAction): void {
        const entry = this.entry();
        if (!entry) return;
        entry.choose(action);
        this.giveFocusBack(entry.returnFocus);
    }

    /**
     * « Revoir depuis le début » of what plays (#27), with the rows the guide
     * shows, as its I key replays (the host's zapping queue), else the scope.
     * The button goes once it replays: the focus stays in the strip, on
     * « Fermer le guide ».
     */
    startOverPlaying(): void {
        const target = this.startOverTarget();
        const source = this.source;
        if (!target || !source) return;
        source.catchUp?.startOver?.(
            target.channel,
            target.program,
            this.sheet.displayedRows() ?? source.channels()
        );
        this.giveFocusBack(this.closeGuideButton()?.nativeElement ?? null);
    }

    /** The button goes down on it (`EpgGuideCatchUp.ahead`). */
    startOverAhead(event: PointerEvent): void {
        const target = this.startOverTarget();
        if (target)
            this.source?.catchUp?.ahead?.(
                event,
                target.channel,
                target.program
            );
    }

    /** « Fermer la fiche »: back to the programme that plays. */
    closeSheet(): void {
        const entry = this.entry();
        if (!entry) return;
        this.sheet.close();
        this.giveFocusBack(entry.returnFocus);
    }

    /**
     * Escape from inside the strip closes the picked programme first; taken,
     * the key no longer reaches the host, which would close the guide.
     */
    onEscape(event: Event): void {
        if (!this.entry()) return;
        event.preventDefault();
        this.closeSheet();
    }

    /**
     * Like the dialog did: the focus goes back to what had it — the card —
     * when the sheet's own button that held it disappears.
     */
    private giveFocusBack(target: Element | null): void {
        if (
            target instanceof HTMLElement &&
            target.isConnected &&
            this.hostElement.nativeElement.contains(document.activeElement)
        )
            target.focus();
    }

    private readTall(): boolean {
        const strip =
            this.hostElement.nativeElement.querySelector('.now-playing');
        return (
            !!strip &&
            getComputedStyle(strip)
                .getPropertyValue(TALL_SHEET_PROPERTY)
                .trim() === '1'
        );
    }

    private boundary(edge: 'start' | 'stop'): number | null {
        const program = this.shownProgram();
        if (!program) {
            return null;
        }
        const ms = getProgramTimeMs(
            program[edge],
            edge === 'start' ? program.startTimestamp : program.stopTimestamp,
            this.offsetMinutes()
        );
        return Number.isFinite(ms) ? ms : null;
    }
}
