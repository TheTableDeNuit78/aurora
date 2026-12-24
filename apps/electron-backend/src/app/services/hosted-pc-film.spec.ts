import { runInNewContext } from 'node:vm';
import { HOSTED_MIRROR_HEADER } from '@iptvnator/shared/interfaces';
import { createHostedPcFilm, takePhoneFilm } from './hosted-pc-film';

jest.mock('electron', () => ({ ipcMain: { handle: jest.fn() } }));
jest.mock('./database-worker-client', () => ({}));
jest.mock('./store.service', () => ({
    HOSTED_MIRROR_LINKS: 'links',
    store: {
        get: () => ({ 'pc-account': { remoteId: 'server-account' } }),
    },
}));

describe('the film the PC plays, for its phone to go on with (idea 174)', () => {
    const TAKEN = {
        playlistId: 'a',
        position: {
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 641,
        },
        at: 1,
        url: '/workspace/xtream/a/vod/1/42',
        state: null,
    };
    /** The PC's page: its scripts run as Electron runs them. */
    const pageWith = (take?: () => unknown) => ({
        executeJavaScript: async (code: string) =>
            runInNewContext(code, { window: { __auroraTakePcFilm: take } }),
    });

    it('goes to the server once ready, never to the one before it', () => {
        const film = createHostedPcFilm();
        const oldServer = { postMessage: jest.fn() };
        const newServer = { postMessage: jest.fn() };
        film.attach(oldServer);
        film.set({ title: 'Le film' });
        film.attach(newServer);
        film.detach(oldServer);
        film.set(null);
        expect(oldServer.postMessage.mock.calls).toEqual([
            [{ pcFilm: { title: 'Le film' } }],
        ]);
        expect(newServer.postMessage.mock.calls).toEqual([
            [{ pcFilm: { title: 'Le film' } }],
            [{ pcFilm: null }],
        ]);
    });

    it("is taken from the page; nothing there any more, or not a film's sheet: null, and the phone's card goes", async () => {
        const film = createHostedPcFilm();
        const server = { postMessage: jest.fn() };
        film.attach(server);
        film.set({ title: 'Le film' });
        expect(await film.take(pageWith(async () => TAKEN))).toEqual(TAKEN);
        expect(server.postMessage).toHaveBeenCalledTimes(1);
        for (const page of [
            null,
            pageWith(),
            pageWith(() => ({ ...TAKEN, url: 'http://elsewhere.test/' })),
            pageWith(() => ({ ...TAKEN, position: null })),
        ]) {
            film.set({ title: 'Le film' });
            expect(await film.take(page)).toBeNull();
            expect(server.postMessage).toHaveBeenLastCalledWith({
                pcFilm: null,
            });
        }
    });

    it('goes by the id its phone knows the account by: its address and its sheet too', async () => {
        const by = (id: string) => ({
            ...TAKEN,
            playlistId: id,
            url: `/workspace/xtream/${id}/vod/1/42`,
            state: { item: { uid: `xtream::${id}::vod::42`, title: 'a' } },
        });
        expect(
            await createHostedPcFilm().take(pageWith(() => by('pc-account')))
        ).toEqual(by('server-account'));
        // And the other way, the phone's film by the PC's own id.
        const phone = asked(() =>
            Response.json({ film: by('server-account') })
        );
        expect(await takePhoneFilm(phone.deps, 'tel')).toEqual({
            film: by('pc-account'),
        });
    });

    /** The server's answer to « Continuer ici » on the PC. */
    const asked = (answer: () => Response) => {
        const order: string[] = [];
        const fetch = jest.fn(async (url: string, init: RequestInit) => {
            order.push(`${init.method} ${url}`);
            return answer();
        });
        const session = {
            apiUrl: 'http://127.0.0.1:4334/api',
            code: 'secret-code',
            instanceId: 'pc-1',
        };
        return {
            order,
            fetch,
            session,
            deps: {
                session: () => session,
                readPhone: async () => void order.push('what the phone reads'),
                log: jest.fn(),
                fetch: fetch as unknown as typeof globalThis.fetch,
            },
        };
    };

    it("the other way: the phone's film, asked as the PC alone may, its stop read before the answer", async () => {
        const phone = asked(() => Response.json({ film: TAKEN }));
        const film = await takePhoneFilm(phone.deps, 'tel');
        expect(film).toEqual({ film: TAKEN });
        expect(phone.order).toEqual([
            'POST http://127.0.0.1:4334/api/v1/aurora/playing/take',
            'what the phone reads',
        ]);
        const { headers, body, signal } = phone.fetch.mock.calls[0][1];
        expect(headers).toMatchObject({
            Authorization: 'Bearer secret-code',
            'x-iptvnator-instance-id': 'pc-1',
            [HOSTED_MIRROR_HEADER]: '1',
        });
        expect(JSON.parse(body as string)).toEqual({ device: 'tel' });
        // A server that hangs does not hold the button for ever.
        expect(signal).toBeInstanceOf(AbortSignal);
        expect(phone.deps.log).not.toHaveBeenCalled();
    });

    it('the phone plays none any more, or what it gives is no film: none; asleep, or no server: no answer', async () => {
        for (const film of [null, { ...TAKEN, url: 'http://elsewhere.test/' }])
            expect(
                await takePhoneFilm(
                    asked(() => Response.json({ film })).deps,
                    'tel'
                )
            ).toEqual({ film: null });

        const asleep = asked(() => new Response('', { status: 504 }));
        expect(await takePhoneFilm(asleep.deps, 'tel')).toBeNull();
        expect(asleep.deps.log).toHaveBeenCalledWith('[hosted-phone-film] 504');
        const gone = asked(() => {
            throw new Error('server gone');
        });
        expect(await takePhoneFilm(gone.deps, 'tel')).toBeNull();

        const off = asked(() => Response.json({ film: TAKEN }));
        const noServer = { ...off.deps, session: () => undefined };
        expect(await takePhoneFilm(noServer, 'tel')).toBeNull();
        expect(off.fetch).not.toHaveBeenCalled();
    });
});
