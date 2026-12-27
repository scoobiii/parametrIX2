#!/usr/bin/env node
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REQUIRED_PCT = 100;
const METRICS = ['statements', 'branches', 'functions', 'lines'];

const targets = [
  {
    label: 'Parametrix Core & Server (Vitest V8)',
    path: resolve(process.cwd(), 'coverage/coverage-summary.json'),
  },
  {
    label: 'OIX Optical Photonics (Vitest V8)',
    path: resolve(process.cwd(), 'coverage/optical/coverage-summary.json'),
  },
];

let failed = false;
const markdownRows = [
  '## PR Release Gate · 100% V8 Coverage Audit',
  '',
  '| Suite | Statements | Branches | Functions | Lines | Status |',
  '| --- | ---: | ---: | ---: | ---: | :---: |',
];

for (const target of targets) {
  if (!existsSync(target.path)) {
    console.error(`[FAIL] Missing coverage summary artifact: ${target.path}`);
    failed = true;
    markdownRows.push(`| ${target.label} | MISSING | MISSING | MISSING | MISSING | FAIL |`);
    continue;
  }

  const summary = JSON.parse(readFileSync(target.path, 'utf8'));
  const total = summary.total ?? {};
  const metricPcts = METRICS.map((m) => Number(total[m]?.pct ?? 0));
  const suiteOk = metricPcts.every((pct) => pct === REQUIRED_PCT);

  // Also check every individual file entry in coverage summary
  const fileFailures = [];
  for (const [filePath, fileStats] of Object.entries(summary)) {
    if (filePath === 'total') continue;
    for (const metric of METRICS) {
      const pct = Number(fileStats?.[metric]?.pct ?? 0);
      if (pct < REQUIRED_PCT) {
        fileFailures.push(`${filePath} (${metric}: ${pct}%)`);
      }
    }
  }

  const rowOk = suiteOk && fileFailures.length === 0;
  if (!rowOk) {
    failed = true;
    console.error(`[FAIL] ${target.label} below 100% coverage:`, {
      total: Object.fromEntries(METRICS.map((m, i) => [m, metricPcts[i]])),
      fileFailures,
    });
  } else {
    console.log(
      `[PASS] ${target.label}: Statements=${metricPcts[0]}% Branches=${metricPcts[1]}% Functions=${metricPcts[2]}% Lines=${metricPcts[3]}%`
    );
  }

  markdownRows.push(
    `| ${target.label} | ${metricPcts[0]}% | ${metricPcts[1]}% | ${metricPcts[2]}% | ${metricPcts[3]}% | ${rowOk ? 'PASS (100%)' : 'FAIL'} |`
  );
}

markdownRows.push('');
markdownRows.push(failed ? '**Gate Verdict: BLOCKED (Coverage < 100%)**' : '**Gate Verdict: APPROVED (100.00% Green)**');

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) {
  appendFileSync(summaryPath, `${markdownRows.join('\n')}\n`, 'utf8');
}

if (failed) {
  process.exit(1);
}
