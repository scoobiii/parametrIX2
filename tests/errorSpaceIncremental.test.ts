import { describe, expect, it } from 'vitest';
import {
  buildErrorSpaceMarkdownSummary,
  nextIncrementalTier,
} from '../scripts/quantify_errors_incremental';
import { runErrorSpaceQuantification } from '../src/kernel/errorSpaceQuantifier';

describe('quantify_errors_incremental helpers', () => {
  it('escalates deterministically across tiers and respects maxCases cap', () => {
    expect(nextIncrementalTier(0, 250_000)).toEqual({ nextIndex: 1, cases: 10_000 });
    expect(nextIncrementalTier(2, 250_000)).toEqual({ nextIndex: 3, cases: 100_000 });
    expect(nextIncrementalTier(9, 100_000)).toEqual({ nextIndex: 2, cases: 100_000 });
    expect(nextIncrementalTier(-1, 50_000)).toEqual({ nextIndex: 1, cases: 10_000 });
  });

  it('builds deduplicated Markdown PR/Issue report exposing SEM blind spots honestly', () => {
    const report = runErrorSpaceQuantification({ iterations: 600, seed: 42 });
    const md = buildErrorSpaceMarkdownSummary(report, {
      schema: 'parametrix.error-space-ledger.v1',
      lastSeed: 42,
      tierIndex: 1,
      currentTierCases: 600,
      totalCumulativeCases: 1200,
      totalRuns: 2,
      lastVerdict: report.verdict,
      lastInvariantFailures: 0,
      lastBlindSpots: report.totalBlindSpots,
      lastUpdatedAt: '2026-12-19T00:00:00.000Z',
    });

    expect(md).toContain('<!-- parametrix-error-space-ci -->');
    expect(md).toContain('Run #2');
    expect(md).toContain('BLIND_SPOT');
    expect(md).toContain('`SEM`');
    expect(md).toContain('SEALED_WITH_BLIND_SPOTS');
  });
});
