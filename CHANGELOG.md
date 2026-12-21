# Changelog

All notable changes to SPARK-tracker, newest first. Dates are when the version was built.
"Page" = the files in this repository; "back end" = `Kode.gs` in Apps Script.

## v47 – 21 December 2026 (page only)

### Changed
- **Automatikk** is also in the **Mer** menu.
- **"Ta opp i programmet"** on the Søkere board is orange (main button). It is still only on cards in the step before the last (Rektoratets vedtak).
- **One table under the Søkere board: "Alle søknader <år>"** replaces "Avsluttet <år>" and "Søknadsrunden <år>". It lists every applicant of the chosen year: Prosjekt, Fakultet, Prosjektleder, Steg (where they are now, or where they stopped) and Utfall (Underveis / Tatt opp, with start date / Avslått / Trukket), with a count line on top. Ongoing first, then taken in, then declined and withdrawn. A row opens the applicant, or the project once it exists. Merknader is no longer a column; it is in the applicant form.
- **✉ (Åpne i e-post):** an empty line in a template is sent as a line holding a no-break space, so Outlook classic shows one normal blank line instead of a paragraph gap plus a line.

### Added
- **"Tips for Outlook"** button at the bottom of the E-post page: Ctrl+A then Ctrl+Shift+N gives the text the normal style (Enter works as usual), Shift+Enter gives a new line without a gap, and the space Outlook adds at the end of each line is not seen by the recipient.

## v46 – 14 December 2026 (page + back end)

### Added
- **Automatikk** page (a quiet button on Søkere, next to the year): the applicant **steps** can be renamed, moved, added and deleted (applicants in a renamed step follow it; in a deleted step they go to the step before), and **rules** for tasks that are made by themselves: when an applicant is moved to a step, taken in, declined, or when the project starts. Each rule: on/off, task title, one task for everyone or one per applicant, e-mail template, to the project leader (or leader + contact people), deadline (none / days / working days). Also an overview of the activities' workflows (task lists, deadlines, checklists, shared lists per type) and links to Årsplan and Arbeidsflyt.
- **Tasks from rules:** "Send avslag" (when declined) and "Send beskjed om opptak" (when taken in): one task with a tick and a **✉** per applicant that opens the e-mail with the template filled in. New applicants are added while it is open.
- **E-mail templates "Avslag" and "Opptak"** (type Søkere) to fill in under E-post.

### Changed
- **Søkere board is fast:** "→ next step", Avslå and Ta opp move the card at once; the changes are saved together about a second after the last click. The message has **Angre**. If a save fails, the page fetches the sheet again.
- **Avslå is one click** (Avslått). Trukket is set under Åpne → Status.
- **"Ta opp i programmet"** is only on cards in the step before the last (Rektoratets vedtak). It asks for the start date and moves the card to the last step, **"Tatt opp"** (was "Takket ja"), which shows "starter <dato>" and "Endre startdato". The project is made **on the start date** by the daily run (a start date today or earlier: at once), so it is not among the projects before. The applicant form has a Startdato field.
- The new-year review no longer lists applicants who said yes (they become projects by themselves).
- Fixed: editing the v45 task "Send honorar til administrasjonen" in the task form removed its link to the Honorar column.

### Back end (Kode.gs)
- New column `Søkere.startdato`, new tab `Automatikk`, new setting `sokersteg` (run `setup` once). `migrateV46_`: Takket ja → Tatt opp (start date 1 January after the application year), the templates and the two rules. Daily run: `admitStarted_`. `api_admit` also runs the "Prosjektet starter" rules and does nothing for an applicant that is already a project.

## v45 – 7 December 2026 (page + back end)

### Added
- **Honorar column in Panelet** (not for Foredragsholdere), shown from the day of the event for everyone who said Ja: *ikke svart* / **Vil ha** / **Vil ikke**. Click the cell to set it. The line above the table says how many have not answered.
- **Two tasks in the event's task list:** "Spør om honorar" (the day after the event) and "Send honorar til administrasjonen" (no date). The second shows **"Venter på svar fra N"** until everyone with Ja has answered, then **"Klar: N vil ha honorar"**. It closes itself (Ikke aktuelt) if nobody wants honorar.
- **Deadlines for Panelet:** "For hvem" has a new choice **Panelet**, with *Panelistene / Foredragsholderne / Begge / Velg personer* (Velg personer: tick who for each year under Rediger → Bare i <år>). By default only people who said Ja count; **Avansert** gives *Alle kontaktet / Ikke svart / Sa nei / Alle på listen*.
- **Koble til honorar** on a Panelet deadline: a person counts as done when they have an honorar answer. Clicking a name on the deadline asks Vil ha / Vil ikke, and it is the same answer as the Honorar column.
- **Deadlines for Mentorene** now list one tick per mentor on the active projects. Panelet and Mentorene deadlines also get reminders, purring, the e-mail list and follow-up tasks.

### Changed
- **Panelet after the event:** from the day after the event the main view shows only people who said Ja. People who were contacted but never answered are under **Vis alle**, with Nei and Ikke kontaktet. Nothing is deleted. The "Dager siden kontakt" column is left out then (it was only for Venter).
- **Etterarbeid:** the Panelet step turns green only when it is marked **and** everyone with Ja has an honorar answer **and** "Send honorar til administrasjonen" is done (when someone wants honorar).

### Back end (Kode.gs)
- Task list lines can have `kobling: honorar` (the task gets `kobling` "<year id>|honorar").
- `migrateV45_` (run `setup` once): activities with a panel get the two honorar lines at the top of their task list, and their years that are not finished get the two tasks now.
- Follow-up tasks and the year document handle Panelet and Mentorene deadlines (names instead of IDs, honorar answers).

## v44 – 3 December 2026 (page + back end)

### Added
- **Etterarbeid** (the review after an activity year), opened from the year page, or from its card on Oversikt. It goes through the year step by step: **Oppgaver som gjenstår** (the open tasks, tick them or add new ones with + Ny oppgave), then every panel on the year page as it is, then **Generelt**. Each step has a **"Til neste år"** box and **Merk som gjennomgått**. The step buttons at the top turn green. The task step turns green by itself when all the year's tasks are done.
- A note is saved as an Erfaring pinned to its panel when the step is marked, and shows on that panel on next year's page. Sjekklister has **"Bruk sjekklistene fra <år> som mal"**; Panelet has **Vurder panelet**. **Åpne igjen** turns a step back.
- When every step is green, the year becomes **ferdig**.
- **Year buttons** at the top of an activity page: one per year (all versions), year in bold and the date small; ✓ = held, the next year has an orange border.

### Changed
- **Oversikt:** a year that has happened stays as an **Etterarbeid** card ("N steg igjen · N oppgaver ikke ferdig") until every Etterarbeid step is green. Years marked by hand before (gjennomført/ferdig without Etterarbeid) stay done.
- The year page's **Merk som gjennomført** is replaced by **Etterarbeid** (shown once the date has passed). Status can also be set to **ferdig** in Rediger.
- The **År** table on the activity page is gone (the info is on each year's page).

### Back end (Kode.gs)
- New column `Runder.etterarbeid` (run `setup` once). The daily run marks a planned year **gjennomført** the morning after its date (a process: after its end date) with `etterarbeid` '{}'. No more "Notater til neste gang" task when a year is held.

## v43 – 25 November 2026 (page only)

### Fixed
- **Deadline ticks:** ticking several projects in a row while an earlier batch was still saving could make a tick disappear for a moment and come back (done → not done → done), and a click in that moment could lose a tick. The page now keeps your newest ticks until every waiting save is done, and puts them back after each save step.

## v42 – 25 November 2026 (page only)

### Added
- **Deltakere – Kopier e-poster:** copies the participants' e-mails as one line separated by "; " (from Personer, or a project's contacts). People without an e-mail are left out; the message says how many, and a box under the list names them (click a name to add the e-mail, then copy again).

## v41 – 25 November 2026 (page + back end)

### Added
- **Sjekklister** on an activity year: a new half-width panel (Venstre, under Avklaringer; it can be moved or turned off in the panel settings like the others). Each list folds out in the panel: tick points off, add a point, **Skriv ut listen** (one A4 page with a box per point) and **Rediger** (name, deadline, points, delete).
- Each checklist is also a task, "Sjekkliste: <navn>", with the list's deadline. The task row shows a progress bar (e.g. 2/5) and a **Gå til sjekklisten** button, which is also at the top of the task form. It opens the year, unfolds the list and highlights it. In the list, "Oppgave: …" opens the task.
- Ticking the last point marks the task done; ticking the task's circle ticks every point.
- **Templates:** "Bruk listen hvert år" (on by default) saves the list on the activity, with the deadline as days from the date. New years get the lists as tasks automatically (back end). A year that already exists shows "Fra malen … Lag fra malen".

### Changed
- Agenda printout heading: "SPARK samfunnsinnovasjon · UiO".

### Back end (Kode.gs)
- New column `Serier.sjekklister` (run `setup` once). `makeRunTasks_` also makes the checklist tasks (`makeChecklistTasks_`), but not from "Oppdater fra listen".

## v40 – 24 November 2026 (page only)

### Added
- **Skriv ut – Tilpass til én side** (on by default): if the agenda doesn't fit on one A4 page, the text is made smaller in steps until it does. The preview says how much smaller. Untick it to print at full size over more pages.

### Fixed
- **Plass til notater** now shows a "Notater" heading with four lines to write on (before it was two faint lines that were hard to see).

