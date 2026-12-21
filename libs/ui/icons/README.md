# ui-icons

The app's icons: lucide 0.469.0, stroked, registered in Angular Material's
icon registry under the Material Icons names the templates use (choice C82 C,
Hugo, 19 Nov 2026; C85: the registry with `svgIcon`, lucide 0.469.0, the
former Aurora's set).

- `provideAuroraIcons()` — in `apps/web/src/app/app.config.ts`: fills the
  registry when the app starts.
- `<mat-icon svgIcon="close" />` (or `[svgIcon]="name"`) then draws lucide's
  X, sized by the `<mat-icon>` box.
- `installAuroraIconsInTests()` from `@iptvnator/ui/icons/testing` — in a
  library's `test-setup.ts`, so its specs get the same registry.

The paths come from lucide-react 0.469.0; lucide's ISC licence is kept at
the top of `src/lib/lucide-icons.ts`.

Run `nx test ui-icons` to execute the unit tests.
