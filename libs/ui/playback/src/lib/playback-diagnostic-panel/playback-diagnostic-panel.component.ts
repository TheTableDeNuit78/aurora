import { DOCUMENT } from '@angular/common';
import { version as appVersion } from '@package';
import {
    createDiagnosticReport,
    type DiagnosticCutFacts,
    type DiagnosticProviderFacts,
} from './playback-diagnostic-report.util';
import {
    asksBrowserSupport,
    mergeBrowserSupport,
    probeBrowserDecoding,
    probeBrowserMediaSupport,
    type BrowserMediaSupport,
} from './playback-diagnostic-browser-support.util';
import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    ElementRef,
    Component,
    computed,
    effect,
    inject,
    Injector,
    signal,
    input,
    output,
    untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
    type PlaybackRecommendation,
} from '@iptvnator/playback/util';
import {
    DownloadsService,
    downloadsOnPhone,
    NetworkStatusService,
    StreamProbeService,
    StreamRefusalService,
} from '@iptvnator/services';
import { PcLibraryService } from '@iptvnator/services/pc-library';
import {
    comingFilmRest,
    internetWorks,
    pcLibraryFileId,
    phoneApp,
    phoneHandedFilm,
    type ResolvedPortalPlayback,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import { ControlsChannelButtons } from '../player-controls/controls-channel-buttons';
import { PLAYER_CHANNEL_ZAP } from '../player-controls/player-channel-zap';
import { wordsFor } from './playback-diagnostic-app-words.util';
import {
    getDiagnosticCodecHint,
    getDiagnosticDescriptionKey,
    getDiagnosticDetails,
    getDiagnosticTitleKey,
    namesAccountInUse,
    ACCOUNT_FULL,
    ACCOUNT_IN_USE,
    PC_SILENT,
    PROVIDER_SILENT,
    PROVIDER_UNREACHABLE,
    REFUSAL,
} from './playback-diagnostic-view.util';
import {
    missesConnection,
    DOWNLOADS_PAGE,
    PLAYBACK_OFFLINE,
    TRANSPORT_FAILURES,
} from './playback-offline.util';
import {
    getRecommendationIcon,
    getRecommendationLabelKey,
    getRecommendationReasonKey,
    getRecommendationTestId,
} from './playback-recommendation-view.util';

/** How many recovery options the error screen shows before it stops helping. */
const ERROR_SCREEN_ALTERNATIVES = 5;

@Component({
    selector: 'app-playback-diagnostic-panel',
    templateUrl: './playback-diagnostic-panel.component.html',
    styleUrl: './playback-diagnostic-panel.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ClipboardModule,
        MatIconModule,
        MatTooltipModule,
        TranslateModule,
        VodSourceRowComponent,
    ],
    host: { class: 'playback-diagnostic-panel' },
})
export class PlaybackDiagnosticPanelComponent {
    readonly diagnostic = input.required<PlaybackDiagnostic>();
    readonly recommendations =
        input.required<readonly PlaybackRecommendation[]>();
    readonly playback = input.required<ResolvedPortalPlayback>();
    /**
     * The app runs on the PC (Electron): a browser access error says « try
     * another version, or copy the URL » there, « copy the URL » in a
     * browser or on the phone. Until U2 of 3R-LECTEURS-P18F-2-3 this was
     * « the bridge opens MPV and VLC », always true on the PC: same text.
     */
    readonly isDesktop = input.required<boolean>();
    readonly playbackExternallyTransferable = input.required<boolean>();
    /** In seconds, where « Réessayer » starts again; 0 for a channel. */
    readonly startTime = input(0);
    readonly alternativeSources = input<readonly VodSourceDescriptor[]>([]);
    readonly pending = input(false);
    /**
     * 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1: the film was cut and no place is
     * left on its account. Said before the provider's silence: it has just
     * answered. « Réessayer » stays — it is « Lancer quand même ».
     */
    readonly accountFull = input(false);
    /**
     * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B): what the app asked and tried
     * for this cut, before the panel; null: this failure is not a cut.
     */
    readonly cut = input<DiagnosticCutFacts | null>(null);
    /**
     * C179 (Hugo, 29 Nov 2026 at 02:27: « Pour dire qu'il y a quelqu'un sur
     * le compte »): the host found somebody else on the account the provider
     * refused this stream on.
     */
    readonly accountInUse = input(false);
    /**
     * C425 B (Hugo, 9 Dec 2026 at 02:30: « erreur a cause du fournisseur »):
     * the host's provider answers this film or episode without a byte (its
     * muted list) — told as the cause; « Réessayer » stays. (MPV or VLC,
     * which would get nothing more, were held back here: since
     * 3R-LECTEURS-HTML5-SEUL-F5 no offer names them.)
     */
    readonly providerSilent = input(false);
    /** A channel, never a replay nor a film. */
    readonly live = input(false);
    /**
     * 4.25: on a phone, the channel before and the one after stay under the
     * finger in front of a dead channel. The controls that hold them leave
     * with the picture, and this card covers the whole player: he had to make
     * it small, then find the list again. Same rule, same list, same keys.
     */
    readonly channels = new ControlsChannelButtons({
        channelZap: inject(PLAYER_CHANNEL_ZAP, { optional: true }),
        state: computed(() => ({ isLive: this.live() })),
        mediaTitle: computed(() => ({ primary: this.playback().title ?? '' })),
        controlsAreVisible: signal(true),
        reveal: () => undefined,
    });

