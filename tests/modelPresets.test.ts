import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findLegacyModelEnvVars,
  getModelCatalog,
  getRequestedModelPreset,
  InvalidModelPresetError,
  loadModelConfig,
  parseModelConfig,
  resolveModelPreset
} from '../lib/modelPresets.js';

test('the shipped config defaults to Gemini 2.5 Flash detection and Neon Medium generation', async () => {
  const config = await loadModelConfig();
  assert.equal(resolveModelPreset(config, 'detectPdf', null).model, 'gemini-2.5-flash');
  const generate = resolveModelPreset(config, 'generateReplies', null);
  assert.equal(generate.id, 'neon-medium');
  assert.equal(generate.model, 'gemini-4-neon');
  assert.deepEqual(generate.generationConfig?.thinkingConfig, { thinkingLevel: 'medium' });
  assert.equal(Object.hasOwn(generate.generationConfig ?? {}, 'temperature'), false);
  const options = getModelCatalog(config).generateReplies.presets;
  assert.deepEqual(options.slice(0, 2), [
    { id: 'neon-medium', label: 'Neon 4 Medium' },
    { id: 'neon-high', label: 'Neon 4 High' }
  ]);
  assert.equal(options.some(({ id }) => id.startsWith('argon-')), false);
});

const preset = {
  id: 'preview',
  label: 'Preview',
  model: 'gemini-new-preview',
  generationConfig: { thinkingConfig: { thinkingBudget: 2048 }, maxOutputTokens: 8000 }
};
const taskConfig = { defaultPreset: preset.id, presets: [preset] };

test('Neon presets and legacy Argon selections use Neon at the requested thinking level', async () => {
  for (const level of ['medium', 'high']) {
    const neonId = `neon-${level}`;
    const argonId = `argon-${level}`;
    for (const [field, id] of [['modelPreset', neonId], ['modelPreset', argonId], ['engine', argonId]]) {
      const formData = new FormData();
      formData.set(field, id);
      const selected = await getRequestedModelPreset('generateReplies', formData);
      assert.equal(selected.id, neonId);
      assert.equal(selected.model, 'gemini-4-neon');
      assert.deepEqual(selected.generationConfig, {
        mediaResolution: 'MEDIA_RESOLUTION_HIGH',
        thinkingConfig: { thinkingLevel: level }
      });
    }
  }
});

test('an older config using the Argon endpoint resolves to Neon for both tasks', () => {
  const legacyPreset = {
    id: 'argon-high',
    label: 'Legacy reply preset',
    model: 'gemini-4-argon',
    generationConfig: { thinkingConfig: { thinkingLevel: 'high' } }
  };
  const legacyConfig = { defaultPreset: legacyPreset.id, presets: [legacyPreset] };
  const config = parseModelConfig({ detectPdf: legacyConfig, generateReplies: legacyConfig });
  for (const task of ['detectPdf', 'generateReplies'] as const) {
    assert.deepEqual(resolveModelPreset(config, task, null), { ...legacyPreset, model: 'gemini-4-neon' });
  }
});

test('the previous config with both Argon and Neon presets shows only Neon and defaults to Neon Medium', () => {
  const reply = (id: string, model: string, thinkingLevel: string) => ({
    id,
    label: id,
    model,
    generationConfig: { mediaResolution: 'MEDIA_RESOLUTION_HIGH', thinkingConfig: { thinkingLevel } }
  });
  const config = parseModelConfig({
    detectPdf: taskConfig,
    generateReplies: {
      defaultPreset: 'argon-medium',
      presets: [
        reply('argon-medium', 'gemini-4-argon', 'medium'),
        reply('argon-high', 'gemini-4-argon', 'high'),
        reply('neon-medium', 'gemini-4-neon', 'medium'),
        reply('neon-high', 'gemini-4-neon', 'high')
      ]
    }
  });
  assert.deepEqual(getModelCatalog(config).generateReplies, {
    defaultPreset: 'neon-medium',
    presets: [{ id: 'neon-medium', label: 'neon-medium' }, { id: 'neon-high', label: 'neon-high' }]
  });
  for (const level of ['medium', 'high']) {
    const selected = resolveModelPreset(config, 'generateReplies', `argon-${level}`);
    assert.equal(selected.id, `neon-${level}`);
    assert.equal(selected.model, 'gemini-4-neon');
    assert.deepEqual(selected.generationConfig?.thinkingConfig, { thinkingLevel: level });
  }
});

