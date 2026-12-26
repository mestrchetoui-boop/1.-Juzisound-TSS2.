export const NOTE_NAMES_LATIN = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const;

export const NOTE_NAMES_ARABIC = [
  'دو', 'دو#', 'ري', 'مي♭', 'مي', 'فا', 'فا#', 'صول', 'صول#', 'لا', 'سي♭', 'سي',
] as const;

export function midiToNoteName(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const pc = clamped % 12;
  const octave = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES_LATIN[pc]}${octave}`;
}

export function midiToFrequencyHz(midi: number, extraCents = 0): number {
  return 440 * Math.pow(2, (midi - 69 + extraCents / 100) / 12);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
