// Generates SEO landing pages from public/data/catalog.json:
//   public/corsi/index.html          -> every course grouped by department
//   public/corsi/<slug>.html         -> one page per course ("orario lezioni <corso> <ateneo>")
//   public/dipartimenti/<slug>.html  -> one page per department ("orario lezioni <dipartimento> <ateneo>")
//   public/index.html                -> the department links block between the HOME_* markers
//   public/sitemap.xml               -> every page, lastmod changes only when the page changes
// Run after build-catalog.mjs:  node scripts/build-pages.mjs

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

// Everything that differs between the university sites lives here.
const UNI = {
    code: "UNIMORE",
    site: "https://unimorecalendar.pages.dev",
    themeColor: "#931823",
    area: "Modena e Reggio Emilia",
    fullName: "Università di Modena e Reggio Emilia",
    courseOf: (kind, depName) => `è un ${kind} del Dipartimento di ${depName} dell'Università di Modena e Reggio Emilia`,
};

export const SITE = UNI.site;
export const HOME_START = "<!-- dipartimenti:inizio -->";
export const HOME_END = "<!-- dipartimenti:fine -->";
const HOME_ANCHOR = '  <section class="seo-text';

export function escapeHtml(text) {
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** "Analisi dei dati per l'economia (D.M. 270/04)" -> "analisi-dei-dati-per-l-economia" */
export function slugify(text) {
    return String(text)
        .toLowerCase()
        .replace(/\(d\.? ?m\.? ?270\/04\)/g, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

/** Readable course name: drops "(D.M. 270/04)" and fixes ALL CAPS labels. */
export function prettyCourseName(label) {
    const clean = String(label).replace(/\s*\(d\.? ?m\.? ?270\/04\)\s*/gi, " ").trim();
    if (clean === clean.toUpperCase()) {
        return clean.charAt(0) + clean.slice(1).toLowerCase();
    }
    return clean;
}

const TYPES = [
    { keys: ["laurea triennale", "laurea", "l", "l2"], label: "Laurea triennale", kind: "corso di laurea triennale" },
    { keys: ["laurea magistrale", "lm"], label: "Laurea magistrale", kind: "corso di laurea magistrale" },
    { keys: ["laurea magistrale a ciclo unico", "laurea magistrale ciclo unico"], label: "Laurea magistrale a ciclo unico", kind: "corso di laurea magistrale a ciclo unico" },
    { keys: ["laurea magistrale ciclo unico 5 anni", "lm5"], label: "Laurea magistrale a ciclo unico (5 anni)", kind: "corso di laurea magistrale a ciclo unico di 5 anni" },
    { keys: ["laurea magistrale ciclo unico 6 anni", "lm6"], label: "Laurea magistrale a ciclo unico (6 anni)", kind: "corso di laurea magistrale a ciclo unico di 6 anni" },
    { keys: ["sfm", "semestre aperto", "semestre filtro"], label: "Semestre filtro", kind: "percorso del semestre filtro per l'accesso a Medicina" },
];

/** Portal course types ("L2", "LM6", "Laurea magistrale"...) -> readable label and phrase. */
export function typeInfo(tipo) {
    const key = String(tipo).trim().toLowerCase();
    const found = TYPES.find((t) => t.keys.includes(key));
    return found ? { label: found.label, kind: found.kind } : { label: String(tipo), kind: "corso di studio" };
}

/** Unique slug per course; same-name courses get their type and code appended. */
export function assignSlugs(corsi) {
    const counts = {};
    for (const c of corsi) {
        const base = slugify(prettyCourseName(c.label));
        counts[base] = (counts[base] || 0) + 1;
    }
    const used = new Set();
    return corsi.map((c) => {
        const base = slugify(prettyCourseName(c.label));
        let slug = counts[base] > 1 ? `${base}-${slugify(c.tipo)}` : base;
        if (used.has(slug)) slug = `${slug}-${slugify(c.code)}`;
        used.add(slug);
        return { ...c, slug };
    });
}

/** Departments that have at least one course, each with a unique slug. */
export function departmentsWithCourses(dipartimenti, corsi) {
    const used = new Set();
    return dipartimenti
        .map((d) => ({ ...d, corsi: corsi.filter((c) => c.dip === d.id) }))
        .filter((d) => d.corsi.length > 0)
        .map((d) => {
            let slug = slugify(d.label);
            if (used.has(slug)) slug = `${slug}-${slugify(d.id)}`;
            used.add(slug);
            return { ...d, slug };
        });
}

/** Keeps the previous lastmod for pages whose HTML did not change. */
export function lastmodFor(path, changed, previous, today) {
    return changed || !previous[path] ? today : previous[path];
}

/** Reads <loc>/<lastmod> pairs of an existing sitemap into { "/path": "YYYY-MM-DD" }. */
export function parseSitemap(xml) {
    const out = {};
    for (const m of String(xml).matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)) {
        out[m[1].replace(SITE, "")] = m[2];
    }
    return out;
}

/** Puts the block between the HOME_* markers, adding the markers the first time. */
export function injectHomeBlock(html, block) {
    const wrapped = `${HOME_START}\n${block}\n  ${HOME_END}`;
    const start = html.indexOf(HOME_START);
    const end = html.indexOf(HOME_END);
    if (start !== -1 && end > start) {
        return html.slice(0, start) + wrapped + html.slice(end + HOME_END.length);
    }
    const anchor = html.indexOf(HOME_ANCHOR);
    if (anchor === -1) throw new Error("index.html: sezione seo-text non trovata");
    return `${html.slice(0, anchor)}  ${wrapped}\n\n${html.slice(anchor)}`;
}

function head({ title, description, path, extra = "" }) {
    return `<!doctype html>
<html lang="it">

<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${SITE}${path}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${UNI.code} Calendar">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${SITE}${path}">
  <meta property="og:image" content="${SITE}/og-image.png">
  <meta property="og:locale" content="it_IT">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="${UNI.themeColor}">
  <link rel="icon" href="/favicon.ico" sizes="48x48">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="/favicon-96.png" type="image/png" sizes="96x96">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link href="/css/bootstrap.css" rel="stylesheet">
  <link href="/css/template.css" rel="stylesheet">
  <link href="/css/theme.css" rel="stylesheet">
  <script src="/scripts/theme.js"></script>
${extra}</head>

<body>
<div class="container" id="main-container">
  <header class="mt-5 mb-4">
    <div class="topbar">
      <p class="brand mb-0"><a href="/"><img src="/favicon.svg" alt=""> ${UNI.code} <span class="accent">Calendar</span></a></p>
      <button type="button" class="theme-toggle" id="theme-toggle" aria-label="Cambia tema">🌙</button>
    </div>
`;
}

function footerOf(homeHtml) {
    const match = homeHtml.match(/<footer[\s\S]*<\/html>\s*$/);
    if (!match) throw new Error("index.html: footer non trovato");
    return match[0];
}

function breadcrumbLd(items) {
    return {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: SITE + it.path })),
    };
}

