import { test } from "node:test";
import assert from "node:assert/strict";
import {
    easterSunday, isNoLessonDay, lectureCodes, normalizeKey, parseCurriculumLinks, parseCurriculumPage,
    parseIndexLink, parseIndexTitle, romeTime, weeklyToEvents,
} from "../functions/_lib/dief.js";

const POPUP = (n, name, teacher, slots) => `<div id='info_${n}_0_0' style='display:none;' class='details'>
<p class='head'>Dettagli timeslot</p><div><b>Insegnamento</b>: ${name}</div><div><b>Crediti</b>: 9</div>
<div><b>Docenti titolari</b>: <a href='../Docenti/x.html'>${teacher}</a></div><br/>
<div><b>Percorsi</b>:<ul><li><em>Ingegneria Informatica</em> - 1 anno - <em>Percorso standard</em></li></ul></div>
<div><b>Orario</b>:<ul>${slots.map((s) => `<li>${s}</li>`).join("\n")}</ul></div></div>`;

const PAGE = [
    POPUP(0, "Geometria", "Maria Rita Casali", ["lunedì 09:00-11:00, <a href='../Aule/a.html'>P1.1</a> [[MO 25] - via Vivarelli 10/1 (Ingegneria)]"]),
    POPUP(2, "Fondamenti di Informatica", "Costantino Grana", [
        "lunedì 10:00-12:00, <a href='../Aule/b.html'>P0.4</a> [[MO 25] - via Vivarelli 10/1 (Ingegneria)]",
        "mercoled&igrave; 14:00-18:00, <a href='../Aule/c.html'>Laboratorio P2.6</a> [[MO 25] - via Vivarelli 10/1 (Ingegneria)]",
    ]),
    POPUP(4, "Geometria", "Maria Rita Casali", ["lunedì 09:00-11:00, <a href='../Aule/a.html'>P1.1</a> [[MO 25] - via Vivarelli 10/1 (Ingegneria)]"]),
].join("\n");

test("parses teachings, teachers and weekly slots, merging duplicate popups", () => {
    const teachings = parseCurriculumPage(PAGE);
    assert.equal(teachings.length, 2);
    assert.deepEqual(teachings[1], {
        label: "Fondamenti di Informatica",
        docente: "Costantino Grana",
        slots: [
            { day: 1, start: "10:00", end: "12:00", room: "P0.4", site: "[MO 25] - via Vivarelli 10/1 (Ingegneria)" },
            { day: 3, start: "14:00", end: "18:00", room: "Laboratorio P2.6", site: "[MO 25] - via Vivarelli 10/1 (Ingegneria)" },
        ],
    });
});

test("reads the index: semester title, timetable link and curriculum pages", () => {
    const index = "<title> Università - Dipartimento di Ingegneria Enzo Ferrari - orario I sem. 2026/27 - Indice orario </title><a href='2433/index.html'>vedi</a>";
    assert.equal(parseIndexTitle(index), "orario I sem. 2026/27");
    assert.equal(parseIndexLink(index), "2433/index.html");
    const links = parseCurriculumLinks(`<a href='Curricula/X_LaureaMagistrale_1_SostenibilitaAmbientale_20-270LMI.html'>a</a>
        <a href='Curricula/X_LaureaMagistrale_20-270LMI_1.html'>anno completo</a>`);
    assert.deepEqual(links, [{ href: "Curricula/X_LaureaMagistrale_1_SostenibilitaAmbientale_20-270LMI.html", courseKey: "20270lmi", year: 1, curriculumKey: "sostenibilitaambientale" }]);
    assert.equal(normalizeKey("Sostenibilità Ambientale"), "sostenibilitaambientale");
    assert.equal(normalizeKey("20-270 LMI"), "20270lmi");
});

