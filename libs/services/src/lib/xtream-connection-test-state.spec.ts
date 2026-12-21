import {
    EnvironmentInjector,
    Injector,
    createEnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { createXtreamConnectionTestState } from './xtream-connection-test-state';
import { XtreamConnectionTestService } from './xtream-connection-test.service';

describe('Xtream form connection test lifecycle', () => {
    it.each([
        ['', 'pass'],
        ['user', ''],
        ['   ', 'pass'],
        ['user', '  '],
    ])(
        'does not request the portal with empty credentials: %j / %j',
        async (username, password) => {
            const test = jest.fn().mockResolvedValue({
                status: 'active',
                serverUrl: 'https://panel.test',
            });
            const injector = createEnvironmentInjector(
                [{ provide: XtreamConnectionTestService, useValue: { test } }],
                Injector.NULL as unknown as EnvironmentInjector
            );
            const form = new FormGroup({
                serverUrl: new FormControl('https://panel.test'),
                username: new FormControl(username),
                password: new FormControl(password),
            });
            const state = runInInjectionContext(injector, () =>
                createXtreamConnectionTestState(form)
            );
            try {
                await state.test();
                expect(state.result()).toBeNull();
                expect(state.testing()).toBe(false);
                expect(test).not.toHaveBeenCalled();
                form.patchValue({ username: 'user', password: 'pass' });
                expect(state.result()).toBeNull();
                await state.test();
                expect(state.result()).toEqual({
                    status: 'active',
                    serverUrl: 'https://panel.test',
                });
                // Two arguments, never a third: no protocol fallback is asked.
                expect(test.mock.calls).toEqual([
                    [
                        {
                            serverUrl: 'https://panel.test',
                            username: 'user',
                            password: 'pass',
                        },
                        expect.any(Function),
                    ],
                ]);
            } finally {
                injector.destroy();
            }
        }
    );

    function pendingTest() {
        let complete!: (result: unknown) => void;
        const test = jest.fn(
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                })
        );
        const injector = createEnvironmentInjector(
            [{ provide: XtreamConnectionTestService, useValue: { test } }],
            Injector.NULL as unknown as EnvironmentInjector
        );
        const form = new FormGroup({
            serverUrl: new FormControl('https://panel.test'),
            username: new FormControl('user'),
            password: new FormControl('pass'),
        });
        const state = runInInjectionContext(injector, () =>
            createXtreamConnectionTestState(form)
        );
        return { form, state, injector, complete: (r: unknown) => complete(r) };
    }

    // 3R-ENLEVER-TESTER-HTTPS-HTTP-F4: the test of the removed button wrote the
    // http address that answered into the form. Nothing rewrites it any more.
    it('never rewrites the typed address, whatever address the answer names', async () => {
        const { form, state, injector, complete } = pendingTest();
        try {
            const pending = state.test();
            expect(state.testing()).toBe(true);
            complete({ status: 'active', serverUrl: 'http://panel.test' });
            await pending;
            expect(state.testing()).toBe(false);
            expect(state.result()).toEqual({
                status: 'active',
                serverUrl: 'http://panel.test',
            });
            expect(form.controls.serverUrl.value).toBe('https://panel.test');
            expect(form.controls.serverUrl.dirty).toBe(false);
            expect(Object.keys(state).sort()).toEqual([
                'result',
                'test',
                'testing',
            ]);
        } finally {
            injector.destroy();
        }
    });

    // Moved from the Xtream import form, which no longer owns a test.
    it.each(['serverUrl', 'username', 'password'] as const)(
        'discards a late result after editing %s',
        async (field) => {
            const { form, state, injector, complete } = pendingTest();
            try {
                const pending = state.test();
                form.controls[field].setValue('https://other.test');
                expect(state.testing()).toBe(false);
                complete({ status: 'active', serverUrl: 'https://panel.test' });
                await pending;
                expect(state.result()).toBeNull();
                expect(state.testing()).toBe(false);
                expect(form.controls[field].value).toBe('https://other.test');
            } finally {
                injector.destroy();
            }
        }
    );

    it('releases the form subscription and ignores in-flight results on destroy', async () => {
        let complete!: (result: unknown) => void;
        const test = jest.fn(
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                })
        );
        const injector = createEnvironmentInjector(
            [{ provide: XtreamConnectionTestService, useValue: { test } }],
            Injector.NULL as unknown as EnvironmentInjector
        );
        const form = new FormGroup({
            serverUrl: new FormControl('https://panel.test'),
            username: new FormControl('user'),
            password: new FormControl('pass'),
        });
        const subscribe = jest.spyOn(form.valueChanges, 'subscribe');
        const state = runInInjectionContext(injector, () =>
            createXtreamConnectionTestState(form)
        );
        const pending = state.test();
        expect(subscribe.mock.results[0].value.closed).toBe(false);
        injector.destroy();
        expect(subscribe.mock.results[0].value.closed).toBe(true);
        complete({ status: 'active', serverUrl: 'http://panel.test' });
        await pending;
        expect(form.controls.serverUrl.value).toBe('https://panel.test');
        expect(state.result()).toBeNull();
        expect(test.mock.calls).toHaveLength(1);
    });
});