    /**
     * Idea 137: on the phone, a film read from its PC no longer comes: the PC
     * sleeps, Aurora was closed there, or the Wi-Fi went. The provider has no
     * part in it.
     */
    readonly pcSilent = computed(
        () =>
            !!this.playback().localFile &&
            !this.downloads.isAvailable() &&
            this.diagnostic().code === PlaybackDiagnosticCode.NetworkError
    );

    private readonly refusals = inject(StreamRefusalService);
    /**
     * 4.29: the provider refused this title, and its account, asked after the
     * failure, says why — the key of its words. Said before « Rien reçu ».
     */
    readonly refused = computed(() => {
        const reason = this.refusals.reasonOf(this.playback().streamUrl);
        return reason && REFUSAL[reason];
    });

    private readonly probes = inject(StreamProbeService);
    /**
     * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le
     * meme probleme sur pc quand je fais juste reprendre »): after this
     * failure the host asked the provider's server (C425 B: a title failing
     * before its first picture) and it let no connection in — the cause,
     * said instead of the file's container. After `providerSilent`: a
     * server that answers without a byte did answer. A cut film asked its
     * account (C647 B): the only way the phone has to know.
     */
    readonly providerUnreachable = computed(
        () =>
            !this.providerSilent() &&
            TRANSPORT_FAILURES.has(this.diagnostic().code) &&
            (this.cut()?.place === 'unreachable' ||
                this.probes.isUnreachable(this.playback().streamUrl))
    );

    /**
     * 4-27-RESEAU-UN-SEUL-SERVICE-F1: the app's one follower of the network;
     * `offlineSince` is when the device went, not when this panel came.
     */
    private readonly network = inject(NetworkStatusService);
    private readonly downloads = inject(DownloadsService);
    private readonly injector = inject(Injector);
    /**
     * 4-27 (idea 57): the device says it has no network, this stream comes
     * over it, and the failure is one a missing connection gives — the
     * cause, said before every other (a silent or unreachable provider, an
     * account in use: none can be told without a connection). A server that
     * answered since goes first (the old Aurora's rule): it proves the
     * connection. The player still tries; the network back restarts it
     * (idea 37, `whenOnline`).
     */
    readonly offline = computed(
        () =>
            TRANSPORT_FAILURES.has(this.diagnostic().code) &&
            missesConnection(
                this.playback().streamUrl,
                this.network.offlineSince(),
                this.probes
            )
    );
    /**
     * What plays without the internet, offered while it is missing: only
     * where downloads live (the PC), and only when one is on its disk.
     */
    readonly offersDownloads = computed(
        () =>
            this.offline() &&
            this.downloads.isAvailable() &&
            this.downloads
                .downloads()
                .some(
                    (item) =>
                        item.status === 'completed' &&
                        item.fileAvailability !== 'missing'
                )
    );

