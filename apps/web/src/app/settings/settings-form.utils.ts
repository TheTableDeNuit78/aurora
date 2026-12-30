import { normalizeAgeRatingCountry } from '@iptvnator/shared/interfaces/age-rating';
import {
    FormArray,
    FormBuilder,
    FormControl,
    FormGroup,
    Validators,
} from '@angular/forms';
import {
    BAR_SCREEN_DEFAULT_ORDER,
    type BarScreenKey,
    CoverSize,
    DASHBOARD_RAIL_DEFAULT_ORDER,
    type DashboardRailKey,
    DEFAULT_APP_LANGUAGE,
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    DEFAULT_TMDB_SETTINGS,
    EpgViewMode,
    normalizeBarOrder,
    normalizeDashboardRailOrder,
    normalizeDashboardRailsSettings,
    normalizeEpgOffsetMinutes,
    normalizePhoneUpdatePeriod,
    normalizePreferredTrackLanguage,
    normalizeStartPictureFormat,
    normalizeStartupWindowMode,
    normalizeXtreamUpdatePeriod,
    phoneApp,
    Settings,
    type StartPictureFormat,
    StartupBehavior,
    StartupWindowMode,
    StreamFormat,
    validateEpgSourceReferenceControl,
    VideoPlayer,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';

/**
 * An EPG source is a remote XMLTV link or a local file (absolute path or
 * `file:` URL); the accepted shapes live in `@iptvnator/shared/interfaces`
 * so the playlist dialog validates identically.
 */
export function createEpgUrlControl(value = ''): FormControl<string | null> {
    return new FormControl(value, [validateEpgSourceReferenceControl]);
}

export function createSettingsForm(
    formBuilder: FormBuilder,
    supportsEpg: boolean,
    supportsEpgDisplay = supportsEpg
) {
    const form = formBuilder.group({
        player: [VideoPlayer.Html5Player],
        webPlayerSharedControls: true,
        detailTrailerBackdrop: false,
        seriesAutoplay: true,
        playerUpNextRail: true,
        playerUpNextCard: true,
        fullscreenChannelPanel: true,
        vodAutoFailover: false,
        // Idea 36 (C105): « none », the stream's own default track.
        preferredAudioLanguage: '',
        preferredSubtitleLanguage: '',
        // Idea 4: the whole picture, until another one is picked.
        filmPictureFormat: 'no' as StartPictureFormat,
        seriesPictureFormat: 'no' as StartPictureFormat,
        channelPictureFormat: 'no' as StartPictureFormat,
        m3uVodDetails: true,
        ageRatingCountry: 'auto',
        ...(supportsEpg
            ? { epgUrl: new FormArray<FormControl<string | null>>([]) }
            : {}),
        streamFormat: StreamFormat.AutoStreamFormat,
        language: DEFAULT_APP_LANGUAGE,
        showCaptions: false,
        subtitlesWhenMuted: true,
        subtitlesAfterBack: true,
        showDashboard: true,
        dashboardRails: formBuilder.group({
            hero: DEFAULT_DASHBOARD_RAILS_SETTINGS.hero,
            continueWatching: DEFAULT_DASHBOARD_RAILS_SETTINGS.continueWatching,
            liveFavorites: DEFAULT_DASHBOARD_RAILS_SETTINGS.liveFavorites,
            recentlyWatchedLive:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.recentlyWatchedLive,
            upcomingEpisodes: DEFAULT_DASHBOARD_RAILS_SETTINGS.upcomingEpisodes,
            favoriteMoviesAndSeries:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.favoriteMoviesAndSeries,
            xtreamRecentlyAdded:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.xtreamRecentlyAdded,
            tmdbTrending: DEFAULT_DASHBOARD_RAILS_SETTINGS.tmdbTrending,
            tmdbRecommendations:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.tmdbRecommendations,
        }),
        // Idea 195: a control of its own, like `barOrder` below.
        dashboardRailOrder: new FormControl<DashboardRailKey[]>(
            [...DASHBOARD_RAIL_DEFAULT_ORDER],
            { nonNullable: true }
        ),
        startupBehavior: StartupBehavior.FirstView,
        startupWindowMode: 'normal' as StartupWindowMode,
        stripCountryPrefix: false,
        showLiveSectionTitles: false,
        oneLinePerChannel: true,
        showStalkerPortals: false,
        portalConnectivityGuard: true,
        waitDuringGames: true,
        showFrenchContentOnly: true,
        coverSize: 'medium' as CoverSize,
        showCoverTitles: true,
        // Idea 4 (4-20): a control of its own — a bare array here would be
        // read as [value, validators].
        barOrder: new FormControl<BarScreenKey[]>(
            [...BAR_SCREEN_DEFAULT_ORDER],
            { nonNullable: true }
        ),
        ...(supportsEpg ? { preferUploadedEpgOverXtream: false } : {}),
        // View mode and offset shape every guide, a portal's own included.
        ...(supportsEpgDisplay
            ? {
                  epgEnabled: true,
                  epgViewMode: 'timeline' as EpgViewMode,
                  epgOffsetMinutes: new FormControl<number>(0, [
                      Validators.required,
                      Validators.min(-720),
                      Validators.max(720),
                      Validators.pattern(/^-?\d+$/),
                  ]),
              }
            : {}),
        tmdb: formBuilder.group({
            enabled: DEFAULT_TMDB_SETTINGS.enabled,
            apiKey: DEFAULT_TMDB_SETTINGS.apiKey ?? '',
        }),
    });
    const syncEpgControls = (enabled: boolean): void => {
        for (const name of [
            'epgUrl',
            'epgViewMode',
            'epgOffsetMinutes',
            'preferUploadedEpgOverXtream',
        ]) {
            const control = form.get(name);
            if (enabled) control?.enable({ emitEvent: false });
            else control?.disable({ emitEvent: false });
        }
    };
    form.get('epgEnabled')?.valueChanges.subscribe((enabled) =>
        syncEpgControls(enabled !== false)
    );
    return form;
}

export type SettingsForm = ReturnType<typeof createSettingsForm>;

/**
 * The setting « Nouveautés » edits here: the phone app has its own (4.43). The
 * other one is not in the form: a PC's choice, brought by the Firebase backup,
 * neither shows nor counts as changed on the phone, and stays as it is.
 */
export const updatePeriodSetting = () =>
    phoneApp() ? 'phoneUpdatePeriod' : 'xtreamUpdatePeriod';

/**
 * « Nouveautés » (3R-NOUVEAUTES-REGLAGE, C369 1 d) beside
 * `createSettingsForm`'s controls: staged, discarded, counted and saved like
 * them (`save`). Outside that form's type, which the page and its sections
 * share: read by its name.
 */
export function withXtreamUpdatePeriod(form: SettingsForm): SettingsForm {
    (form as FormGroup).addControl(
        updatePeriodSetting(),
        new FormControl<XtreamUpdatePeriod>(phoneApp() ? '24h' : '1h', {
            nonNullable: true,
        }),
        { emitEvent: false }
    );
    return form;
}

/** What `withXtreamUpdatePeriod`'s control says, to save. */
export function chosenUpdatePeriod(
    form: SettingsForm
): Pick<Settings, ReturnType<typeof updatePeriodSetting>> {
    const chosen: unknown = form.get(updatePeriodSetting())?.value;
    return phoneApp()
        ? { phoneUpdatePeriod: normalizePhoneUpdatePeriod(chosen) }
        : { xtreamUpdatePeriod: normalizeXtreamUpdatePeriod(chosen) };
}

export function applyEpgUrlsToFormArray(
    epgUrl: FormArray,
    epgUrls: string[] | string
): void {
    const urls = Array.isArray(epgUrls) ? epgUrls : [epgUrls];
    const filteredUrls = urls
        .map((url) => url.trim())
        .filter((url) => url !== '');

    const disabled = epgUrl.disabled;
    filteredUrls.forEach((url) => {
        const control = createEpgUrlControl(url);
        if (disabled) control.disable({ emitEvent: false });
        epgUrl.push(control);
    });
}

export function createSettingsFromFormValue(
    settingsForm: SettingsForm,
    currentSettings: Settings
): Settings {
    const value = settingsForm.getRawValue();
    const epgUrl = Array.isArray(value.epgUrl)
        ? value.epgUrl.filter((url): url is string => typeof url === 'string')
        : (currentSettings.epgUrl ?? []);

    return {
        player: value.player ?? VideoPlayer.Html5Player,
        webPlayerSharedControls: value.webPlayerSharedControls ?? true,
        detailTrailerBackdrop: value.detailTrailerBackdrop ?? false,
        seriesAutoplay: value.seriesAutoplay !== false,
        playerUpNextRail: value.playerUpNextRail ?? true,
        playerUpNextCard: value.playerUpNextCard ?? true,
        fullscreenChannelPanel: value.fullscreenChannelPanel ?? true,
        vodAutoFailover: value.vodAutoFailover ?? false,
        preferredAudioLanguage: normalizePreferredTrackLanguage(
            value.preferredAudioLanguage
        ),
        preferredSubtitleLanguage: normalizePreferredTrackLanguage(
            value.preferredSubtitleLanguage
        ),
        filmPictureFormat: normalizeStartPictureFormat(value.filmPictureFormat),
        seriesPictureFormat: normalizeStartPictureFormat(
            value.seriesPictureFormat
        ),
        channelPictureFormat: normalizeStartPictureFormat(
            value.channelPictureFormat
        ),
        m3uVodDetails: value.m3uVodDetails ?? true,
        ageRatingCountry: normalizeAgeRatingCountry(value.ageRatingCountry),
        streamFormat: value.streamFormat ?? StreamFormat.AutoStreamFormat,
        language: value.language ?? DEFAULT_APP_LANGUAGE,
        showCaptions: value.showCaptions ?? false,
        subtitlesWhenMuted: value.subtitlesWhenMuted !== false,
        subtitlesAfterBack: value.subtitlesAfterBack !== false,
        showDashboard: value.showDashboard ?? true,
        dashboardRails: normalizeDashboardRailsSettings(value.dashboardRails),
        dashboardRailOrder: normalizeDashboardRailOrder(
            value.dashboardRailOrder
        ),
        startupBehavior: value.startupBehavior ?? StartupBehavior.FirstView,
        startupWindowMode: normalizeStartupWindowMode(value.startupWindowMode),
        stripCountryPrefix: value.stripCountryPrefix ?? false,
        showLiveSectionTitles: value.showLiveSectionTitles === true,
        oneLinePerChannel: value.oneLinePerChannel !== false,
        showStalkerPortals: value.showStalkerPortals === true,
        portalConnectivityGuard: value.portalConnectivityGuard !== false,
        waitDuringGames: value.waitDuringGames !== false,
        showFrenchContentOnly: value.showFrenchContentOnly !== false,
        coverSize: value.coverSize ?? 'medium',
        showCoverTitles: value.showCoverTitles !== false,
        barOrder: normalizeBarOrder(value.barOrder),
        epgEnabled: value.epgEnabled ?? currentSettings.epgEnabled ?? true,
        epgUrl,
        preferUploadedEpgOverXtream:
            value.preferUploadedEpgOverXtream ??
            currentSettings.preferUploadedEpgOverXtream ??
            false,
        epgViewMode:
            value.epgViewMode ?? currentSettings.epgViewMode ?? 'timeline',
        epgOffsetMinutes: normalizeEpgOffsetMinutes(
            value.epgOffsetMinutes ?? currentSettings.epgOffsetMinutes
        ),
        trustedPrivateNetworkEpgUrls:
            currentSettings.trustedPrivateNetworkEpgUrls ?? [],
        trustedInsecureTlsHosts: currentSettings.trustedInsecureTlsHosts ?? [],
        tmdb: {
            enabled: value.tmdb?.enabled ?? DEFAULT_TMDB_SETTINGS.enabled,
            apiKey: value.tmdb?.apiKey?.trim() ?? '',
        },
    };
}
