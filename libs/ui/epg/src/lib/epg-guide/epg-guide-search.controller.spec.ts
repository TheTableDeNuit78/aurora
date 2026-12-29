import { EpgGuideSearchHit } from './epg-guide-source';
import { EpgGuideSearchController } from './epg-guide-search.controller';

describe('EpgGuideSearchController', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const match: EpgGuideSearchHit = {
        channelId: 'synthetic',
        program: {
            channel: 'synthetic',
            title: 'Synthetic Programme',
            start: '2026-11-10T10:00:00Z',
            stop: '2026-11-10T11:00:00Z',
            desc: null,
            category: null,
        },
    };

    // The lock of the cause (5-GUIDE-RECHERCHE-CHAQUE-LETTRE-F1).
    it('asks at each letter, keeps the last answer until the next one, and says when the typing pauses', async () => {
        const next = { ...match, channelId: 'next' };
        const asked: string[] = [];
        const paused: string[] = [];
        let answer!: (hits: EpgGuideSearchHit[]) => void;
        let finish!: (hits: EpgGuideSearchHit[]) => void;
        const controller = new EpgGuideSearchController(
            (term, _signal, report, typed) => {
                asked.push(term);
                answer = (matches) => report({ matches, checked: 0, total: 3 });
                void typed.then(() => paused.push(term));
                return new Promise((resolve) => (finish = resolve));
            }
        );
        controller.setQuery('new');
        expect(asked).toEqual(['new']);
        answer([match]);
        controller.setQuery('news');
        // A space more is the same word: nothing is asked again.
        controller.setQuery('news ');
        expect(controller.query()).toBe('news ');
        expect(asked).toEqual(['new', 'news']);
        expect(controller.results()).toEqual([match]);
        expect(controller.status()).toBe('loading');
        answer([next]);
        expect(controller.results()).toEqual([next]);
        await jest.advanceTimersByTimeAsync(299);
        expect(paused).toEqual([]);
        await jest.advanceTimersByTimeAsync(1);
        expect(paused).toEqual(['news']);
        expect(controller.results()).toEqual([next]);
        finish([next]);
        await jest.advanceTimersByTimeAsync(0);
        expect(controller.status()).toBe('idle');

        // Nothing answers this one: the old lines leave at the pause, and the
        // wait is said then only (above them, it would push them at a letter).
        controller.setQuery('newsx');
        await jest.advanceTimersByTimeAsync(299);
        expect(controller.results()).toEqual([next]);
        expect(controller.status()).toBe('idle');
        await jest.advanceTimersByTimeAsync(1);
        expect(controller.results()).toEqual([]);
        expect(controller.status()).toBe('loading');

        // Answered before the pause: nothing is waited for after it.
        controller.setQuery('newsy');
        finish([match]);
        await jest.advanceTimersByTimeAsync(300);
        expect(controller.results()).toEqual([match]);
        expect(controller.status()).toBe('idle');
        expect(paused).toEqual(['news', 'newsx']);
        controller.setQuery('newsx');

        // Asked again (another scope), then the field emptied: at once.
        answer([match]);
        controller.setQuery('newsx');
        expect(controller.results()).toEqual([]);
        answer([match]);
        controller.setQuery('n');
        expect(controller.results()).toEqual([]);
        expect(controller.status()).toBe('idle');
        controller.destroy();
    });

    it('publishes matches and progress while the provider is still scanning', async () => {
        let finish!: (hits: EpgGuideSearchHit[]) => void;
        const controller = new EpgGuideSearchController((...[, , report]) => {
            report({ matches: [match], checked: 1, total: 4000 });
            return new Promise((resolve) => (finish = resolve));
        });
        controller.setQuery('sample');
        await jest.advanceTimersByTimeAsync(300);
        expect(controller.results()).toEqual([match]);
        expect(controller.progress()).toEqual({ checked: 1, total: 4000 });
        expect(controller.status()).toBe('loading');
        finish([match]);
        await Promise.resolve();
        expect(controller.status()).toBe('idle');
        expect(controller.progress()).toBeNull();
        controller.destroy();
    });

    it('cancels superseded and destroyed searches, including when the same term is typed again', async () => {
        const complete: Array<(hits: EpgGuideSearchHit[]) => void> = [];
        const signals: AbortSignal[] = [];
        const controller = new EpgGuideSearchController((_term, signal) => {
            signals.push(signal);
            return new Promise((resolve) => complete.push(resolve));
        });
        controller.setQuery('sample');
        await jest.advanceTimersByTimeAsync(300);
        controller.setQuery('another');
        controller.setQuery('sample');
        await jest.advanceTimersByTimeAsync(300);
        expect(signals[0].aborted).toBe(true);
        complete[0]([]);
        await Promise.resolve();
        expect(controller.status()).toBe('loading');
        controller.destroy();
        expect(signals[1].aborted).toBe(true);
        complete[1]([]);
        await Promise.resolve();
        expect(controller.results()).toEqual([]);
    });

    it('distinguishes a failed provider search from a successful search with no results', async () => {
        const search = jest
            .fn<Promise<EpgGuideSearchHit[]>, unknown[]>()
            .mockResolvedValueOnce([match])
            .mockRejectedValue(new Error('synthetic outage'));
        const controller = new EpgGuideSearchController(search);
        controller.setQuery('sampl');
        await jest.advanceTimersByTimeAsync(0);
        expect(controller.results()).toEqual([match]);
        controller.setQuery('sample');
        await jest.advanceTimersByTimeAsync(300);
        expect(controller.status()).toBe('error');
        expect(controller.results()).toEqual([]);
        search.mockResolvedValue([]);
        controller.setQuery('sample');
        await jest.advanceTimersByTimeAsync(300);
        expect(controller.status()).toBe('idle');
        expect(controller.results()).toEqual([]);
        controller.destroy();
    });
});
