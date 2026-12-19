// Department of Engineering "Enzo Ferrari" (DIEF): it does not publish lessons on the
// EasyAcademy portal but as a static weekly timetable ("settimana tipo") on
// orariolezioni.unimore.it. This module reads those pages and turns the weekly
// slots into dated events between the semester's first and last lesson day.
// Shared by scripts/build-catalog.mjs (parsing) and functions/ics.js (events).

export const DIEF_DEPARTMENT = "ingegneria";
export const DIEF_BASE = "https://www.orariolezioni.unimore.it/Orario/Dipartimento_di_Ingegneria_Enzo_Ferrari";
export const DIEF_DATA_PATH = "/data/dief.json";
const TIME_ZONE = "Europe/Rome";
const MAX_CODE_LENGTH = 60;

const WEEKDAYS = { lunedì: 1, martedì: 2, mercoledì: 3, giovedì: 4, venerdì: 5, sabato: 6 };
// Italian public holidays (MM-DD); Easter Monday is computed per year.
const FIXED_HOLIDAYS = ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", egrave: "è", eacute: "é", agrave: "à", ograve: "ò", ugrave: "ù", igrave: "ì", copy: "©", raquo: "»" };

export function decodeEntities(text) {
    return String(text).replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
        if (e[0] === "#") {
            const n = e[1].toLowerCase() === "x" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
            return Number.isFinite(n) ? String.fromCodePoint(n) : m;
        }
        return ENTITIES[e.toLowerCase()] ?? m;
    });
}