function jsonLd(data) {
    return `  <script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>\n`;
}

function breadcrumb(items) {
    return jsonLd(breadcrumbLd([{ name: `${UNI.code} Calendar`, path: "/" }, ...items]));
}

function teachersOf(course) {
    const names = new Set();
    for (const a of course.anni) {
        for (const l of a.lezioni) {
            for (const n of l.docente.split(",")) if (n.trim()) names.add(n.trim());
        }
    }
    return [...names].sort((x, y) => x.localeCompare(y, "it"));
}

function teachingCount(course) {
    return new Set(course.anni.flatMap((a) => a.lezioni.map((l) => l.label))).size;
}

function teachingLabel(course) {
    const n = teachingCount(course);
    return n > 0 ? `${n} insegnamenti` : "orario non ancora pubblicato";
}

function byCourseName(a, b) {
    return prettyCourseName(a.label).localeCompare(prettyCourseName(b.label), "it");
}

function courseLink(c) {
    return `<a href="/corsi/${c.slug}">${escapeHtml(prettyCourseName(c.label))}</a> <span class="counter">· ${escapeHtml(typeInfo(c.tipo).label)}</span>`;
}

function yearSection(course, a) {
    const link = `/corso?c=${encodeURIComponent(course.code)}&a=${encodeURIComponent(a.value)}`;
    const items = a.lezioni
        .map((l) => `        <li><strong>${escapeHtml(l.label)}</strong>${l.docente ? ` · ${escapeHtml(l.docente)}` : ""}</li>`)
        .join("\n");
    const action = a.disponibile === false
        ? `<p class="counter mb-0">Orario non ancora pubblicato da ${UNI.code} per questo percorso.</p>`
        : `<a class="btn btn-primary" href="${link}">Aggiungi il ${a.year}° anno al calendario →</a>`;
    return `    <section class="mt-4">
      <h2 class="h5 fw-bold">${a.year}° anno · ${escapeHtml(a.label)}</h2>
      ${a.lezioni.length ? `<ul>\n${items}\n      </ul>` : `<p class="counter">Elenco insegnamenti non disponibile.</p>`}
      ${action}
    </section>`;
}

