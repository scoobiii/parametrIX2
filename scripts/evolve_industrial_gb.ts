import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  encodeBinaryStl,
  buildGbArtifact,
  getGbSpecById,
} from '../src/kernel/industrialGbLibrary';
import {
  runAutoEvolutionCycle,
  type IndustrialGbManifest,
} from '../src/kernel/industrialGbAutoEvolve';

const ROOT_DIR = process.cwd();
const LIB_DIR = path.join(ROOT_DIR, 'library', 'industrial-gb');
const STL_DIR = path.join(LIB_DIR, 'stl');
const FREECAD_DIR = path.join(LIB_DIR, 'freecad');
const MANIFEST_PATH = path.join(LIB_DIR, 'manifest.json');
const LEDGER_PATH = path.join(LIB_DIR, 'evolution_ledger.jsonl');

function ensureDirs(): void {
  fs.mkdirSync(STL_DIR, { recursive: true });
  fs.mkdirSync(FREECAD_DIR, { recursive: true });
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function readCurrentManifest(): IndustrialGbManifest | null {
  if (!fs.existsSync(MANIFEST_PATH)) return null;
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as IndustrialGbManifest;
}

function verifyExistingLibrary(): void {
  const manifest = readCurrentManifest();
  if (!manifest) {
    console.error('[gb:verify] FAIL: library/industrial-gb/manifest.json nao encontrado. Rode npm run gb:evolve.');
    process.exit(1);
  }
  let failures = 0;
  for (const entry of manifest.entries) {
    const stlAbs = path.join(ROOT_DIR, entry.stlPath);
    const pyAbs = path.join(ROOT_DIR, entry.freeCadScriptPath);
    if (!fs.existsSync(stlAbs)) {
      console.error(`[gb:verify] MISSING STL: ${entry.stlPath}`);
      failures++;
      continue;
    }
    if (!fs.existsSync(pyAbs)) {
      console.error(`[gb:verify] MISSING FreeCAD script: ${entry.freeCadScriptPath}`);
      failures++;
      continue;
    }
    const bytes = fs.readFileSync(stlAbs);
    const actualSha = sha256Hex(bytes);
    if (entry.stlSha256 && actualSha !== entry.stlSha256) {
      console.error(`[gb:verify] SHA256 MISMATCH for ${entry.id}: expected=${entry.stlSha256} actual=${actualSha}`);
      failures++;
    }
    const spec = getGbSpecById(entry.id);
    if (!spec) {
      console.error(`[gb:verify] UNKNOWN SPEC ID: ${entry.id}`);
      failures++;
      continue;
    }
    const rebuilt = buildGbArtifact(spec, entry.radialSegments);
    if (!rebuilt.gate.passed) {
      console.error(`[gb:verify] GATE FAIL for ${entry.id}: ${rebuilt.gate.failedIds.join(',')}`);
      failures++;
    }
    if (bytes.length !== 84 + rebuilt.metrics.triangleCount * 50) {
      console.error(`[gb:verify] STL SIZE MISMATCH for ${entry.id}`);
      failures++;
    }
  }
  console.log(
    `[gb:verify] generation=${manifest.generation} entries=${manifest.entries.length}/${manifest.catalogTotalCount} ` +
      `score=${manifest.qualityScore} status=${manifest.status} failures=${failures}`
  );
  if (failures > 0) process.exit(1);
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes('--verify-only')) {
    verifyExistingLibrary();
    return;
  }

  ensureDirs();
  const evolveAll = args.includes('--all');
  const batchArg = args.find((a) => a.startsWith('--batch='));
  const batchSize = batchArg ? Math.max(1, Number(batchArg.split('=')[1]) || 2) : 2;

  const current = readCurrentManifest();
  const cycle = runAutoEvolutionCycle(current, { batchSize, evolveAll });

  if (cycle.status === 'REJECTED') {
    console.error(`[gb:evolve] REJECTED gen=${cycle.generation} reasons=${cycle.rejectedReasons.join(' | ')}`);
    fs.appendFileSync(
      LEDGER_PATH,
      `${JSON.stringify({
        generation: cycle.generation,
        timestamp: cycle.timestamp,
        status: cycle.status,
        beforeCount: cycle.beforeCount,
        afterCount: cycle.afterCount,
        beforeScore: cycle.beforeScore,
        afterScore: cycle.afterScore,
        promotedIds: cycle.promotedIds,
        refinedIds: cycle.refinedIds,
        rejectedReasons: cycle.rejectedReasons,
      })}\n`,
      'utf8'
    );
    process.exit(1);
  }

  if (cycle.status === 'PROMOTED') {
    // Persist real Binary STL + FreeCAD STEP generator script + SHA-256 per entry
    for (const artifact of cycle.artifacts) {
      const stlBytes = encodeBinaryStl(artifact.mesh.positions, `${artifact.spec.sku} ${artifact.spec.standard}`);
      const stlFile = path.join(STL_DIR, `${artifact.spec.id}.stl`);
      const pyFile = path.join(FREECAD_DIR, `${artifact.spec.id}.py`);
      fs.writeFileSync(stlFile, stlBytes);
      fs.writeFileSync(pyFile, artifact.freeCadScript, 'utf8');

      const entry = cycle.manifest.entries.find((e) => e.id === artifact.spec.id);
      if (entry) {
        entry.stlSha256 = sha256Hex(stlBytes);
        entry.stlByteLength = stlBytes.length;
      }
    }

    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(cycle.manifest, null, 2)}\n`, 'utf8');
  }

  fs.appendFileSync(
    LEDGER_PATH,
    `${JSON.stringify({
      generation: cycle.generation,
      timestamp: cycle.timestamp,
      status: cycle.status,
      beforeCount: cycle.beforeCount,
      afterCount: cycle.afterCount,
      beforeScore: cycle.beforeScore,
      afterScore: cycle.afterScore,
      promotedIds: cycle.promotedIds,
      refinedIds: cycle.refinedIds,
      rejectedReasons: cycle.rejectedReasons,
      manifestVucHash: cycle.manifest.manifestVucHash,
    })}\n`,
    'utf8'
  );

  console.log(
    `[gb:evolve] status=${cycle.status} gen=${cycle.generation} ` +
      `count=${cycle.beforeCount}->${cycle.afterCount}/${cycle.manifest.catalogTotalCount} ` +
      `score=${cycle.beforeScore}->${cycle.afterScore} promoted=[${cycle.promotedIds.join(', ')}] ` +
      `refined=[${cycle.refinedIds.join(', ')}]`
  );
}

main();
