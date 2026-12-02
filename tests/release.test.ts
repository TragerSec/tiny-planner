import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  rmSync,
  chmodSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
const root = process.cwd();
const names = ['manifest.json', 'package.json', 'package-lock.json', 'versions.json'];
const read = (folder: string, name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8'));
const fixture = () => {
  const folder = mkdtempSync(resolve('.test-build/release-'));
  for (const name of names) copyFileSync(resolve(name), join(folder, name));
  return folder;
};
const run = (folder: string, script: string, args: string[] = [], tag = '') =>
  spawnSync(process.execPath, [resolve(root, 'scripts', script), ...args], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, RELEASE_TAG: tag },
  });

test('CI checks generated assets before the release workflow attests and publishes them', () => {
  type Workflow = {
    permissions: { contents: string };
    on: { workflow_call: { outputs: { release_digest: { value: string } } } };
    jobs: Record<
      string,
      {
        uses?: string;
        needs?: string;
        steps: {
          run?: string;
          name?: string;
          uses?: string;
          with?: Record<string, string>;
        }[];
      }
    >;
  };
  const check = parse(readFileSync('.github/workflows/check.yml', 'utf8')) as Workflow;
  assert.deepEqual(Object.keys(check.jobs), ['check']);
  assert.equal(check.permissions.contents, 'read');
  const steps = check.jobs.check!.steps;
  const verification = steps.findIndex((s) => s.run === 'npm run verify:build');
  const checks = steps.findIndex((s) => s.run === 'npm run check');
  const browser = steps.findIndex((s) => s.run === 'npm run test:browser');
  assert.ok(checks >= 0 && checks < verification && verification < browser);
  assert.match(
    check.on.workflow_call.outputs.release_digest.value,
    /jobs.check.outputs.release_digest/,
  );
  assert.ok(steps.every((s) => !s.run || !/git (push|commit)|--method PUT/.test(s.run)));
  const release = parse(readFileSync('.github/workflows/release.yml', 'utf8')) as Workflow;
  assert.equal(release.jobs.check!.uses, './.github/workflows/check.yml');
  assert.equal(release.jobs.release!.needs, 'check');
  const releaseSteps = release.jobs.release!.steps;
  const comparison = releaseSteps.findIndex(
    (s) => s.name === 'Rebuild and compare with the tested plugin files',
  );
  const attestation = releaseSteps.findIndex((s) => s.name === 'Attest release assets');
  const publication = releaseSteps.findIndex((s) => s.run === 'bash scripts/publish-release.sh');
  assert.ok(comparison >= 0 && comparison < attestation && attestation < publication);
  const attest = releaseSteps[attestation]!;
  assert.match(attest.uses!, /@[0-9a-f]{40}$/);
  assert.deepEqual(attest.with!['subject-path']!.trim().split('\n'), [
    'main.js',
    'manifest.json',
    'styles.css',
  ]);
});
test('release publication creates releases, resumes drafts and verifies existing published assets', () => {
  const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
  assert.equal(workflow.jobs.check.if, 'github.event.deleted != true');
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  assert.match(workflow.concurrency.group, /github.ref/);
  const folder = mkdtempSync(resolve('.test-build/release-publish-'));
  const log = join(folder, 'gh-calls.jsonl');
  const executable = join(folder, 'gh');
  writeFileSync(
    executable,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.TP_RELEASE_CALLS, JSON.stringify(args) + '\\n');
const assets = ['main.js', 'manifest.json', 'styles.css'];
const scenario = process.env.TP_RELEASE_SCENARIO;
if (args[0] === 'api') {
  if (scenario === 'draft') console.log('true');
  if (scenario === 'published' || scenario === 'mismatch') console.log('false');
  if (process.env.TP_RELEASE_SCENARIO === 'forbidden') {
    console.error('gh: Resource not accessible (HTTP 403)'); process.exit(1);
  }
  if (process.env.TP_RELEASE_SCENARIO === 'network') {
    console.error('connection timed out'); process.exit(1);
  }
} else if (args[1] === process.env.TP_RELEASE_FAIL) {
  console.error('simulated ' + args[1] + ' failure'); process.exit(1);
} else if (args[1] === 'download') {
  const dir = args[args.indexOf('--dir') + 1];
  for (const asset of assets) fs.copyFileSync(asset, dir + '/' + asset);
  if (scenario === 'mismatch') fs.appendFileSync(dir + '/main.js', 'stale');
}
`,
  );
  chmodSync(executable, 0o755);
  for (const asset of ['main.js', 'manifest.json', 'styles.css'])
    writeFileSync(join(folder, asset), asset);
  const execute = (scenario: string, fail = '') => {
    writeFileSync(log, '');
    const result = spawnSync('bash', [resolve(root, 'scripts/publish-release.sh')], {
      cwd: folder,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: folder + ':' + process.env.PATH,
        TMPDIR: folder,
        RELEASE_TAG: '1.0.2',
        GITHUB_REPOSITORY: 'TragerSec/tiny-planner',
        TP_RELEASE_SCENARIO: scenario,
        TP_RELEASE_FAIL: fail,
        TP_RELEASE_CALLS: log,
      },
    });
    assert.equal(result.error, undefined, String(result.error));
    const recorded = readFileSync(log, 'utf8').trim();
    assert.ok(recorded, `No mocked gh calls: status=${result.status}; stderr=${result.stderr}`);
    const calls = recorded.split('\n').map((line) => JSON.parse(line));
    return { result, calls, operations: calls.slice(1).map((args) => args[1]) };
  };
  try {
    const missing = execute('missing');
    assert.equal(missing.result.status, 0, missing.result.stderr);
    assert.deepEqual(missing.operations, ['create']);
    assert.deepEqual(missing.calls[0].slice(0, 3), [
      'api',
      '--paginate',
      'repos/TragerSec/tiny-planner/releases',
    ]);
    assert.ok(missing.calls[1].includes('--verify-tag'));
    assert.deepEqual(missing.calls[1].slice(-3), ['main.js', 'manifest.json', 'styles.css']);
    const published = execute('published');
    assert.equal(published.result.status, 0, published.result.stderr);
    assert.deepEqual(published.operations, ['download']);
    const mismatch = execute('mismatch');
    assert.equal(mismatch.result.status, 1);
    assert.deepEqual(mismatch.operations, ['download']);
    assert.match(mismatch.result.stderr, /Published asset differs: main.js/);
    for (const repeat of [0, 1]) {
      const existing = execute('draft');
      assert.equal(existing.result.status, 0, `Retry ${repeat}: ${existing.result.stderr}`);
      assert.deepEqual(existing.operations, ['upload', 'edit']);
      assert.deepEqual(existing.calls[1], [
        'release',
        'upload',
        '1.0.2',
        '--repo',
        'TragerSec/tiny-planner',
        'main.js',
        'manifest.json',
        'styles.css',
        '--clobber',
      ]);
      assert.deepEqual(existing.calls[2], [
        'release',
        'edit',
        '1.0.2',
        '--repo',
        'TragerSec/tiny-planner',
        '--verify-tag',
        '--title',
        'Tiny Planner 1.0.2',
        '--notes-file',
        'RELEASE_NOTES.md',
        '--draft=false',
      ]);
    }
    for (const scenario of ['forbidden', 'network']) {
      const failure = execute(scenario);
      assert.notEqual(failure.result.status, 0);
      assert.deepEqual(failure.operations, []);
    }
    for (const [scenario, operation, expected] of [
      ['missing', 'create', ['create']],
      ['draft', 'upload', ['upload']],
      ['draft', 'edit', ['upload', 'edit']],
    ] as const) {
      const failure = execute(scenario, operation);
      assert.notEqual(failure.result.status, 0);
      assert.deepEqual(failure.operations, expected);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
test('release metadata validates consistent assets and rejects a wrong tag or compatibility map', () => {
  const folder = fixture();
  try {
    const current = read(folder, 'manifest.json').version;
    assert.equal(run(folder, 'validate-release.mjs', [], current).status, 0);
    assert.notEqual(run(folder, 'validate-release.mjs', [], 'v' + current).status, 0);
    const versions = read(folder, 'versions.json');
    versions[current] = '0.0.0';
    writeFileSync(join(folder, 'versions.json'), JSON.stringify(versions));
    assert.notEqual(run(folder, 'validate-release.mjs').status, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
test('release bump preserves dependency packages and history; invalid inputs do not mutate metadata', () => {
  const folder = fixture();
  try {
    const before = Object.fromEntries(
      names.map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
    );
    for (const next of ['v1.0.1', '1.0.1-beta', '0.0.1'])
      assert.notEqual(run(folder, 'version.mjs', [next]).status, 0);
    for (const name of names) assert.equal(readFileSync(join(folder, name), 'utf8'), before[name]);
    const manifest = read(folder, 'manifest.json'),
      numbers = manifest.version.split('.').map(Number);
    const next = `${numbers[0]}.${numbers[1]}.${numbers[2] + 1}`;
    assert.equal(run(folder, 'version.mjs', [next]).status, 0);
    assert.equal(run(folder, 'validate-release.mjs', [], next).status, 0);
    const lock = read(folder, 'package-lock.json'),
      old = JSON.parse(before['package-lock.json']!);
    assert.equal(lock.version, next);
    assert.equal(lock.packages[''].version, next);
    assert.deepEqual(
      Object.fromEntries(Object.entries(lock.packages).filter(([name]) => name)),
      Object.fromEntries(Object.entries(old.packages).filter(([name]) => name)),
    );
    assert.equal(read(folder, 'versions.json')[manifest.version], manifest.minAppVersion);
    assert.equal(read(folder, 'versions.json')[next], manifest.minAppVersion);
    assert.notEqual(run(folder, 'version.mjs', [next]).status, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('build verification rejects stale runtime without replacing it', () => {
  const folder = fixture();
  try {
    mkdirSync(join(folder, 'src'));
    writeFileSync(join(folder, 'src/main.ts'), 'export const version = 1;\n');
    writeFileSync(join(folder, 'LICENSE'), 'Test license.\n');
    writeFileSync(join(folder, 'THIRD_PARTY_NOTICES.md'), 'Test fixture.\n');
    assert.equal(run(folder, 'build.mjs').status, 0);
    const generated = readFileSync(join(folder, 'main.js'));
    assert.equal(run(folder, 'build.mjs', ['--verify']).status, 0);
    writeFileSync(join(folder, 'src/main.ts'), 'export const version = 2;\n');
    const stale = run(folder, 'build.mjs', ['--verify']);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /main.js differs from the source build/);
    assert.deepEqual(readFileSync(join(folder, 'main.js')), generated);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
