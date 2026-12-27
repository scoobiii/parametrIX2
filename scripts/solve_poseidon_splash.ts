import { runPoseidonOptimization } from '../src/kernel/poseidonSplashOptimizer';

const report = runPoseidonOptimization({
  candidateCount: 48,
  pairedVerificationTests: 120,
  seed: 20261219,
});

console.log(JSON.stringify(report, null, 2));
