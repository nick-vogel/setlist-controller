import type { OrderSummary } from './build-set.ts';

// What a plan build reads and writes of each song's arrangement order, as lines to print: the build's summary and
// --plan --list both print these, so what the listing shows before a build is what the build says after it.

// The lines under a song: its arrangement order, then the planned loops, skips and jumps the set holds, each when it has
// any. None for a song with no order given, as in a build by song names.
export function orderLines({ order, loops = [], skips = [], jumps = [] }: OrderSummary): string[] {
  if (order === undefined) return [];
  return [
    `   Order: ${order.length === 0 ? 'none in Planning Center, so the song plays in file order' : order.join(', ')}`,
    ...(loops.length === 0 ? [] : [`   Loops: ${loops.join(', ')}`]),
    ...(skips.length === 0 ? [] : [`   Skips: ${skips.join(', ')}`]),
    ...(jumps.length === 0 ? [] : [`   Jumps: ${jumps.join(', ')}`]),
  ];
}

// The warnings for what each song's arrangement order and notes say that the build cannot follow, in song order, each
// song by its plan number (numbers) and its plan title, as the summary numbers it. A warning never stops the build.
export function orderWarnings(planSongs: { title: string }[], songs: OrderSummary[], numbers: number[]): string[] {
  return songs.flatMap(({ orderWarnings: warnings = [] }, index) => {
    const song = `song ${numbers[index] ?? index + 1}, "${planSongs[index]?.title ?? ''}"`;
    return warnings.map((warning) => {
      if (warning.kind === 'unmatched') {
        return `Warning: ${song}, has "${warning.entry}" in its Planning Center order, and no section of its song is named so, so it plays in file order with no planned loop, skip or jump.`;
      }
      if (warning.kind === 'path') {
        return `Warning: ${song}, has "${warning.entry}" in its Planning Center order where its locators cannot follow it, so it plays in file order with no skip or jump.`;
      }
      if (warning.kind === 'noCountOff') {
        return `Warning: ${song}, has no Count Off, so playback starts on its first section, which its Planning Center order leaves out. It plays in file order with no skip or jump.`;
      }
      return `Warning: ${song}, has the note "loop ${warning.name}", and no section it plays is named so, so nothing loops open.`;
    });
  });
}
