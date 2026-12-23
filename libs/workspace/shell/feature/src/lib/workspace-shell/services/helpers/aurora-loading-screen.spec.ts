import {
    auroraLoadingHeadServer,
    auroraLoadingPercent,
    auroraLoadingServerLabel,
    buildAuroraLoadingJournal,
    buildAuroraLoadingSteps,
    type AuroraLoadingStepsInput,
} from './aurora-loading-screen';

const base: AuroraLoadingStepsInput = {
    contentTypes: undefined,
    loadStates: { live: 'loading', vod: 'loading', series: 'loading' },
    activeType: null,
    current: 0,
    total: 0,
    received: {},
    preparing: false,
    hadPreparation: false,
    ready: false,
    inOrder: true,
};

const states = (input: Partial<AuroraLoadingStepsInput>) =>
    buildAuroraLoadingSteps({ ...base, ...input }).map(
        (step) => `${step.key}:${step.state}`
    );

describe('Aurora loading screen steps', () => {
    it('lists the selected types in the order the import runs', () => {
        expect(states({})).toEqual([
            'live:current',
            'vod:waiting',
            'series:waiting',
        ]);
        // The account's selection says "movie"; the store says "vod".
        expect(states({ contentTypes: ['series', 'movie'] })).toEqual([
            'vod:current',
            'series:waiting',
        ]);
    });

    it('follows the type the store is importing, with its share received', () => {
        const steps = buildAuroraLoadingSteps({
            ...base,
            activeType: 'vod',
            current: 250,
            total: 1000,
            received: { live: 64 },
        });
        // Live is done: the loop runs live, movies, series in turn.
        expect(steps.map((s) => `${s.key}:${s.state}`)).toEqual([
            'live:done',
            'vod:current',
            'series:waiting',
        ]);
        expect(steps[0].count).toBe(64);
        expect(steps[1].count).toBe(1000);
        expect(steps[1].fraction).toBe(0.25);
        // 1 done + a quarter of the second, out of 3.
        expect(auroraLoadingPercent(steps, false)).toBe(41);
    });

    it('takes a type the store already marks ready as done', () => {
        expect(
            states({
                loadStates: {
                    live: 'loading',
                    vod: 'ready',
                    series: 'loading',
                },
                activeType: 'live',
            })
        ).toEqual(['live:current', 'vod:done', 'series:waiting']);
    });

    // Idea 111: an account imported again starts with the open page, and
    // what it still holds is about to be replaced.
    it('takes only what is ready as done when the import starts with the open page', () => {
        expect(states({ inOrder: false, activeType: 'series' })).toEqual([
            'live:waiting',
            'vod:waiting',
            'series:current',
        ]);
        const preparing = buildAuroraLoadingSteps({
            ...base,
            inOrder: false,
            loadStates: { live: 'ready', vod: 'ready', series: 'ready' },
            received: { live: 64, vod: 250, series: 12 },
            preparing: true,
            current: 3,
            total: 4,
        });
        expect(preparing.map((s) => `${s.key}:${s.state}`)).toEqual([
            'prepare:current',
            'live:waiting',
            'vod:waiting',
            'series:waiting',
        ]);
        // Three quarters of the first of four steps.
        expect(auroraLoadingPercent(preparing, false)).toBe(18);
    });

    it('never shows a count it does not have', () => {
        const steps = buildAuroraLoadingSteps({ ...base, activeType: 'vod' });
        expect(steps[0].count).toBeNull();
        expect(steps[1].count).toBeNull();
        expect(steps[1].fraction).toBe(0);
    });

    it('puts a refresh preparation first, and keeps it once it is over', () => {
        const preparing = buildAuroraLoadingSteps({
            ...base,
            preparing: true,
            current: 3,
            total: 4,
        });
        expect(preparing.map((s) => `${s.key}:${s.state}`)).toEqual([
            'prepare:current',
            'live:waiting',
            'vod:waiting',
            'series:waiting',
        ]);
        expect(preparing[0].fraction).toBe(0.75);
        expect(states({ hadPreparation: true, activeType: 'live' })).toEqual([
            'prepare:done',
            'live:current',
            'vod:waiting',
            'series:waiting',
        ]);
    });

    it('marks every step done once ready, and only then says 100 %', () => {
        const nearlyDone = buildAuroraLoadingSteps({
            ...base,
            activeType: 'series',
            current: 999,
            total: 1000,
        });
        expect(auroraLoadingPercent(nearlyDone, false)).toBe(99);

        const ready = buildAuroraLoadingSteps({
            ...base,
            hadPreparation: true,
            ready: true,
        });
        expect(ready.every((step) => step.state === 'done')).toBe(true);
        expect(auroraLoadingPercent(ready, true)).toBe(100);
    });

    it('starts at 0 %', () => {
        expect(auroraLoadingPercent(buildAuroraLoadingSteps(base), false)).toBe(
            0
        );
        expect(auroraLoadingPercent([], false)).toBe(0);
    });
});

