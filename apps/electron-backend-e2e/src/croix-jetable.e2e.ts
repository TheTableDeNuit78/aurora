// JETABLE (window 3, 25 Dec 2026): never on master. On Hugo's PC, 07:19, the page never said « hidden » after the cross: the app, or the probe? The
// same probe (tools/aurora-speed/measure-cachee.cjs) as there: the app started on its own, Playwright connected from outside, with and without the
// Settings page before, then on a hidden desktop, then there with a covered window counted as seen.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import {
    buildElectronLaunchArgs,
    expect,
    test,
} from './electron-test-fixtures';
import { terminateElectronProcess } from './electron-process-termination';

const OUTILS = join(__dirname, '../../../tools/aurora-speed');
type Demander = (chemin: string, delai?: number) => Promise<unknown>;
const { demanderA, mesurer } = require(join(OUTILS, 'measure-cachee.cjs')) as {
    demanderA: (port: number) => Demander;
    mesurer: (
        page: Page,
        demander: Demander,
        options: { fois: number; cacheeMs: number }
    ) => Promise<{ gestes: unknown[]; erreur: string | null }>;
};
const ELECTRON = require('electron') as unknown as string;
const CDP = 9340;
const LANCEUR = 9399;
const FOIS = 2;
const VUE = '--disable-backgrounding-occluded-windows';
// notes/mesures-hooks/bureau-cache.ps1, the hidden desktop of the PC's measures, its notes left out.
const BUREAU_CACHE =
    'param(\n    [Parameter(Mandatory = $true)] [string] $Ligne,\n    [Parameter(Mandatory = $true)] [string] $Dossier,\n    [string] $Bureau = \'aurora-e2e\'\n)\n$ErrorActionPreference = \'Stop\'\n$Dossier = (Resolve-Path -LiteralPath $Dossier).ProviderPath\n\nAdd-Type -TypeDefinition @\'\nusing System;\nusing System.Runtime.InteropServices;\npublic static class BureauCache {\n    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]\n    public static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, int flags, uint access, IntPtr sa);\n    [DllImport("user32.dll", SetLastError = true)]\n    public static extern bool CloseDesktop(IntPtr desktop);\n    [DllImport("user32.dll")]\n    public static extern IntPtr GetForegroundWindow();\n    [DllImport("user32.dll")]\n    public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);\n    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]\n    public struct STARTUPINFO {\n        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;\n        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;\n        public short wShowWindow, cbReserved2;\n        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;\n    }\n    [StructLayout(LayoutKind.Sequential)]\n    public struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }\n    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]\n    public static extern bool CreateProcess(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit,\n        uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);\n    [DllImport("kernel32.dll")]\n    public static extern uint WaitForSingleObject(IntPtr handle, uint ms);\n    [DllImport("kernel32.dll")]\n    public static extern bool GetExitCodeProcess(IntPtr handle, out uint code);\n    [DllImport("kernel32.dll")]\n    public static extern bool CloseHandle(IntPtr handle);\n    public static uint ForegroundPid() {\n        uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pid;\n    }\n    public static int Lancer(string commande, string dossier, string bureau, out PROCESS_INFORMATION pi) {\n        STARTUPINFO si = new STARTUPINFO();\n        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));\n        si.lpDesktop = bureau;\n        bool ok = CreateProcess(null, commande, IntPtr.Zero, IntPtr.Zero, false,\n            0x08000000 /* CREATE_NO_WINDOW */, IntPtr.Zero, dossier, ref si, out pi);\n        return ok ? 0 : Marshal.GetLastWin32Error();\n    }\n}\n\'@\n\nfunction NomDuPremierPlan {\n    $id = [BureauCache]::ForegroundPid()\n    try { return (Get-Process -Id $id -ErrorAction Stop).ProcessName } catch { return "pid $id" }\n}\n\n$GENERIC_ALL = [uint32]\'0x10000000\'\n$desk = [BureauCache]::CreateDesktop($Bureau, [IntPtr]::Zero, [IntPtr]::Zero, 0, $GENERIC_ALL, [IntPtr]::Zero)\nif ($desk -eq [IntPtr]::Zero) {\n    throw "CreateDesktop a échoué : $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"\n}\n\n$pi = New-Object BureauCache+PROCESS_INFORMATION\n$commande = "$env:ComSpec /d /s /c `"$Ligne`""\n\n$avant = NomDuPremierPlan\n$erreur = [BureauCache]::Lancer($commande, $Dossier, "WinSta0\\$Bureau", [ref]$pi)\nif ($erreur -ne 0) {\n    [void][BureauCache]::CloseDesktop($desk)\n    throw "CreateProcess a échoué : $erreur (dossier [$Dossier], commande [$commande])"\n}\n\n$vus = @{}\n$vols = 0\n$debut = Get-Date\nwhile ([BureauCache]::WaitForSingleObject($pi.hProcess, 250) -ne 0) {\n    $nom = NomDuPremierPlan\n    $vus[$nom] = 1 + [int]$vus[$nom]\n    if ($nom -match \'^electron$\') { $vols++ }\n}\n$code = [uint32]0\n[void][BureauCache]::GetExitCodeProcess($pi.hProcess, [ref]$code)\n[void][BureauCache]::CloseHandle($pi.hThread)\n[void][BureauCache]::CloseHandle($pi.hProcess)\n[void][BureauCache]::CloseDesktop($desk)\n\n$duree = [int]((Get-Date) - $debut).TotalSeconds\n$releves = ($vus.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { "$($_.Key) x$($_.Value)" }) -join \', \'\nWrite-Output "bureau caché : code $code en $duree s ; premier plan avant : $avant ; relevés : $releves ; pris par electron : $vols"\nexit $code\n';

