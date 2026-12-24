import type { ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { FILM_WANTED, type FilmWanted } from '../player-controls/film-wanted';
import { StubHtmlVideoPlayerComponent } from './web-player-view.spec-stubs';

export const FILM = 'https://example.com/movie/u/p/42.mkv';

/** The screen of a film that plays, then is cut: what it does, what it shows. */
export function cutFilmScreen(fixture: () => ComponentFixture<unknown>) {
    function player(): StubHtmlVideoPlayerComponent {
        return fixture().debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
    }

    /** Where its `<video>` stands. */
    function stage(): HTMLElement {
        return fixture().debugElement.query(
            By.css('[data-test-id="stub-html-player"]')
        ).nativeElement;
    }

    function plays(currentTime: number): void {
        player().timeUpdate.emit({
            currentTime,
            duration: 8861,
            playing: true,
        });
        fixture().detectChanges();
    }

    function cut(change: Partial<PlaybackDiagnostic> = {}): void {
        player().playbackIssue.emit({ ...issue(), ...change });
        fixture().detectChanges();
    }

    function cutInPause(): void {
        cut({
            moment: {
                phase: 'play',
                positionSeconds: 60,
                durationSeconds: 8861,
                positionBuffered: false,
                paused: true,
            },
        });
    }

    /** « Lecture », as the `<video>` says it: the event does not bubble. */
    function pressPlay(): void {
        stage().dispatchEvent(new Event('play'));
        fixture().detectChanges();
    }

    /** A button wants the film on: true, it may move at once. */
    function wants(
        go: () => void,
        closed: PlaybackDiagnostic | null = issue()
    ): boolean {
        const wanted = new CustomEvent<FilmWanted>(FILM_WANTED, {
            bubbles: true,
            cancelable: true,
            detail: { go, ...(closed ? { closed } : {}) },
        });
        const goes = stage().dispatchEvent(wanted);
        fixture().detectChanges();
        return goes;
    }

    function panel(): PlaybackDiagnosticPanelComponent {
        return fixture().debugElement.query(
            By.directive(PlaybackDiagnosticPanelComponent)
        ).componentInstance as PlaybackDiagnosticPanelComponent;
    }

    function words(): string | undefined {
        return (fixture().nativeElement as HTMLElement)
            .querySelector('.web-player-reconnecting__text')
            ?.textContent?.trim()
            .split('.')
            .pop();
    }

    function stopButton(): HTMLButtonElement | null {
        return (fixture().nativeElement as HTMLElement).querySelector(
            '[data-test-id="player-reconnecting-stop"]'
        );
    }

    function shown(): { round: boolean; panel: boolean } {
        const host = fixture().nativeElement as HTMLElement;
        return {
            round: !!host.querySelector('[data-test-id="player-reconnecting"]'),
            panel: !!host.querySelector(
                '[data-test-id="playback-diagnostic-banner"]'
            ),
        };
    }

    return {
        player,
        stage,
        plays,
        cut,
        cutInPause,
        pressPlay,
        wants,
        panel,
        words,
        stopButton,
        shown,
    };
}

/** What his phone reported on 22 Dec 2026 at 21:24 (#2622). */
export function issue(): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        source: PlaybackDiagnosticSource.Native,
        sourceUrl: FILM,
        container: 'mkv',
        player: 'html5',
        audioCodecs: [],
        videoCodecs: [],
        nativeErrorCode: 2,
        nativeErrorMessage: 'PIPELINE_ERROR_READ',
        sourceReadBefore: true,
        moment: {
            phase: 'play',
            positionSeconds: 2918.4,
            durationSeconds: 8861,
            positionBuffered: false,
        },
    };
}