describe('auroraLoadingServerLabel', () => {
    it('shows the host and port, never the credentials or the path', () => {
        expect(
            auroraLoadingServerLabel(
                'http://user:secret@provider.example:8080/c/'
            )
        ).toBe('provider.example:8080');
    });

    it('shows nothing for a missing or broken URL', () => {
        expect(auroraLoadingServerLabel(undefined)).toBeNull();
        expect(auroraLoadingServerLabel('not a url')).toBeNull();
    });
});

describe('auroraLoadingHeadServer (3R-CHARGEMENT-SERVEUR-DEUX-FOIS)', () => {
    it('drops the server the name already says, its case and port aside', () => {
        expect(
            auroraLoadingHeadServer('provider.example', 'provider.example')
        ).toBeNull();
        expect(
            auroraLoadingHeadServer(' Provider.Example ', 'provider.example')
        ).toBeNull();
        expect(
            auroraLoadingHeadServer('provider.example', 'provider.example:8080')
        ).toBeNull();
        expect(
            auroraLoadingHeadServer(
                'provider.example:8080',
                'provider.example:8080'
            )
        ).toBeNull();
    });

    it('keeps the server beside a name of its own, or with no name', () => {
        expect(
            auroraLoadingHeadServer('Mon abonnement', 'provider.example:8080')
        ).toBe('provider.example:8080');
        expect(
            auroraLoadingHeadServer('provider.example', 'other.example')
        ).toBe('other.example');
        expect(auroraLoadingHeadServer(null, 'provider.example')).toBe(
            'provider.example'
        );
        expect(auroraLoadingHeadServer('  ', 'provider.example')).toBe(
            'provider.example'
        );
        expect(auroraLoadingHeadServer('Mon abonnement', null)).toBeNull();
    });
});

describe('Aurora loading screen journal', () => {
    let steps: ReturnType<typeof buildAuroraLoadingSteps>;
    beforeEach(() => {
        steps = buildAuroraLoadingSteps({
            ...base,
            loadStates: { live: 'ready', vod: 'loading', series: 'loading' },
            activeType: 'vod',
            current: 250,
            total: 1000,
            received: { live: 120 },
        });
    });

    it('has a line per step started, the latest on top, none for a waiting one', () => {
        const lines = buildAuroraLoadingJournal(steps, {});
        expect(lines.map((line) => `${line.key}:${line.state}`)).toEqual([
            'vod:current',
            'live:done',
        ]);
    });

    it('counts only what arrived: the share received, then the total held', () => {
        const [vod, live] = buildAuroraLoadingJournal(steps, {});
        expect(vod.received).toBe(250);
        expect(vod.fraction).toBe(0.25);
        expect(live.received).toBe(120);
    });

    it('quotes the first category names from the provider or the database', () => {
        const [vod, live] = buildAuroraLoadingJournal(steps, {
            vod: [
                { category_name: 'FR | Action' },
                { category_name: '  ' },
                { category_name: 'FR | Comédie' },
                { category_name: 'FR | Drame' },
                { category_name: 'FR | Sagas' },
            ],
            live: [{ name: 'FR | Sport' }],
        });
        expect(vod.categories).toBe(5);
        expect(vod.sample).toEqual([
            'FR | Action',
            'FR | Comédie',
            'FR | Drame',
        ]);
        expect(live.sample).toEqual(['FR | Sport']);
    });

    it('has no count nor category for a step the store has no number for', () => {
        const [line] = buildAuroraLoadingJournal(
            buildAuroraLoadingSteps({ ...base, preparing: true }),
            { live: [{ name: 'FR | Sport' }] }
        );
        expect(line).toEqual({
            key: 'prepare',
            state: 'current',
            received: null,
            fraction: 0,
            categories: 0,
            sample: [],
        });
    });
});
