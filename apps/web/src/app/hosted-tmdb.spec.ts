import { EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TmdbPcRelayService, TmdbRuntimeService } from '@iptvnator/services';
import { provideHostedTmdb } from './hosted-tmdb';

describe('provideHostedTmdb (3R-TEL-ACTEUR-TMDB-F5)', () => {
    const originalElectron = window.electron;
    const enabled = signal(true);
    const key = signal('CLE-DU-PC');
    let sent: (string | null)[];
    let start: jest.Mock;

    const boot = () => {
        TestBed.configureTestingModule({
            providers: [
                provideHostedTmdb(),
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled() && key() !== '',
                        apiKey: () => key(),
                    },
                },
                { provide: TmdbPcRelayService, useValue: { start } },
            ],
        });
        TestBed.inject(EnvironmentInjector);
        TestBed.tick();
    };

    beforeEach(() => {
        enabled.set(true);
        key.set('CLE-DU-PC');
        sent = [];
        start = jest.fn();
        window.electron = {
            hostedServerTmdbKey: async (value: string | null) => {
                sent.push(value);
            },
        } as unknown as typeof window.electron;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        window.electron = originalElectron;
    });

    it('lends the PC key at startup and at each change, null while TMDB is off', () => {
        boot();
        expect(sent).toEqual(['CLE-DU-PC']);
        TestBed.tick();
        expect(sent).toEqual(['CLE-DU-PC']);

        key.set('CLE-NEUVE');
        TestBed.tick();
        enabled.set(false);
        TestBed.tick();
        key.set('');
        enabled.set(true);
        TestBed.tick();
        expect(sent).toEqual(['CLE-DU-PC', 'CLE-NEUVE', null]);
        // The PC itself never follows another server's TMDB.
        expect(start).not.toHaveBeenCalled();
    });

    it('sends again after a failed send, and lives with an older preload', async () => {
        let fail = true;
        window.electron = {
            hostedServerTmdbKey: async (value: string | null) => {
                sent.push(value);
                if (fail) throw new Error('no handler yet');
            },
        } as unknown as typeof window.electron;
        boot();
        await Promise.resolve();
        fail = false;
        // Back to the same key at the next change: sent again, since the
        // first send failed.
        key.set('CLE-AUTRE');
        key.set('CLE-DU-PC');
        TestBed.tick();
        expect(sent).toEqual(['CLE-DU-PC', 'CLE-DU-PC']);

        TestBed.resetTestingModule();
        window.electron = {} as typeof window.electron;
        expect(() => boot()).not.toThrow();
        expect(start).not.toHaveBeenCalled();
    });

    it('on a phone, follows its PC and sends nothing', () => {
        Reflect.deleteProperty(window, 'electron');
        boot();
        expect(start).toHaveBeenCalledTimes(1);
        expect(sent).toEqual([]);
    });

    it('is part of the app', () => {
        const config = readFileSync(
            fileURLToPath(new URL('./app.config.ts', import.meta.url)),
            'utf8'
        );
        expect(config).toMatch(/^\s+provideHostedTmdb\(\),$/m);
    });
});
