import { bootstrapApplication } from '@angular/platform-browser';
import { resolveRestoredRendererRoute } from '@iptvnator/shared/interfaces';
import { registerAppDateLocale } from './app/app-date-locales';
import { AppComponent } from './app/app.component';
import { appConfig, getInitialLanguage } from './app/app.config';
import { applyEarlyTheme } from './app/early-theme';
import { dropSplash, shouldPlayStartupIntro } from './app/intro/intro-gate';
import {
    leftSourceConnection,
    prepareSourceConnection,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { provideStartupIntro } from '@iptvnator/workspace/shell/util';
import { pinBaseHref } from './pin-base-href';
import { preparePlayerLoading } from './player-loading-rollback';
import {
    QR_SYNC_PENDING_KEY,
    enableSyncAfterQr,
    pairFromQr,
    reloadOnQrCode,
    syncLoaders,
} from './qr-pairing';

// First, before anything navigates (the router, the reload hand-off below):
// a relative `<base>` would follow every route change (`pin-base-href.ts`).
pinBaseHref(document);
// The first frame in Aurora's colours and typeface (`early-theme.ts`).
applyEarlyTheme(window);
// The mobile app asks its PC for nothing (4.51), nor joins one: a page served
// by the PC does.
const pcPage = !window.electron && !('AuroraPhone' in window);
// The PC's copied address pasted into this open tab joins too (T3).
if (pcPage) reloadOnQrCode(window);

const restoredHref = resolveRestoredRendererRoute(
    window.location.href,
    document.baseURI
);
// The startup intro (Hugo, 17 Nov 2026): a lazy chunk played over the page
// while Angular boots underneath; never on a reload or under reduced motion.
const startupIntro = shouldPlayStartupIntro(window, restoredHref !== null)
    ? import('./app/intro/startup-intro')
          .then(({ playStartupIntro }) => playStartupIntro(window))
          .catch(() => undefined)
    : undefined;
// Collection recovery is needed only on a reload, after the lazy view was open.
const rendererRecovery =
    restoredHref === null
        ? undefined
        : import('./renderer-reload').then(({ prepareRendererReload }) =>
              prepareRendererReload(window, restoredHref)
          );
// Where the page was when the phone app was closed, its steps back included
// (`Reopen.java`), then the film that played over them; a failure here must
// never keep the page from opening.
const phoneSteps =
    'AuroraPhone' in window
        ? import('./app/phone-steps')
              .then(({ keepPhoneSteps }) => keepPhoneSteps(window))
              .catch(() => undefined)
        : undefined;
const phoneFilm =
    'AuroraReopenFilm' in window
        ? Promise.all([import('./app/phone-reopen'), phoneSteps])
              .then(([{ reopenPhoneFilm }]) => reopenPhoneFilm(window))
              .catch(() => [])
        : undefined;

// The phone app's copy of what the page keeps (`SettingsCopy.java`): put back
// before anything opens a database, when Android emptied the page. With it, the
// pictures whose site moved (4.66), before the first one is asked.
const phoneCopy =
    'AuroraPhone' in window
        ? import('./app/phone-copy')
              .then(({ openPhoneCopy, showMovedPictures }) => {
                  showMovedPictures(window);
                  return openPhoneCopy(window);
              })
              .catch(() => undefined)
        : undefined;

// Angular ships only English locale data; the preferred language's data is a
// lazy chunk. It is awaited before bootstrapping because the first route
// renders dates with that locale, and a locale without data throws. English
// (the default) resolves immediately.
Promise.all([
    phoneFilm,
    phoneSteps,
    phoneCopy,
    preparePlayerLoading(),
    rendererRecovery,
    registerAppDateLocale(getInitialLanguage()),
    // A phone that scanned the PC's QR joins it first (T3, C237 a).
    (pcPage
        ? pairFromQr(window, window.__IPTVNATOR_CONFIG__?.BACKEND_URL)
        : Promise.resolve(false)
    ).then(() =>
        prepareSourceConnection(window.__IPTVNATOR_CONFIG__?.BACKEND_URL)
    ),
])
    .then(([reopened]) =>
        bootstrapApplication(AppComponent, {
            ...appConfig,
            providers: [
                ...appConfig.providers,
                // What starts on its own waits for the intro to go: the
                // showcase's 6 s (Hugo, 18 Nov 2026 at 02:13).
                ...(startupIntro
                    ? [
                          provideStartupIntro(
                              startupIntro.then((intro) => intro?.finished)
                          ),
                      ]
                    : []),
                ...(reopened ?? []),
            ],
        })
    )
    .then((appRef) => {
        // Favourites, history and Continue watching with the PC (C238 a).
        if (pcPage && localStorage.getItem(QR_SYNC_PENDING_KEY))
            void enableSyncAfterQr(localStorage, syncLoaders(appRef.injector));
        // Where VLC left a film the phone app handed it (`OtherPlayer.java`).
        if ('AuroraPhone' in window) {
            void import('./app/services/phone-other-player.lazy').then(
                ({ hearOtherPlayer }) =>
                    hearOtherPlayer(window, appRef.injector)
            );
            // « Partager » to Aurora (`SharedList.java`).
            void import('./app/services/phone-shared-list').then(
                ({ hearSharedList }) => hearSharedList(window, appRef.injector)
            );
            // Its catalog asked again at night (6.4, `NightUpdate.java`).
            void import('./app/phone-night').then(({ hearNight }) =>
                hearNight(window, appRef.injector)
            );
        }
        // The mobile app linked before 4.52: what it shared stays with it.
        if (leftSourceConnection())
            void import('./app/leave-pc').then(({ leavePc }) =>
                leavePc(syncLoaders(appRef.injector))
            );
        // What an Aurora of before kept of the titles that did not answer.
        void import('./app/forget-muted-titles').then(({ forgetMutedTitles }) =>
            forgetMutedTitles(localStorage)
        );
        // IDEE-199: the journal of errors reads what this console says; the
        // built app alone (`file:`), a developer's console keeps its objects.
        if (window.electron && window.location.protocol === 'file:')
            void import('./app/services/page-errors-in-words').then(
                ({ putErrorsInWords }) => putErrorsInWords(console)
            );
        // C277 b1, idea 122: « Retirer de ton accueil » and his lists of
        // titles, shared with the PC's server.
        if (pcPage)
            void Promise.all([
                import('./app/services/aurora-lists-sync'),
                import('./app/services/source-sync.lazy'),
            ]).then(([{ startAuroraListsSync }, { requestSourceServer }]) =>
                startAuroraListsSync(window, {
                    storage: localStorage,
                    request: requestSourceServer,
                    instanceId: () => sourceConnection()?.instanceId,
                })
            );
        // What the phone reads, told to the PC's server, so the PC's
        // downloads wait while it reads (T3, step 5); and the films cut
        // while the PC was out of reach (C647 B).
        if (pcPage)
            void Promise.all([
                import('./app/services/aurora-playing-report'),
                import('./app/services/playback-cut-report'),
                import('./app/services/source-sync.lazy'),
                import('@iptvnator/ui/playback/playing-streams'),
            ]).then(
                ([
                    { startAuroraPlayingReport },
                    { sendWaitingCuts },
                    { requestSourceServer },
                    { PlayingStreamsService },
                ]) => {
                    const pc = {
                        storage: localStorage,
                        request: requestSourceServer,
                        instanceId: () => sourceConnection()?.instanceId,
                    };
                    void sendWaitingCuts(pc);
                    const streams = appRef.injector.get(PlayingStreamsService);
                    startAuroraPlayingReport(window, {
                        ...pc,
                        playingNow: streams.playingNow,
                        withoutPlaceNow: streams.withoutPlaceNow,
                        seenHere: streams.othersSeen.seenHere,
                        filmNow: streams.filmNow,
                        injector: appRef.injector,
                    });
                }
            );
        // Splash is rendered eagerly by index.html so the user sees something
        // immediately instead of a blank Material-grey background. Once Angular
        // is bootstrapped, AppComponent has rendered and we can drop the
        // splash. requestAnimationFrame ensures the swap happens after the
        // first AppComponent paint, avoiding a flash of empty background
        // between splash removal and Angular's first frame.
        void dropSplash(window, startupIntro);
    })
    .catch((err) => {
        // A startup error must be readable: the intro goes at once.
        void startupIntro?.then((intro) => intro?.remove());
        console.error(err);
        // 4-28: « Aurora n'a pas pu démarrer », its cause and « Réessayer »
        // in place of the splash, which spun for ever; a lazy chunk, so the
        // start carries nothing. If even that chunk cannot come, the splash
        // says it in words.
        import('./startup-failure')
            .then(({ showStartupFailure }) =>
                showStartupFailure(document, err, getInitialLanguage(), () =>
                    window.location.reload()
                )
            )
            .catch(() => {
                const splash = document.getElementById('initial-splash');
                if (splash) splash.textContent = 'Aurora n’a pas pu démarrer.';
            });
    });