test("lecture codes are URL-safe and unique", () => {
    const codes = lectureCodes([{ label: "Analisi Matematica I" }, { label: "Analisi matematica I" }]).map((t) => t.code);
    assert.deepEqual(codes, ["dief-analisi-matematica-i", "dief-analisi-matematica-i-2"]);
});

test("knows holidays, Easter Monday and configured suspensions", () => {
    assert.equal(easterSunday(2027), "2027-03-28");
    assert.equal(isNoLessonDay("2027-03-29"), true);
    assert.equal(isNoLessonDay("2026-12-08"), true);
    assert.equal(isNoLessonDay("2026-11-04", [["2026-11-02", "2026-11-06"]]), true);
    assert.equal(isNoLessonDay("2026-10-14", [["2026-10-14"]]), true);
    assert.equal(isNoLessonDay("2026-10-15", [["2026-10-14"]]), false);
});

test("converts Rome local time to UTC across summer and winter time", () => {
    assert.equal(romeTime("2026-10-23", "10:00").toISOString(), "2026-10-23T08:00:00.000Z");
    assert.equal(romeTime("2026-10-26", "10:00").toISOString(), "2026-10-26T09:00:00.000Z");
});

test("expands weekly slots into dated events, skipping no-lesson days and filtering", () => {
    const teachings = lectureCodes(parseCurriculumPage(PAGE));
    const semester = { label: "orario I sem. 2026/27", start: "2026-10-12", end: "2026-10-21", skip: [["2026-10-14"]] };
    const all = weeklyToEvents(teachings, semester);
    // Mon 12, Mon 19: Geometria + Informatica; Wed 14 skipped; Wed 21 Informatica.
    assert.equal(all.length, 5);
    assert.equal(all[0].title, "Geometria");
    assert.equal(all[0].start.toISOString(), "2026-10-12T07:00:00.000Z");
    assert.match(all[0].location, /P1\.1 · \[MO 25\]/);
    assert.match(all[0].description, /Docente: Maria Rita Casali/);
    const only = weeklyToEvents(teachings, semester, ["dief-fondamenti-di-informatica"]);
    assert.equal(only.length, 3);
    assert.equal(new Set(all.map((e) => e.uid)).size, all.length);
});

test("matches catalog curricula to department pages, with a shared 'Comune' fallback", async () => {
    const { mergeDief } = await import("../scripts/dief-catalog.mjs");
    const t = [{ code: "dief-x", label: "X", docente: "", slots: [] }];
    const pages = [
        { courseKey: "20261", year: 1, curriculumKey: "comune", teachings: t },
        { courseKey: "20270lmi", year: 1, curriculumKey: "sostenibilitaambientale", teachings: t },
    ];
    const catalog = { aa: 2026, corsi: [
        { code: "20-261", dip: "ingegneria", anni: [{ value: "a|1", year: 1, label: "Intelligent Electronic Systems", lezioni: [] }] },
        { code: "20-270 LMI", dip: "ingegneria", anni: [
            { value: "b|1", year: 1, label: "Sostenibilità Ambientale", lezioni: [] },
            { value: "c|2", year: 2, label: "Altro", lezioni: [] },
        ] },
        { code: "50-1", dip: "economia", anni: [{ value: "d|1", year: 1, label: "Comune", lezioni: [] }] },
    ] };
    const semester = { label: "s", start: "2026-09-16", end: "2026-12-23", skip: [] };
    const { catalog: out, data } = mergeDief(catalog, pages, semester);
    assert.equal(out.corsi[0].anni[0].disponibile, true);
    assert.equal(out.corsi[1].anni[0].lezioni[0].code, "dief-x");
    assert.equal(out.corsi[1].anni[1].disponibile, false);
    assert.equal(out.corsi[2], catalog.corsi[2]);
    assert.deepEqual(Object.keys(data.percorsi).sort(), ["20-261|a|1", "20-270 LMI|b|1"]);
    assert.equal(catalog.corsi[0].anni[0].disponibile, undefined, "input catalog is not mutated");
});
