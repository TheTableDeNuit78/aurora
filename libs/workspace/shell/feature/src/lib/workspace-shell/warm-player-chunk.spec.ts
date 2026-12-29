import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Injector } from '@angular/core';
import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { Subject } from 'rxjs';
import { warmBarPages, warmPlayerChunk } from './warm-player-chunk';

describe('warmPlayerChunk', () => {
    function setup(load = jest.fn(() => Promise.resolve()), navigated = false) {
        const events = new Subject<unknown>();
        const scheduled: Array<() => void> = [];
        warmPlayerChunk(
            { events, navigated } as unknown as Pick<
                Router,
                'events' | 'navigated'
            >,
            load,
            (run) => scheduled.push(run)
        );
        return { events, scheduled, load };
    }

    it('loads the players once, after the first screen has rendered', () => {
        const { events, scheduled, load } = setup();

        events.next(new NavigationStart(1, '/workspace'));
        expect(scheduled).toHaveLength(0);

        events.next(new NavigationEnd(1, '/workspace', '/workspace/dashboard'));
        events.next(
            new NavigationEnd(2, '/workspace/sources', '/workspace/sources')
        );
        expect(scheduled).toHaveLength(1);
        expect(load).not.toHaveBeenCalled();

        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('warms at once when the first navigation is already over', () => {
        const { events, scheduled, load } = setup(undefined, true);
        expect(scheduled).toHaveLength(1);

        events.next(
            new NavigationEnd(2, '/workspace/sources', '/workspace/sources')
        );
        expect(scheduled).toHaveLength(1);
        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('leaves a failed warm-up to the route that needs the players', async () => {
        const load = jest.fn(() => Promise.reject(new Error('offline')));
        const { events, scheduled } = setup(load);

        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        expect(() => scheduled[0]()).not.toThrow();
        await Promise.resolve();
        expect(load).toHaveBeenCalledTimes(1);
    });

    // 5-PAGES-CODE-AU-REPOS-F3 (Hugo, 22 Dec 2026: « chaque temps de réponse
    // de l'application est réduit »): Films, the Settings and the Downloads
    // read their code from the disk once clicked.
    // Then the titles of « Nouveautés » (5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7).
    it('loads the code of the bar’s pages after the first screen, by their routes', async () => {
        const events = new Subject<unknown>();
        const scheduled: Array<() => void> = [];
        const config = [{ path: 'workspace' }];
        const loaders = [async () => class {}];
        let loaded: () => void = () => undefined;
        const xtream = {
            barPageLoaders: jest.fn(() => loaders),
            loadBarPages: jest.fn(
                () => new Promise<void>((done) => (loaded = done))
            ),
            keepNewTitlesReady: jest.fn(),
        };
        const injector = {} as Injector;
        const feature = jest.fn(async () => xtream);
        warmBarPages(
            { config, events, navigated: false } as unknown as Router,
            injector,
            feature,
            (run) => scheduled.push(run)
        );

        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        expect(scheduled).toHaveLength(1);
        expect(feature).not.toHaveBeenCalled();

        scheduled[0]();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.barPageLoaders).toHaveBeenCalledWith(config);
        expect(xtream.loadBarPages).toHaveBeenCalledWith(loaders);
        expect(xtream.keepNewTitlesReady).not.toHaveBeenCalled();

        loaded();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.keepNewTitlesReady).toHaveBeenCalledTimes(1);
        expect(xtream.keepNewTitlesReady.mock.calls[0]).toEqual([injector]);

        // The workspace asks for it as it opens.
        const shell = readFileSync(
            join(__dirname, 'workspace-shell.component.ts'),
            'utf8'
        );
        expect(shell).toMatch(
            /\n {8}warmBarPages\(router, inject\(Injector\)\);/
        );
    });
});
