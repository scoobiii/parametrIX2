import { runErrorSpaceQuantification } from '../src/kernel/errorSpaceQuantifier';

function parseArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  if (!hit) return fallback;
  const parsed = Number(hit.slice(prefix.length));
  return Number.isFinite(parsed) ? parsed : fallback;
}

const cases = parseArg('cases', 100000);
const seed = parseArg('seed', 20261219);
const report = runErrorSpaceQuantification({ iterations: cases, seed });

console.log(JSON.stringify(report, null, 2));

if (report.totalInvariantFailures > 0) {
  process.exitCode = 1;
}
