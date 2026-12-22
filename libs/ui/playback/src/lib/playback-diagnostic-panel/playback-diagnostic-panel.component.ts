import { DOCUMENT } from '@angular/common';
import { version as appVersion } from '@package';
import {
    createDiagnosticReport,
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
    signal,
    input,
    output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
    type PlaybackRecommendation,
    type PlaybackRecommendationTarget,
} from '@iptvnator/playback/util';
import { StreamProbeService } from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import {
    getDiagnosticCodecHint,
    getDiagnosticDescriptionKey,
    getDiagnosticDetails,
    getDiagnosticTitleKey,
    namesAccountInUse,
    ACCOUNT_IN_USE,
    PROVIDER_SILENT,
    PROVIDER_UNREACHABLE,
} from './playback-diagnostic-view.util';
import {
    getRecommendationIcon,
    getRecommendationKey,
    getRecommendationLabelKey,
    getRecommendationParams,
    getRecommendationReasonKey,
    getRecommendationTestId,
    isTemporaryBuiltInRecommendation,
} from './playback-recommendation-view.util';

/** How many recovery options the error screen shows before it stops helping. */
const ERROR_SCREEN_ALTERNATIVES = 5;

/**
 * The failures a server that lets no connection in gives (measured in the
 * app's Chromium on 10 Dec 2026: a refused load is a native 4, read as
 * « container »; lecteur-mkv/mesure-chromium) — never a decode, a codec or a
 * DRM error, which had the file's bytes.
 */
const TRANSPORT_FAILURES: ReadonlySet<string> = new Set([
    PlaybackDiagnosticCode.NetworkError,
    PlaybackDiagnosticCode.UnsupportedContainer,
    PlaybackDiagnosticCode.UnknownPlaybackError,
    PlaybackDiagnosticCode.BrowserAccessError,
]);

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
    readonly alternativeSources = input<readonly VodSourceDescriptor[]>([]);
    readonly pending = input(false);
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

    private readonly probes = inject(StreamProbeService);
    /**
     * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le
     * meme probleme sur pc quand je fais juste reprendre »): after this
     * failure the host asked the provider's server (C425 B: a title failing
     * before its first picture) and it let no connection in — the cause,
     * said instead of the file's container. After `providerSilent`: a
     * server that answers without a byte did answer.
     */
    readonly providerUnreachable = computed(
        () =>
            !this.providerSilent() &&
            TRANSPORT_FAILURES.has(this.diagnostic().code) &&
            this.probes.isUnreachable(this.playback().streamUrl)
    );

    readonly retryRequested = output<void>();
    readonly playerRequested = output<PlaybackRecommendationTarget>();
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();

    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    constructor() {
        afterRenderEffect(() => {
            this.host.dispatchEvent(
                new CustomEvent('iptvnator:playback-issue', {
                    bubbles: true,
                    detail: { code: this.diagnostic().code },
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
    }

    private readonly document = inject(DOCUMENT);
    private readonly copyResult = signal<{
        issue: PlaybackDiagnostic;
        success: boolean;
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
        return result.success
            ? 'PLAYBACK_DIAGNOSTICS.REPORT_COPIED'
            : 'PLAYBACK_DIAGNOSTICS.COPY_FAILED';
    });

    onReportCopied(success: boolean): void {
        this.copyResult.set({ issue: this.diagnostic(), success });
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

    readonly getDiagnosticTitleKey = getDiagnosticTitleKey;

    titleKey(issue: PlaybackDiagnostic): string {
        if (this.providerSilent()) return `${PROVIDER_SILENT}.TITLE`;
        if (this.providerUnreachable()) return `${PROVIDER_UNREACHABLE}.TITLE`;
        return namesAccountInUse(issue, this.accountInUse())
            ? `${ACCOUNT_IN_USE}.TITLE`
            : getDiagnosticTitleKey(issue);
    }
    readonly getDiagnosticCodecHint = getDiagnosticCodecHint;
    readonly getDiagnosticDetails = getDiagnosticDetails;
    readonly getRecommendationKey = getRecommendationKey;
    readonly getRecommendationLabelKey = getRecommendationLabelKey;
    readonly getRecommendationTestId = getRecommendationTestId;
    readonly getRecommendationIcon = getRecommendationIcon;
    readonly getRecommendationParams = getRecommendationParams;
    readonly isTemporaryBuiltInRecommendation =
        isTemporaryBuiltInRecommendation;
    getDiagnosticDescriptionKey(issue: PlaybackDiagnostic): string {
        if (this.providerSilent()) return `${PROVIDER_SILENT}.DESCRIPTION`;
        if (this.providerUnreachable())
            return `${PROVIDER_UNREACHABLE}.DESCRIPTION`;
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
            if (this.providerSilent()) return `${PROVIDER_SILENT}.RETRY_HINT`;
            if (this.providerUnreachable())
                return `${PROVIDER_UNREACHABLE}.RETRY_HINT`;
            if (namesAccountInUse(this.diagnostic(), this.accountInUse()))
                return `${ACCOUNT_IN_USE}.RETRY_HINT`;
        }
        return getRecommendationReasonKey(offer.reason);
    }

    activate(recommendation: PlaybackRecommendation): void {
        if (this.pending()) {
            return;
        }
        switch (recommendation.action) {
            case 'retry':
                this.retryRequested.emit();
                return;
            case 'player':
                this.playerRequested.emit(recommendation.target);
                return;
            case 'alternative-source':
                return;
        }
    }
}
