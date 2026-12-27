import fs from 'node:fs';
import path from 'node:path';
import {
  runErrorSpaceQuantification,
  type ErrorSpaceQuantificationReport,
} from '../src/kernel/errorSpaceQuantifier';

export const INCREMENTAL_TIERS = [10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000] as const;

export interface ErrorSpaceLedgerState {
  schema: 'parametrix.error-space-ledger.v1';
  lastSeed: number;
  tierIndex: number;
  currentTierCases: number;
  totalCumulativeCases: number;
  totalRuns: number;
  lastVerdict: ErrorSpaceQuantificationReport['verdict'];
  lastInvariantFailures: number;
  lastBlindSpots: number;
  lastUpdatedAt: string;
}

export function nextIncrementalTier(currentIndex: number, maxCases: number): {
  nextIndex: number;
  cases: number;
} {
  const allowed = INCREMENTAL_TIERS.filter((t) => t <= Math.max(10_000, maxCases));
  const pool = allowed.length > 0 ? allowed : [Math.max(6, maxCases)];
  const clamped = Math.min(Math.max(0, currentIndex), pool.length - 1);
  return {
    nextIndex: Math.min(clamped + 1, pool.length - 1),
    cases: pool[clamped],
  };
}

export function buildErrorSpaceMarkdownSummary(
  report: ErrorSpaceQuantificationReport,
  ledger: ErrorSpaceLedgerState
): string {
  const rows = report.classes
    .map(
      (c) =>
        `| \`${c.id}\` | ${c.label} | ${c.testedCount.toLocaleString('en-US')} | ${c.rejectedCorrectlyCount.toLocaleString('en-US')} | ${c.id === 'SEM' ? `**${c.blindSpotCount.toLocaleString('en-US')}** (gap)` : c.invariantFailures} | \`${c.status}\` |`
    )
    .join('\n');

  const cxSection =
    report.counterexamples.length > 0
      ? [
          '',
          '### Minimal Shrunk Counterexamples',
          ...report.counterexamples.map(
            (cx) =>
              `- **${cx.classId} / \`${cx.invariant}\`**: ${cx.detail} Minimal: \`${cx.minimalSample.replace(/`/g, "'")}\``
          ),
        ].join('\n')
      : '';

  return [
    '<!-- parametrix-error-space-ci -->',
    `## ParametrIX Auto-Incremental Error-Space CI — \`${report.verdict}\``,
    '',
    `- **Run #${ledger.totalRuns}** · seed: \`${report.seed}\` · cases this run: **${report.executedCases.toLocaleString('en-US')}** · cumulative: **${ledger.totalCumulativeCases.toLocaleString('en-US')}**`,
    `- **Throughput:** \`${report.casesPerSecond.toLocaleString('en-US')} cases/s\` in \`${report.durationMs} ms\``,
    `- **Invariant Failures:** \`${report.totalInvariantFailures}\` · **Wilson IC95% sup:** \`<= ${report.wilson95UpperBound.toExponential(2)}\` · **Semantic Blind Spots (\`SEM\`):** \`${report.totalBlindSpots.toLocaleString('en-US')}\``,
    '',
    '| Class | Scope | Tested | Rejected | Failures / Gap | Status |',
    '| :--- | :--- | ---: | ---: | ---: | :---: |',
    rows,
    cxSection,
    '',
    `> **Honest note:** \`SEALED\` means zero invariant violations in that oracle class for seed \`${report.seed}\`. \`BLIND_SPOT\` (\`SEM\`) flags geometrically valid parts that can still violate user intent unless checked by explicit spec assertions.`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function parseArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function runCli(): void {
  const reset = process.argv.includes('--reset');
  const maxCasesRaw = Number(parseArg('max-cases') ?? 250_000);
  const maxCases = Number.isFinite(maxCasesRaw) && maxCasesRaw >= 6 ? Math.floor(maxCasesRaw) : 250_000;
  const overrideCasesRaw = parseArg('cases');
  const overrideCases = overrideCasesRaw ? Number(overrideCasesRaw) : undefined;

  const statePath = path.resolve(process.cwd(), parseArg('state') ?? 'proof/error-space-state.json');
  const outPath = path.resolve(process.cwd(), parseArg('out') ?? 'proof/error-space-latest.json');
  const summaryPath = path.resolve(process.cwd(), parseArg('summary') ?? 'proof/error-space-summary.md');

  let prev: ErrorSpaceLedgerState | null = null;
  if (!reset && fs.existsSync(statePath)) {
    try {
      prev = JSON.parse(fs.readFileSync(statePath, 'utf8')) as ErrorSpaceLedgerState;
    } catch {
      prev = null;
    }
  }

  const nextSeed = prev ? prev.lastSeed + 1 : 20261219;
  const tier = nextIncrementalTier(prev ? prev.tierIndex : 0, maxCases);
  const casesToRun =
    overrideCases !== undefined && Number.isFinite(overrideCases) && overrideCases >= 6
      ? Math.floor(overrideCases)
      : tier.cases;

  const report = runErrorSpaceQuantification({ iterations: casesToRun, seed: nextSeed });

  const nextState: ErrorSpaceLedgerState = {
    schema: 'parametrix.error-space-ledger.v1',
    lastSeed: nextSeed,
    tierIndex: tier.nextIndex,
    currentTierCases: report.executedCases,
    totalCumulativeCases: (prev?.totalCumulativeCases ?? 0) + report.executedCases,
    totalRuns: (prev?.totalRuns ?? 0) + 1,
    lastVerdict: report.verdict,
    lastInvariantFailures: report.totalInvariantFailures,
    lastBlindSpots: report.totalBlindSpots,
    lastUpdatedAt: new Date().toISOString(),
  };

  const markdown = buildErrorSpaceMarkdownSummary(report, nextState);

  for (const file of [statePath, outPath, summaryPath]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  fs.writeFileSync(statePath, JSON.stringify(nextState, null, 2) + '\n', 'utf8');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(summaryPath, markdown + '\n', 'utf8');

  console.log(markdown);

  if (report.totalInvariantFailures > 0) {
    process.exitCode = 1;
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  process.argv[1].includes('quantify_errors_incremental');

if (isDirectRun) {
  runCli();
}
