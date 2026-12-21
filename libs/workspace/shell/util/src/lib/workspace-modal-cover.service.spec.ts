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

    it('starts uncovered', () => {
        expect(cover.covered()).toBe(false);
        expect(cover.held()).toBe(false);
    });

    it('is covered by the open drawer, which does not hold the page', () => {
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
});
