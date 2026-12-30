import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { WorkspaceModalCoverService } from './workspace-modal-cover.service';
import { WorkspaceShellContextDrawerService } from './workspace-shell-context-drawer.service';

describe('WorkspaceModalCoverService', () => {
    let cover: WorkspaceModalCoverService;
    let drawer: WorkspaceShellContextDrawerService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Router,
                    useValue: { events: new Subject<unknown>().asObservable() },
                },
            ],
        });
        cover = TestBed.inject(WorkspaceModalCoverService);
        drawer = TestBed.inject(WorkspaceShellContextDrawerService);
    });

    it('starts uncovered, and is covered by the open drawer, which does not hold the page', () => {
        expect(cover.covered()).toBe(false);
        expect(cover.held()).toBe(false);
        drawer.open();
        expect(cover.covered()).toBe(true);
        expect(cover.held()).toBe(false);

        drawer.close();
        expect(cover.covered()).toBe(false);
    });

    it('is held, and covered, until the surface releases the page', () => {
        const release = cover.hold();
        expect(cover.held()).toBe(true);
        expect(cover.covered()).toBe(true);

        release();
        expect(cover.held()).toBe(false);
        expect(cover.covered()).toBe(false);
    });

    it('stays held while another surface still holds, and a release runs once', () => {
        const first = cover.hold();
        const second = cover.hold();

        first();
        first();
        expect(cover.held()).toBe(true);

        second();
        expect(cover.held()).toBe(false);
    });

    // Android's back (4.63): the loading screen says how it closes, the
    // backdrop shown while its chunk loads does not.
    it('closes the last surface that says how, and none once they are gone', () => {
        cover.closeTop();
        const backdrop = cover.hold();
        cover.closeTop();
        expect(cover.held()).toBe(true);

        const closed: string[] = [];
        const under = cover.hold(() => closed.push('under'));
        const top = cover.hold(() => closed.push('top'));
        const plain = cover.hold();
        cover.closeTop();
        expect(closed).toEqual(['top']);

        top();
        cover.closeTop();
        expect(closed).toEqual(['top', 'under']);

        under();
        plain();
        backdrop();
        cover.closeTop();
        expect(closed).toEqual(['top', 'under']);
        expect(cover.held()).toBe(false);
    });
});
