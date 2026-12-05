import type { Chart, ChartSection } from './chart.ts';
import { COUNT_OFF } from './count-in.ts';
import { nameKey, namesMatch } from './match-name.ts';
import { matchSection } from './occurrence.ts';

// A song's sections held against its chart, the one rule the server's Charts check and the set builder's listing both
// judge a chart by, so a heading the listing warns is missing is the very one the Charts row lists under Cannot match.

// The locators no chart heading is for: the count before the song, the set builder's pads after it,
// and its End, which the set parser never makes a section but which the spec names.
const NO_HEADING = [COUNT_OFF, 'Pad', 'Pad Out', 'End'];

export type ChartMatch = {
  // The name of each section no heading of the chart matches, once by the name rule, as the first such section spells
  // it, in the sections' order. The names NO_HEADING lists are never in it.
  unmatched: string[];
  // The chart's sections some section matches, by the occurrence matcher (occurrence.ts).
  reached: Set<ChartSection>;
};

export function matchChart(sections: readonly { name: string }[], chart: Chart): ChartMatch {
  const reached = new Set<ChartSection>();
  const unmatched: string[] = [];
  const seen = new Set<string>();
  sections.forEach((section, index) => {
    if (NO_HEADING.some((name) => namesMatch(name, section.name))) return;
    const heading = matchSection(sections, index, chart.sections);
    if (heading !== undefined) reached.add(heading);
    else if (!seen.has(nameKey(section.name))) {
      seen.add(nameKey(section.name));
      unmatched.push(section.name);
    }
  });
  return { unmatched, reached };
}
