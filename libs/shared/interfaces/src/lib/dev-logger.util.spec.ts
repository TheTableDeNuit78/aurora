import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import { createDevLogger } from './dev-logger.util';

/**
 * The file as a production build leaves it: Angular's builder writes `false` for
 * the bare name `ngDevMode`, and nobody sets it on `globalThis`.
 */
function builtForProduction(): typeof import('./dev-logger.util') {
    const source = readFileSync(join(__dirname, 'dev-logger.util.ts'), 'utf8');
    const { outputText } = transpileModule(source, {
        compilerOptions: {
            module: ModuleKind.CommonJS,
            target: ScriptTarget.ES2022,
        },
    });
    const built = { exports: {} as typeof import('./dev-logger.util') };
    new Function('ngDevMode', 'require', 'exports', outputText)(
        false,
        require,
        built.exports
    );
    return built.exports;
}

describe('createDevLogger', () => {
    const globalWithNgDevMode = globalThis as typeof globalThis & {
        ngDevMode?: boolean;
    };

    const originalNgDevMode = globalWithNgDevMode.ngDevMode;
    const originalNodeEnv = process.env['NODE_ENV'];
    let debugSpy: jest.SpyInstance;

    beforeEach(() => {
        globalWithNgDevMode.ngDevMode = true;
        process.env['NODE_ENV'] = 'development';
        debugSpy = jest.spyOn(console, 'debug').mockImplementation();
    });

    afterEach(() => {
        globalWithNgDevMode.ngDevMode = originalNgDevMode;
        if (originalNodeEnv === undefined) {
            delete process.env['NODE_ENV'];
        } else {
            process.env['NODE_ENV'] = originalNodeEnv;
        }
        debugSpy.mockRestore();
    });

    it('logs scoped debug output outside production and test mode', () => {
        const debug = createDevLogger('Scope');

        debug('message', { id: 1 });

        expect(debugSpy).toHaveBeenCalledWith('[Scope]', 'message', {
            id: 1,
        });
    });

    it('suppresses debug output once built for production', () => {
        const debug = builtForProduction().createDevLogger('Scope');

        debug('message');

        expect(debugSpy).not.toHaveBeenCalled();
    });

    it('suppresses debug output during tests', () => {
        process.env['NODE_ENV'] = 'test';
        const debug = createDevLogger('Scope');

        debug('message');

        expect(debugSpy).not.toHaveBeenCalled();
    });
});
