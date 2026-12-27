import { describe, expect, it } from 'vitest';
import {
  ANTIGRAVITY_AGENT_ID,
  ANTIGRAVITY_ALLOWED_MODELS,
  ANTIGRAVITY_DEFAULT_MODEL,
  ANTIGRAVITY_MODEL_LABELS,
  buildAntigravityWorkspacePrompt,
  extractAntigravityStepsReport,
  formatCodeExecutionResultText,
  normalizeAntigravityModel,
  normalizeAntigravityTools,
  normalizeMaxTotalTokens,
  sanitizeAntigravityId,
  sanitizeEnvironmentFilePath,
} from '../src/kernel/antigravityProtocol';

describe('antigravityProtocol kernel', () => {
  it('normalizes allowed models, token budgets, tools, IDs, and sandbox file paths', () => {
    expect(ANTIGRAVITY_AGENT_ID).toBe('antigravity-preview-09-2026');
    expect(ANTIGRAVITY_MODEL_LABELS[ANTIGRAVITY_DEFAULT_MODEL].label).toContain('Gemini');
    expect(ANTIGRAVITY_ALLOWED_MODELS.length).toBeGreaterThanOrEqual(7);

    expect(normalizeAntigravityModel(undefined)).toBe(ANTIGRAVITY_DEFAULT_MODEL);
    expect(normalizeAntigravityModel('  GEMINI-4-NEON ')).toBe('gemini-4-neon');
    expect(normalizeAntigravityModel('unlisted-model')).toBe(ANTIGRAVITY_DEFAULT_MODEL);

    expect(normalizeMaxTotalTokens(undefined)).toBeUndefined();
    expect(normalizeMaxTotalTokens('')).toBeUndefined();
    expect(normalizeMaxTotalTokens('abc')).toBeUndefined();
    expect(normalizeMaxTotalTokens(500)).toBeUndefined();
    expect(normalizeMaxTotalTokens(5_000_000)).toBeUndefined();
    expect(normalizeMaxTotalTokens(120000)).toBe('120000');
    expect(normalizeMaxTotalTokens(' 45000.4 ')).toBe('45000');

    expect(normalizeAntigravityTools(null)).toBeUndefined();
    expect(normalizeAntigravityTools([])).toBeUndefined();
    expect(normalizeAntigravityTools(['unknown', 123])).toBeUndefined();
    expect(normalizeAntigravityTools(['code_execution', 'google_search', 'url_context'])).toBeUndefined();
    expect(normalizeAntigravityTools(['CODE_EXECUTION', 'google_search', 'invalid'])).toEqual([
      { type: 'code_execution' },
      { type: 'google_search' },
    ]);

    expect(sanitizeAntigravityId(42)).toBeNull();
    expect(sanitizeAntigravityId('ab')).toBeNull();
    expect(sanitizeAntigravityId('bad id with spaces')).toBeNull();
    expect(sanitizeAntigravityId(' env_123.abc:xyz-9 ')).toBe('env_123.abc:xyz-9');

    expect(sanitizeEnvironmentFilePath(42)).toBeNull();
    expect(sanitizeEnvironmentFilePath('')).toBeNull();
    expect(sanitizeEnvironmentFilePath('/etc/passwd')).toBeNull();
    expect(sanitizeEnvironmentFilePath('a/../b.txt')).toBeNull();
    expect(sanitizeEnvironmentFilePath('workspace/./out.py')).toBeNull();
    expect(sanitizeEnvironmentFilePath('workspace\\dir\\report.json')).toBe('workspace/dir/report.json');
  });

  it('builds deterministic workspace prompts and formats code execution outputs', () => {
    expect(buildAntigravityWorkspacePrompt('  Analise rotor  ')).toBe('Analise rotor');

    const aeroPrompt = buildAntigravityWorkspacePrompt('Verificar margem', {
      activeSegment: 'aeroespacial',
      partName: 'Rotor Blisk',
      modelCode: 'UGEE1000BR',
      safetyFactor: 2.1,
      maxStressMpa: 112.5,
      maxDeflectionMm: 0.42,
      totalMassKg: 1.85,
      machineType: 'cnc-5axis',
      postFormat: 'fanuc-nc',
      lastVucHash: 'VUC-ABC',
    });
    expect(aeroPrompt).toContain('AS9100 / ISO 2768-f');
    expect(aeroPrompt).toContain('"allowPresets": false');
    expect(aeroPrompt).toContain('Rotor Blisk');

    const defaultPrompt = buildAntigravityWorkspacePrompt('', {});
    expect(defaultPrompt).toContain('"normaObrigatoria": "ISO 2768-f"');
    expect(defaultPrompt).toContain('"partName": "Peça Parametrix"');

    expect(formatCodeExecutionResultText(undefined)).toBe('');
    expect(formatCodeExecutionResultText('ok output')).toBe('ok output');
    expect(
      formatCodeExecutionResultText([
        { type: 'text', text: 'line 1' },
        { type: 'file', mime_type: 'image/png', uri: 'https://example.com/a.png' },
        { type: 'file', mime_type: 'application/pdf' },
        { type: 'other' },
      ])
    ).toBe('line 1\n[Artifact image/png: https://example.com/a.png]\n[Artifact application/pdf]');
  });

  it('extracts complete Proof-of-Work steps and concatenates all model_output blocks', () => {
    const emptyReport = extractAntigravityStepsReport({});
    expect(emptyReport.interactionId).toBe('');
    expect(emptyReport.environmentId).toBeNull();
    expect(emptyReport.status).toBe('unknown');
    expect(emptyReport.fullOutputText).toBe('');
    expect(emptyReport.usage).toEqual({
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
    });

    const fallbackReport = extractAntigravityStepsReport({
      id: 'int-fallback',
      output_text: '  legacy output  ',
      steps: [{ type: 'user_input' }],
    });
    expect(fallbackReport.fullOutputText).toBe('legacy output');
    expect(fallbackReport.proofSteps).toHaveLength(0);

    const richReport = extractAntigravityStepsReport({
      id: 'int-001',
      environment_id: 'env-001',
      status: 'completed',
      usage: {
        total_input_tokens: 120,
        total_output_tokens: 80,
        total_tokens: 200,
      },
      steps: [
        { type: 'user_input' },
        { id: 't1', type: 'thought', summary: [{ type: 'text', text: 'Planejando auditoria' }] },
        { type: 'thought' },
        {
          type: 'code_execution_call',
          language: 'python',
          code: 'print(42)',
        },
        {
          type: 'code_execution_call',
          arguments: { language: 'bash', code: 'ls -la' },
        },
        {
          type: 'code_execution_call',
        },
        {
          type: 'code_execution_result',
          result: '42',
        },
        {
          type: 'code_execution_result',
          error: 'SyntaxError',
          result: 'line 1',
        },
        {
          type: 'code_execution_result',
          error: 'Boom',
        },
        {
          type: 'code_execution_result',
        },
        {
          type: 'google_search_call',
          queries: ['ISO 2768-f', 'AS9100'],
        },
        {
          type: 'google_search_result',
          result: 'found docs',
        },
        {
          type: 'google_search_result',
        },
        {
          type: 'url_context_call',
          urls: ['https://example.com/iso'],
        },
        {
          type: 'url_context_result',
        },
        {
          type: 'mcp_server_tool_call',
          name: 'cad_run_structural_fea',
          arguments: { forceN: 1500 },
        },
        {
          type: 'mcp_server_tool_result',
          result: '{"sf": 2.4}',
        },
        {
          type: 'mcp_server_tool_call',
        },
        {
          type: 'function_call',
          name: 'check_vuc',
          arguments: { sf: 2.4 },
        },
        {
          type: 'function_result',
          result: 'ok',
        },
        {
          type: 'function_call',
        },
        {
          type: 'model_output',
          content: [{ type: 'text', text: 'Primeira parte.' }],
        },
        {
          type: 'model_output',
          content: [{ type: 'image', mime_type: 'image/png' }],
        },
        {
          type: 'model_output',
        },
        {
          type: 'model_output',
          content: [{ type: 'text', text: 'Segunda parte.' }],
        },
        {
          type: 'custom_event',
          content: [{ type: 'text', text: 'evento extra' }],
        },
        {
          type: 'bare_event',
        },
        {},
      ],
    });

    expect(richReport.interactionId).toBe('int-001');
    expect(richReport.environmentId).toBe('env-001');
    expect(richReport.status).toBe('completed');
    expect(richReport.fullOutputText).toBe('Primeira parte.\n\nSegunda parte.');
    expect(richReport.stepCounts).toEqual({
      thoughts: 2,
      codeExecutions: 3,
      webLookups: 2,
      toolCalls: 4,
      modelOutputs: 4,
    });
    expect(richReport.usage).toEqual({
      totalInputTokens: 120,
      totalOutputTokens: 80,
      totalTokens: 200,
    });
    expect(richReport.proofSteps.some((s) => s.hasError)).toBe(true);
    expect(richReport.proofSteps.some((s) => s.category === 'other' && s.detail === 'evento extra')).toBe(true);
    expect(richReport.proofSteps.some((s) => s.category === 'other' && s.detail === 'bare_event')).toBe(true);
    expect(richReport.proofSteps.some((s) => s.rawType === 'unknown')).toBe(true);
  });
});
