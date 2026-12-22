import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    setHeardFrenchLabel,
    titleDisplay,
} from '@iptvnator/shared/interfaces';
import { announceContentLanguageChange } from './content-language-changes';
import {
    noteHeardFrenchTitles,
    provideHeardFrenchLabels,
} from './heard-french-labels';

// Hugo, 20 Dec 2026 at 01:55: « les mettre en français et changer l'étiquette
// en français ».
describe('provideHeardFrenchLabels', () => {
    const host = window as { electron?: unknown };
    const ghosts = 'NL - Synthetic Ghosts (2021)';
    const polder = 'NL - Synthetic Polder (2021)';
    const label = (title: string) => titleDisplay(title).language;
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    let saved: unknown;
    let titles: string[];
    let dbGetHeardFrenchTitles: jest.Mock;

    beforeEach(() => {
        saved = host.electron;
        titles = [ghosts];
        dbGetHeardFrenchTitles = jest.fn(async () => titles);
        host.electron = { dbGetHeardFrenchTitles };
        TestBed.configureTestingModule({
            providers: [provideHeardFrenchLabels()],
        });
        TestBed.inject(ApplicationRef);
    });

    afterEach(() => {
        host.electron = saved;
        setHeardFrenchLabel(null);
    });

    it('asks the database once, at the first title tagged otherwise than in French', async () => {
        // The home page of an account all in French asks nothing: the calls
        // before the first card are counted (journey-baselines.json).
        expect(label('FR - Synthetic Heat (1995)')).toBe('FR');
        expect(label('Synthetic Plain (2020)')).toBeNull();
        await flush();
        expect(dbGetHeardFrenchTitles).not.toHaveBeenCalled();

        expect(label(ghosts)).toBe('NL');
        expect(label(polder)).toBe('NL');
        await flush();
        expect(label(ghosts)).toBe('FR');
        expect(label(polder)).toBe('NL');
        expect(dbGetHeardFrenchTitles).toHaveBeenCalledTimes(1);
    });

    it('reads them again at each change: one more heard, then the option off', async () => {
        label(ghosts);
        await flush();
        titles = [ghosts, polder];
        announceContentLanguageChange();
        // Read again, the last answer still standing meanwhile.
        expect(label(ghosts)).toBe('FR');
        await flush();
        expect(label(polder)).toBe('FR');

        titles = [];
        announceContentLanguageChange();
        label(polder);
        await flush();
        expect(label(ghosts)).toBe('NL');
        expect(label(polder)).toBe('NL');
        expect(dbGetHeardFrenchTitles).toHaveBeenCalledTimes(3);
    });

    it('lets a late answer of an older question go', async () => {
        const answers: ((titles: string[]) => void)[] = [];
        dbGetHeardFrenchTitles.mockImplementation(
            () => new Promise((resolve) => answers.push(resolve))
        );
        label(ghosts);
        announceContentLanguageChange();
        label(ghosts);
        answers[1]([]);
        await flush();
        answers[0]([ghosts]);
        await flush();
        expect(label(ghosts)).toBe('NL');
    });

    it('keeps the provider’s labels when the database does not answer', async () => {
        dbGetHeardFrenchTitles.mockRejectedValue(new Error('closed'));
        label(ghosts);
        await flush();
        expect(label(ghosts)).toBe('NL');
    });

    it('on a phone, follows what each catalog says, one account beside the other', () => {
        host.electron = undefined;
        expect(label(ghosts)).toBe('NL');
        noteHeardFrenchTitles('acc-1:movie', [ghosts]);
        noteHeardFrenchTitles('acc-2:movie', [polder]);
        expect(label(ghosts)).toBe('FR');
        expect(label(polder)).toBe('FR');

        noteHeardFrenchTitles('acc-1:movie', []);
        expect(label(ghosts)).toBe('NL');
        expect(label(polder)).toBe('FR');
    });
});
