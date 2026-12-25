import { ComponentFixture } from '@angular/core/testing';
import { afterTheImage } from '@iptvnator/pipes';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { of, Subject } from 'rxjs';
import type { EpgGuideChannel } from './epg-guide-source';

export function channel(
    id: string,
    epgKey: string | null = id,
    number = 1
): EpgGuideChannel {
    return { id, number, name: `Channel ${id}`, logoUrl: null, epgKey };
}

export function nowProgram(channelId: string): EpgProgram {
    const start = new Date(Date.now() - 10 * 60_000);
    const stop = new Date(Date.now() + 20 * 60_000);
    return {
        start: start.toISOString(),
        stop: stop.toISOString(),
        channel: channelId,
        title: `${channelId} now`,
        desc: null,
        category: null,
    };
}

export function keydown(key: string, target?: EventTarget): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    if (target) {
        Object.defineProperty(event, 'target', { value: target });
    }
    return event;
}

export async function settle(
    fixture: ComponentFixture<unknown>
): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
}

export function tomorrowNoon(channelId: string): EpgProgram {
    const noon = new Date();
    noon.setDate(noon.getDate() + 1);
    noon.setHours(12, 0, 0, 0);
    return {
        ...nowProgram(channelId),
        start: noon.toISOString(),
        stop: new Date(noon.getTime() + 3_600_000).toISOString(),
    };
}

/** Its image is on screen, and what waited for it has come. */
export async function pastTheImage(
    fixture: ComponentFixture<unknown>
): Promise<void> {
    await settle(fixture);
    await new Promise<void>((done) => afterTheImage(window, done));
    await settle(fixture);
}

export function rowsDrawn(fixture: ComponentFixture<unknown>): number[] {
    return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
            'app-epg-guide-row'
        ),
        (row) => Number(row.getAttribute('aria-rowindex'))
    );
}

/** How many rows a change draws at once, then once its image is there. */
export async function rowsDrawnBy(
    fixture: ComponentFixture<unknown>,
    change: () => void
): Promise<[number, number]> {
    change();
    fixture.detectChanges();
    const first = rowsDrawn(fixture).length;
    await pastTheImage(fixture);
    return [first, rowsDrawn(fixture).length];
}

/** Every word is its own key. */
export function untranslated() {
    return {
        currentLang: 'en',
        defaultLang: 'en',
        // Plain subjects: `TranslatePipe` reads `event.lang` off every
        // emission, so a replayed `null` would throw inside its subscriber on
        // the first render.
        onLangChange: new Subject(),
        onTranslationChange: new Subject(),
        onDefaultLangChange: new Subject(),
        instant: (key: string) => key,
        get: (key: string) => of(key),
        stream: (key: string) => of(key),
    };
}
