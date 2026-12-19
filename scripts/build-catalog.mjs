// Generates public/data/catalog.json (departments, courses, years, curricula, teachings).
// Runs at build/deploy time only: the live site never calls this.
//   node scripts/build-catalog.mjs            -> current academic year
//   node scripts/build-catalog.mjs 2026       -> a specific year
//   node scripts/build-catalog.mjs --skip-check  -> skip the "timetable published?" check

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PORTAL_URL, buildCatalog, currentAcademicYear, fetchCells } from "../functions/_lib/easyacademy.js";
import { DIEF_DEPARTMENT } from "../functions/_lib/dief.js";
import { applyDief } from "./dief-catalog.mjs";

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");
const OUT_FILE = join(DATA_DIR, "catalog.json");
const DIEF_FILE = join(DATA_DIR, "dief.json");
const CHECK_CONCURRENCY = 4;

async function fetchCombo(aa) {
    const response = await fetch(`${PORTAL_URL}/combo.php?sw=ec_&aa=${aa}&page=corsi`);
    if (!response.ok) throw new Error(`combo.php ha risposto ${response.status}`);
    return response.text();
}

/** Marks each year/curriculum with whether UNIMORE publishes lessons for it. */
async function markAvailability(catalog) {
    // Engineering publishes elsewhere: it is handled by applyDief, not by the portal check.
    const jobs = catalog.corsi.filter((c) => c.dip !== DIEF_DEPARTMENT).flatMap((c) => c.anni.map((a) => ({ c, a })));
    let done = 0;
    async function worker() {
        while (jobs.length > 0) {
            const { c, a } = jobs.shift();
            try {
                const cells = await fetchCells({ aa: catalog.aa, course: c.code, curriculum: a.value });
                a.disponibile = cells.some((cell) => cell.codice_insegnamento);
            } catch (err) {
                console.warn(`  ! ${c.label} ${a.value}: ${err.message} (lo considero disponibile)`);
                a.disponibile = true;
            }
            done += 1;
            if (done % 25 === 0) console.log(`  controllati ${done} percorsi...`);
        }
    }
    await Promise.all(Array.from({ length: CHECK_CONCURRENCY }, worker));
}

async function readJson(path) {
    try {
        return JSON.parse(await readFile(path, "utf8"));
    } catch {
        return null;
    }
}

/** If the DIEF site is unreachable, keeps last week's engineering timetable instead of wiping it. */
async function applyDiefOrKeepPrevious(portal) {
    try {
        return await applyDief(portal);
    } catch (err) {
        const [oldCatalog, oldData] = [await readJson(OUT_FILE), await readJson(DIEF_FILE)];
        console.warn(`  ! Ingegneria non raggiungibile (${err.message}): tengo l'orario precedente`);
        if (!oldCatalog || !oldData) throw err;
        const oldByCode = Object.fromEntries(oldCatalog.corsi.map((c) => [c.code, c]));
        const corsi = portal.corsi.map((c) => (c.dip === DIEF_DEPARTMENT && oldByCode[c.code] ? oldByCode[c.code] : c));
        return { catalog: { ...portal, corsi }, data: oldData };
    }
}

async function main() {
    const args = process.argv.slice(2);
    const yearArg = args.find((a) => /^\d{4}$/.test(a));
    const aa = yearArg ? Number(yearArg) : currentAcademicYear();
    console.log(`Scarico il catalogo UNIMORE per l'a.a. ${aa}/${aa + 1}...`);

    const portal = { ...buildCatalog(await fetchCombo(aa), aa), generato: new Date().toISOString() };
    if (portal.corsi.length === 0) {
        throw new Error("Catalogo vuoto: il portale non ha ancora pubblicato i corsi per questo anno");
    }
    if (!args.includes("--skip-check")) {
        console.log("Controllo quali orari sono pubblicati...");
        await markAvailability(portal);
    }
    console.log("Leggo l'orario del Dipartimento di Ingegneria...");
    const { catalog, data } = await applyDiefOrKeepPrevious(portal);

    await mkdir(dirname(OUT_FILE), { recursive: true });
    await writeFile(OUT_FILE, JSON.stringify(catalog));
    await writeFile(DIEF_FILE, JSON.stringify(data));
    const anni = catalog.corsi.reduce((n, c) => n + c.anni.length, 0);
    const pubblicati = catalog.corsi.reduce((n, c) => n + c.anni.filter((a) => a.disponibile !== false).length, 0);
    console.log(`OK: ${catalog.dipartimenti.length} dipartimenti, ${catalog.corsi.length} corsi, ${pubblicati}/${anni} percorsi con orario -> ${OUT_FILE}`);
}

main().catch((err) => {
    console.error("Errore:", err.message);
    process.exit(1);
});
