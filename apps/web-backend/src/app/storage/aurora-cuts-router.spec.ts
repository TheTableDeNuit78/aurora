import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLAYBACK_CUTS_PATH } from '@iptvnator/shared/interfaces';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { withTempStorage } from './server-storage.spec-helpers';

const CUT = {
    at: Date.UTC(2026, 11, 22, 20, 24, 5),
    positionSeconds: 2918,
    durationSeconds: 8861,
    place: 'full',
    attempts: 1,
    end: 'full',
};

describe('a phone tells its PC the films cut (C647 B)', () => {
    it('keeps the cut in the server’s data: his phone’s only, and nothing else it was sent', () =>
        withTempStorage(async (storage) => {
            const before = process.env['IPTVNATOR_E2E_DATA_DIR'];
            const dir = mkdtempSync(join(tmpdir(), 'cuts-'));
            process.env['IPTVNATOR_E2E_DATA_DIR'] = dir;
            const app = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: 'test-token',
            });
            try {
                await withServer(app, async (url) => {
                    const tell = async (
                        body: unknown,
                        headers: Record<string, string> = {}
                    ) => {
                        const response = await fetch(
                            `${url}${PLAYBACK_CUTS_PATH}`,
                            {
                                method: 'POST',
                                headers: {
                                    authorization: 'Bearer test-token',
                                    'content-type': 'application/json',
                                    'x-iptvnator-instance-id':
                                        storage.database.instanceId,
                                    ...headers,
                                },
                                body: JSON.stringify(body),
                            }
                        );
                        return response.status;
                    };
                    expect(await tell(CUT, { authorization: '' })).toBe(401);
                    expect(
                        await tell(CUT, { 'x-iptvnator-instance-id': 'other' })
                    ).toBe(409);
                    expect(await tell({ ...CUT, end: 'http://x' })).toBe(400);
                    expect(
                        await tell({
                            ...CUT,
                            streamUrl: 'http://provider.test/HUGO/MY_PASS',
                        })
                    ).toBe(200);
                });
                expect(readFileSync(join(dir, 'coupures.jsonl'), 'utf8')).toBe(
                    `${JSON.stringify({ ...CUT, at: '2026-12-22T20:24:05.000Z' })}\n`
                );
            } finally {
                rmSync(dir, { recursive: true, force: true });
                if (before === undefined)
                    delete process.env['IPTVNATOR_E2E_DATA_DIR'];
                else process.env['IPTVNATOR_E2E_DATA_DIR'] = before;
            }
        }));
});