### Changed
- The **Skriv ut** button under the agenda has an outline like the other buttons.

## v39 – 24 November 2026 (page only)

### Fixed
- **Skriv ut (agenda):** the printed page no longer has a fixed width of 210 mm. The page margins (19 mm) do the spacing and the text size is fixed at 15 pt, so the text can't run past the right edge when the browser or printer adds its own margins. The "digitalt" tag is a small box of its own with a little space before it, and lines in the pitch list have a bit more space, so the tag doesn't run into the name.

## v38 – 24 November 2026 (page only)

### Changed
- **Skriv ut (agenda):** the printout now looks like example B: Source Serif 4 for the title and the agenda, Hanken Grotesk for times and names, the same sizes and spacing, and the whole width of the A4 page (the preview is a small A4 sheet). A break with no text says "Pause". The two fonts are loaded from Google Fonts in index.html.

## v37 – 24 November 2026 (page only)

### Added
- **Skriv ut** under the agenda on a year page: the agenda as a programme on one A4 page (start times, pitches grouped under "Pitcher", food deliveries as small lines). Switches for Ansvarlig, Hvem som pitcher, Digitalt, Matlevering, Sted and Plass til notater, with a preview; the switches are remembered in this browser.
- **Food delivery in the agenda:** each catering row's time (now labelled **Levering** fra–til in the food form) shows in the year's agenda as a small grey line at the right time, e.g. "11:15–12:00 Levering: Lunsj".
- **+ Erfaring** button in the Generell info panel on a year page.

### Changed
- **Budget:** the totals (Planlagt totalt, Brukt, Igjen, Venter på refusjon) are under the budget table instead of at the top.

### Fixed
- **Amounts:** "1250 kr", "kr 1 250", "1 250,-", "1.250,50" and "1,250.50" are read correctly. An amount SPARK still can't read is marked and the form isn't saved, instead of the amount quietly becoming 0.

## v36 – 24 November 2026 (page only)

### Changed
- **Frister – ticks:** a tick on a deadline shows at once. Ticks on the same year are saved together about a second after the last click, so you can tick several projects in a row without waiting. (Before, each tick waited for the sheet, and a second click before the first was saved could overwrite it.)
- **Frister – finished:** when every project on a deadline has delivered, the deadline folds to one line with "✓ Alle levert". **Vis prosjektene** opens it (to untick someone), **Skjul** folds it again.
- **Påmeldingsfrist:** a deadline for projects can be marked "Påmeldingsfrist" in its form. A tick on it signs the project up (Påmeldt) for that year, and taking the tick away removes a Påmeldt again (Deltatt etc. are left alone). Turning it on signs up the projects already ticked, on years that aren't archived.
- **Pitch days:** the Prosjekter box lists that year's applicants on the **Pitch** step (name, faculty, pitch time), with no attendance buttons; empty: "Prosjektene vises her når de er satt til Pitch på Søkere." "Velg prosjekter til pitchene" lists only applicants on the Pitch step (anyone already picked stays).
- **Agenda:** when a row has no Ansvarlig, the Hva text also uses that column, and the cells have a little less padding, so long names fit on one line.
- **Panelet er klart:** a button on Panelet. It ticks a task you choose the first time (a task with "panel" in the name is suggested; "Ingen" makes a done task "Panelet er klart"); the link is kept in the task's `kobling` as `<year id>|panel`. While that task is done, Panelet shows only Ja and Venter (**Vis alle (n)** shows the rest) and hides "Send til de neste". **Åpne panelet igjen** sets the task back to Ikke startet.

## v35 – 24 November 2026 (page only)

### Changed
- **Søkere:** the steps are now Søknad mottatt → Prioritert av fakultetet → Pitch → Rektoratets vedtak → Takket ja. "Fase 1" is renamed **Søknad mottatt**, "Prioritert av fakultet" is renamed **Prioritert av fakultetet**, and **Fase 2 is removed**. Applicants saved with an old name are shown under the new one (Fase 2 → Prioritert av fakultetet); the sheet gets the new name the next time the applicant is saved.
- **Pitches (Velg prosjekter til pitchene):** the list shows this year's active **applicants** (Søkere with the same søknadsår as the year), sorted by name, instead of the current projects. A project already picked on a pitch stays under "Valgt fra før". Picking an applicant doesn't sign anyone up as a participant (picking a project still does).
- An applicant on the agenda opens the applicant form when clicked; ✉ E-post goes to the applicant's e-mail (no copy list).

## v34 – 24 November 2026 (page only)

### Fixed
- **Avklaring form:** Svar and Feltnavn are saved again. Since v22 a line break was missing, so the code that saved them sat inside a comment: the answer was dropped, and the avklaring stayed open as a task. Answers typed in that form since then need to be typed in again.

## v33 – 23 November 2026 (page only)

### Personer
- The button is called **Slå sammen personer**.
- The list is sorted by **first name** (the full name A–Å).
- **No doubles after a merge:** when a merge (or a rename) gives the same name twice in a year's Deltakere, Panelet or Foredragsholdere, the entries become one. Guests: "hvor" and allergies are combined. Panel / speakers: empty fields are filled from the other, the earliest E-post sendt and the latest Sist kontakt / Purres are kept, notes and kompetanse are combined, reserves follow; if the two have different Svar, SPARK asks which is right.
- **Doubles already there:** the year page shows "X står to ganger …" with a **Slå sammen doble** button on Deltakere and on Panelet.

### Mat og servering
- A food plan can have **both catering and butikk**; the Butikk / Catering switch is gone.
- **Catering:** one leverandør and one bestillingslenke for the plan, and a list of orders (**+ Catering**): fra–til (til fills in one hour after fra), hva, kr per person and antall bestilt (empty = the planned number). Shown as "45 kr × 16 = 720 kr".
- **Butikk:** total cost, shown as "1 200 kr ÷ 16 = 75 kr per person"; the shopping list is as before.
- **Totalt for maten** and per person, in the form and on the year page.
- **Måltider** is replaced by the catering rows: text already in Måltider is moved into Notat the first time the plan is saved (the old text stays in the data).
- Older plans: the old single cost is read as the butikk total (or "Catering totalt (fra før)" for a catering plan). Saving still writes `mate` (catering / butikk / begge) and `kostnad` (the total) for the back end's summary Doc.
- Task suggestions follow what the plan has (catering tasks, butikk tasks or both). "Lagre som standard" also copies the catering orders.

## v32 – 23 November 2026 (page only)

### Personer
- **Slå sammen:** press "Slå sammen", tick two or more people who are the same, and press "Slå sammen (n)". Choose who to keep. The kept person gets the others' information where their own is empty (e-post, telefon, organisasjon, rolle, kjenner via); notes are put together; tags, kompetanse, temaer, allergier and Vurdering are combined; Sist kontakt is the latest. The others' names are changed to the kept name everywhere they are used, and the other entries are deleted from Personer. The form shows what will happen before you save.
- **Warning** at the top of Personer when two or more people have the same e-mail address.

## v31 – 23 November 2026 (page and back end)

Linn's comments from 20 and 23 November.

### Panelet
- **Venter** is ordered by Dager siden kontakt: the person you have waited on longest first (last contact = Sist kontakt, or E-post sendt when that is empty). The other groups keep E-post sendt, then name.

- When someone who had **Ja** is changed to something else (or deleted), SPARK asks whether to take them off Deltakere too. Before, they stayed on the list.
- **Deltakere** has a **Kopier listen** button: copies the list with one person per line, "- Navn" (always the full name).

### Vurdering (new)
- Each person can have a **Vurdering** per role: Panelmedlem, Foredragsholder and Mentor. Each note has **Kontakt igjen?** (Ja / Kanskje / Nei) and a note, and belongs to one year of an activity (or one project, for mentors). Stored on the person (new column Kontakter `vurdering`).
- **Panel and speaker form:** a "Vurdering som panelmedlem / foredragsholder" section for this year, with **Tidligere**: every earlier year the person was on the list, how it went (På panelet / Holdt innlegg, Kontaktet, sa nei, Kontaktet, svarte ikke, Ikke kontaktet) and the note if there is one. How it went is read from that year's list.
- **Person form:** "Vurdering som mentor", one line per project where the person is or was a mentor.
- **Person pop-up and person page:** Vurdering at the top of Generelt, each role kept apart (only roles the person has had).
- **Review:** after "Merk som gjennomført", a form lists everyone on the year's panel and speaker list so you can fill in Vurdering for all at once. The year page gets a "Vurder panelet" button for finished years.

### New day
- An open SPARK page fetches the data again and redraws when a new day has started, and once after 07:15 (after the daily run). It checks every minute and when you come back to the tab, and waits while a form is open.

## v30 – 18 November 2026 (page only)

The menu (the five "Simplifications", as in the 18 November demo), every date box as dd.mm.åååå, and Linn's panel comments from 18 November. No back-end change.

