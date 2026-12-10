---
name: pco-charts
description: Put the week's chord charts into Planning Center from the MultiTracks chart PDFs in ~/Music/Charts, and fix an arrangement's section order. Use when Nick says the charts are in the Charts folder or asks to get the charts into PCO, when a plan listing warns of a chart with no chords or no heading for a locator, or when a build's summary shows a `Skips:` line.
---

# The week's charts into Planning Center

The chart view on the band's phones shows each song's chart from the set manifest, which a `--plan` build copies from the song's arrangement in Planning Center, under the locator each heading names (`docs/install.md`, section 12). Nick drops the week's MultiTracks chart PDFs in `~/Music/Charts`, and this skill types each one as Lyrics & Chords text and writes it to the song's arrangement. Its one tool is `pco-charts.ts` in this folder, run from the repo root with `node`; its usage line lists the commands, `show`, `chart`, `order` and `restore`. `show`, `chart` and `order` take the build's `--date`, `--service-type` and `--plan-id`, given as on the build's `--plan --list`, so each finds the same plan.

`show` writes nothing. Every other command first saves every arrangement of the plan, exactly as Planning Center holds it, in a new file in `~/Library/Application Support/setlist-controller/chart-backups/`, then writes, then prints `kept`, or `NOT kept` with exit 1 when Planning Center's answer differs from what it sent. An arrangement is the song's, so a write changes it for every plan that uses it: `restore <backup file> "<title>"` writes one song's saved chart, key and order back to the arrangement the backup names, and takes the plan options the backup saved.

Nick asking for the charts is the yes to the chart writes. An order write changes what the set plays, so it waits for his yes (step 6).

## Steps

1. **Find the songs and their PDFs.** Run `pnpm build-set --plan --list` and `pnpm build-set --plan --skeleton`, with the plan options and any `--skip` the build takes, and `show` with the plan options alone. A PDF's name is `<title>-<artist>-<album>.<key>.7.pdf`, and the key before `.7.pdf` is the key its chords are written in. Done when each plan song the build plays has one PDF. Ask Nick when a song has none, or has PDFs in more than one key.
2. **Read each PDF as pages, with the Read tool.** The PDFs draw the sharp sign as a picture, so `pdftotext` reads F#m as `Fm` and D/F# as `D/F`: the page image is the source for every chord, and `pdftotext -raw` helps only with the order of the words.
3. **Type each chart into a file in the scratchpad, in the PDF's key.**
   - Each section in the PDF's order, a repeat written out again in full: the chart view shows the nth section of a name under the nth locator of that name, and a locator past the last section of its name under that last section (`src/shared/occurrence.ts`).
   - Each heading on a line of its own, spelt as the skeleton prints it, such as `PRE CHORUS` where the PDF has `PRE-CHORUS`.
   - Each chord in square brackets right before the syllable it sits over: `The [D]first [D/F#]Noel`. A line of chords alone is the chords in brackets, a space between each: `[D] [F#m] [G] [A]`.
   - The words only from the PDF: its performance notes ("Soft groove", "All in") and its roadmap row stay out.
   - A heading the skeleton prints that the PDF has no section for, often `ENDING`: ask Nick for its chord, such as "the 4", the fourth of the PDF's key.

   Done when the file holds every heading the skeleton prints for the song, and every chord in it, sharps and flats included, matches the page image.
4. **Write each chart.** `chart "<title>" <file> <key>`, the title as `show` prints it and the key as the PDF's name gives it. Done when each song prints `kept`.
5. **Check the listing.** Run the step 1 listing again. A missing heading is a heading spelt otherwise than its locator: fix it in the file and write the chart again. A locator the skeleton's `Note:` line names, such as Post Chorus, is no section word, so no chart can give it a heading: its warning stays, and the chart view shows it with its name and bar count, unless Nick renames the locator in Live. Done when every chart warning left is one of those.
6. **Check each order.** The PDF and the song file are both MultiTracks', so the PDF's sections are the song's locators in play order. Set each order from `show` beside the PDF's sections. When an order differs from the PDF's sections, a section left out, one the PDF does not have, or a section played a different number of times, tell Nick how and ask whether to write the PDF's order. On his yes, run `order` with the PDF's sections, each named as its locator is: its skeleton heading in Title Case, or its name on the skeleton's `Note:` line (`Intro "Verse 1" "Pre Chorus" Chorus ... Ending`). An arrangement with no order plays the song in file order and needs none. Done when Nick has an answer for each order that differs from its PDF.
7. **Build the set by the build-set skill.** The phones show a chart only once a `--plan` build has copied it into the set manifest, so a set built before a chart or order write is built again, with its yes to replacing, and its new weekly show file is the one to open in ETCnomad. The build's summary is the check on each order: a `Skips:` line names a section the order leaves out, and a warning that a song "plays in file order" names an order entry its locators cannot follow. Done when the summary has neither, beyond what Nick chose.
