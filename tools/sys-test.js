// Functional test of the Windows helpers. It only ever touches a throwaway process it starts itself (by exact PID).
const { spawn } = require('child_process');
const sys = require('../src/sys');
(async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise(r => setTimeout(r, 1500));
  const procs = await sys.listProcesses();
  const mine = procs.find(x => x.pid === pid);
  console.log('listProcesses:', procs.length, 'procs; test proc found:', !!mine, mine ? `ws=${Math.round(mine.ws / 1e6)}MB` : '');
  console.log('suspend  ->', (await sys.suspend([pid], false)).ok);
  console.log('resume   ->', (await sys.suspend([pid], true)).ok);
  console.log('priority ->', (await sys.setPriority([pid], 'BelowNormal')).ok);
  console.log('minimize ->', (await sys.windowOp([pid], 'minimize')).ok, '(no window: no-op)');
  console.log('powerplan (read only):', await sys.getPowerPlan(), '| highperf plan present:', await sys.highPerfPlan());
  await sys.taskkillPid(pid, true);
  await new Promise(r => setTimeout(r, 800));
  console.log('test process gone:', !(await sys.listProcesses()).some(x => x.pid === pid));
})();