### Menu
- **Prosjekter has tabs** Alle / Søknad / 1. år / 2. år / Avslutning (the phase pages); the Faser menu is gone.
- **Kalender** = Måned og år and Frister as two tabs.
- **Search box in the menu bar** (magnifying glass; Enter opens the results). Søk is gone from Mer.
- **Arbeidsflyt** opens from a button on Årsplan instead of the menu.
- **E-post** is one page: the templates (with all their tools) and then **Lag mottakerliste** (was the Mottakere tab); a button at the top jumps down to it. Each template card has **"Ligger på:"** with a link to its activity, or Generell.
- Old addresses (#fase/…, #maned, #frister) still open the right tab.

### Date boxes
- Every date box in the app is a text box with fixed dots, **__.__.____**: digits fill the blanks. Stored as before (åååå-mm-dd).
- Clicking an empty box fills in **today's date, selected**: type over it, or delete it to leave the box blank. (Tabbing through a form doesn't fill anything in.)
- Clicking a box selects the whole date. **Double-click the day, month or year** to change only that part.
- A date that doesn't exist (31.02) is marked, and the form isn't saved until it's fixed.

### Panelet
- Within each Svar group the list is ordered by **E-post sendt (oldest first)**, then by name.
- Changing Svar from blank to **Venter** fills in today as E-post sendt (when it's empty).
- **Reserves per person:** in the panel form, "Reserve for" sets who someone is a reserve for and as which number. The list shows "Reserve 1 for Eva" under the name, and so does the person's pop-up. When someone says Nei, **"Send til de neste" includes their next reserve** (the lowest number who hasn't said Nei).

## v29 – 18 November 2026 (page and back end)

Linn's comments from 17 November. Needs the new `Kode.gs` and a new deployment (no `setup()`), plus these page files.

