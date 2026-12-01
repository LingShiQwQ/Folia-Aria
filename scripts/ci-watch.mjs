// 轮询 GitHub Actions 运行直到结束，打印每个 job 的步骤状态与测试结论行。
// 用法: node scripts/ci-watch.mjs <sha 前缀> [--interval 30] [--limit 1400]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const sha = process.argv[2] ?? '';
const num = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? Number(process.argv[i + 1]) : 0;
};
const interval = (num('--interval') || 30) * 1000;
const limit = (num('--limit') || 1400) * 1000;

function token() {
  // 宿主机注入了 GIT_CONFIG_COUNT/GIT_CONFIG_VALUE_* 而没有 GIT_CONFIG_KEY_*，
  // 任何 git 调用都会 fatal: unable to parse command-line config，先清掉。
  const env = { ...process.env };
  delete env.GIT_CONFIG_COUNT;
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_CONFIG_VALUE_') || key.startsWith('GIT_CONFIG_KEY_')) delete env[key];
  }
  const raw = execFileSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n',
    encoding: 'utf8',
    env,
  });
  const match = raw.match(/password=(\S+)/);
  if (!match) throw new Error('git credential fill 没给出 password');
  return match[1].trim();
}

const bearer = token();
const headers = { Authorization: `Bearer ${bearer}`, Accept: 'application/vnd.github+json' };
const get = async (path) => {
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status} ${await res.text()}`);
  return res.json();
};

const started = Date.now();
let run = null;
while (!run) {
  const list = await get('/repos/LingShiQwQ/Folia-iOS/actions/runs?per_page=10');
  run = list.workflow_runs.find((r) => r.head_sha.startsWith(sha)) ?? null;
  if (!run) {
    if (Date.now() - started > limit) throw new Error(`等不到 sha ${sha} 的运行`);
    console.log(`[watch] 还没看到 sha ${sha} 的运行`);
    await new Promise((r) => setTimeout(r, interval));
  }
}
console.log(`[watch] run ${run.run_number} id=${run.id} sha=${run.head_sha.slice(0, 7)} name=${run.name}`);

while (run.status !== 'completed') {
  if (Date.now() - started > limit) {
    console.log(`[watch] 超时退出，运行仍 ${run.status}`);
    process.exit(2);
  }
  console.log(`[watch] ${run.status} (${Math.round((Date.now() - started) / 1000)}s)`);
  await new Promise((r) => setTimeout(r, interval));
  run = await get(`/repos/LingShiQwQ/Folia-iOS/actions/runs/${run.id}`);
}
console.log(`[watch] 结束 conclusion=${run.conclusion} 用时 ${Math.round(run.run_updated_at && (new Date(run.run_updated_at) - new Date(run.created_at)) / 1000)}s`);

const jobs = (await get(`/repos/LingShiQwQ/Folia-iOS/actions/runs/${run.id}/jobs?per_page=20`)).jobs;
for (const job of jobs) {
  console.log(`\n=== job ${job.name}: ${job.conclusion ?? job.status} ===`);
  for (const step of job.steps) {
    console.log(`  step ${step.number} ${step.name}: ${step.conclusion ?? step.status}`);
  }
}

const outDir = `docs/handoff/ci-run${run.run_number}`;
mkdirSync(outDir, { recursive: true });
for (const job of jobs) {
  const res = await fetch(job.logs_url, { headers });
  if (!res.ok) {
    console.log(`[logs] ${job.name} -> HTTP ${res.status}`);
    continue;
  }
  const log = await res.text();
  const label = job.label ?? job.name;
  writeFileSync(`${outDir}/${label}.log`, log);
  const hits = log
    .split('\n')
    .filter((line) => /Test Case|Executed 1 test|error:|FOLIA-EVIDENCE|最终结论|导入验收|passed \(|failed \(/.test(line))
    .slice(0, 40);
  console.log(`\n--- ${label} (${log.length} 字节, ${hits.length} 行关键输出) ---`);
  for (const line of hits) console.log(line.slice(0, 500));
}
console.log(`\n[watch] 日志写入 ${outDir}`);
