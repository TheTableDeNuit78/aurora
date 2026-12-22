import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { CODE_FIELD_URL, CodeFieldRedirect } from './code-field-redirect';

@Component({ template: '' })
class BlankPage {}

// 3R-TEL-CODE6: the phone sent to the code goes back once it is taken.
describe(CodeFieldRedirect.name, () => {
    let router: Router;
    let redirect: CodeFieldRedirect;

    beforeEach(async () => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    { path: 'workspace/movies', component: BlankPage },
                    { path: 'workspace/settings/server', component: BlankPage },
                ]),
            ],
        });
        router = TestBed.inject(Router);
        redirect = TestBed.inject(CodeFieldRedirect);
        await router.navigateByUrl('/workspace/movies?view=grid');
    });

    const settle = async (refused: boolean) => {
        const navigate = jest.spyOn(router, 'navigateByUrl');
        const sent = redirect.settled(refused);
        await Promise.all(navigate.mock.results.map(({ value }) => value));
        navigate.mockRestore();
        return sent;
    };

    it('sends a refused phone to the code, then back where it was', async () => {
        expect(await settle(true)).toBe(true);
        expect(router.url).toBe(CODE_FIELD_URL);
        const navigate = jest.spyOn(router, 'navigateByUrl');
        redirect.returnAfterCode();
        expect(navigate.mock.calls).toEqual([['/workspace/movies?view=grid']]);
        await navigate.mock.results[0].value;
        expect(router.url).toBe('/workspace/movies?view=grid');

        // Once only: a code taken again stays on its page.
        await router.navigateByUrl(CODE_FIELD_URL);
        redirect.returnAfterCode();
        expect(navigate).toHaveBeenCalledTimes(2);
        navigate.mockRestore();
        // And the page load is settled: no second trip to the code.
        expect(await settle(true)).toBe(false);
    });

    it('leaves a phone that came by itself on the code field', async () => {
        expect(await settle(false)).toBe(false);
        await router.navigateByUrl(CODE_FIELD_URL);
        const navigate = jest.spyOn(router, 'navigateByUrl');
        redirect.returnAfterCode();
        expect(navigate).not.toHaveBeenCalled();
        expect(router.url).toBe(CODE_FIELD_URL);
    });
});

// A page just reloaded: the server answers before the router's first
// navigation ends, while `router.url` still says « / » (the e2e of
// server-storage came back to the dashboard instead of Sources).
describe(`${CodeFieldRedirect.name} before the first navigation`, () => {
    afterEach(() => window.history.replaceState({}, '', '/'));

    it('takes the page from the address bar, without the code in its hash', async () => {
        window.history.replaceState({}, '', '/workspace/sources?tab=all#c=1');
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    { path: 'workspace/sources', component: BlankPage },
                    { path: 'workspace/settings/server', component: BlankPage },
                ]),
            ],
        });
        const router = TestBed.inject(Router);
        const redirect = TestBed.inject(CodeFieldRedirect);
        expect(router.navigated).toBe(false);
        expect(redirect.settled(true)).toBe(true);
        await router.navigateByUrl(CODE_FIELD_URL);
        const navigate = jest.spyOn(router, 'navigateByUrl');
        redirect.returnAfterCode();
        expect(navigate.mock.calls).toEqual([['/workspace/sources?tab=all']]);
        await navigate.mock.results[0].value;
        expect(router.url).toBe('/workspace/sources?tab=all');
    });
});
