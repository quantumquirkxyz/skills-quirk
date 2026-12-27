#!/usr/bin/env node
// Bounded CI replacement for the process-isolated check-all suite.
// Runs independent focused gates concurrently and fails closed on timeout.
import { spawn } from 'node:child_process';

const TIMEOUT_MS = 120_000;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const checks = [
  ['validator', npm, ['run', 'validate']],
  ['semantic-audit', npm, ['run', 'audit']],
  ['security-scan', npm, ['run', 'security']],
  ['quality-audit', npm, ['run', 'quality:audit']],
  ['output-release-gate', npm, ['run', 'output:release-gate']],
  ['runtime-manifests', 'node', ['.agents/skills/platform/validate-runtime-manifests.mjs', '--check', '--json']],
];

function run([id, command, args]) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, {
      stdio: 'ignore',
      shell: false,
      env: { ...process.env, CI: 'true' },
    });
    let settled = false;
    const finish = (record) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ id, command: [command, ...args].join(' '), durationMs: Date.now() - started, ...record });
    };
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      finish({ status: 'TIMEOUT', exitCode: null });
    }, TIMEOUT_MS);
    child.on('error', (error) => finish({ status: 'ERROR', exitCode: null, error: error.code || error.message }));
    child.on('close', (code, signal) => finish({ status: code === 0 ? 'PASS' : 'FAIL', exitCode: code, signal }));
  });
}

const results = await Promise.all(checks.map(run));
const failed = results.filter((result) => result.status !== 'PASS');
const report = {
  schemaVersion: 1,
  timeoutMs: TIMEOUT_MS,
  parallel: true,
  checks: results,
  passed: failed.length === 0,
};
console.log(JSON.stringify(report, null, 2));
if (failed.length) process.exitCode = 1;
