// Windows helpers: process listing, suspend/resume, priority, window focus, power plan, etc.
const { execFile, spawn } = require('child_process');
const path = require('path');

// Run a PowerShell script (base64-encoded so quoting can never break it).
function ps(script, timeout = 25000) {
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc],
      { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout },
      (err, out, errout) => resolve({ ok: !err, out: out || '', err: errout || (err ? err.message : '') }));
  });
}
const run = (file, args, timeout = 15000) => new Promise(resolve =>
  execFile(file, args, { windowsHide: true, timeout }, (err, out) => resolve({ ok: !err, out: out || '' })));

const LIST = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId,$_.WorkingSetSize,([int64]$_.KernelModeTime + [int64]$_.UserModeTime),$_.ExecutablePath }";
async function listProcesses() {
  const r = await ps(LIST, 30000);
  if (!r.ok && !r.out) return null;
  return r.out.split(/\r?\n/).filter(Boolean).map(l => {
    const [pid, ws, cpu, ...rest] = l.split('|');
    return { pid: Number(pid), ws: Number(ws) || 0, cpu: Number(cpu) || 0, exe: rest.join('|').toLowerCase() };
  }).filter(p => p.pid);
}

const ids = pids => `@(${pids.map(Number).filter(Boolean).join(',')})`;
const suspend = (pids, resume) => {
  const fn = resume ? 'NtResumeProcess' : 'NtSuspendProcess';
  return ps(`$sig='[DllImport("ntdll.dll")] public static extern int ${fn}(IntPtr h);'; $t=Add-Type -MemberDefinition $sig -Name N -Namespace W -PassThru; foreach($i in ${ids(pids)}){ $p=Get-Process -Id $i -ErrorAction SilentlyContinue; if($p){ $t::${fn}($p.Handle) | Out-Null } }`);
};
const setPriority = (pids, cls) => ps(`foreach($i in ${ids(pids)}){ $p=Get-Process -Id $i -ErrorAction SilentlyContinue; if($p){ try{ $p.PriorityClass='${cls}' }catch{} } }`);
const windowOp = (pids, mode) => ps(
  `Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);'; ` +
  `foreach($i in ${ids(pids)}){ $p=Get-Process -Id $i -ErrorAction SilentlyContinue; if($p -and $p.MainWindowHandle -ne 0){ ` +
  (mode === 'focus' ? '[W.U]::ShowWindow($p.MainWindowHandle,9) | Out-Null; [W.U]::SetForegroundWindow($p.MainWindowHandle) | Out-Null' : '[W.U]::ShowWindow($p.MainWindowHandle,6) | Out-Null') + ' } }');

const taskkillPid = (pid, force) => run('taskkill', ['/PID', String(pid), ...(force ? ['/T', '/F'] : [])]);
async function killImages(names, force) {
  for (const n of names) if (/^[\w .\-]+\.exe$/i.test(n)) await run('taskkill', ['/IM', n, ...(force ? ['/F'] : [])]);
}
const runCmd = cmd => new Promise(resolve => execFile('cmd.exe', ['/c', cmd], { windowsHide: true, timeout: 60000 }, err => resolve(!err)));

function spawnDetached(exe, args) {
  const p = spawn(exe, args, { detached: true, stdio: 'ignore', cwd: path.dirname(exe) });
  p.on('error', () => { /* surfaced by caller via missing process */ });
  p.unref();
}
const runAdmin = (exe, args) => ps(`Start-Process -FilePath '${exe.replace(/'/g, "''")}' ${args ? `-ArgumentList '${args.replace(/'/g, "''")}'` : ''} -Verb RunAs`);

async function getPowerPlan() {
  const r = await run('powercfg', ['/getactivescheme']);
  const m = r.out.match(/([0-9a-f]{8}-[0-9a-f-]{27})/i);
  return m ? m[1] : null;
}
async function highPerfPlan() {
  const r = await run('powercfg', ['/list']);
  const m = r.out.match(/([0-9a-f]{8}-[0-9a-f-]{27})\s+\((High performance|Ultimate Performance)\)/i);
  return m ? m[1] : null;
}
const setPowerPlan = guid => run('powercfg', ['/setactive', guid]);
const enableGameMode = () => Promise.all([
  run('reg', ['add', 'HKCU\\Software\\Microsoft\\GameBar', '/v', 'AllowAutoGameMode', '/t', 'REG_DWORD', '/d', '1', '/f']),
  run('reg', ['add', 'HKCU\\Software\\Microsoft\\GameBar', '/v', 'AutoGameModeEnabled', '/t', 'REG_DWORD', '/d', '1', '/f']),
]);
const setGpuPreference = exe => run('reg', ['add', 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences', '/v', exe, '/t', 'REG_SZ', '/d', 'GpuPreference=2;', '/f']);

module.exports = { ps, run, listProcesses, suspend, setPriority, windowOp, taskkillPid, killImages, runCmd, spawnDetached, runAdmin, getPowerPlan, highPerfPlan, setPowerPlan, enableGameMode, setGpuPreference };
