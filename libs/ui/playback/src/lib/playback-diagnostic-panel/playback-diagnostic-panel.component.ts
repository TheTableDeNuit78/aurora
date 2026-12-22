import { DOCUMENT } from '@angular/common';
import { version as appVersion } from '@package';
import {
    createDiagnosticReport,
    type DiagnosticProviderFacts,
} from './playback-diagnostic-report.util';
import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    ElementRef,
    Component,
    computed,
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
    getDiagnosticMeta,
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
    isExternalPlayerRecommendation,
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
    readonly supportsManagedExternalPlayers = input.required<boolean>();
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
     * muted list) — told as the cause, and MPV or VLC, which would get
     * nothing more, are not offered; « Réessayer » stays.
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
        if (!this.probes.isAvailable) return { ...known, probe: 'unavailable' };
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
    readonly diagnosticReport = computed(() =>
        createDiagnosticReport(
            this.diagnostic(),
            appVersion,
            this.document.defaultView?.navigator.userAgent ?? '',
            this.providerFacts()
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
    readonly shownRecommendations = computed(() =>
        this.providerSilent() || this.providerUnreachable()
            ? this.recommendations().filter(
                  (offer) => !isExternalPlayerRecommendation(offer)
              )
            : this.recommendations()
    );
    readonly hasExternalPlayerRecommendation = computed(() =>
        this.recommendations().some(isExternalPlayerRecommendation)
    );
    readonly diagnosticHeadlineKey = computed(() => {
        if (this.providerSilent())
            return this.playback().contentInfo?.contentType === 'episode'
                ? `${PROVIDER_SILENT}.EPISODE`
                : `${PROVIDER_SILENT}.FILM`;
        if (this.providerUnreachable())
            return `${PROVIDER_UNREACHABLE}.HEADLINE`;
        // 9b: when retrying is ranked first (a stream the network cut
        // mid-way), the headline says so, even with MPV or VLC below it.
        if (
            this.hasExternalPlayerRecommendation() &&
            this.recommendations()[0]?.action !== 'retry'
        ) {
            return 'PLAYBACK_DIAGNOSTICS.NATIVE_FALLBACK_TITLE';
        }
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
    readonly getDiagnosticMeta = getDiagnosticMeta;
    readonly getDiagnosticCodecHint = getDiagnosticCodecHint;
    readonly getDiagnosticDetails = getDiagnosticDetails;
    readonly getRecommendationKey = getRecommendationKey;
    readonly getRecommendationLabelKey = getRecommendationLabelKey;
    readonly getRecommendationTestId = getRecommendationTestId;
    readonly getRecommendationIcon = getRecommendationIcon;
    readonly getRecommendationParams = getRecommendationParams;
    readonly getRecommendationReasonKey = getRecommendationReasonKey;
    readonly isTemporaryBuiltInRecommendation =
        isTemporaryBuiltInRecommendation;
    readonly isExternalPlayerRecommendation = isExternalPlayerRecommendation;
    getDiagnosticDescriptionKey(issue: PlaybackDiagnostic): string {
        if (this.providerSilent()) return `${PROVIDER_SILENT}.DESCRIPTION`;
        if (this.providerUnreachable())
            return `${PROVIDER_UNREACHABLE}.DESCRIPTION`;
        if (namesAccountInUse(issue, this.accountInUse()))
            return `${ACCOUNT_IN_USE}.DESCRIPTION`;
        return getDiagnosticDescriptionKey(
            issue,
            this.supportsManagedExternalPlayers(),
            this.playbackExternallyTransferable()
        );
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