function coursePage(course, dep, aa, foot) {
    const name = prettyCourseName(course.label);
    const path = `/corsi/${course.slug}`;
    const type = typeInfo(course.tipo);
    const anni = course.anni.slice().sort((a, b) => a.year - b.year || a.label.localeCompare(b.label, "it"));
    const years = [...new Set(anni.map((a) => a.year))];
    const curricula = [...new Set(anni.map((a) => a.label))];
    const teachings = new Set(anni.flatMap((a) => a.lezioni.map((l) => l.label)));
    const teachers = teachersOf(course);
    const sample = [...teachings].slice(0, 3).join(", ");
    const title = `Orario lezioni ${name} ${UNI.code} ${aa}/${aa + 1} su Google Calendar`;
    const description = `Orario ${name} (${type.label}) ${UNI.code} ${aa}/${aa + 1}: ${teachings.size} insegnamenti${sample ? " tra cui " + sample : ""}. Aggiungilo a Google o Apple Calendar.`.slice(0, 300);
    const available = anni.some((a) => a.disponibile !== false);
    const depLink = `<a href="/dipartimenti/${dep.slug}">${escapeHtml(dep.label)}</a>`;

    const intro = `<p><strong>${escapeHtml(name)}</strong> ${UNI.courseOf(escapeHtml(type.kind), depLink)}.
    Per l'a.a. ${aa}/${aa + 1} il portale orari ${UNI.code} elenca ${teachings.size} insegnamenti su ${years.length === 1 ? "1 anno" : `${years.length} anni`}${curricula.length > 1 ? ` e ${curricula.length} curricula (${curricula.map(escapeHtml).join(", ")})` : ""}${teachers.length ? `, tenuti da ${teachers.length} docenti` : ""}.
    Scegli il tuo anno qui sotto: potrai togliere gli insegnamenti che non segui e ricevere l'orario aggiornato su Google Calendar, Apple Calendar o Outlook.</p>`;

    const ld = breadcrumb([
        { name: dep.label, path: `/dipartimenti/${dep.slug}` },
        { name, path },
    ]);

    return head({ title, description, path, extra: ld }) + `    <h1 class="h2 fw-bold mt-3">Orario lezioni ${escapeHtml(name)}</h1>
    <p class="subtitle">${escapeHtml(type.label)} · ${escapeHtml(dep.label)} · ${UNI.code} · a.a. ${aa}/${aa + 1}</p>
  </header>

  <main id="box">
    ${intro}
    ${available ? "" : `<p id="not-available" style="display:block">${UNI.code} al momento non pubblica l'orario di questo corso sul portale pubblico.</p>`}
${anni.map((a) => yearSection(course, a)).join("\n")}
  </main>
  <p class="mt-3"><a href="/dipartimenti/${dep.slug}">← Altri corsi di ${escapeHtml(dep.label)}</a> · <a href="/corsi/">Tutti i corsi ${UNI.code}</a></p>
</div>
` + foot;
}

function departmentPage(dep, aa, foot) {
    const path = `/dipartimenti/${dep.slug}`;
    const corsi = dep.corsi.slice().sort(byCourseName);
    const groups = [...new Set(corsi.map((c) => typeInfo(c.tipo).label))];
    const title = `Orario lezioni ${dep.label} ${UNI.code} ${aa}/${aa + 1} · tutti i corsi`;
    const sample = corsi.slice(0, 3).map((c) => prettyCourseName(c.label)).join(", ");
    const description = `Orario delle lezioni dei ${corsi.length} corsi di ${dep.label} (${UNI.code}) per l'a.a. ${aa}/${aa + 1}, tra cui ${sample}. Aggiungilo a Google Calendar, Apple Calendar o Outlook.`.slice(0, 300);
    const sections = groups.map((g) => {
        const items = corsi
            .filter((c) => typeInfo(c.tipo).label === g)
            .map((c) => `        <li><a href="/corsi/${c.slug}">${escapeHtml(prettyCourseName(c.label))}</a> <span class="counter">· ${teachingLabel(c)}</span></li>`)
            .join("\n");
        return `    <h2 class="h5 fw-bold mt-4">${escapeHtml(g)}</h2>\n      <ul>\n${items}\n      </ul>`;
    }).join("\n");

    return head({ title, description, path, extra: breadcrumb([{ name: "Corsi", path: "/corsi/" }, { name: dep.label, path }]) }) +
        `    <h1 class="h2 fw-bold mt-3">Orario lezioni ${escapeHtml(dep.label)}</h1>
    <p class="subtitle">${corsi.length} ${corsi.length === 1 ? "corso" : "corsi"} · ${UNI.code} · a.a. ${aa}/${aa + 1}</p>
  </header>

  <main id="box">
    <p>Qui trovi l'orario delle lezioni di tutti i corsi di <strong>${escapeHtml(dep.label)}</strong> dell'${UNI.fullName}.
    Apri il tuo corso, scegli l'anno e gli insegnamenti che segui: l'orario arriva su Google Calendar, Apple Calendar o Outlook e si aggiorna da solo quando cambia un'aula o una lezione viene annullata.</p>
${sections}
  </main>
  <p class="mt-3"><a href="/corsi/">← Tutti i corsi ${UNI.code}</a></p>
</div>
` + foot;
}

