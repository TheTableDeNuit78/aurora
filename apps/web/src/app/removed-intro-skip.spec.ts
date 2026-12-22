import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    forgetRemovedIntroSkip,
    provideRemovedIntroSkipCleanup,
    REMOVED_INTRO_STORAGE_KEYS,
} from './removed-intro-skip';

// 3B-GENERIQUE-SUPPRIMER (Hugo, 3 Dec 2026 at 18:00: « supprime tout ce qui
// fait là pour passage générique »): what the removed intro skip kept goes.
describe('the removed intro skip leaves nothing behind', () => {
    const kept = {
        'aurora:player:title-memory': '{"film-42":{}}',
        'aurora:player:subtitle-style': '{"size":"m"}',
        volume: '0.5',
    };

    function launch(): void {
        TestBed.configureTestingModule({
            providers: [provideRemovedIntroSkipCleanup()],
        });
        TestBed.inject(EnvironmentInjector);
    }

    beforeEach(() => {
        localStorage.clear();
        for (const key of REMOVED_INTRO_STORAGE_KEYS) {
            localStorage.setItem(key, '{"show-1:1":[0,90,1]}');
        }
        for (const [key, value] of Object.entries(kept)) {
            localStorage.setItem(key, value);
        }
    });

    afterEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it('names the four keys the intro skip wrote', () => {
        expect([...REMOVED_INTRO_STORAGE_KEYS].sort()).toEqual([
            'aurora:player:intro-heard',
            'aurora:player:intro-marks',
            'aurora:player:intro-prints',
            'aurora:player:intro-sittings',
        ]);
    });

    it('clears them at launch and keeps every other memory of the player', () => {
        launch();

        for (const key of REMOVED_INTRO_STORAGE_KEYS) {
            expect(localStorage.getItem(key)).toBeNull();
        }
        for (const [key, value] of Object.entries(kept)) {
            expect(localStorage.getItem(key)).toBe(value);
        }
        expect(localStorage.length).toBe(Object.keys(kept).length);
    });

    it('finds nothing to clear at the next launch, without an error', () => {
        launch();
        TestBed.resetTestingModule();

        expect(() => launch()).not.toThrow();
        expect(localStorage.length).toBe(Object.keys(kept).length);
    });

    it('a storage that refuses one key neither stops the launch nor the other keys', () => {
        const removed: string[] = [];
        const storage = {
            removeItem: (key: string) => {
                if (key === REMOVED_INTRO_STORAGE_KEYS[0]) {
                    throw new Error('refused');
                }
                removed.push(key);
            },
        };

        expect(() => forgetRemovedIntroSkip(storage)).not.toThrow();
        expect(removed).toEqual(REMOVED_INTRO_STORAGE_KEYS.slice(1));
        expect(() => forgetRemovedIntroSkip(null)).not.toThrow();
    });

    it('the app runs it at every launch', () => {
        const config = readFileSync(
            fileURLToPath(new URL('./app.config.ts', import.meta.url)),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        expect(config).toMatch(/^\s+provideRemovedIntroSkipCleanup\(\),$/m);
    });
});
