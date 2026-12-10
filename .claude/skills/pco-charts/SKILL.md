---
name: pco-charts
description: Put the week's chord charts into Planning Center from the MultiTracks chart PDFs in ~/Music/Charts, and fix an arrangement's section order. Use when Nick says the charts are in the Charts folder or asks to get the charts into PCO, when a plan listing warns of a chart with no chords or no heading for a locator, or when a build's summary shows a `Skips:` line.
---

# The week's charts into Planning Center

The chart view on the band's phones shows each song's chart from its arrangement in Planning Center, under the locator each heading names (`docs/install.md`, section 12). Nick drops the week's MultiTracks chart PDFs in `~/Music/Charts`, and this skill types each one as Lyrics & Chords text and writes it to the song's arrangement. Its one tool is `pco-charts.ts` in this folder, run from the repo root:

```
node .claude/skills/pco-charts/pco-charts.ts <YYYY-MM-DD> show
node .claude/skills/pco-charts/pco-charts.ts <YYYY-MM-DD> chart "<plan song title>" <chart file> <key>
node .claude/skills/pco-charts/pco-charts.ts <YYYY-MM-DD> order "<plan song title>" <section> <section> ...
```

`show` writes nothing. `chart` and `order` first save what every arrangement of the plan holds, in a new file in `~/Library/Application Support/setlist-controller/chart-backups/`, then write, then read the arrangement back and print `kept` or `NOT kept`. An arrangement is the song's, so a write changes it for every plan that uses it: the backup is how a write is undone, by writing the saved text or order back. The token is the build's, `~/.config/setlist-controller/pco.env`, which the install writes from the SOPS file (`docs/install.md`, sections 4 and 8).

Nick asking for the charts is the yes to the chart writes. An order write changes what the set plays, so it waits for his yes (step 6).

## Steps

1. **Find the songs and their PDFs.** Run, with the Sunday's date, `pnpm build-set --plan --list`, `pnpm build-set --plan --skeleton` and the `show` command. A PDF's name is `<title>-<artist>-<album>.<key>.7.pdf`, and the key before `.7.pdf` is the key its chords are written in. Done when each plan song has one PDF. Ask Nick when a song has none, or has PDFs in more than one key.
2. **Read each PDF as pages, with the Read tool.** The PDFs draw the sharp sign as a picture, so `pdftotext` reads F#m as `Fm` and D/F# as `D/F`: the page image is the source for every chord, and `pdftotext -raw` helps only with the order of the words.
3. **Type each chart into a file in the scratchpad, in the PDF's key.**
   - Each section in the PDF's order, a repeat written out again in full: the chart view shows the nth section of a name under the nth locator of that name (`src/shared/occurrence.ts`).
   - Each heading on a line of its own, spelt as the skeleton prints it, such as `PRE CHORUS` where the PDF has `PRE-CHORUS`.
   - Each chord in square brackets right before the syllable it sits over: `The [D]first [D/F#]Noel`. A line of chords alone is the chords in brackets, a space between each: `[D] [F#m] [G] [A]`.
   - The words only from the PDF: its performance notes ("Soft groove", "All in") and its roadmap row stay out.
   - A heading the skeleton prints that the PDF has no section for, often `ENDING`: ask Nick for its chord, such as "the 4", the fourth of the PDF's key.

   Done when the file holds every heading the skeleton prints for the song, and every chord in it, sharps and flats included, matches the page image.
4. **Write each chart.** `node .claude/skills/pco-charts/pco-charts.ts <date> chart "<title>" <file> <key>`, the title as `show` prints it and the key as the PDF's name gives it. Done when each song prints `kept` and `has chords true`.
5. **Check the listing.** Run `pnpm build-set --plan --list` again. Done when it prints no warning of a chart with no chords and none of a missing heading. A missing heading is a heading whose spelling differs from its locator's: fix it in the file and write the chart again.
6. **Check each order.** Set each arrangement's order from `show` beside its PDF's sections. A build plays an arrangement's order and skips each section of the song that the order leaves out, so an order that drops a section the PDF plays, such as both Pre Choruses, shows as `Skips:` in the build's summary. Tell Nick which sections the build would skip and ask whether to write the PDF's order. On his yes, run `order` with the PDF's sections in Title Case as the locators spell them (`Intro "Verse 1" "Pre Chorus" Chorus ... Ending`). Done when each order plays every section the PDF plays, or Nick keeps the order it has. An arrangement with no order plays the song in file order and needs none.

Then build the set by the build-set skill. A set built before an order write is built again with its yes to replacing, and its new weekly show file is the one to open in ETCnomad.