function indexPage(deps, aa, foot) {
    const title = `Orario lezioni di tutti i corsi ${UNI.code} ${aa}/${aa + 1} · Google e Apple Calendar`;
    const description = `Elenco di tutti i corsi di laurea ${UNI.code} (${UNI.area}) per dipartimento: aggiungi l'orario delle lezioni a Google Calendar, Apple Calendar o Outlook.`;
    const sections = deps
        .map((d) => {
            const list = d.corsi.slice().sort(byCourseName).map((c) => `        <li>${courseLink(c)}</li>`).join("\n");
            return `    <h2 class="h5 fw-bold mt-4"><a href="/dipartimenti/${d.slug}">${escapeHtml(d.label)}</a></h2>\n      <ul>\n${list}\n      </ul>`;
        })
        .join("\n");
    return head({ title, description, path: "/corsi/", extra: breadcrumb([{ name: "Corsi", path: "/corsi/" }]) }) +
        `    <h1 class="h2 fw-bold mt-3">Tutti i corsi ${UNI.code}</h1>
    <p class="subtitle">Orario delle lezioni a.a. ${aa}/${aa + 1} per dipartimento: scegli il tuo corso e aggiungilo al calendario.</p>
  </header>

  <main id="box">
${sections}
  </main>
</div>
` + foot;
}

