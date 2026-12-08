// BLOG-SEO-1 — forward-derived EXPECTED capture data (the LANDING-1 / HYDRATION-1 pattern), never a recapture of a
// historical set, never a transform of the candidate, never a wider mask. The stored captures stay intact.
// Users: every historical before/baseline read of contract.test.mjs (the CM1 identity rows, the locale-1 rows, the
// cat-quote-1 / cat-theme-1 / locale-1e / sched-1g rows), through `readBlogSeo1ExpectedCaptures`.
// Exact delta (docs/slices/blog-seo-1.md § 8), and nothing else:
//  R1  a JSON-LD element that the capture holds as a `next/script` client element — id `json-ld-schema` or
//      `product-schema`, type `application/ld+json`, props exactly id, type, dangerouslySetInnerHTML — becomes the plain
//      "script" element with the same props, its JSON text with `<` written `<`; and the server HTML gains that
//      element as the FIRST child of its parent element (whose open tag must occur exactly once in the HTML).
//  R2  (ruling BLOG-SEO-1-POST-RULE) each server-rendered post-grid date whose post has a parseable `createdAt`: the
//      text is wrapped in `<time dateTime="<ISO 8601>">` — the card layout's `<span>` becomes that `<time>`, the list
//      layout keeps its `<div>` and holds the `<time>`. HTML only (the grid is a client component: the payload carries
//      its props, not its markup). The dates are paired, in order, with the `createdAt` of every `prefetchedPosts` array
//      of the payload; a count mismatch fails closed. A post without a parseable date keeps its markup.
//  R3  a LIVE tenant's robots.txt (`User-agent: *`, `Allow: /`, blank, `Sitemap: …`) gains `Disallow: /cdn-cgi/` after
//      `Allow: /`.
import assert from "node:assert/strict";
import { splitFlight } from "./cm1-byte-identity.mjs";
import { readLanding1ExpectedCaptures } from "./landing-1-expected.mjs";

// Frozen expectations, deliberately NOT imported from production code.
const NEXT_SCRIPT_MODULE = "[project]/node_modules/next/dist/client/script.js";
const SCHEMA_IDS = ["json-ld-schema", "product-schema"];
const ROBOTS_LIVE = /^User-agent: \*\nAllow: \/\n\nSitemap: [^\n]+$/;
const CARD_DATE = /(<div class="mt-4 pt-4 border-t border-border\/50 flex items-center gap-2 text-xs text-muted-foreground">)<span>([^<]*)<\/span>|(<div class="mt-1 text-xs text-muted-foreground">)([^<]*)<\/div>/g;
const isoOf = (v) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);
const escapeAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c]);

/** `{ body, moved }` — `moved` lists what was derived (`r1:<id>`, `r2:post-dates=<n>`, `r3:robots`); `[]` → unchanged. */
export function deriveBlogSeo1Expected(body, clientModules) {
    if (ROBOTS_LIVE.test(body)) return { body: body.replace("Allow: /\n\n", "Allow: /\nDisallow: /cdn-cgi/\n\n"), moved: ["r3:robots"] };
    const { html, flight } = splitFlight(body);
    if (!flight) return { body, moved: [] };
    const scriptRefs = new Set([...flight.matchAll(/^([a-f0-9]+):I\[(\d+),/gm)]
        .filter((m) => clientModules[m[2]] === NEXT_SCRIPT_MODULE).map((m) => `$L${m[1]}`));
    const inserts = [];
    const postDates = [];
    const collectPosts = (node) => {
        if (node === null || typeof node !== "object") return;
        if (!Array.isArray(node) && Array.isArray(node.prefetchedPosts)) node.prefetchedPosts.forEach((p) => postDates.push(p?.createdAt));
        Object.values(node).forEach(collectPosts);
    };
    /** `parent` = the nearest enclosing element node; `index` = the position in its children array, when there. */
    const visit = (node, parent, index) => {
        if (node === null || typeof node !== "object") return;
        if (Array.isArray(node) && node[0] === "$" && scriptRefs.has(node[1]) && SCHEMA_IDS.includes(node[3]?.id)) {
            const props = node[3];
            assert.deepEqual(Object.keys(props), ["id", "type", "dangerouslySetInnerHTML"], "recorded JSON-LD element props");
            assert.equal(props.type, "application/ld+json");
            assert.ok(parent, "a JSON-LD element must have a parent element in its row");
            assert.equal(index, 0, "the recorded JSON-LD element is the first child of its parent");
            const text = props.dangerouslySetInnerHTML.__html.replace(/</g, "\\u003c");
            node[1] = "script";
            node[3] = { id: props.id, type: props.type, dangerouslySetInnerHTML: { __html: text } };
            inserts.push({ parent, html: `<script id="${props.id}" type="application/ld+json">${text}</script>`, id: props.id });
            return;
        }
        if (Array.isArray(node) && node[0] === "$") { Object.values(node[3] ?? {}).forEach((v) => visit(v, node, undefined)); return; }
        if (Array.isArray(node)) { node.forEach((v, i) => visit(v, parent, i)); return; }
        Object.values(node).forEach((v) => visit(v, parent, undefined));
    };
    const rows = flight.split("\n").map((row) => {
        const m = /^([a-f0-9]+:)([\[{].*)$/.exec(row);
        if (!m) return row; // imports, text rows, error rows and scalar rows stay byte-identical
        let node;
        try { node = JSON.parse(m[2]); } catch { return row; }
        const before = JSON.stringify(node);
        collectPosts(node);
        visit(node, null, undefined);
        return JSON.stringify(node) === before ? row : m[1] + JSON.stringify(node);
    });
    // R2 — the post-grid dates of the HTML, paired in order with the payload's posts.
    const dateSites = [...html.matchAll(CARD_DATE)].length;
    assert.equal(dateSites, postDates.length, "every post-grid date of the HTML pairs with one prefetched post of the payload");
    let dateIndex = 0;
    const dated = [];
    let expectedHtml = html.replace(CARD_DATE, (whole, cardOpen, cardText, listOpen, listText) => {
        const iso = isoOf(postDates[dateIndex++]);
        if (iso === null) return whole;
        dated.push(iso);
        return cardOpen !== undefined ? `${cardOpen}<time dateTime="${iso}">${cardText}</time>` : `${listOpen}<time dateTime="${iso}">${listText}</time></div>`;
    });
    if (inserts.length === 0 && dated.length === 0) return { body, moved: [] };
    for (const { parent, html: element } of inserts) {
        const props = parent[3] ?? {};
        assert.ok(Object.keys(props).every((k) => k === "className" || k === "children"), "the JSON-LD parent carries only className and children");
        const open = `<${parent[1]} class="${escapeAttr(props.className)}">`;
        assert.equal(expectedHtml.split(open).length - 1, 1, `the JSON-LD parent's open tag occurs once: ${open}`);
        expectedHtml = expectedHtml.replace(open, `${open}${element}`);
    }
    // Only stream cuts change in this derived data; the CM1 canonicalisation already joins them.
    const payload = JSON.stringify(rows.join("\n")).replaceAll("<", "\\u003c");
    return { body: `${expectedHtml}<script>self.__next_f.push([1,${payload}])</script>`, moved: [...inserts.map((i) => `r1:${i.id}`), ...(dated.length ? [`r2:post-dates=${dated.length}`] : [])] };
}

export async function readBlogSeo1ExpectedCaptures(dir) {
    const set = await readLanding1ExpectedCaptures(dir);
    return { ...set, captures: set.captures.map((c) => ({ ...c, body: deriveBlogSeo1Expected(c.body, set.clientModules).body })) };
}
