import { test } from "node:test";
import assert from "node:assert/strict";
import {
    assignSlugs, departmentsWithCourses, escapeHtml, HOME_END, HOME_START, injectHomeBlock,
    lastmodFor, parseSitemap, prettyCourseName, SITE, slugify, typeInfo,
} from "../scripts/build-pages.mjs";

test("slugify strips accents, decree suffix and punctuation", () => {
    assert.equal(slugify("Sostenibilità integrata dei sistemi"), "sostenibilita-integrata-dei-sistemi");
    assert.equal(slugify("INFORMATICA (D.M. 270/04)"), "informatica");
    assert.equal(slugify("Analisi dei dati per l'economia"), "analisi-dei-dati-per-l-economia");
});

test("prettyCourseName fixes ALL CAPS and removes the decree note", () => {
    assert.equal(prettyCourseName("FISICA (D.M. 270/04)"), "Fisica");
    assert.equal(prettyCourseName("Digital Marketing"), "Digital Marketing");
});

test("assignSlugs keeps slugs unique for courses with the same name", () => {
    const slugs = assignSlugs([
        { label: "Economia aziendale e management", tipo: "Laurea Triennale", code: "50-213" },
        { label: "Economia aziendale e management", tipo: "Laurea Triennale", code: "50-313" },
        { label: "Filosofia", tipo: "Laurea Magistrale", code: "1" },
    ]).map((c) => c.slug);
    assert.equal(new Set(slugs).size, 3);
    assert.equal(slugs[2], "filosofia");
});

test("escapeHtml neutralises markup from portal data", () => {
    assert.equal(escapeHtml(`<b>"x"&'y'</b>`), "&lt;b&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/b&gt;");
});

test("typeInfo turns portal codes into readable course types", () => {
    assert.equal(typeInfo("L2").label, "Laurea triennale");
    assert.equal(typeInfo("LM").kind, "corso di laurea magistrale");
    assert.equal(typeInfo("Laurea Magistrale").label, typeInfo("Laurea magistrale").label);
    assert.equal(typeInfo("LM6").label, "Laurea magistrale a ciclo unico (6 anni)");
    assert.equal(typeInfo("Qualcosa di nuovo").label, "Qualcosa di nuovo");
});

test("departmentsWithCourses skips empty departments and keeps slugs unique", () => {
    const deps = departmentsWithCourses(
        [{ id: "a", label: "Lettere" }, { id: "b", label: "Lettere" }, { id: "c", label: "Vuoto" }],
        [{ dip: "a" }, { dip: "b" }],
    );
    assert.deepEqual(deps.map((d) => d.slug), ["lettere", "lettere-b"]);
});

test("lastmodFor keeps the old date for unchanged pages", () => {
    const previous = parseSitemap(`<url><loc>${SITE}/corsi/x</loc><lastmod>2026-11-01</lastmod></url>`);
    assert.equal(lastmodFor("/corsi/x", false, previous, "2026-12-19"), "2026-11-01");
    assert.equal(lastmodFor("/corsi/x", true, previous, "2026-12-19"), "2026-12-19");
    assert.equal(lastmodFor("/corsi/nuovo", false, previous, "2026-12-19"), "2026-12-19");
});

test("injectHomeBlock adds the block once and then replaces it", () => {
    const home = '<main></main>\n  <section class="seo-text mt-5">FAQ</section>';
    const first = injectHomeBlock(home, "uno");
    assert.ok(first.indexOf(HOME_START) < first.indexOf("seo-text"));
    const second = injectHomeBlock(first, "due");
    assert.equal(second.split(HOME_START).length, 2);
    assert.ok(second.includes("due") && !second.includes("uno"));
    assert.ok(second.endsWith(`${HOME_END}\n\n  <section class="seo-text mt-5">FAQ</section>`));
});