test('a partly migrated config with a legacy Argon default loads with the Neon default', () => {
  const neon = { id: 'neon-medium', label: 'Neon 4 Medium', model: 'gemini-4-neon' };
  const config = parseModelConfig({
    detectPdf: taskConfig,
    generateReplies: { defaultPreset: 'argon-medium', presets: [neon] }
  });
  assert.equal(resolveModelPreset(config, 'generateReplies', null).id, 'neon-medium');
  assert.throws(
    () => parseModelConfig({ detectPdf: { ...taskConfig, defaultPreset: 'argon-medium' }, generateReplies: taskConfig }),
    /detectPdf\.defaultPreset/
  );
});

test('a legacy reply preset keeps its custom generation settings alongside Neon', () => {
  const thinkingConfig = { thinkingLevel: 'high' };
  const legacyHigh = {
    id: 'argon-high',
    label: 'Custom High',
    model: 'gemini-4-argon',
    generationConfig: { thinkingConfig, maxOutputTokens: 8000 }
  };
  const neonHigh = {
    id: 'neon-high',
    label: 'Neon 4 High',
    model: 'gemini-4-neon',
    generationConfig: { thinkingConfig }
  };
  const config = parseModelConfig({
    detectPdf: taskConfig,
    generateReplies: { defaultPreset: legacyHigh.id, presets: [legacyHigh, neonHigh] }
  });

  assert.deepEqual(getModelCatalog(config).generateReplies, {
    defaultPreset: legacyHigh.id,
    presets: [{ id: legacyHigh.id, label: legacyHigh.label }, { id: neonHigh.id, label: neonHigh.label }]
  });
  assert.deepEqual(resolveModelPreset(config, 'generateReplies', null), { ...legacyHigh, model: neonHigh.model });
  assert.deepEqual(resolveModelPreset(config, 'generateReplies', neonHigh.id), neonHigh);
});

test('a new preset keeps its provider settings and exposes only its ID and label to the UI', () => {
  const config = parseModelConfig({ detectPdf: taskConfig, generateReplies: taskConfig });
  assert.deepEqual(resolveModelPreset(config, 'detectPdf', 'preview'), preset);
  assert.deepEqual(getModelCatalog(config).detectPdf, {
    defaultPreset: 'preview',
    presets: [{ id: 'preview', label: 'Preview' }]
  });
});

test('a selection must be a preset ID configured for the requested task', async () => {
  const config = await loadModelConfig();
  for (const selection of ['argon-high', 'neon-high', 'gemini-4-neon', '', new File(['neon-high'], 'preset.txt')]) {
    assert.throws(
      () => resolveModelPreset(config, 'detectPdf', selection),
      InvalidModelPresetError
    );
  }
});

test('config errors identify the task and invalid field', () => {
  const invalidTasks = [
    [{ ...taskConfig, presets: [] }, /detectPdf\.presets must contain at least one preset/],
    [{ ...taskConfig, defaultPreset: 'missing' }, /detectPdf\.defaultPreset must match/],
    [{ ...taskConfig, presets: [preset, preset] }, /detectPdf contains duplicate preset ID/],
    [{ ...taskConfig, presets: [{ ...preset, generationConfig: [] }] }, /detectPdf\.presets\[0\]\.generationConfig/]
  ] as const;

  for (const [detectPdf, message] of invalidTasks) {
    assert.throws(() => parseModelConfig({ detectPdf, generateReplies: taskConfig }), message);
  }
});

test('legacy .env.local model variables are reported by name and other settings are ignored', () => {
  assert.deepEqual(
    findLegacyModelEnvVars({
      GEMINI_API_KEY: 'secret',
      GEMINI_REQUEST_TIMEOUT_MS: '1200000',
      DEBUG_GEMINI_REQUESTS: 'false',
      GEMINI_PS_GENERATE_REPLIES_MODEL: 'gemini-2.5-flash',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_ARGON_MODEL: 'gemini-4-argon',
      GEMINI_DETECT_PDF_MODEL: '  ',
      GEMINI_DUA_URDU_DETECT_PDF_MODEL: undefined
    }),
    ['GEMINI_ARGON_MODEL', 'GEMINI_MODEL', 'GEMINI_PS_GENERATE_REPLIES_MODEL']
  );
});

test('an unavailable selection explains that the work was kept instead of asking for a reload', async () => {
  const config = await loadModelConfig();
  assert.throws(
    () => resolveModelPreset(config, 'generateReplies', 'removed-preset'),
    (error: unknown) => error instanceof InvalidModelPresetError &&
      /letters and the uploaded PDF were kept/.test(error.message) &&
      !/reload/i.test(error.message)
  );
});
