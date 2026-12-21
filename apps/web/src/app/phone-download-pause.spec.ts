import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
} from '@iptvnator/shared/interfaces';

const follow = jest.fn();
jest.unstable_mockModule(
    fileURLToPath(
        new URL('./phone-download-pause-runtime.ts', import.meta.url)
    ),
    () => ({ followPhoneDownloads: follow })
);
const { providePhoneDownloadPause } = await import('./phone-download-pause');

type Bridge = Record<string, unknown> | undefined;
const host = window as unknown as { electron?: Bridge } & Record<
    string,
    unknown
>;
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
const tell = (urls: unknown) => {
    host[AURORA_ELSEWHERE_PLAYING_GLOBAL] = urls;
    window.dispatchEvent(new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT));
};

describe('providePhoneDownloadPause (3R-T3-tel-pendant-telechargement)', () => {
    const original = host.electron;

    function start(electron: Bridge): void {
        host.electron = electron;
        TestBed.configureTestingModule({
            providers: [providePhoneDownloadPause()],
        });
        TestBed.inject(EnvironmentInjector);
    }

    afterEach(() => {
        host.electron = original;
        delete host[AURORA_ELSEWHERE_PLAYING_GLOBAL];
        follow.mockReset();
        TestBed.resetTestingModule();
    });

    it('on the PC, loads the pause the first time the server says the phone reads, once, with the app’s injector, calling nothing before', async () => {
        const bridge = jest.fn();
        start({ downloadsGetList: bridge });
        await pause();
        expect(follow).not.toHaveBeenCalled();
        tell([]);
        await pause();
        expect(follow).not.toHaveBeenCalled();

        tell(['http://x.example/live/u/p/1.ts']);
        await pause();
        tell(['http://x.example/live/u/p/2.ts']);
        await pause();
        expect(follow).toHaveBeenCalledTimes(1);
        expect(follow.mock.calls[0][0]).toBe(
            TestBed.inject(EnvironmentInjector)
        );
        expect(bridge).not.toHaveBeenCalled();
    });

    it('takes a phone that read before the page started', async () => {
        host[AURORA_ELSEWHERE_PLAYING_GLOBAL] = [
            'http://x.example/live/u/p/1.ts',
        ];
        start({});
        await pause();
        expect(follow).toHaveBeenCalledTimes(1);
    });

    it('stays off in the browser and on the phone’s own page', async () => {
        start(undefined);
        tell(['http://x.example/live/u/p/1.ts']);
        await pause();
        expect(follow).not.toHaveBeenCalled();
    });

    it('the startup files carry the listener alone: the pause waits in its chunk (R-octets-initiaux)', () => {
        const code = readFileSync(
            fileURLToPath(
                new URL('./phone-download-pause.ts', import.meta.url)
            ),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        expect(code).not.toMatch(
            /from '@iptvnator\/portal|PlaybackDownloadPauseService|window\.electron\.\w+\(|console\./
        );
    });
});
