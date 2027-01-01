import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import {
    createPortalDebugErrorEvent,
    createPortalDebugRequestContext,
    createPortalDebugSuccessEvent,
    logPortalDebugEvent,
    logPortalDebugRequest,
} from './logger';

/**
 * The file as a production build leaves it: Angular's builder writes `false` for
 * the bare name `ngDevMode`, and nobody sets it on `globalThis`.
 */
function builtForProduction(): typeof import('./logger') {
    const source = readFileSync(join(__dirname, 'logger.ts'), 'utf8');
    const { outputText } = transpileModule(source, {
        compilerOptions: {
            module: ModuleKind.CommonJS,
            target: ScriptTarget.ES2022,
        },
    });
    const built = { exports: {} as typeof import('./logger') };
    new Function('ngDevMode', 'require', 'exports', outputText)(
        false,
        require,
        built.exports
    );
    return built.exports;
}

describe('portal debug logger', () => {
    const globalWithNgDevMode = globalThis as typeof globalThis & {
        ngDevMode?: boolean;
    };
    const originalNgDevMode = globalWithNgDevMode.ngDevMode;

    beforeEach(() => {
        globalWithNgDevMode.ngDevMode = true;
        jest.spyOn(console, 'groupCollapsed').mockImplementation(
            () => undefined
        );
        jest.spyOn(console, 'groupEnd').mockImplementation(() => undefined);
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        globalWithNgDevMode.ngDevMode = originalNgDevMode;
        jest.restoreAllMocks();
    });

    it('logs neither a portal nor a debug line once built for production', () => {
        const debug = jest.spyOn(console, 'debug').mockImplementation();
        const info = jest.spyOn(console, 'info').mockImplementation();
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        const built = builtForProduction();

        const logger = built.createLogger('Scope');
        logger.debug('message');
        logger.info('message');
        logger.warn('kept');

        const context = built.createPortalDebugRequestContext({
            provider: 'xtream',
            operation: 'get_account_info',
            transport: 'pwa-http',
            request: { url: '/xtream' },
        });

        built.logPortalDebugRequest(context);
        built.logPortalDebugEvent(
            built.createPortalDebugSuccessEvent(context, { ok: true })
        );

        expect(console.groupCollapsed).not.toHaveBeenCalled();
        expect(console.log).not.toHaveBeenCalled();
        expect(debug).not.toHaveBeenCalled();
        expect(info).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('[Scope]', 'kept');
    });

    it('includes request id and duration in success events', () => {
        const nowSpy = jest
            .spyOn(performance, 'now')
            .mockReturnValueOnce(10)
            .mockReturnValueOnce(18);
        const context = createPortalDebugRequestContext({
            provider: 'stalker',
            operation: 'get_ordered_list',
            transport: 'electron-renderer',
            request: { url: '/stalker' },
        });

        const event = createPortalDebugSuccessEvent(context, { js: [] });

        expect(event.requestId).toBe(context.requestId);
        expect(event.durationMs).toBe(8);
        expect(event.response).toEqual({ js: [] });
        expect(event.status).toBe('success');

        nowSpy.mockRestore();
    });

    it('includes request id and duration in error events', () => {
        const nowSpy = jest
            .spyOn(performance, 'now')
            .mockReturnValueOnce(100)
            .mockReturnValueOnce(112.5);
        const context = createPortalDebugRequestContext({
            provider: 'xtream',
            operation: 'get_vod_info',
            transport: 'pwa-http',
            request: { url: '/xtream' },
        });

        const event = createPortalDebugErrorEvent(context, new Error('boom'));

        expect(event.requestId).toBe(context.requestId);
        expect(event.durationMs).toBe(12.5);
        expect(event.status).toBe('error');
        expect((event.error as Error).message).toBe('boom');

        nowSpy.mockRestore();
    });

    it('redacts portal request and response credentials before logging', () => {
        const secrets = {
            username: 'portal-user-secret',
            password: 'portal-password-secret',
            token: 'portal-token-secret',
            authorization: 'portal-authorization-secret',
            mac: 'portal-mac-secret',
        };
        const context = createPortalDebugRequestContext({
            provider: 'stalker',
            operation: 'get_profile',
            transport: 'pwa-http',
            request: {
                params: secrets,
                url: `https://example.com/portal?token=${secrets.token}&action=get_profile`,
                diagnosticId: 'request-42',
            },
        });

        logPortalDebugRequest(context);
        logPortalDebugEvent(
            createPortalDebugSuccessEvent(context, {
                user_info: secrets,
                status: 'ok',
            })
        );

        const output = JSON.stringify([
            ...(console.log as jest.Mock).mock.calls,
            ...(console.error as jest.Mock).mock.calls,
        ]);
        for (const secret of Object.values(secrets)) {
            expect(output).not.toContain(secret);
        }
        expect(output).toContain('request-42');
        expect(output).toContain('get_profile');
        expect(output).toContain('status');
    });
});