    /**
     * Idea 130: the file this player could not read, for the system's — once
     * the whole of it is there (idea 131). Idea 137: a file of its PC, the
     * phone cannot open outside; nor one it keeps itself (6.3).
     */
    readonly localFile = computed(() => {
        const file = this.playback().localFile;
        if (!file || !this.downloads.isAvailable() || downloadsOnPhone())
            return undefined;
        const coming = this.downloads
            .downloads()
            .some((row) => row.filePath === file && !!comingFilmRest(row));
        return coming ? undefined : file;
    });

    readonly retryRequested = output<void>();
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();

    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    constructor() {
        // The phone app offers the video to another player (mobile-shell, phone.js):
        // it opens this address, under this title, where this one had stopped, and
        // says where that one did (`film`).
        afterRenderEffect(() => {
            const { code } = this.diagnostic();
            const { streamUrl, title } = untracked(this.playback);
            const film = untracked(() => this.handedFilm());
            this.host.dispatchEvent(
                new CustomEvent('iptvnator:playback-issue', {
                    bubbles: true,
                    detail: {
                        code,
                        url: streamUrl,
                        title,
                        startTime: untracked(this.startTime),
                        film,
                    },
                })
            );
        });
        // 3R-DIAG-NATIF-CANPLAYTYPE-F4: `decodingInfo` answers later; its
        // answer counts only for the diagnostic it was asked for.
        effect(() => {
            const issue = this.diagnostic();
            if (!asksBrowserSupport(issue)) return;
            void probeBrowserDecoding(this.document.defaultView).then(
                (support) => {
                    if (this.diagnostic() === issue) {
                        this.decoding.set({ issue, support });
                    }
                }
            );
        });
        // 4-27-RESEAU-UN-SEUL-SERVICE-F1: each failure reads the device as it
        // is — an « online » Chromium never sent would keep « no connection »
        // up on a working network; an offline that goes on keeps its time.
        effect(() => {
            this.diagnostic();
            untracked(() => this.network.check());
        });
        // 4-27: offline, the list the offer reads is asked again once — the
        // PC checks each file on its disk (library-rescan.ts), as the old
        // Aurora did (D148): a file gone is never offered.
        effect(() => {
            if (!this.offline() || !this.downloads.isAvailable()) return;
            untracked(() => void this.downloads.loadDownloads());
        });
    }

    /** 4-27: the Downloads page, where what is on the disk plays. */
    openDownloads(): void {
        void this.injector.get(Router).navigateByUrl(DOWNLOADS_PAGE);
    }

    /**
     * 4.50: in the phone app, the address goes straight to the phone's other
     * player, never through what it copies: it carries the account's password.
     */
    readonly inApp = phoneApp() !== null;
    readonly wordsFor = wordsFor;
    openInAnotherPlayer(): void {
        const { streamUrl, title } = this.playback();
        phoneApp()?.tell(
            'openExternal',
            streamUrl,
            title ?? '',
            this.startTime(),
            this.handedFilm()
        );
    }

    private handedFilm(): string | null {
        const startTime = this.startTime();
        return phoneHandedFilm({ ...this.playback(), startTime });
    }

    openOutside(localFile: string): void {
        const id = pcLibraryFileId(localFile);
        if (id === null) {
            void this.downloads.playDownload(localFile);
        } else {
            void this.injector.get(PcLibraryService).openOutside(id);
        }
    }

