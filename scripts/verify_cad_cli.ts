import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseStepWithOcct } from '../serverCadParser';
import {
  parseStlTriangles,
  verifyTriangleMeshGeometry,
  type SupportedVerifyFormat,
} from '../src/kernel/cadFileVerifier';

function printUsage(): void {
  console.log(
    [
      'Uso: parametrix verify <arquivo.step|.stp|.igs|.brep|.stl> [opções]',
      'Opções:',
      '  --json                   Saída JSON estruturada (para CI/PRs)',
      '  --strict                 Promove warnings (degenerados/não-manifold) para erro',
      '  --max-open-edges=<N>     Limite de arestas abertas (padrão: 0)',
      '  --min-triangles=<N>      Mínimo de triângulos aceitos (padrão: 4)',
      '  --tolerance=<classe>     ISO 2768-f | ISO 2768-m | ISO 2768-c',
      '  --quantize=<escala>      Grade topológica em pts/mm (padrão: 1000 = 1e-3 mm)',
    ].join('\n')
  );
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.length === 0 || rawArgs.includes('--help') || rawArgs.includes('-h')) {
    printUsage();
    process.exit(rawArgs.length === 0 ? 1 : 0);
  }

  const fileArg = rawArgs.find((a) => !a.startsWith('--'));
  if (!fileArg) {
    printUsage();
    process.exit(1);
  }

  const jsonOutput = rawArgs.includes('--json');
  const strict = rawArgs.includes('--strict');
  const getNumOpt = (prefix: string): number | undefined => {
    const found = rawArgs.find((a) => a.startsWith(prefix));
    if (!found) return undefined;
    const val = Number(found.slice(prefix.length));
    return Number.isFinite(val) ? val : undefined;
  };
  const maxOpenEdges = getNumOpt('--max-open-edges=');
  const minTriangles = getNumOpt('--min-triangles=');
  const quantizeScale = getNumOpt('--quantize=');
  const tolArg = rawArgs.find((a) => a.startsWith('--tolerance='))?.slice('--tolerance='.length);
  const toleranceClass =
    tolArg === 'ISO 2768-f' || tolArg === 'ISO 2768-m' || tolArg === 'ISO 2768-c'
      ? tolArg
      : 'ISO 2768-m';

  const resolvedPath = path.resolve(process.cwd(), fileArg);
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    const errPayload = { status: 'FAIL', error: `Arquivo não encontrado: ${fileArg}` };
    console.error(jsonOutput ? JSON.stringify(errPayload, null, 2) : `FAIL: ${errPayload.error}`);
    process.exit(1);
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const buffer = fs.readFileSync(resolvedPath);
  const bytes = new Uint8Array(buffer);
  const fileSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const fileName = path.basename(resolvedPath);

  let format: SupportedVerifyFormat;
  let engine: string;
  let partCount = 1;
  let positions: number[];
  const notes: string[] = [];

  try {
    if (ext === '.stl') {
      format = 'STL';
      const parsed = parseStlTriangles(bytes);
      positions = parsed.positions;
      engine = `ParametrIX STL Decoder (${parsed.encoding})`;
    } else if (ext === '.step' || ext === '.stp' || ext === '.igs' || ext === '.iges' || ext === '.brep') {
      format = ext === '.igs' || ext === '.iges' ? 'IGES' : ext === '.brep' ? 'BREP' : 'STEP';
      const parsed = await parseStepWithOcct(buffer, fileName);
      engine = parsed.engine;
      partCount = parsed.meshes.length;
      positions = [];
      for (const m of parsed.meshes) {
        for (let i = 0; i < m.positions.length; i++) {
          positions.push(m.positions[i]);
        }
      }
      notes.push(parsed.notes);
    } else {
      throw new Error(`Extensão não suportada: "${ext}". Use .step, .stp, .igs, .iges, .brep ou .stl.`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const errPayload = { status: 'FAIL', fileName, fileSha256, error: msg };
    console.error(jsonOutput ? JSON.stringify(errPayload, null, 2) : `FAIL [${fileName}]: ${msg}`);
    process.exit(1);
  }

  const report = verifyTriangleMeshGeometry(
    { fileName, format, engine, partCount, positions, fileSha256, notes },
    { strict, maxOpenEdges, minTriangles, quantizeScale, toleranceClass }
  );

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[${report.status}] ${report.fileName} (${report.format} · ${report.engine})`);
    console.log(
      `  tri=${report.metrics.triangleCount} · parts=${report.partCount} · vol=${report.metrics.volumeMm3} mm³ ` +
        `(${report.metrics.volumeCm3} cm³) · bbox=[${report.metrics.bboxSizeMm.join(' x ')}] mm`
    );
    console.log(
      `  watertight=${report.metrics.watertight} (open=${report.metrics.openEdgeCount}, nonManifold=${report.metrics.nonManifoldEdgeCount}, deg=${report.metrics.degenerateTriangleCount}) ` +
        `· overhang>45°=${report.metrics.overhangGt45Pct}%`
    );
    for (const c of report.checks) {
      const tag = c.passed ? 'OK' : c.severity === 'error' ? 'FAIL' : 'WARN';
      console.log(`  [${tag}] ${c.id}: ${c.detail}`);
    }
    console.log(`  sha256=${fileSha256}`);
    console.log(`  vuc=${report.vucHash}`);
  }

  process.exit(report.passed ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
