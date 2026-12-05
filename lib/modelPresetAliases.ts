import type { ModelOption, ModelTask } from '../types/modelPresets';

const legacyReplyPresets = new Map([
  ['argon-medium', 'neon-medium'],
  ['argon-high', 'neon-high']
]);

export function getLegacyReplyPresetReplacement(id: string): string | undefined {
  return legacyReplyPresets.get(id);
}

export function findModelPreset<Preset extends ModelOption>(
  presets: readonly Preset[],
  task: ModelTask,
  id: string | undefined
): Preset | undefined {
  const preset = presets.find((option) => option.id === id);
  if (preset || task !== 'generateReplies' || id === undefined) return preset;

  const replacement = getLegacyReplyPresetReplacement(id);
  return presets.find((option) => option.id === replacement);
}