### Panelet
- **Dates are typed as dd.mm.åååå** in the cells and in the panel form (the browser's date box showed mm/dd/yyyy). "5.11", "05.11.2026" and "5/11/26" all work; a date that doesn't exist is marked and not saved. Stored as before.
- **The page stays where you are** after changing a cell (it jumped to the top because the panels are laid out after the scroll was restored).
- **Purres is no longer filled in by itself** (cell edits, "Send til de neste", "Purr dem som venter" and the ✉ on group tasks).
- **Dager siden kontakt** only shows for Venter.
- **Safety:** "Slett" in the panel form asks first. A panel save now sends only the people you changed, added or deleted, and the back end puts them into the list as it is in the sheet, so a save can never remove someone it didn't touch (`api_panelSave`). People who say Ja are still put on Deltakere.

### Agenda
- "+ Pitch" names the rows **Pitch 1, Pitch 2 …**
- On the year page the project (or "velg prosjekt"), Digitalt and ✉ E-post sit on the **same line** as the pitch text.

### E-post
- New field **{organisasjon}**: the organisation of the person the e-mail goes to (from Personer). Filled in on e-mails to a project leader, the pitch e-mails, and "Send til de neste" / "Purr" when it goes to one person. The invitation form has an Organisasjon box (filled in from the person you pick).

## v28 – 17 November 2026 (page and back end)

Linn's comments from 16 November (points 1–29, except the menu, which comes later). Needs the new `Kode.gs`, `setup()` once and a new deployment, plus these page files.

### Faster
- The back end reads each tab only once per call, writes Historikk lines in one go, reads only the newest 1,000 Historikk lines when the app opens, and keeps the phase history (Fasehistorikk) up to date bit by bit instead of reading all of Historikk each time.
- A save sends back every row it changed, so the page no longer reloads everything after ticking a task, saving a deadline, a group tick, an expense and similar.
- (The save lock that stops two saves from colliding was already there.)

### E-post
- **Dokumenter** and **E-postmaler** are two panels (they were one). "Egen veiledning" is in Dokumenter.
- **Variants of a template:** the main text is number 1; "+ Ny variant" copies the one shown, each variant can have a comment (for example the year it was used), and ← 1 2 3 → step between them in the template form. In E-postmaler, ← → choose which variant "Åpne i e-post" uses; the invitation and "Send til de neste" lists show each variant.
- **"Vises på" tick boxes** in the template form (Generell = every activity, or the activities you tick) replace the two link fields, and the activity form has the same ticks ("E-postmaler på aktiviteten").
- The e-mail text is tidied before it goes to the e-mail program (no spaces at line ends, no double empty lines).

### Activity year page
- Gjesteliste is **Deltakere** (+ Deltaker); "Hvem var med?" is **Prosjekter**, ticked by default on Pitch.
- The **"Til denne aktiviteten"** panel is gone. Its buttons moved: general templates → E-postmaler; budget → Utgifter; "Rediger oppgaver og delmål" → the top of the page; "Inviter foredragsholder" → Foredragsholdere; "Inviter mentor" → each project in Prosjekter (Mentormøte); "Egen veiledning" → Dokumenter.
- **Panels fill the gaps:** in a two-column block each panel goes into the shorter column, in list order (Venstre/Høyre decides when they are even). Hel bredde still spans the page; a phone has one column.

### Agenda and pitch times
- The **Tidspunkter** panel is gone; pitch times are part of the **agenda**. A row can be Bolk, Pause or **Pitch** ("+ Pitch", 30 minutes by default; change it in Innstillinger). On a year page each Pitch row shows its project, Digitalt and ✉ E-post; "Velg prosjekter til pitchene" picks them, "Kopier tidsplanen" copies the list. `{pitchtid}` and `{tidsplan}` use the agenda times.
- Times entered before v28 are matched to the agenda row that starts at the same time; any that don't match are listed ("Tider som ikke passer agendaen") until you remove them.
- When the agenda has variants by number, saving pitches picks the variant for the year, so signing up one more project doesn't move the times.
- **Bug fix:** the agenda form now counts the times from the year's Klokkeslett when opened from a year (it used 09:00), and a new agenda no longer saves 09:00.

### Panelet
- "Panel (kandidatliste)" is **Panelet** (+ Panelmedlem). Name over organisation, left aligned; no empty last column; cards on a phone.
- **Sorting:** Ja, then Venter, then not e-mailed (Førstevalg first, then the other Valg options in order), then Nei; A–Å within each.
- **Dager siden kontakt** ("12 d", the date on hover), yellow after 7 days (setting). Sist kontakt uses the e-mail date when empty; e-mailed without an answer counts as **Venter**.
- **Click a cell** (Valg, E-post sendt, Svar, Dager siden kontakt) to change just that value. Click the row for the form ("Se personsiden" at the top); right-click (PC) or a long press (phone) opens the person.
- **Valg** is a list you edit in Innstillinger → Panelet. **Kompetanse** is tags from a list in Innstillinger (add, rename, delete), saved on the person in Personer. The form has small grey links to both lists. **Organisasjon** is in the form and the list.

### People and the whole app
- **SPARK's own drop-down** under fields with suggestions (names, Ansvarlig, milepæl names …) replaces the browser's bubbles. A name already in Personer says "✓ I Personer"; a new one says "Ny person". A new Ansvarlig in the agenda is added to Personer.
- **Samle personer** shows each place a name is used as a link to that page.
- **Times are typed as text in 24-hour time** (tt:mm; "815" and "8.15" become 08:15) instead of the browser's clock box.
- **Drag the left edge of a form** to make it wider (PC). The width isn't remembered.

### Frister
- A weekday rule can be "samme uke", "uka før/etter" or **N uker før/etter** (number box).
- **Oppfølging:** a deadline can make a task the morning after it has passed when someone hasn't delivered (title and days in the deadline form). The task lists who is missing, updates as more deliver, and closes itself (Ikke aktuelt) when everyone has.

### Added (by `setup()`, once, setting `v28_migrert`)
- New columns at the end: Maler `serier`, `varianter`; Kontakter `kompetanse`. New settings `pitch_min`, `panel_dager`, `panel_valg`, `kompetanse`.
- Maler `serier` is filled from the old links (activity → that activity; type → the activities of that type now; a general template without links → Generell). `serie_id` / `serie_type` keep their values but aren't used.
- The panel's Kompetanse text is split on commas into the Kompetanse list and onto the people in Personer; the Valg values in use go into the Valg list.
- Pitch activities (and the Pitch standard) with their own panel choice get Prosjekter ticked.

## v27 – 16 November 2026 (page and back end)

Pitch times, things that tick each other, own deadlines for delayed projects, one search and a readable export. Needs the new `Kode.gs`, `setup()` once and a new deployment, plus these page files.

### Added
- **Tidspunkter (pitch only)** on an activity year: time from–to, project, note and **Digitalt** per row. "Hent tider fra agendaen" fills in the times. Giving a project a time signs it up (Påmeldt), with Angre. Digitalt shows as a tag in the list and on the agenda row. Each row has an **E-post** button; templates can use `{pitchtid}` (one project's time) and `{tidsplan}` (the whole list); "Kopier tidsplanen". The time shows on the project page, in the Prosjekter table and in the export.
- **Milepæler reached from a deadline delivery or from attendance** ("Nås når" in the milepæl form). The year that counts is the activity year in the milepæl's phase for the project; delayed projects use the phase they were really in (Fasehistorikk).
- **Group tasks linked to a deadline** ("Kobles til frist" in the task form). Ticks follow both ways; existing ticks are copied both ways when you link, and the notice says what was copied.
- Every link is shown where it is set up and on the other side ("Krysser også av …"). When a tick also ticks something else, a notice says so, with **Angre**, for 7 seconds. If the project is only on one side, the notice says it wasn't ticked there. Automatic ticks go away when the source is unticked; ticks you set by hand are never undone.
- **Utsett prosjektet** lists the open tasks and the unreached milepæler, each with its own new date (filled with +N months, editable, untick to leave it). Milepæler with **Flyttes ved forsinkelse** (new in the milepæl form) are ticked by default. Moved milepæl deadlines apply to that project only and show as "Frist flyttet til …"; change them later with **Endre frist** on the project page.
- **Søknad <år>** in the project facts opens the applicant form.
- **"Last ned alt" makes a readable set of Word files:** Les meg først, Status, Årsplan, E-postmaler, Personer, Kunnskapsbank, one file per activity year (all years) and one per project. Everything is included.

### Changed
- **Kull** on admission is the start year (was the application year). Existing projects are not changed.
- **One search over everything:** Søk and the Kunnskapsbank box search the same places, now also Erfaringer and Dokumenter. Kunnskapsbank shows its notes first and hits from elsewhere under "Treff andre steder i SPARK".
- The handover Doc is gone; its content is in the zip set.

### Removed
- The **Veiledninger** settings panel, the guide links on phase and activity pages, and the guide Docs. `setup()` no longer makes them; the weekly backup and the zip no longer copy them. The settings `guider` / `guide_mappe` stay in the sheet. "Egen veiledning" on an activity stays.

### Added (by `setup()`, once)
- New columns: Prosjekter `milepael_frister`, Oppgaver `kobling`, Runder `tidspunkter`, Milepaeler `flyttes`.
- **Flyttes ved forsinkelse** is turned on for Kontrakt signert, Sluttrapportskjema sendt, Sluttrapport mottatt and Sluttintervju holdt (only where empty; runs once, setting `v27_flyttes`).

## v26 – 15 November 2026 (page and back end)

One place for people on a project: the project's **Personer** list. Needs the new `Kode.gs`, `setup()` once and a new deployment, plus these page files.

### Changed
- **Mentor is a role in the project's Personer list.** A project can have several mentors. The project page shows the active ones under Mentor; the mentor invitation uses the first active one.
- **"Ikke aktiv lenger" (+ optional date)** on every person in a project's list. Inactive people stay on the project, greyed under **Tidligere** ("Tidligere mentor · til …"), get no e-mails or copies, are not offered on guest lists, and show as "Tidligere mentor" on the person page.
- The **Mentor** field in the project form is gone (the column `mentor_id` keeps its value but is no longer used).
- The **"Andre prosjekter personen hører til"** ticks in the person form are gone (the column `Kontakter.prosjekter` keeps its value but is no longer used). Add a person to a project from the project's Personer.

### Added (by `setup()`, once)
- Each project's mentor is put into its Personer list with the role Mentor. If the person was already in the list, their role becomes Mentor.
- Each tick on a person is put into that project's Personer list with the role Annet, unless someone with the same name is already there.
- Runs only once (setting `v26_personer`), so someone you later remove is not put back. Nothing is deleted.

## v25.1 – 15 November 2026 (page only)

### Fixed
- **Forms lost in v24 are back:** Rediger prosjekt / Nytt prosjekt, Endre fase, Ny søker / Rediger søker, Ta opp i programmet, and the project-person form (filling in e-mail etc. from the register). v24 removed them by mistake together with the old "Gjelder" field, so those buttons did nothing. The code is the same as in v23. `Kode.gs` is unchanged.

## v25 – 15 November 2026 (page and back end)

Årsplan as a list per phase, milepæl phases as tick boxes, and changes for one year only. Needs the new `Kode.gs`, `setup()` once and a new deployment, plus these page files.

### Changed
- **Årsplan is a list per phase** (Søknad, 1. år, 2. år, Avslutning, Felles), written like an activity's task list. Under "For hvert prosjekt" each Prosjekt milepæl of the phase is a heading with its steps under it ("+ Steg under", "Rediger milepæl"). Under "Generelle oppgaver" the steps sit under their heading (`spor`), which you can rename in place. Each row has the task, month, deadline type (per-project steps), "Etter", ↑ ↓ ✕ and "Mer" (the full step form). Changes are kept until you press **Lagre** (or **Angre endringer**). "+ Generell oppgave" starts a new heading first, so a step never lands under "Uten kategori".
- The old Årsplan table, its two filters and the "Nytt steg" button are gone. "Flyttes ved forsinkelse" and "Aktiv" are in "Mer"; an inactive step is greyed with "ikke aktiv". No data is removed.
- **Milepæl phases are tick boxes** for Type Prosjekt: Søknad (each applicant), 1. år, 2. år, Avslutning, in any combination. Type Program has no phase. A milepæl with several phases is ticked once per project per year.
- The status **"Ikke aktuelt" is shown as "Ikke aktuelt i år"**. The saved value is still "Ikke aktuelt".
- The 🎯 icon is removed everywhere.
- `setup()` ends with just "Setup ferdig."

### Added
- **Milepæler for one year:** "Bare i <år>" in the milepæl form (only that year), and "Hopp over i <år>" / "Ta med i <år> igjen" when you open a milepæl in the year view. A skipped milepæl shows greyed as "Hoppet over i <år>" and isn't counted or late that year.
- **Deleting a general task** (one made from a general Årsplan step) deletes it for that year only: it isn't made again that year (`Progress.hopp_aar`). You're then asked whether to also remove the step from Årsplan.
- Columns `Progress.hopp_aar`, `Milepaeler.bare_aar` and `Milepaeler.hopp_aar`, added at the end by `setup()`.

## v24 – 14 November 2026 (page and back end)

One Milepæler list: the Årsplan sjekkpunkter and the project milepæler are now the same thing. Needs the new `Kode.gs`, `setup()` once and a new deployment, plus these page files. Delmål stay in each activity's task list.

### Changed
- **Sjekkpunkter = Prosjekt milepæler.** A project's sjekkpunkter (cards, the project page, the Prosjekter table, the phase pages) are now the Prosjekt milepæler of its phase, in month order. A task whose Milepæl isn't in the list still shows as its own sjekkpunkt, as before.
- **Late only after the date or month.** A milepæl has a month and an optional day. Without a day it is late after the end of the month; with a day, after that date. An overdue task no longer makes it late before then (the overdue task is still named in the details).
- **Prosjekter, "Sjekkpunkter og milepæler":** one column per milepæl (no separate goal columns), with the date or month and "x/y nådd" under each heading. Every milepæl cell is a click to tick it or undo. Workshops and Mentormøter columns only where the phase has no milepæl for them.
- **Project page:** one **Milepæler** panel instead of "Status for prosjektet" + "Milepæler": this year first, then what isn't reached from earlier years, the other years folded. Click a milepæl's text to open its task.
- **"Gjelder" on tasks and Årsplan steps is now "Milepæl"**, a drop-down of the Prosjekt milepæler by phase. "Ny milepæl …" makes a new Prosjekt milepæl when you save (for a project task or a per-project step). Other values (older names, the categories on general steps) are kept under "Annet (ikke en milepæl)". The Årsplan column and Arbeidsflyt say Milepæl too.
- **The milepæl form:** "Gjelder" is now **Type** (Prosjekt / Program); new **Dag (valgfritt)**; new **Nås når**: the tasks (as before), enough workshops or mentor meetings (Prosjekt), all projects have reached a Prosjekt milepæl, or a delmål in an activity (Program).
- Project cards say "x av y milepæler".

### Added (by `setup()`, only what is missing)
- A Prosjekt milepæl for every Årsplan Gjelder on a per-project step that didn't have one, including **Oppstartsintervju holdt** (1. år, January).
- **Workshops gjennomført** and **Mentormøter holdt** (2. år, December), reached from attendance.
- **Alle fremdriftsrapporter er inne** is reached when every 1st-year project has "Fremdriftsrapport mottatt".
- **Panelet til pitchen er klart** is reached by Pitchdag's delmål "Panelister klare".
- `Milepaeler` columns `dag`, `kilde`, `kilde_ref`. No data is removed; tasks and steps keep their values.

## v23 – 14 November 2026 (page only)

One Prosjekter page instead of Prosjekter + Rutenett + Status, and a new start on Statistikk. Only page files change; `Kode.gs` stays as in v22.

### Changed
- **Prosjekter:** the project cards come first, in one row per phase ("1. år", "2. år" …), without the phase tag on each card. The search, filters and the Kort / Rader switch are gone (Kort only). "Arkiverte (n)" at the top opens the archived projects, grouped by kull (`#prosjekter/arkiv`).
- **Sjekkpunkter og milepæler** (on Prosjekter, replaces "Alle prosjekter" / Rutenett): per phase, the Årsplan checkpoints and the project goals (Milepæler) as columns, with "x/y ferdig" under each heading. Click a goal to tick it or undo it.
- **Aktiviteter og frister** (on Prosjekter, new): for one year, each activity's attendance ("Med"), its deadlines for the projects and the group tasks as columns, with "x/y" under each heading. Every cell is a click (tick or undo); an empty grey cell means it doesn't apply to the project.
- **Statistikk:** "Søkere og prosjekter per fakultet" under the key numbers (Søkere, % søkere, Prosjekter, % prosjekter; sorted by projects, then applicants), then "Søkere per år" and "Søkere per fakultet per år" (faculties grouped, one colour per year) side by side. "Søkere per fakultet" for one year and "Hvor langt søkerne kom" are gone.
- **Every chart:** hold the mouse over a bar to see its number. The "Trykk på en søyle …" text is gone; tapping on the phone still shows the number under the chart.

### Removed
- **Status** (Mer → Status). Its parts moved: the project overview to Prosjekter, Søknadsrunden to the bottom of **Søkere**, Data og filer (open the sheet, Excel, CSV) to the bottom of **Innstillinger**. The old År for år table is replaced by the faculty table and charts on Statistikk. Old `#status` links open Prosjekter. No data is removed.

### Fixed
- **Tatt opp per år** (Statistikk: the key number, "Tatt opp per år" and "Opptaksrate"): kull is the year a project starts, the year after it applied, so admissions are now counted against kull + 1. Before, a round still in progress showed last year's projects as admitted.

## v22 – 13 November 2026 (page and back end)

One person register. Needs the new `Kode.gs`, `setup()` once (four new columns in Kontakter) and a new deployment, plus these page files.

### Added
- **Personer** (Mer → Personer): everyone in one register, with search and filters (tag, role, year, "venter på noe fra", "har noe å spørre om"). Each row opens the **person page**, with Generelt, Spør and Venter på side by side.
- **Roles with year come by themselves:** "Er med som" shows where the person is used: Prosjektleder, Prosjektmedarbeider, Mentor, Søker, Panel, Foredragsholder, Gjest and Agenda, with the year (for example "Panel 2026"). They can be filtered by role and year. Your own tags are for everything else.
- **The person form:** Fornavn and Etternavn as separate fields (double first names work), "Bruk bare fornavn", "Dette er meg", organisation, role, e-mail, phone, allergies, topics, known via, tags and notes.
- **One change, everywhere:** a new name, e-mail or allergy in the register is copied to every place the person is used (project leader, project people, applicants, panel, speakers, guests, tasks and agendas). The toast says how many places changed.
- **Every name goes into the register:** a project leader, an applicant's leader, a project person, a guest, a panel candidate or a name in Venter på / Spør / Personer is added to the register when you save. Name fields suggest people from the register and fill in their e-mail and allergies.
- **Names are links** in more places: project leader (project page and list), project people, applicants, guest list, panel and agenda Ansvarlig.
- **Rediger tagger** on Personer: rename, merge (give two tags the same name) or delete tags; the change applies to everyone. It asks before taking a tag away from people.
- **Samle personer** on Personer: lists the names already in the app that aren't in the register, with where they come from. Tick who to add, or say a name is the same person as another (then that name is used everywhere). It also asks for your own name once, so "Meg" shows as Linn.

### Changed
- The Kontakter tab moved out of Kunnskapsbank to Personer.
- The person popup has "Åpne personsiden" and uses the register (organisation, allergies, topics, roles with year).

### Back end
- New columns `Kontakter.fornavn`, `etternavn`, `bare_fornavn`, `meg`. The page keeps names in step; the script only stores them.

## v21 – 13 November 2026 (page and back end)

Feedback on the activity page demo, made general for the whole app. Needs the new `Kode.gs`, `setup()` once (three new columns in Oppgaver) and a new deployment, plus these page files.

### Added
- **Done animation:** ticking a task turns the circle green with a check, then the row folds away slowly on Oversikt, Oppgaver and the activity year. Answering an avklaring does the same with its `?` box.
- **Tasks for several people:** a task can be for "Flere personer" (pick the names), "Panelkandidater" or "Foredragsholdere" (follows the year's list). The task shows "x av y", a progress bar and a button per person, like the deadlines under Frister. **Trenger** sets how many are needed (empty = all); the task is done (with the animation) when enough are ticked. Project groups (Alle aktive, 1. år, 2. år, Søkerne) get the same buttons.
- **Panel tasks count from the list:** choose whether the task counts "Har fått e-post" or "Har sagt ja". A click on a name notes the e-mail date (or Ja) in the panel list. ✉ next to a candidate who hasn't had the e-mail opens an e-mail to them and notes it as sent. Taking a tick off asks first.
- **Foredragsholdere:** a new panel on the year page that works like the panel list (Tema instead of Kompetanse). Not ticked by default; tick it in Rediger aktivitet → Paneler på årssiden (for example for workshops).
- **People as tags:** "Venter på (hvem)", "Fra hvem" and "Spør" pick people from Kontakter, project leaders and the people on projects. You can still type a new name (shown with a dashed border). Several names are allowed in Venter på.
- **Person popup with tabs:** a name opens Generelt (e-mail, phone, role and tags, where the person is connected: project leader, project person, panel, speaker, guest), Spør (open avklaringer and tasks that name them) and Venter på (everything you wait for from them across all activities and projects, also unanswered panel and speaker e-mails). A name in "Venter på svar fra" opens the Venter på tab; a name after "spør:" opens Spør. "Legg til i Kontakter" / "Rediger kontakt".
- **Bruk bare fornavn:** a tick in the popup (Generelt). Then the person is shown with the first name everywhere names are shown as links, in Venter på and on the task buttons. On by default for project leaders.
- **Guest list:** everyone who says Ja on the panel or speaker list is put on the year's guest list (never taken off automatically).
- **Kontakter:** a new panel candidate or speaker is added to Kontakter with the tag panel / foredragsholder; the name field suggests people already there and fills in the e-mail.

### Changed
- **Half done:** the ◐ button is gone. Shift-click the circle (or hold it on a phone) to mark a task Pågående; do it again to go back.
- **Hvem var med?** uses buttons (Påmeldt, Deltatt, Ikke møtt, Alternativ) instead of a drop-down.
- **Avklaringer:** answered ones are folded under "Vis N som er avklart"; only open ones show.
- **Empty panels** shrink to the heading and one line.
- Fixed: the name after "spør:" broke onto its own line.

### Back end
- New columns `Oppgaver.personer`, `Oppgaver.trenger`, `Oppgaver.teller`; new setting `fornavn` (JSON `{name: ja/nei}`).

## v20 – 13 November 2026 (page and back end)

Choose which panels an activity year shows. Needs the new `Kode.gs`, `setup()` once (one new column in Serier and Typemaler) and a new deployment, plus these page files.

### Added
- **Paneler på årssiden** in the activity form (Rediger aktivitet): tick the panels you want on every year of the activity, move them with ↑ ↓, and choose **Hel bredde**, **Venstre** or **Høyre** for each. Panels marked Venstre / Høyre that come one after another sit side by side in two columns; Hel bredde takes a whole row.
- Ticked by default: Avklaringer, Notater for dette året, Til denne aktiviteten, Utgifter and Generell info. Not ticked by default: Panel, Frister, Agenda, Dokumenter og e-post, Gjesteliste, Mat og servering, Hvem var med?
- **Standard per type**: "Lagre som standard for typen" saves the ticks as the standard for all activities of that type (for example Workshop). An activity follows its type until you change its own ticks; "Bruk standarden for typen" goes back to it.
- "Kan gjøres nå", "Venter på noen" and the delmål flow are always shown at the top.

### Changed
- A panel that is not ticked but already holds something for that year (for example deadlines, a guest list, attendance or notes) is still shown, with the line "Ikke valgt for denne aktiviteten. Vises fordi det står noe her." (the line only shows once you have saved a choice for the activity or its type). Nothing you have entered is hidden.
- The "Har panel eller jury" tick is replaced by "Panel (kandidatliste)" in the new list. Activities that had it ticked keep their panel.
- Process activities no longer hide Gjesteliste, Mat and Hvem var med? by rule; they follow the ticks like everything else.

### Back end
- New columns `Serier.paneler` and `Typemaler.paneler` (JSON list of `{k, on, w}` in order). Empty = follow the type's standard, then the built-in default.

## v19 – 12 November 2026 (page and back end)

One bundled update with everything agreed in the 11–12 November design round (demo `spark-app-demo.html`).
Needs the new `Kode.gs`, `setup()` once (new columns) and a new deployment, plus these page files.

### Added
- **Avklaringer**: questions to settle for an activity year (for example honorar, sted, krav til pitchen).
  - In the activity's task list they are a third kind of row (`? Spørsmål | spør: Navn | felt: honorar`), next to delmål and tasks. In the editor: "+ Avklaring", with who to ask (empty = you), a field name for e-mails, or "Fylles fra året".
  - Each year gets them as tasks shown as "Avklar: …" with a **?** box. You tick one by writing the answer; clearing the answer opens it again.
  - "Dato og tid" and "Sted" (`auto: dato` / `auto: sted`) are answered by themselves when you set the date or the place on the year.
  - The answer form shows **earlier answers** (last year first) with a **"Bruk dette"** button.
  - Tasks can **need** answers (`trenger: honorar`, "Trenger svar på" in the task form) and stay locked until they are answered.
  - The year page has an **Avklaringer** table (question, who to ask, this year's answer, last year's).
  - Answers can be used in e-mail templates as **{feltnavn}**; a template that still misses a value shows "mangler …".
- **Delmål can wait for other delmål** (`# Panelister klare | -42 | etter: Dato, tid og sted klart`, "Etter delmål" in the editor). Their tasks stay locked until those delmål are reached; avklaringer can always be answered.
- **Person popup**: click a name (for example "spør: Taran", "Snakk med Taran", "Se alt til Taran") to see everything to ask or follow up with that person, grouped by activity year, with "Kopier listen". The name link has no underline.
- **"Snakk med X (N ting)"** appears by itself when someone has open avklaringer (on the year page, on Oversikt and under Generelt → Samtaler on Oppgaver).
- **Panel list** on the year page for activities marked "Har panel eller jury": name, e-mail, competence, choice (Førstevalg / Reserve), e-mail sent, reply, last contact, reminder date, with "Send til de neste" and "Purr dem som venter" (one e-mail with the addresses as Bcc, dates noted).
- **The year's task page** ("Se oppgavene →", `#rundeoppg/<id>`), with a **Liste / Flytskjema** switch:
  - Liste: one panel per delmål ("etter: …" links jump to that delmål), then "Uten delmål". While a task form is open, what the task waits for has a pale yellow background and what it unlocks a pale blue one. The form sits beside the list (no dark cover); ✕, Esc or a click outside closes it.
  - Flytskjema: a box per delmål, task cards in columns, arrows for "låses opp av". Drag from the dot on a card onto another card (the other card then waits for it), or drag a whole card onto another (it then waits for that one). No loops, no links into an avklaring, no link that already exists through other tasks; a new link removes direct links it makes unnecessary. Right-click a card: Ny oppgave før / etter denne, Åpne skjemaet, Slett (tasks that waited for it take over its waits). Right-click an arrow: Slett pilen. Tasks you can do now have a green edge, done ones a pale green fill, locked ones are paler. Cards glide to their new place after a change.
- **Oppdater fra listen**: after changing an activity's task list, the year shows what would change (new tasks, moved to another delmål, new waits, new deadline rules, removed lines) with tick boxes. Done, started and waiting tasks are never changed.
- **Provisional date**: a year with no date shows last year's date + 1 year ("Foreløpig dato"), and deadlines counted from it with ~ in front. Nothing is saved until you set the real date.

### Changed
- **Oversikt** (the chosen "Oversikt 1"): cards for activities in the next two months, the sentence "Denne uka: N ting å gjøre og M som venter på svar", **Denne uka** (Fra før, Resten av uka, Neste uke folded), **Venter på** per person, and **Kommende to måneder** as a plain list per month (activities, deadlines, delmål, milestones with which projects are done or missing). The KPI tiles, Haster, project cards, the big project table, late milestones and "Lenge siden sist" are no longer on Oversikt.
- **Oppgaver** (the chosen "Oppgaver 2"): grouped by where tasks belong (Aktiviteter by date, Prosjekter, Generelt with Samtaler, Idéer), with filter chips, "N venter på svar →", Vis ferdige / Vis låste and a short search field. Groups fold with a round arrow button; an activity group is open when it happens within two months or has something late. Locked tasks sit at the bottom of their group as "+ N som venter på noe annet" (or greyed in place with Vis låste). Tasks waiting for a reply stay in their group with a pale circle and "Venter på svar fra X" in grey. The Pågående panel is gone.
- **Activity year page**: "Kan gjøres nå" and "Venter på noen" at the top, then **Arbeidsflyt: delmål** (boxes with status, count and deadline; it grows to fit, no scrolling; a click opens the task page at that delmål), Avklaringer, Panel next to Frister and Agenda, then the rest as before. The old delmål board and the Delmål/Arbeidsflyt switch on the year page are replaced by the task page.
- **Task rows**: locked tasks show a dashed circle and grey "etter: …" / "trenger: …" text instead of a padlock; a passed deadline reads "fristen var …" on the new pages.
- **Task form**: for tasks in an activity year, "Låses opp av" is now "Venter på oppgaver" (with a search field) and "Trenger svar på". Every form has a ✕ at the top.
- **Activity form**: new tick box "Har panel eller jury".

### Back end
- New columns (added by `setup()`): `Oppgaver.spoer`, `svar`, `felt`, `auto_svar`; `Serier.panel`; `Runder.panel`.
- `makeRunTasks_` reads `?` lines (type `avklaring`) and `trenger:`, and can make only chosen titles (`api_runTasks` with `kun`).
- `syncAutoAnswers_` answers "Dato og tid" / "Sted" when a year is saved.

## v18 – 11 November 2026 (page only)

### Fixed
- **Arbeidsflyt opened the wrong flow** for an activity year with no tasks yet: "Åpne i Arbeidsflyt" then fell back to the first flow in the list (e.g. "Mal: Workshop (Felles)", the Årsplan template), and "+ Ny oppgave i flyten" added to that template. Every current activity year is now in the list, with or without tasks, and a chip next to the list says what kind of flow it is (Mal i årsplanen, Prosjekt, Generelle oppgaver, Aktivitet).

## v17 – 11 November 2026 (page only)

### Changed
- **Frister**: the event itself is shown as a thick line among the deadlines (name and date; a process gets a line for the start and the end), on the year page, the activity page and the Frister page, so you can see what comes before and after.
- **Arbeidsflyt**:
  - "+ Ny oppgave i flyten", "+ Neste", "+ Gren" and "Ny oppgave etter alle valgte" open the **full task form** (all the normal options), with "Låses opp av" already filled in. The task is an ordinary task.
  - **No deadline by default** (it used to be 7 days after it unlocks); add one if you need it.
  - **✕** on every card deletes the task; tasks that waited for it wait for what it waited for instead.
  - Each separate chain of tasks gets **its own row**, and tasks that are not linked to anything are collected under "Enkeltoppgaver", instead of "Steg 1, Steg 2 …" columns across everything. The same on the Arbeidsflyt switch on the activity and year pages.

### Fixed
- A double click (or Enter and a click) on Lagre could save twice and make duplicate tasks. Every form now saves once.

## v16 – 11 November 2026

### Added
- **Kommende** on Oversikt: activities this month and next (events by date, processes that are running or about to start) with days left, signed up, tasks done and the next deadline, plus reminders for deadlines. **Alle frister** opens the new **Frister** page (Mer → Frister): every deadline, one month at a time.
- **Deadlines:**
  - One deadline at a time: **+ Ny frist** and **Rediger** on each deadline, with click buttons instead of drop-downs and a live preview ("I 2026: man. 9. mars").
  - From a year page, Rediger asks **Bare i <år>** (default: this year's date and who it applies to) or **Alle år** (the rule).
  - Rules in days, **weeks**, **workdays** (skips weekends) or a weekday ("mandagen før", or "mandagen i uka før"); optional time of day.
  - **For hvem** with groups (all active, 1st year, 2nd year, signed up); single projects can be left out per year.
  - **Levert** ticks per project on the year page, and reminders for those who have not delivered: **Purring** (on, default the day after) and **Påminnelse** before the deadline (off until turned on). They show on Oversikt and the year page with **Kopier e-postliste** (leaders and contact persons) and **Ferdig**. Nothing is sent automatically.
  - The weekday is shown with every deadline date, and **⚠** marks deadlines and tasks that land on a Saturday or Sunday.
- **Mat og servering** on events: **Trenger mat / Ingen mat**, then **Butikk** (shopping list with quantities) or **Catering** (supplier, order link). Suggested tasks (Lag handleliste, Handle mat, Forbered maten / Bestill catering 7 days before …) you can add or skip. A **standard** per activity, **Lagre som standard** from a year, **Registrer rester** after the event, and quantity suggestions from earlier years per person and hour.
- **Gjesteliste** on events: pick people from the signed-up projects and contacts, or type a name. **Allergies** on project people, the project leader and Kontakter are copied in, and a warning shows when someone has allergies and there is food.
- **Tasks:**
  - **Gjelder**: Generell, Ett prosjekt or **En gruppe** (all active, 1st year, 2nd year, applicants) with projects you can leave out and a "ferdig" tick per project; the task is done when all are ticked. **Del opp per prosjekt** makes one task each.
  - **Åpner**: pick the tasks this one unlocks (as well as "Låses opp av").
  - **Venter på svar**: who you wait for and "minn meg på etter N dager". The task leaves the to-do lists for a "Venter på svar" panel and comes back in Haster with ⏰ after N days. **Fikk svar** asks: back on the list, or done.
  - **+ Relatert oppgave**: a new task with the same project/group, activity and delmål; you choose the deadline.
- **Arbeidsflyt** view (columns of what can be done at the same time) as a switch on the activity page (the yearly list) and the year page (that year's tasks).

### Changed
- **Activity page** is one long page: Generell info, Frister, **Oppgaver og delmål** (Liste / Arbeidsflyt, "Rediger oppgaver og delmål" in a wide editor), Agenda, Mat og servering, År. The Rediger form only has name, type, category, info and links.
- **Type** is now *Arrangement (én dag)* or *Prosess (en periode)* as two buttons; what used to be Type (Workshop, Mentormøte …) is **Kategori**.
- **Agenda**: start and end time for the event, then a table of sections (time, what, **Ansvarlig** picked from people or typed). Only breaks are marked. Variants for a different number of participants are under "Flere varianter etter antall deltakere".
- The task form is reordered: Tittel, Gjelder, Frist, Status, Låses opp av / Åpner; the rest under **Mer**.

### Back end
- New columns: `Runder.frist_status`, `Runder.mat`, `Runder.gjester`, `Serier.mat`, `Agendaer.start_tid`, `Agendaer.slutt_tid`, `Oppgaver.gruppe`, `utenom`, `avkrysset`, `relatert_til`, `Kontakter.allergier`, `Prosjekter.leder_allergier`. Run `setup` once.
- `deadlineDate_` understands weeks, workdays and "the week before" (`deadlineRule_`); v15 rules still work.

## v15 – 11 November 2026

### Added
- **Frister (named deadlines)** on each activity, e.g. Påmeldingsfrist or Innleveringsfrist. Each has a name, **for whom** (Prosjektene, Søkerne, Mentorene, Meg, Andre), an optional note, and a rule:
  - a fixed date every year (e.g. 15.3), or
  - a number of days before or after the date (for a process: the start or end date) or another deadline, or
  - the first chosen weekday before or after it (e.g. "mandagen før Pitch").
  When the date or a deadline moves, every deadline counted from it moves too.
- **Frister panel** on the activity page (the rules and this year's dates, "Rediger fristene") and on the year page (all deadlines sorted by date, for whom, the rule, days left or "✓ passert").
- **Change a deadline for one year:** "Endre" on the year page. The deadlines and tasks counted from it move with it; "Tilbake til standard" undoes it. Shown as "endret i år" (and "flyttet" on the ones that moved with it).
- **Tasks and delmål can count from a deadline:** a "fra …" choice next to the days in the task list editor (as text: `Send påminnelse | -3 | fra: Påmeldingsfrist`). Renaming a deadline updates the task list.

### Back end
- New columns: `Serier.frister` (JSON rules), `Runder.frister` (this year's changed dates), `Oppgaver.mal_fra` (the deadline a task counts from). Run `setup` once.
- `deadlines_()` / `deadlineDate_()` work out the dates; `makeRunTasks_` and `refreshRunTasks_` count from them. Saving an activity moves the open tasks of its current years.

## v14 – 10 November 2026

### Added
- **Alternatives (◆, purple chip).** When a project does something else instead of an activity, it counts as taken part, but is shown differently:
  - **Alternativ til** in the activity form (Rediger): tick the activities this one replaces, e.g. "Eget mentormøte" as an alternative to Mentormøte 2. Projects marked Deltatt there count as having taken part in Mentormøte 2.
  - **Alternativ** in "Hvem var med?" on an activity year: choose the activity year that was done instead from a list, or write it yourself (or both). "endre" changes it, "Fjern alternativet" removes it.
  - Shown as "◆ Vært med (alternativ: …)" in "Har de aktive prosjektene vært med?", and as "◆ 1 alternativ" under the Workshops and Mentormøter counts on the project page. Both count towards the required number.
- **Milestone reached through an alternative:** "Via alternativ" next to "Merk som nådd": choose an activity year or write what was done. It counts as reached and shows "◆ Nådd (alternativ)" with the text; the year view in Årsplan shows "(◆ 1)".

- **E-post page** (Mer → E-post, was E-postmaler) with two tabs:
  - **Maler:** all templates in one place (general, invitations, per type and per activity), with search and a filter for general, invitations, a type or an activity.
  - **Mottakere:** a recipient list to copy into Outlook, as `Navn <epost>; …`. Main choices: all active projects, 1st-year, 2nd-year, all applicants this year. **Flere valg:** year group, faculty, application round, applicant status, an activity year (påmeldt or deltatt), project people by role, and contacts and people by tag. When the chosen projects have contact persons, a notice asks whether to add them in To, in Kopi, or ignore them. Kopier buttons, a list of people without e-mail, and Nullstill.
- **Personer** on the project page (was the contacts panel): name, organisation, e-mail, role (Prosjektmedarbeider, Prosjektkoordinator, Samarbeidspartner, Annet), tags and **Kontaktperson** (included when you e-mail the project leader). Tap a person to edit.
- **Tags** on people and on Kontakter, from a fixed list with suggestions (Innstillinger → Tagger); a new tag typed in a form is added to the list.

### Back end
- New columns: `Serier.alternativ_til`, `Deltakelse.alternativ` and `via_runde_id` (status `Alternativ`), `Milepaelstatus.alternativ` and `via_runde_id`, `Kontakter.tagger`. New setting `tagger`. Run `setup` once.

## v13 – 9 November 2026

### Added
- **Shared task lists per type** ("Felles oppgaver: Alle mentormøter", "Alle pitcher" …): a button on the activity page. Every new year of every activity of that type gets these tasks first, marked **felles**, then the activity's own. A title in both lists is made once.
- **Agenda variants** on the activity page and the activity year: one variant per size (e.g. "Opptil 10" and "11–14 prosjekter"), chosen by a yearly number (prosjekter, søkere or one you type; set per activity with "Agendaen velges etter antall"). Each variant is a table (time, length, what) with a coloured time bar (Innhold, Pitch, Pause, Diskusjon). The year page shows the variant that fits this year's number first (typed on the year, else the projects signed up or the applicants that year); the buttons show the others, and "Bruk denne i <år>" picks one by hand. All variants are kept.
- **Experiences (Erfaringer)** with **Skriv erfaring** on the activity page and the year page: the experience, why, and what it is pinned to (an agenda row, a task, a delmål, a file, an e-mail template, or the activity in general). It is shown next to that thing ("Erfaring 2025: … why"), newest first, two at a time. Ticking "Endre agendaen også" / "Endre oppgavelisten også" changes the minutes or text of the agenda row, or the days or name of the task in the list, and the change is saved with the experience. ✕ hides one; "Alle erfaringer" on the activity page lists them all and can show hidden ones again.
- **Dokumenter og e-postmaler** panel: **faste filer** (follow the activity every year), **årets filer** (one year), and the activity's e-mail templates plus the ones shared by its type (chip "felles for …"), each with "Åpne i e-post". The template form has "Eller felles for en type".
- **Delmål board** on an activity year: one column per delmål with a progress bar, "x/y", the days before or after the date for each task, 🔒 "etter «…»", the "felles" chip and experiences.

### Changed
- **No hint text next to panel headings** (Linn's rule for SPARK). Text inside the panels and empty-state text stay. Navigation links in headings (alle, alle milepæler, årsoversikt) stay. Counts that were in the hints (e.g. "x av y ferdig", "+3 mnd totalt") are hidden too.
- The year page order is now Agenda, Oppgaver, Dokumenter og e-postmaler, then Hvem var med, Notater, Til denne aktiviteten (invites, general templates, guides, budget), Utgifter and Generell info. The activity's own templates moved from "Til denne aktiviteten" to the new documents panel; "Se flyten i Arbeidsflyt" is now "Rediger som arbeidsflyt" above the board.

### Back end
- New tabs `Typemaler` (`type`, `oppgavemal`), `Agendaer` (`serie_id`, `navn`, `fra`, `til`, `rader` JSON `[{id, min, hva, art}]`, `merknad`, `rekkefolge`) and `Erfaringer` (`serie_id`, `runde_id`, `aar`, `tekst`, `hvorfor`, `fest_til`, `endring`, `skjult`, `opprettet`), all in `EDITABLE_TABS`.
- New columns: `Serier.agenda_faktor`, `Runder.antall`, `Runder.variant`, `Dokumenter.serie_id`, `Dokumenter.runde_id`, `Maler.serie_type`, `Oppgaver.felles`. Run `setup` once.
- `makeRunTasks_` reads the type's shared list first and marks those tasks `felles` = ja.
- `api_getData` reads a tab that does not exist yet as empty, so the page works before `setup` has been run.

## v12 – 9 November 2026

### Changed
- **Arrangementer is now Aktiviteter.** Each activity has an **art**: *arrangement* (one day, e.g. a workshop) or *prosess* (a period, e.g. Ny utlysning, Første søknadsrunde). The list page shows the two in separate sections. A process year has a start and an end date (Fra / Til) and no "Hvem var med?".
- **Oppstartsmøte and Workshop 1** are two separate activities (new sheets; `migrateV12` adds Oppstartsmøte to an existing sheet).
- **Årsplan** shows month names (Slutten av januar) instead of month numbers, and the step form has a month drop-down.
- The postpone button on a project is now **Utsett prosjektet**.
- **Salary: extra days count like normal workdays** (× 7.5 h × stillingsprosent), not as a whole 7.5 h day. Wording: "ekstra dager" instead of "ekstra SPARK-dager".

### Added
- **Task lists with order:** a third part `etter: A, B` in the activity's task list locks the task until A and B (same year) are done.
- **E-mail templates linked to an activity:** "Knyttet til aktivitet" in the template form. The activity year's panel (**Til denne aktiviteten**) shows its own templates first, then the general ones, and has "+ E-postmal for <activity>".
- **Se flyten i Arbeidsflyt** on an activity year: its tasks as a flow.
- New activities: Ny utlysning, Første søknadsrunde, Intervjuer, Sluttrapporter (processes).
- **Milepæler (goals), separate from tasks.** Each goal has a month: either per project in its 1st or 2nd year or in Avslutning (e.g. "Mentor på plass", end of March, 1. år; reached when the project's tasks with Gjelder "Mentor" are done), or for the program each year (e.g. "Utlysningen er ute", June; reached when the tasks from its Årsplan steps and/or its activity are done). Turn off "automatisk" to tick by hand only; any goal can be ticked by hand. Shown on the project page (per year, "x av y"), in **Årsplan** as a year view January–December ("3 av 5 prosjekter"; tap for the list and the tick buttons; ← → for other years; + Milepæl), and on **Oversikt** when this year's goal month has passed. A first list of 17 goals (Claude's draft from the year plan, approved by Linn).
- **Delmål in an activity's task list:** a heading with its own deadline, and the tasks below it. Reached when its tasks are done, or ticked by hand ("Kryss av selv"). The activity year shows the tasks grouped under each delmål with "x av y ferdig". A task's form has a Delmål field on activity years.
- **Task list editor:** the activity's task list is now a list with fields (name, ± days, "Etter" with one or more tasks ticked (all must be done first), delmål headings, + Delmål / + Oppgave / ↑ ↓ ✕). "Vis som tekst" shows the text form (`# Delmål | dager | manuelt`, `Oppgave | dager | etter: A, B`).
- Finding mentors ("Finn forslag til mentorer", "Finn mentor til prosjektet") is now in **1. år**; mentor meetings stay in 2. år.

### Back end
- New columns: `Serier.art`, `Runder.sluttdato`, `Maler.serie_id`. Run `setup`, then `migrateV12` once.- New columns: `Serier.art`, `Runder.sluttdato`, `Maler.serie_id`. Run `setup`, then `migrateV12` once.
- `makeRunTasks_` reads `etter:` and fills `laases_opp_av` with the task IDs.
- `seriesTrack_` knows the new types (Oppstart, Utlysning, Søknad, Rapport).
- New tabs `Milepaeler` (the goals) and `Milepaelstatus` (hand ticks), new columns `Oppgaver.delmaal` and `Runder.delmaal_ferdig`. `makeRunTasks_` reads `#` lines. `seedMilestones_` makes the first 17 goals. `migrateV12` also moves the two mentor steps to 1. år and fills in the goals' activity links.

## v11 – 9 November 2026

### Added
- **Kontaktpersoner** on the project page: the project leader plus extra contact people (name, e-mail, role). Tick "Alltid på kopi" for the ones who should always be copied in.
- **E-post til prosjektet** in the same panel: a new e-mail or one of the general templates, addressed to the project leader with the "always on copy" people as cc, and the leader's name and the project filled in.

### Changed
- **New project form:** choosing Kull sets the start date to 1 January that year; the start date sets the planned end to two years later (the day before: 1 Jan 2026 → 31 Dec 2027). Only empty or automatically filled dates are changed.

### Back end
- Prosjekter: new column `kontakter`. Run `setup` once to add it.

## v10 – 9 November 2026

### Changed
- **Numbers with spaces:** amounts, hours and chart/KPI numbers are shown as 10 000 instead of 10000 (`fmtNum`; a non-breaking space, so a number never wraps). Amount fields are text boxes that show the spaces and save the plain number; the "Få refusjon" task title too (back end `krText_`).

### Removed
- The button "Fyll inn arbeidsdager" in the salary form. The month boxes already open with the workdays (weekdays minus public holidays) for a new year, or with what you saved last; changes you don't save are dropped when you close the form.

## v9 – 9 November 2026

### Changed
- **Salary in Budsjett:** the month numbers are now whole workdays, not SPARK days. SPARK hours = workdays × 7.5 h × stillingsprosent (20 %), plus 7.5 h per extra whole SPARK day. Cost = hours × hourly rate (yearly salary at 100 % / 1950 h, or your own rate). "Fyll inn arbeidsdager" fills in Mon–Fri minus Norwegian public holidays; holidays (ferie) are taken out by hand. Each month tile has − / + for workdays and for extra SPARK days.
- **Gjennomgang ved årsskiftet → Budsjett for <year>:** one form for the whole year: salary, the year's project money (shown, worked out by itself), a rough planned amount for each active event series, and other posts (this year's, last year's to copy, and three empty lines for new ones).

- **Hendelser is now called Arrangementer** and is in the top menu. **Progress is now called Årsplan** in the app (the sheet tab keeps the name Progress).
- **Kull** in the project form is a drop-down: 2013 to four years from now, this year to begin with.

### Added
- **Task list for an event series** (Rediger on the series): one task per line, "title | days before (−) or after (+) the date". Every new year of the event gets these tasks; their deadlines follow the event date. "Lag oppgaver fra listen" on an event year adds any that are missing.
- **Til dette arrangementet** on an event year: invite a speaker, invite a mentor (mentor meetings), the general e-mail templates filled in with the event, guides, the budget post and the task list in one place.
- **Slett året** in the event-year form (asks first; done tasks and expenses are kept).

### Removed
- Hint texts: "forfalt, oppfølging, denne uka" (Haster), the one beside "Budsjett for <year>", "frist nå eller forfalt" and "uten frist, alltid her" (Oppgaver), "opptatt, avslått, trukket" (Søkere), "uten frist", "synlige nå" and "f.eks. workshops" (phase pages), "frist denne måneden, og generelle som pleier å komme nå" (month view).

### Back end
- Budsjett: new columns `arbeidsdager_plan`, `arbeidsdager`, `ekstra`, `timesats` (`dager`, `dager_plan`, `dagsats` are no longer used). Serier: `oppgavemal`. Oppgaver: `mal_dager`. Run `setup` once to add them.
- New calls `api_runTasks`, `api_deleteRun`; `api_newRun` makes the year's tasks; saving an event year moves the deadlines of its list tasks.

## v8 – 8 November 2026

### Added
- **Plan og faktisk** on each project page: one row per checkpoint (and each event the project takes part in), with the original plan (dashed) and now (solid) on the same row, joined by a bar, and a "+x mnd" / "i rute" column. Zoom: Alt, Per fase, 1 år, 6 mnd, 3 mnd, 4 uker. Colour = type (Kontrakt, Utbetaling, Rapporter, Intervjuer, Arrangementer, Mentor); a tick means done and a red ring means overdue.
- **Tidslinje for alle** (button on Prosjekter): one row per milestone, x axis in months since each project's start, one dashed plan dot and one dot per project (solid = reached, open = not yet). All projects are shown (each can be hidden with its name button) in 12 colours that repeat after 12. Hovering a dot or a name, or tapping a dot on the phone, highlights that project and fades the others.
- **Tasks that unlock other tasks:** "Låses opp av" in the task form and the Progress step form, and a new page **Mer → Arbeidsflyt** to build chains (+ Neste), branches (+ Gren) and joins ("Ny oppgave etter alle valgte"). Locked tasks are hidden from Oppgaver, Haster, Ukentlig gjennomgang, the phase pages and the month view, and show greyed out with a lock on the project page. A "Vis låste" tick box on Oppgaver, the phase pages and the month view shows them there too. A deadline can count from the unlock day ("x dager etter") or be a fixed date.
- **Mer → Statistikk:** charts per year and year over year: applicants (per faculty and how far they got), admitted and admission rate, active projects per phase, delays (count, average months, reasons), milestones on time, workshops held and attendance, mentor meetings held vs required, tasks done per month. Tap a bar to see the exact numbers.
- **Mer → Budsjett:** the whole SPARK budget per year in one table, headings Lønn, Prosjektmidler, Arrangementer and Annet, a subtotal per heading and a total. Lønn: stillingsprosent (default 20 %) spread into SPARK days per month, 12 month tiles with − / +, day rate = yearly salary / 260 (editable). Prosjektmidler worked out: 400 000 kr per project in its start year and the year after (setting), paid when the task "Utbetaling år N" is Ferdig or marked paid by hand. Arrangementer: a rough planned amount per post; actual = the expense lines. Expenses have a paid date; "Lagt ut selv" makes a "Få refusjon" task, and the refunded date and that task follow each other. New step in Gjennomgang ved årsskiftet.
- **E-mail templates** in Norwegian and English: "Inviter foredragsholder" on a workshop year and "Inviter mentor" on a project page fill in name, event, date, time and place (plus project and description for mentors), with **Åpne i e-post** (mailto) and **Kopier**. **Mer → E-postmaler** lists all templates, including general ones that open a draft in one click. Templates are first drafts, editable in the app.
- Event years have a time field (Klokkeslett).
- New sheet tabs: Budsjett (types lonn, post, utbetaling), Utgifter (with `utlegg`, `refundert_dato`, `oppgave_id`), Maler. New settings `prosjektmidler_per_aar`, `stilling_spark`, `refusjon_dager`. New columns: Progress `laases_opp_av`, `frist_dager`; Oppgaver `laases_opp_av`, `frist_dager`, `laast_opp`; Runder `tid`.
- `migrateV8()` (run once by hand): fills in a missing original deadline from the current deadline.
- Documentation: this changelog, README, docs/workflow.md and one explanation file per code file in docs/code/.

### Changed
- The back end sends the full list of phase changes (`Fasehistorikk`) with the data, for the statistics.
- Saving a task now re-checks which tasks are locked or unlocked. Saving a task or an expense keeps refund tasks and refunded dates in step (`refreshRefunds_`).
- CSV download includes the new tabs.

## v7 – 8 November 2026

### Added
- **Ukentlig gjennomgang** (button on Oppgaver and Oversikt): done this week, not finished (move to next week, postpone, done), next week (deadlines, quiet projects, add a task), a note for the week and "Ferdig med uka", saved in Historikk.

## v6 – 8 November 2026

### Changed
- More natural Norwegian on every label and button (from the word list).
- Per-project **checkpoints** ("Status for prosjektet", field "Gjelder") replace the old "spor".
- The Oversikt grid is split into one table per phase, with a "Fra tidligere" column.
- The status "Pågår" became "Pågående", and the separate Pågående list was merged into it.
- "Runde" became "År"; mentor meetings became two arrangements, Mentormøte 1 and 2.
- `migrateV6()` updated the existing data once.

## v5 – 6 November 2026

### Added
- The weekly backup also copies the guide Docs and the export Docs, in a dated folder (8 kept).
- "Last ned alt": one zip with the sheet as Excel and all Docs as Word.

## v4 – 6 November 2026

### Changed
- Menu moved to the top (Faser ▾ and Mer ▾ drop-downs), and a new dark mode "Salvie og kobber".

## v1–v3 – 6 November 2026

### Added
- First version, built in five steps: the Google Sheet and back end with the year plan (Progress), the page on GitHub Pages with an app key, projects, applicants, tasks, phases, month and year view, events, the new-year review, postponing, status, knowledge base, search, Doc exports and the weekly backup.