function cleanText(html) {
    return decodeEntities(String(html).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** "Sostenibilità Ambientale" / "SostenibilitaAmbientale" / "20-270 LMI" -> comparable key. */
export function normalizeKey(text) {
    return String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

/** Semester title from the index page, e.g. "orario I sem. 2026/27". */
export function parseIndexTitle(html) {
    const m = String(html).match(/<title>([\s\S]*?)<\/title>/i);
    const parts = m ? cleanText(m[1]).split(" - ") : [];
    return parts.find((p) => /^orario\b/i.test(p.trim()))?.trim() || null;
}

/** Link of the published timetable inside the department index ("2433/index.html"). */
export function parseIndexLink(html) {
    const m = String(html).match(/href=['"](\d+\/index\.html)['"]/i);
    return m ? m[1] : null;
}

/**
 * Curriculum pages listed in a timetable index, e.g.
 * "Curricula/IngegneriaInformatica_LaureaTriennale_1_Percorsostandard_20-212.html".
 */
export function parseCurriculumLinks(html) {
    const seen = new Set();
    const out = [];
    for (const m of String(html).matchAll(/href=['"](Curricula\/([^'"]+)\.html)['"]/g)) {
        const parts = m[2].split("_");
        if (parts.length !== 5 || seen.has(m[1])) continue;
        const year = Number.parseInt(parts[2], 10);
        if (!Number.isInteger(year)) continue;
        seen.add(m[1]);
        out.push({ href: m[1], courseKey: normalizeKey(parts[4]), year, curriculumKey: normalizeKey(parts[3]) });
    }
    return out;
}

function field(block, name) {
    const m = block.match(new RegExp(`<b>${name}</b>\\s*:([\\s\\S]*?)</div>`, "i"));
    return m ? cleanText(m[1]) : "";
}

function parseSlots(block) {
    const section = block.split(/<b>Orario<\/b>/i)[1] || "";
    const slots = [];
    for (const li of section.matchAll(/<li>([\s\S]*?)<\/li>/gi)) {
        const text = cleanText(li[1]);
        const m = text.match(/^(\S+)\s+(\d{1,2}:\d{2})-(\d{1,2}:\d{2}),?\s*(.*)$/);
        const day = m && WEEKDAYS[m[1].toLowerCase()];
        if (!day) continue;
        // "P0.4 [[MO 25] - via Vivarelli 10/1 (Ingegneria)]": the site is wrapped in one extra pair of brackets.
        const rest = m[4].trim();
        const open = rest.indexOf("[");
        const hasSite = open !== -1 && rest.endsWith("]");
        slots.push({
            day,
            start: m[2].padStart(5, "0"),
            end: m[3].padStart(5, "0"),
            room: (hasSite ? rest.slice(0, open) : rest).trim(),
            site: hasSite ? rest.slice(open + 1, -1).trim() : "",
        });
    }
    return slots;
}

/** Teachings of one curriculum page, each with its weekly slots (duplicates merged). */
export function parseCurriculumPage(html) {
    const byKey = new Map();
    const blocks = String(html).split(/<div id=['"]info_[\d_]+['"]/).slice(1);
    for (const block of blocks) {
        const name = field(block, "Insegnamento");
        if (!name) continue;
        const teachers = field(block, "Docenti titolari");
        const slots = parseSlots(block);
        const key = `${name}|${teachers}|${JSON.stringify(slots)}`;
        if (!byKey.has(key)) byKey.set(key, { label: name, docente: teachers, slots });
    }
    return [...byKey.values()];
}

/** Stable lecture code for the feed URL: "dief-fondamenti-di-informatica". */
export function lectureCodes(teachings) {
    const used = new Set();
    return teachings.map((t) => {
        const base = `dief-${normalizeSlug(t.label)}`.slice(0, MAX_CODE_LENGTH).replace(/-+$/, "");
        let code = base;
        for (let i = 2; used.has(code); i += 1) code = `${base}-${i}`;
        used.add(code);
        return { ...t, code };
    });
}

function normalizeSlug(text) {
    return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Gregorian Easter Sunday (anonymous algorithm), as "YYYY-MM-DD". */
export function easterSunday(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(iso, n) {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

/** True when no lesson is held on that day (holiday or a configured suspension). */
export function isNoLessonDay(iso, skip = []) {
    if (FIXED_HOLIDAYS.includes(iso.slice(5))) return true;
    if (iso === addDays(easterSunday(Number(iso.slice(0, 4))), 1)) return true;
    return skip.some(([from, to]) => iso >= from && iso <= (to || from));
}

/** Offset of Europe/Rome from UTC (minutes) at a given instant. */
function romeOffsetMinutes(instant) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(instant);
    const get = (t) => Number(parts.find((p) => p.type === t).value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    return Math.round((asUtc - instant.getTime()) / 60000);
}

/** "2026-10-26" + "10:00" in Rome -> UTC Date (handles summer/winter time). */
export function romeTime(iso, hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    const guess = new Date(`${iso}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
    const first = new Date(guess.getTime() - romeOffsetMinutes(guess) * 60000);
    return new Date(guess.getTime() - romeOffsetMinutes(first) * 60000);
}

/**
 * Expands weekly teachings into dated events between semester.start and semester.end.
 * `wanted` empty/undefined means every teaching.
 */
export function weeklyToEvents(teachings, semester, wanted) {
    const filter = wanted && wanted.length > 0 ? new Set(wanted) : null;
    const events = [];
    for (let iso = semester.start; iso <= semester.end; iso = addDays(iso, 1)) {
        if (isNoLessonDay(iso, semester.skip)) continue;
        const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay();
        for (const t of teachings) {
            if (filter && !filter.has(t.code)) continue;
            for (const s of t.slots) {
                if (s.day !== weekday) continue;
                events.push({
                    uid: `${t.code}-${iso}-${s.start.replace(":", "")}@unimorecalendar`,
                    title: t.label,
                    start: romeTime(iso, s.start),
                    end: romeTime(iso, s.end),
                    location: [s.room, s.site].filter(Boolean).join(" · ") || null,
                    description: [
                        t.docente && `Docente: ${t.docente}`,
                        `Orario settimanale del Dipartimento di Ingegneria "Enzo Ferrari" (${semester.label}). Variazioni e lezioni annullate sono comunicate dal dipartimento.`,
                    ].filter(Boolean).join("\n"),
                    url: null,
                    cancelled: false,
                });
            }
        }
    }
    return events.sort((a, b) => a.start - b.start);
}