    private readonly document = inject(DOCUMENT);
    private readonly copyResult = signal<{
        issue: PlaybackDiagnostic;
        /** What was copied, in its own words; null when it was not. */
        copied: string | null;
    } | null>(null);
    /**
     * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied
     * diagnostic could not tell the provider from the app): what the host's
     * probe last heard from this address, and what the page knows of it.
     */
    private readonly providerFacts = computed((): DiagnosticProviderFacts => {
        const known = {
            silent: this.providerSilent(),
            accountInUse: this.accountInUse(),
            refusal: this.refusals.reasonOf(this.playback().streamUrl),
            deviceOffline: this.offline(),
            cut: this.cut(),
        };
        // C510 B: on the phone, its PC asks for it (C425 B's ask).
        if (!this.probes.onDemandAvailable)
            return { ...known, probe: 'unavailable' };
        const answer = this.probes.lastAnswer(this.playback().streamUrl);
        if (!answer) return { ...known, probe: 'none' };
        if (answer.unreachable) return { ...known, probe: 'unreachable' };
        return {
            ...known,
            probe: 'answered',
            httpStatus: answer.httpStatus,
            emptyBody: answer.emptyBody,
        };
    });
    /** `decodingInfo`'s later answer, for the diagnostic it was asked for. */
    private readonly decoding = signal<{
        issue: PlaybackDiagnostic;
        support: BrowserMediaSupport;
    } | null>(null);
    /**
     * 3R-DIAG-NATIF-CANPLAYTYPE-F4 (Hugo's phone, 11 Dec 2026 at 23:16: a
     * native 4 on a .mkv his PC reads): for a refusal of the native player,
     * what this browser says it reads — at once, then with `decodingInfo`.
     */
    readonly browserSupport = computed((): BrowserMediaSupport | undefined => {
        const issue = this.diagnostic();
        if (!asksBrowserSupport(issue)) return undefined;
        const now = probeBrowserMediaSupport(this.document.defaultView);
        const later = this.decoding();
        return later?.issue === issue
            ? mergeBrowserSupport(now, later.support)
            : now;
    });
    readonly diagnosticReport = computed(() =>
        createDiagnosticReport(
            this.diagnostic(),
            appVersion,
            this.document.defaultView?.navigator.userAgent ?? '',
            this.providerFacts(),
            this.browserSupport()
        )
    );
    readonly copyStatusKey = computed(() => {
        const result = this.copyResult();
        if (!result || result.issue !== this.diagnostic()) return '';
        return result.copied ?? 'PLAYBACK_DIAGNOSTICS.COPY_FAILED';
    });

    onCopied(success: boolean, copied: string): void {
        this.copyResult.set({
            issue: this.diagnostic(),
            copied: success ? copied : null,
        });
    }

    readonly visibleAlternatives = computed(() =>
        this.alternativeSources().slice(0, ERROR_SCREEN_ALTERNATIVES)
    );
    readonly hiddenAlternativeCount = computed(() =>
        Math.max(
            0,
            this.alternativeSources().length - ERROR_SCREEN_ALTERNATIVES
        )
    );
    /**
     * The offers as the policy ranks them. A silent or unreachable provider
     * once had MPV and VLC filtered out here (they would get nothing more):
     * since 3R-LECTEURS-HTML5-SEUL-F5 (U1) no offer names them, so there is
     * nothing left to filter.
     */
    readonly shownRecommendations = this.recommendations;
    readonly diagnosticHeadlineKey = computed(() => {
        if (this.offline())
            return this.network.signIn()
                ? `${PLAYBACK_OFFLINE}.HEADLINE_SIGN_IN`
                : `${PLAYBACK_OFFLINE}.HEADLINE`;
        if (this.pcSilent()) return `${PC_SILENT}.HEADLINE`;
        if (this.accountFull()) return `${ACCOUNT_FULL}.HEADLINE`;
        const refused = this.refused();
        if (refused) return `${refused}.HEADLINE`;
        if (this.providerSilent())
            return this.playback().contentInfo?.contentType === 'episode'
                ? `${PROVIDER_SILENT}.EPISODE`
                : `${PROVIDER_SILENT}.FILM`;
        if (this.providerUnreachable())
            return `${PROVIDER_UNREACHABLE}.HEADLINE`;
        // U1: the « MPV or VLC below » headline (NATIVE_FALLBACK_TITLE) left
        // with the last offer that could name them.
        return this.playbackExternallyTransferable()
            ? 'PLAYBACK_DIAGNOSTICS.INLINE_FAILURE_TITLE'
            : 'PLAYBACK_DIAGNOSTICS.UNTRANSFERABLE_FAILURE_TITLE';
    });