interface Cas {
    nom: string;
    bureauCache?: boolean;
    reglages?: boolean;
    options?: string[];
    jamaisCachee?: boolean;
}
const CAS: Cas[] = [
    { nom: 'connected from outside' },
    { nom: 'connected from outside, the Settings before', reglages: true },
    {
        nom: 'on a hidden desktop',
        bureauCache: true,
        jamaisCachee: true,
    },
    {
        nom: 'on a hidden desktop, the Settings before, a covered window counted as seen',
        bureauCache: true,
        reglages: true,
        options: [VUE],
    },
];

for (const [rang, cas] of CAS.entries()) {
    test(`@electron the cross ${cas.nom}`, async ({ dataDir }) => {
        test.setTimeout(150_000);
        const env = {
            ...process.env,
            ELECTRON_IS_DEV: '0',
            IPTVNATOR_E2E_DATA_DIR: dataDir,
            NODE_ENV: 'test',
        };
        const bureau = join(dataDir, 'bureau-cache.ps1');
        writeFileSync(bureau, `\ufeff${BUREAU_CACHE}`);
        const lancer = (ligne: string[]): ChildProcess =>
            cas.bureauCache
                ? spawn(
                      'powershell.exe',
                      [
                          '-NoProfile',
                          '-ExecutionPolicy',
                          'Bypass',
                          '-File',
                          bureau,
                          '-Bureau',
                          `aurora-croix-${rang}`,
                          '-Dossier',
                          OUTILS,
                          '-Ligne',
                          ligne.map((mot) => `"${mot}"`).join(' '),
                      ],
                      { stdio: 'inherit', env }
                  )
                : spawn(ligne[0], ligne.slice(1), { stdio: 'inherit', env });
        const app = lancer([
            ELECTRON,
            ...buildElectronLaunchArgs([
                `--remote-debugging-port=${CDP}`,
                '--mute-audio',
                ...(cas.options ?? []),
            ]),
        ]);
        const demander = demanderA(LANCEUR);
        let nav: Browser | undefined;
        let lanceur: ChildProcess | undefined;
        try {
            await expect(async () => {
                nav = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`);
            }).toPass({ timeout: 60_000 });
            const laPage = () =>
                nav
                    ?.contexts()[0]
                    ?.pages()
                    .find((p) => p.url().startsWith('file://'));
            await expect
                .poll(() => laPage() !== undefined, { timeout: 30_000 })
                .toBe(true);
            const page = laPage() as Page;
            const reglages = page.locator('[data-test-id="bar-settings"]');
            await expect(reglages).toBeVisible({ timeout: 30_000 });
            if (cas.reglages) {
                await reglages.click();
                await expect(
                    page.locator('[data-test-id="settings-page-header"]')
                ).toBeVisible();
                await page.locator('[data-test-id="bar-brand"]').click();
                await expect(
                    page.locator('[data-test-id="settings-page-header"]')
                ).toBeHidden();
            }
            await page.waitForTimeout(2000);
            lanceur = lancer([
                process.execPath,
                join(OUTILS, 'cachee-lanceur.cjs'),
                String(LANCEUR),
                ELECTRON,
                ...buildElectronLaunchArgs(['--mute-audio']),
            ]);
            await expect
                .poll(() => demander('/', 1000).catch(() => null), {
                    timeout: 30_000,
                })
                .toEqual({ pret: true });
            const lu = await mesurer(page, demander, {
                fois: FOIS,
                cacheeMs: 1000,
            });
            const etat = await page.evaluate(() => document.visibilityState);
            console.log(
                `\n::notice title=CROIX ${rang + 1}::${JSON.stringify({ cas: cas.nom, erreur: lu.erreur, etat, gestes: lu.gestes })}`
            );
            if (cas.jamaisCachee) {
                expect(lu.erreur).toContain('la fenêtre cachée par la croix');
                expect(etat).toBe('visible');
            } else {
                expect(lu.erreur).toBeNull();
                expect(lu.gestes).toHaveLength(FOIS);
            }
        } finally {
            await demander('/fin', 2000).catch(() => undefined);
            const session = await nav
                ?.newBrowserCDPSession()
                .catch(() => undefined);
            await session?.send('Browser.close').catch(() => undefined);
            for (const programme of [lanceur, app]) {
                if (!programme || programme.exitCode !== null) continue;
                await Promise.race([
                    once(programme, 'exit'),
                    new Promise((r) => setTimeout(r, 10_000)),
                ]);
                if (programme.exitCode === null)
                    terminateElectronProcess(programme, 'SIGKILL');
            }
        }
    });
}
