// Adds the Department of Engineering "Enzo Ferrari" to the catalog: its timetable is
// a weekly grid on orariolezioni.unimore.it (see functions/_lib/dief.js), not on the
// EasyAcademy portal. Produces the teachings shown on the site and public/data/dief.json,
// which the /ics function expands into dated lessons.

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    DIEF_BASE, DIEF_DEPARTMENT, lectureCodes, normalizeKey, parseCurriculumLinks, parseCurriculumPage,
    parseIndexLink, parseIndexTitle,
} from "../functions/_lib/dief.js";

const SEMESTERS_FILE = join(dirname(fileURLToPath(import.meta.url)), "dief-semestri.json");
const FETCH_CONCURRENCY = 4;

async function fetchLatin1(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} ha risposto ${response.status}`);
    return new TextDecoder("windows-1252").decode(await response.arrayBuffer());
}

async function mapLimited(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    async function worker() {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i]);
        }
    }
    await Promise.all(Array.from({ length: limit }, worker));
    return out;
}

/** Finds the DIEF page of a catalog year/curriculum; falls back to the only page of that year. */
export function matchPage(pages, course, anno, annoCountForYear) {
    const sameYear = pages.filter((p) => p.courseKey === normalizeKey(course.code) && p.year === anno.year);
    const COMMON = ["comune", "curriculumcomune"];
    return sameYear.find((p) => p.curriculumKey === normalizeKey(anno.label))
        || (sameYear.length === 1 && annoCountForYear === 1 ? sameYear[0] : null)
        // First years often share one "Comune" timetable across curricula.
        || sameYear.find((p) => COMMON.includes(p.curriculumKey))
        || null;
}

/** Returns a new catalog whose DIEF courses use the department timetable, plus the feed data. */
export function mergeDief(catalog, pages, semester) {
    const percorsi = {};
    const corsi = catalog.corsi.map((course) => {
        if (course.dip !== DIEF_DEPARTMENT) return course;
        const anni = course.anni.map((anno) => {
            const count = course.anni.filter((a) => a.year === anno.year).length;
            const page = semester ? matchPage(pages, course, anno, count) : null;
            const teachings = page ? page.teachings : [];
            if (teachings.length > 0) percorsi[`${course.code}|${anno.value}`] = teachings;
            return {
                ...anno,
                lezioni: teachings.map((t) => ({ code: t.code, label: t.label, docente: t.docente })),
                disponibile: teachings.length > 0,
            };
        });
        return { ...course, anni };
    });
    const data = semester ? { semestre: semester, percorsi } : { semestre: null, percorsi: {} };
    return { catalog: { ...catalog, corsi }, data };
}

async function loadSemester(title) {
    const config = JSON.parse(await readFile(SEMESTERS_FILE, "utf8"));
    const s = config.semestri.find((x) => x.titolo === title);
    return s ? { label: s.titolo, start: s.inizio, end: s.fine, skip: s.skip } : null;
}

/** Downloads the DIEF timetable for academic year `aa` and merges it into the catalog. */
export async function applyDief(catalog) {
    const yearUrl = `${DIEF_BASE}/${catalog.aa}-${catalog.aa + 1}/`;
    const index = await fetchLatin1(yearUrl);
    const title = parseIndexTitle(index);
    const link = parseIndexLink(index);
    const semester = title ? await loadSemester(title) : null;
    if (!semester || !link) {
        console.warn(`  ! Ingegneria: semestre "${title}" non configurato in scripts/dief-semestri.json, orario non disponibile`);
        return mergeDief(catalog, [], null);
    }
    const base = new URL(link, yearUrl);
    const links = parseCurriculumLinks(await fetchLatin1(base.href));
    const pages = await mapLimited(links, FETCH_CONCURRENCY, async (l) => ({
        ...l,
        teachings: lectureCodes(parseCurriculumPage(await fetchLatin1(new URL(l.href, base).href))),
    }));
    const result = mergeDief(catalog, pages, semester);
    const n = Object.keys(result.data.percorsi).length;
    console.log(`  Ingegneria: ${semester.label}, ${pages.length} pagine, ${n} percorsi con orario`);
    return result;
}