    titleKey(issue: PlaybackDiagnostic): string {
        if (this.offline()) return `${PLAYBACK_OFFLINE}.TITLE`;
        if (this.pcSilent()) return `${PC_SILENT}.TITLE`;
        if (this.accountFull()) return `${ACCOUNT_FULL}.TITLE`;
        const refused = this.refused();
        if (refused) return `${refused}.TITLE`;
        if (this.providerSilent()) return `${PROVIDER_SILENT}.TITLE`;
        if (this.providerUnreachable()) return `${PROVIDER_UNREACHABLE}.TITLE`;
        return namesAccountInUse(issue, this.accountInUse())
            ? `${ACCOUNT_IN_USE}.TITLE`
            : getDiagnosticTitleKey(issue);
    }
    readonly getDiagnosticCodecHint = getDiagnosticCodecHint;
    readonly getDiagnosticDetails = getDiagnosticDetails;
    readonly getRecommendationLabelKey = getRecommendationLabelKey;
    readonly getRecommendationTestId = getRecommendationTestId;
    readonly getRecommendationIcon = getRecommendationIcon;
    getDiagnosticDescriptionKey(issue: PlaybackDiagnostic): string {
        if (this.offline())
            return this.offersDownloads()
                ? `${PLAYBACK_OFFLINE}.DESCRIPTION_DOWNLOADS`
                : `${PLAYBACK_OFFLINE}.DESCRIPTION`;
        if (this.pcSilent()) return `${PC_SILENT}.DESCRIPTION`;
        if (this.accountFull()) return `${ACCOUNT_FULL}.DESCRIPTION`;
        const refused = this.refused();
        if (refused) return `${refused}.DESCRIPTION`;
        if (this.providerSilent()) return `${PROVIDER_SILENT}.DESCRIPTION`;
        if (this.providerUnreachable())
            return internetWorks()
                ? `${PROVIDER_UNREACHABLE}.DESCRIPTION_ONLY`
                : `${PROVIDER_UNREACHABLE}.DESCRIPTION`;
        if (namesAccountInUse(issue, this.accountInUse()))
            return `${ACCOUNT_IN_USE}.DESCRIPTION`;
        return getDiagnosticDescriptionKey(
            issue,
            this.isDesktop(),
            this.playbackExternallyTransferable()
        );
    }

    /**
     * 3R-REESSAYER-INDICE-INJOIGNABLE-F4 (the 4th window, 10 Dec 2026): the
     * hint under an offer. Under « Réessayer », the cause this panel tells —
     * a provider that lets no connection in, sends nothing, or somebody else
     * on the account — instead of « the error identified no other compatible
     * player », which blamed the player. Same order as the title.
     */
    reasonKeyFor(offer: PlaybackRecommendation): string {
        if (offer.action === 'retry') {
            if (this.offline()) return `${PLAYBACK_OFFLINE}.RETRY_HINT`;
            if (this.pcSilent()) return `${PC_SILENT}.RETRY_HINT`;
            if (this.accountFull()) return `${ACCOUNT_FULL}.RETRY_HINT`;
            const refused = this.refused();
            if (refused) return `${refused}.RETRY_HINT`;
            if (this.providerSilent()) return `${PROVIDER_SILENT}.RETRY_HINT`;
            if (this.providerUnreachable())
                return `${PROVIDER_UNREACHABLE}.RETRY_HINT`;
            if (namesAccountInUse(this.diagnostic(), this.accountInUse()))
                return `${ACCOUNT_IN_USE}.RETRY_HINT`;
        }
        return getRecommendationReasonKey(offer.reason);
    }

    activate(recommendation: PlaybackRecommendation): void {
        if (!this.pending() && recommendation.action === 'retry') {
            this.retryRequested.emit();
        }
    }
}