function homeBlock(deps) {
    const items = deps
        .map((d) => `      <li><a href="/dipartimenti/${d.slug}">${escapeHtml(d.label)}</a> <span class="counter">· ${d.corsi.length} ${d.corsi.length === 1 ? "corso" : "corsi"}</span></li>`)
        .join("\n");
    return `  <section class="seo-text mt-5" aria-labelledby="dip-title">
    <h2 class="h4 fw-bold" id="dip-title">Orario lezioni ${UNI.code} per dipartimento</h2>
    <ul>
${items}
    </ul>
    <p><a href="/corsi/">Vedi tutti i corsi ${UNI.code} →</a></p>
  </section>`;
}

function sitemap(lastmods) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.entries(lastmods).map(([u, d]) => `  <url><loc>${SITE}${u}</loc><lastmod>${d}</lastmod></url>`).join("\n")}
</urlset>
`;
}

async function readOr(path, fallback) {
    try {
        return await readFile(path, "utf8");
    } catch (err) {
        if (err.code === "ENOENT") return fallback;
        throw err;
    }
}

/** Writes the file only when its content differs; returns true if it changed. */
async function writeIfChanged(path, content) {
    if ((await readOr(path, null)) === content) return false;
    await writeFile(path, content);
    return true;
}

/** Writes a folder of pages, deletes stale ones, returns { "/url": changed }. */
async function writeFolder(folder, pages) {
    // Overwrite in place and remove only stale files: deleting the whole folder
    // makes synced folders (iCloud) create "name 2.html" conflict copies.
    const dir = join(ROOT, folder);
    await mkdir(dir, { recursive: true });
    const changed = {};
    for (const p of pages) {
        changed[p.url] = await writeIfChanged(join(dir, p.file), p.html);
    }
    const wanted = new Set(pages.map((p) => p.file));
    for (const name of await readdir(dir)) {
        if (!wanted.has(name)) await unlink(join(dir, name));
    }
    return changed;
}

async function main() {
    const catalog = JSON.parse(await readFile(join(ROOT, "data", "catalog.json"), "utf8"));
    const { aa } = catalog;
    const corsi = assignSlugs(catalog.corsi);
    const deps = departmentsWithCourses(catalog.dipartimenti, corsi);
    const depById = Object.fromEntries(deps.map((d) => [d.id, d]));

    const homeChanged = { "/": await writeIfChanged(join(ROOT, "index.html"), injectHomeBlock(await readFile(join(ROOT, "index.html"), "utf8"), homeBlock(deps))) };
    const foot = footerOf(await readFile(join(ROOT, "index.html"), "utf8"));

    const coursePages = corsi.map((c) => ({
        url: `/corsi/${c.slug}`,
        file: `${c.slug}.html`,
        html: coursePage(c, depById[c.dip] || { slug: "", label: c.dip }, aa, foot),
    }));
    const courseChanged = await writeFolder("corsi", [{ url: "/corsi/", file: "index.html", html: indexPage(deps, aa, foot) }, ...coursePages]);
    const depChanged = await writeFolder("dipartimenti", deps.map((d) => ({ url: `/dipartimenti/${d.slug}`, file: `${d.slug}.html`, html: departmentPage(d, aa, foot) })));

    const previous = parseSitemap(await readOr(join(ROOT, "sitemap.xml"), ""));
    const today = new Date().toISOString().slice(0, 10);
    const all = { ...homeChanged, ...courseChanged, ...depChanged };
    const lastmods = Object.fromEntries(Object.entries(all).map(([u, ch]) => [u, lastmodFor(u, ch, previous, today)]));
    await writeFile(join(ROOT, "sitemap.xml"), sitemap(lastmods));
    const touched = Object.values(all).filter(Boolean).length;
    console.log(`OK: ${corsi.length} pagine corso, ${deps.length} dipartimenti, indice, home e sitemap (${touched} pagine cambiate)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main().catch((err) => {
        console.error("Errore:", err.message);
        process.exit(1);
    });
}
