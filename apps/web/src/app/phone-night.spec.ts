import type { Injector } from '@angular/core';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { SettingsStore } from '@iptvnator/services';
import { hearNight } from './phone-night';

describe('phone-night (APK-MOBILE.md, 6.4)', () => {
    const app = globalThis as { AuroraPhone?: unknown };
    const tell = jest.fn();
    const order = (name: string) =>
        window.dispatchEvent(
            new CustomEvent('aurora:app', { detail: { order: name, args: [] } })
        );
    const later = async () => {
        for (let turn = 0; turn < 5; turn++)
            await new Promise((resolve) => setTimeout(resolve));
    };

    beforeEach(() => {
        tell.mockReset();
        app.AuroraPhone = { tell };
    });
    afterEach(() => {
        delete app.AuroraPhone;
    });

    it('asked, reads how often he wants the lists, then asks for them until it is stopped; whatever failed, it says it is done', async () => {
        const came = { due: 3, came: 2, silent: 1 };
        const did: string[] = [];
        let stopped = () => false;
        const lists = {};
        const updateByNight = jest.fn(
            async (owner: unknown, told: () => boolean) => {
                expect(owner).toBe(lists);
                did.push('lists');
                stopped = told;
                return came;
            }
        );
        const services = new Map<unknown, unknown>([
            [
                SettingsStore,
                {
                    loadSettings: async () => {
                        await new Promise((resolve) => setTimeout(resolve));
                        did.push('settings');
                    },
                },
            ],
            [PwaXtreamDataSource, lists],
        ]);
        hearNight(
            window,
            {
                get: (token: unknown) => services.get(token),
            } as unknown as Injector,
            updateByNight
        );
        expect(tell.mock.calls).toEqual([['nightReady']]);

        order('night');
        await later();
        expect(did).toEqual(['settings', 'lists']);
        expect(tell).toHaveBeenLastCalledWith('nightDone', came);
        expect(stopped()).toBe(false);
        order('nightStop');
        expect(stopped()).toBe(true);

        // The next night, in the same page: not stopped before it began.
        order('night');
        await later();
        expect(stopped()).toBe(false);

        tell.mockClear();
        updateByNight.mockRejectedValueOnce(new Error('Synthetic'));
        order('night');
        await later();
        expect(tell.mock.calls).toEqual([['nightDone', null]]);
    });
});
