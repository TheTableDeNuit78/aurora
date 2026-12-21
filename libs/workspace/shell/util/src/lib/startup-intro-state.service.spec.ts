import { TestBed } from '@angular/core/testing';
import {
    provideStartupIntro,
    StartupIntroStateService,
} from './startup-intro-state.service';

/** Lets the intro's promise callbacks run. */
const settle = () => new Promise<void>((done) => setTimeout(done, 0));

describe('StartupIntroStateService', () => {
    it('is not playing when no intro was handed over', () => {
        TestBed.configureTestingModule({});
        expect(TestBed.inject(StartupIntroStateService).playing()).toBe(false);
    });

    it('plays from the start until the intro has finished', async () => {
        let end: () => void = () => undefined;
        const finished = new Promise<void>((done) => (end = done));
        TestBed.configureTestingModule({
            providers: [provideStartupIntro(finished)],
        });
        const intro = TestBed.inject(StartupIntroStateService);

        expect(intro.playing()).toBe(true);
        await settle();
        expect(intro.playing()).toBe(true);

        end();
        await settle();
        expect(intro.playing()).toBe(false);
    });

    it('an intro that failed never holds the page', async () => {
        const failed = Promise.reject(new Error('chunk failed'));
        TestBed.configureTestingModule({
            providers: [provideStartupIntro(failed)],
        });
        const intro = TestBed.inject(StartupIntroStateService);

        await settle();
        expect(intro.playing()).toBe(false);
    });
});
