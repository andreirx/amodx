import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { URL_PREFIX_DEFAULTS, blockStrings, resolveLocaleStrings } from "@amodx/shared";

/**
 * BLOG-SEO-1 (docs/slices/blog-seo-1.md) — server renders of the real `SitePage`, `ProductByIdPage`, `RenderBlocks` and
 * `FaqRender`, asserted on the HTML STRING.
 *
 * `next/script` is mocked to write a `<script data-next-script …>` element with its props. On the real server that
 * component writes NO element (the tag is added in the browser after hydration; O1). So:
 *  - the "pin" rows read the JSON-LD element with or without the marker: they hold today's JSON text and passed on the
 *    untouched tree (1b03362, EXECUTED) and must pass unchanged after R1 (the JSON object is byte-equal);
 *  - the R1 rows require the element WITHOUT the marker — a plain `<script>` that the server writes — and the `<` escape.
 * R4: the two internal/external decisions (`useTenantUrl().getUrl` through a paragraph link mark; RenderBlocks' `basePath`
 * function through a block's `ctaLink`). Pins for every other link kind (today's output, F-BSEO1-MAILTO,
 * F-BSEO1-HTTP-PREFIX) plus the R4 rows.
 */

const dynamo = vi.hoisted(() => ({
    getTenantConfig: vi.fn(), getContentBySlug: vi.fn(), getPosts: vi.fn(async () => []),
    getProductBySlug: vi.fn(), getCategoryBySlug: vi.fn(), getProductsByCategory: vi.fn(), getAllCategories: vi.fn(async () => []),
    getActiveProducts: vi.fn(), getCatalogListing: vi.fn(), searchProducts: vi.fn(), getDeliveryConfig: vi.fn(),
    getOrderForCustomer: vi.fn(), getProductReviews: vi.fn(async () => ({ items: [], averageRating: 0, totalReviews: 0 })), getSiteReviews: vi.fn(),
    getProductById: vi.fn(), hasActivePopups: vi.fn(async () => false), getActiveCategoriesByIds: vi.fn(async () => []), getFormBySlug: vi.fn(async () => null),
    getTranslationSetMembers: vi.fn(), isTranslationKey: vi.fn(() => false), listedAlternates: vi.fn(),
}));
const nav = vi.hoisted(() => ({ pathname: "/" }));
(globalThis as any).__react = React;
vi.mock("@/lib/dynamo", () => dynamo);
vi.mock("@/lib/customer-api", () => ({ getOrderForCustomer: vi.fn(async () => null) }));
vi.mock("next/navigation", () => ({
    permanentRedirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); },
    notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
    redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); },
    usePathname: () => nav.pathname,
}));
vi.mock("next-auth/jwt", () => ({ decode: vi.fn(async () => null) }));
vi.mock("next/script", () => ({ default: (p: any) => (globalThis as any).__react.createElement("script", { "data-next-script": "", ...p }) }));
vi.mock("next/link", () => ({
    default: ({ href, children, ...rest }: any) => (globalThis as any).__react.createElement("a", { href: typeof href === "string" ? href : "#", ...rest }, children),
}));
// Every plugin block renders as a probe that prints the link it was given (RenderBlocks rewrites `ctaLink` with its getUrl).
vi.mock("next/dynamic", () => ({ default: () => (props: any) => (globalThis as any).__react.createElement("block-probe", { "data-cta": props.attrs?.ctaLink ?? "" }) }));
vi.mock("@/components/CommentsSection", () => ({ CommentsSection: () => null }));
vi.mock("@/components/ThemeInjector", () => ({ ThemeInjector: () => null }));
vi.mock("@/components/SearchBar", () => ({ SearchBar: () => null }));
vi.mock("@/components/InterestShortlist", () => ({ InterestToggle: () => null, InterestListPage: () => null, InterestWidget: () => null }));
vi.mock("@/components/AddToCartButton", () => ({ AddToCartButton: () => null }));
vi.mock("@/components/ProductImageGallery", () => ({ ProductImageGallery: () => null }));

import { SitePage, buildSitePageMetadata } from "@/components/SitePage";
import { ProductByIdPage } from "@/components/ProductByIdPage";
import { RenderBlocks } from "@/components/RenderBlocks";
import { FaqRender } from "../../../packages/plugins/src/faq/FaqRender";
import { PostGridRender } from "../../../packages/plugins/src/post-grid/PostGridRender";

const STRINGS = {} as any;

function tenant(extra: Record<string, unknown> = {}) {
    return {
        id: "t1", name: "Atelier", description: "Tenant description", domain: "t1.test", status: "LIVE", header: {}, navLinks: [], footerLinks: [],
        theme: {}, integrations: {}, urlPrefixes: URL_PREFIX_DEFAULTS, commerceEnabled: true, catalogMode: false, logo: "https://img.test/logo.png", ...extra,
    };
}
function page(extra: Record<string, unknown> = {}) {
    return {
        id: "c1", nodeId: "n1", slug: "/about", title: "About us", status: "Published", accessPolicy: { type: "Public" },
        commentsMode: "Hidden", hideSharing: true, blocks: [], author: "Ana", createdAt: "2026-03-04T10:00:00.000Z",
        updatedAt: "2026-05-06T11:00:00.000Z", tags: [], ...extra,
    };
}
const PRODUCT = {
    id: "p1", slug: "oak", title: "Oak plank", description: "Solid oak.", status: "active", price: "10", currency: "USD",
    availability: "in_stock", condition: "new", imageLink: "https://img.test/oak.jpg", categoryIds: [],
};

async function contentHtml(slug: string[], content: Record<string, unknown>, config = tenant()) {
    dynamo.getTenantConfig.mockResolvedValue(config);
    dynamo.getContentBySlug.mockResolvedValue(content);
    return renderToStaticMarkup((await SitePage({ siteId: "t1", slug, preview: false, basePath: "", sessionToken: null, query: {}, cacheable: true })) as any);
}
async function productHtml(product: Record<string, unknown> = PRODUCT) {
    dynamo.getTenantConfig.mockResolvedValue(tenant());
    dynamo.getProductBySlug.mockResolvedValue(product);
    return renderToStaticMarkup((await SitePage({ siteId: "t1", slug: ["product", "oak"], preview: false, basePath: "", sessionToken: null, query: {}, cacheable: true })) as any);
}
async function productByIdHtml(product: Record<string, unknown> = PRODUCT) {
    dynamo.getTenantConfig.mockResolvedValue(tenant());
    dynamo.getProductById.mockResolvedValue(product);
    return renderToStaticMarkup((await ProductByIdPage({ siteId: "t1", productId: "p1", preview: false, cacheable: true })) as any);
}

/** Every `<script … type="application/ld+json" …>text</script>` of the HTML: its attribute text and its raw text. */
function jsonLdElements(html: string): { attrs: string; text: string }[] {
    return [...html.matchAll(/<script([^>]*type="application\/ld\+json"[^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({ attrs: m[1], text: m[2] }));
}
/** The single JSON-LD element with `id`; fails if absent or repeated. */
function jsonLd(html: string, id: string) {
    const found = jsonLdElements(html).filter((e) => e.attrs.includes(`id="${id}"`));
    expect(found).toHaveLength(1);
    return found[0];
}

beforeEach(() => { vi.clearAllMocks(); nav.pathname = "/"; });

// ── Pins: today's JSON text, byte for byte (the R1 contract "content byte-equal") ────────────────────────────────────
describe("pins — the JSON-LD text of every emitter is today's", () => {
    it("content page without schemaType: WebPage", async () => {
        const { text } = jsonLd(await contentHtml(["about"], page()), "json-ld-schema");
        expect(text).toBe('{"@context":"https://schema.org","@type":"WebPage","name":"About us","description":"Tenant description","url":"https://t1.test/about"}');
    });
    it("home without schemaType: the tenant type (default Organization, logo; no contact point without an email)", async () => {
        const { text } = jsonLd(await contentHtml([], page({ slug: "/" })), "json-ld-schema");
        expect(text).toBe('{"@context":"https://schema.org","@type":"Organization","name":"About us","description":"Tenant description","url":"https://t1.test","logo":"https://img.test/logo.png"}');
    });
    it("page with schemaType Article: the Article branch with the stored dates; author = the tenant as Organization (ruling after review 2 — was Person content.author)", async () => {
        const { text } = jsonLd(await contentHtml(["about"], page({ schemaType: "Article", seoDescription: "A post." })), "json-ld-schema");
        expect(text).toBe('{"@context":"https://schema.org","@type":"Article","name":"About us","description":"A post.","url":"https://t1.test/about","headline":"About us","image":[],"datePublished":"2026-03-04T10:00:00.000Z","dateModified":"2026-05-06T11:00:00.000Z","author":{"@type":"Organization","name":"Atelier"}}');
    });
    it("page with another schemaType (SoftwareApplication)", async () => {
        const { text } = jsonLd(await contentHtml(["about"], page({ schemaType: "SoftwareApplication" })), "json-ld-schema");
        expect(text).toBe('{"@context":"https://schema.org","@type":"SoftwareApplication","name":"About us","description":"Tenant description","url":"https://t1.test/about","applicationCategory":"BusinessApplication","operatingSystem":"Cloud/Web","offers":{"@type":"Offer","price":"0","priceCurrency":"USD"}}');
    });
    it("product page by slug", async () => {
        const { text } = jsonLd(await productHtml(), "product-schema");
        expect(text).toBe('{"@context":"https://schema.org","@type":"Product","name":"Oak plank","description":"Solid oak.","image":"https://img.test/oak.jpg","offers":{"@type":"Offer","price":"10","priceCurrency":"USD","availability":"https://schema.org/InStock"}}');
    });
    it("product page by id", async () => {
        const { text } = jsonLd(await productByIdHtml(), "product-schema");
        expect(text).toBe('{"@context":"https://schema.org/","@type":"Product","name":"Oak plank","image":["https://img.test/oak.jpg"],"description":"Solid oak.","sku":"p1","brand":{"@type":"Brand","name":"Atelier"},"offers":{"@type":"Offer","url":"https://t1.test/products/p1","priceCurrency":"USD","price":"10","availability":"https://schema.org/InStock","itemCondition":"https://schema.org/NewCondition"}}');
    });
    it("faq block: FAQPage, already a plain server-rendered element", () => {
        const html = renderToStaticMarkup(React.createElement(FaqRender, { attrs: { headline: "FAQ", items: [{ id: "q1", question: "Why?", answer: "Because." }] } }));
        const [el] = jsonLdElements(html);
        expect(el.text).toBe('{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Why?","acceptedAnswer":{"@type":"Answer","text":"Because."}}]}');
        expect(el.attrs).not.toContain("data-next-script");
    });
});

// ── R2 (ruling BLOG-SEO-1-POST-RULE): post = effective schema type `Article` ─────────────────────────────────────────
async function contentMeta(content: Record<string, unknown>, slug: string[] = ["about"], config = tenant()): Promise<any> {
    dynamo.getTenantConfig.mockResolvedValue(config);
    dynamo.getContentBySlug.mockResolvedValue(content);
    return buildSitePageMetadata({ siteId: "t1", slug, query: {} });
}
/** Today's openGraph object of a non-post page (1b03362 metadata.ts:85-95), for the fixture page and tenant. */
const WEBSITE_OG = { title: "About us", description: undefined, url: "https://t1.test/about", type: "website", images: [{ url: "https://img.test/logo.png" }], siteName: "Atelier" };

describe("pins — a page that is not a post keeps today's Open Graph object (passed on 1b03362 for the type, EXECUTED)", () => {
    for (const [label, extra] of [["no schemaType", {}], ["schemaType WebPage", { schemaType: "WebPage" }], ["schemaType SoftwareApplication (another type)", { schemaType: "SoftwareApplication" }], ["schemaType null", { schemaType: null }]] as const) {
        it(`${label}: og:type website, no article times, the whole object as before`, async () => {
            const meta = await contentMeta(page(extra));
            expect(meta.openGraph).toStrictEqual(WEBSITE_OG);
        });
    }
});

describe("R2 — a post (effective schema type Article): og:type article with its dates; JSON-LD unchanged (pin above)", () => {
    const og = async (extra: Record<string, unknown>, slug?: string[], config?: any) => (await contentMeta(page({ schemaType: "Article", ...extra }), slug, config)).openGraph;
    it("valid createdAt and updatedAt → published and modified times as ISO 8601; the rest of the object as a page's", async () => {
        expect(await og({})).toStrictEqual({ ...WEBSITE_OG, type: "article", publishedTime: "2026-03-04T10:00:00.000Z", modifiedTime: "2026-05-06T11:00:00.000Z" });
    });
    it("updatedAt absent → modifiedTime = createdAt", async () => {
        const o = await og({ updatedAt: undefined });
        expect([o.publishedTime, o.modifiedTime]).toEqual(["2026-03-04T10:00:00.000Z", "2026-03-04T10:00:00.000Z"]);
    });
    it("a valid date that is not in ISO form is written as ISO 8601", async () => {
        const o = await og({ createdAt: "2026-03-04", updatedAt: "May 6, 2026 11:00:00 GMT" });
        expect([o.publishedTime, o.modifiedTime]).toEqual(["2026-03-04T00:00:00.000Z", "2026-05-06T11:00:00.000Z"]);
    });
    it("date absent → no date marks (og:type article stays)", async () => {
        const o = await og({ createdAt: undefined, updatedAt: undefined });
        expect(o.type).toBe("article");
        expect(o).not.toHaveProperty("publishedTime");
        expect(o).not.toHaveProperty("modifiedTime");
    });
    it("date malformed → no date marks, never \"Invalid Date\"; a malformed updatedAt falls back to a valid createdAt", async () => {
        const bad = await og({ createdAt: "not a date", updatedAt: "2026-02-30T99:00:00Z" });
        expect(bad).not.toHaveProperty("publishedTime");
        expect(bad).not.toHaveProperty("modifiedTime");
        expect(JSON.stringify(bad)).not.toContain("Invalid");
        const half = await og({ updatedAt: "garbage" });
        expect([half.publishedTime, half.modifiedTime]).toEqual(["2026-03-04T10:00:00.000Z", "2026-03-04T10:00:00.000Z"]);
    });
    it("no `authors`, even with content.author set (ruling BLOG-SEO-1-AUTHOR = A)", async () => {
        expect(await og({ author: "c0ffee00-user-sub" })).not.toHaveProperty("authors");
    });
    it("an id-like content.author is in no public output: server HTML, RSC element tree (the props the flight payload carries), metadata; the JSON-LD author is the tenant name", async () => {
        for (const author of ["3f2b9c1e-7a4d-4e8b-9c0f-1a2b3c4d5e6f", "system-robot", "wordpress-importer"]) {
            for (const slug of [["about"], []]) {
                const content = page({ schemaType: "Article", author, slug: slug.length ? "/about" : "/" });
                dynamo.getTenantConfig.mockResolvedValue(tenant());
                dynamo.getContentBySlug.mockResolvedValue(content);
                const tree = await SitePage({ siteId: "t1", slug, preview: false, basePath: "", sessionToken: null, query: {}, cacheable: true });
                const seen = new WeakSet();
                const treeText = JSON.stringify(tree, (_k, v) => {
                    if (typeof v === "function" || typeof v === "symbol") return undefined;
                    if (v && typeof v === "object") { if (seen.has(v)) return undefined; seen.add(v); }
                    return v;
                });
                const html = renderToStaticMarkup(tree as any);
                const meta = JSON.stringify(await buildSitePageMetadata({ siteId: "t1", slug, query: {} }));
                // The scanner reaches the element props (the JSON-LD element and the page title are in the tree text).
                expect(treeText).toContain("json-ld-schema");
                expect(treeText).toContain("About us");
                for (const [where, text] of [["html", html], ["rsc tree", treeText], ["metadata", meta]]) expect(text, `${author} ${where}`).not.toContain(author);
                expect(JSON.parse(jsonLd(html, "json-ld-schema").text).author).toEqual({ "@type": "Organization", name: "Atelier" });
            }
        }
    });
    it("the effective type decides, as the JSON-LD: home of a tenant whose type is Article → article; an explicit page type wins", async () => {
        const articleTenant = tenant({ schemaType: "Article" });
        expect((await contentMeta(page({ slug: "/" }), [], articleTenant)).openGraph.type).toBe("article");
        expect((await contentMeta(page({ slug: "/", schemaType: "WebPage" }), [], articleTenant)).openGraph.type).toBe("website");
        expect((await contentMeta(page(), ["about"], articleTenant)).openGraph.type).toBe("website");
    });
    it("the JSON-LD @type of the same three cases agrees (one rule: effectiveSchemaType)", async () => {
        const articleTenant = tenant({ schemaType: "Article" });
        const typeOf = async (content: any, slug: string[]) => JSON.parse(jsonLd(await contentHtml(slug, content, articleTenant), "json-ld-schema").text)["@type"];
        expect(await typeOf(page({ slug: "/" }), [])).toBe("Article");
        expect(await typeOf(page({ slug: "/", schemaType: "WebPage" }), [])).toBe("WebPage");
        expect(await typeOf(page(), ["about"])).toBe("WebPage");
    });
});

// ── R2: the post-grid card date (the only visible post date) ────────────────────────────────────────────────────────
describe("R2 — the post grid's date is <time dateTime=ISO> with today's text; absent or malformed → today's markup", () => {
    const STRINGS_EN = blockStrings(resolveLocaleStrings({ locale: "en-US" }), { catalogMode: false });
    const grid = (createdAt: unknown, layout: "grid" | "list") => renderToStaticMarkup(React.createElement(PostGridRender, {
        attrs: { layout, prefetchedPosts: [{ id: "p", title: "Post", slug: "/post", createdAt }], serverDomain: "t1.test" }, strings: STRINGS_EN,
    }));
    const text = (v: unknown) => new Date(v as any).toLocaleDateString(undefined);
    const CARD = '<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground">';
    const LIST = '<div class="mt-1 text-xs text-muted-foreground">';
    it("valid → card: the <span> becomes <time dateTime> with the same text; list: <time> inside the same <div>", () => {
        const v = "2026-02-01T09:30:00.000Z";
        expect(grid(v, "grid")).toContain(`${CARD}<time dateTime="2026-02-01T09:30:00.000Z">${text(v)}</time></div>`);
        expect(grid(v, "list")).toContain(`${LIST}<time dateTime="2026-02-01T09:30:00.000Z">${text(v)}</time></div>`);
    });
    it("valid, not ISO in storage → dateTime is ISO 8601", () => {
        expect(grid("2026-02-01", "grid")).toContain('<time dateTime="2026-02-01T00:00:00.000Z">');
    });
    for (const [label, v] of [["absent", undefined], ["malformed", "not a date"]] as const) {
        it(`${label} → no <time>, today's markup and text ("Invalid Date", as today)`, () => {
            const g = grid(v, "grid");
            expect(g).toContain(`${CARD}<span>Invalid Date</span></div>`);
            expect(g).not.toContain("<time");
            const l = grid(v, "list");
            expect(l).toContain(`${LIST}Invalid Date</div>`);
            expect(l).not.toContain("<time");
        });
    }
});

// ── R1: a plain element the server writes; `<` escaped ───────────────────────────────────────────────────────────────
describe("R1 — every JSON-LD block is a server-written <script type=application/ld+json>", () => {
    it("content, product by slug and product by id: the element is a plain <script> (not next/script), once per page", async () => {
        for (const [html, id] of [[await contentHtml(["about"], page()), "json-ld-schema"], [await productHtml(), "product-schema"], [await productByIdHtml(), "product-schema"]] as const) {
            expect(jsonLd(html, id).attrs).not.toContain("data-next-script");
            expect(jsonLdElements(html)).toHaveLength(1);
        }
    });
    it("a title holding </script> cannot close the element: `<` is written as \\u003c and the JSON parses back to the title", async () => {
        const title = "Tips </script><script>alert(1)</script> & <b>";
        const cases = [
            [await contentHtml(["about"], page({ title })), "json-ld-schema", "name"],
            [await productHtml({ ...PRODUCT, title }), "product-schema", "name"],
            [await productByIdHtml({ ...PRODUCT, title }), "product-schema", "name"],
        ] as const;
        for (const [html, id, key] of cases) {
            const { text } = jsonLd(html, id);
            expect(text).not.toContain("<");
            expect(text).toContain("\\u003c/script>");
            expect(JSON.parse(text)[key]).toBe(title);
        }
        const faq = renderToStaticMarkup(React.createElement(FaqRender, { attrs: { items: [{ id: "q", question: title, answer: "</script>" }] } }));
        const [el] = jsonLdElements(faq);
        expect(el.text).not.toContain("<");
        expect(JSON.parse(el.text).mainEntity[0]).toEqual({ "@type": "Question", name: title, acceptedAnswer: { "@type": "Answer", text: "</script>" } });
    });
    it("the restricted-access shell still has no JSON-LD (unchanged)", async () => {
        const html = await contentHtml(["about"], page({ accessPolicy: { type: "LoginRequired" } }));
        expect(jsonLdElements(html)).toHaveLength(0);
    });
});

// ── R4 and the pins of every other link kind, at both decision sites ────────────────────────────────────────────────
/** The href the paragraph link mark gets (useTenantUrl().getUrl) under the current `nav.pathname`. */
function paragraphHref(href: string): string {
    const html = renderToStaticMarkup(React.createElement(RenderBlocks, {
        blocks: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] }] }], strings: STRINGS,
    }));
    const m = html.match(/<a href="([^"]*)"/);
    if (!m) throw new Error(`no link in ${html}`);
    return m[1].replace(/&amp;/g, "&");
}
/** The `ctaLink` a block gets from RenderBlocks' `basePath` function. */
function blockLink(link: string, basePath = "/_site/t1"): string {
    const html = renderToStaticMarkup(React.createElement(RenderBlocks, { blocks: [{ type: "cta", attrs: { ctaLink: link } }], basePath, strings: STRINGS }));
    const m = html.match(/data-cta="([^"]*)"/);
    if (!m) throw new Error(`no probe in ${html}`);
    return m[1].replace(/&amp;/g, "&");
}

describe("pins — every link kind other than an http(s) scheme keeps today's output", () => {
    // [authored text, paragraph (no preview), paragraph (preview path), block under basePath /_site/t1]
    const ROWS: [string, string, string, string][] = [
        ["mailto:a@b.test", "/mailto:a@b.test", "/_site/t1/mailto:a@b.test", "/_site/t1/mailto:a@b.test"],
        ["tel:+40123", "/tel:+40123", "/_site/t1/tel:+40123", "/_site/t1/tel:+40123"],
        ["#top", "/#top", "/_site/t1/#top", "/_site/t1/#top"],
        ["about", "/about", "/_site/t1/about", "/_site/t1/about"],
        ["/about", "/about", "/_site/t1/about", "/_site/t1/about"],
        ["/_site/t1/about", "/_site/t1/about", "/_site/t1/about", "/_site/t1/about"],
        ["Http-guide", "/Http-guide", "/_site/t1/Http-guide", "/_site/t1/Http-guide"],
        ["http-guide", "http-guide", "http-guide", "http-guide"],
        ["https://github.com/a/B", "https://github.com/a/B", "https://github.com/a/B", "https://github.com/a/B"],
        ["http://example.test/x", "http://example.test/x", "http://example.test/x", "http://example.test/x"],
    ];
    for (const [input, plain, preview, block] of ROWS) {
        it(JSON.stringify(input), () => {
            nav.pathname = "/about";
            expect(paragraphHref(input)).toBe(plain);
            nav.pathname = "/_site/t1/about";
            expect(paragraphHref(input)).toBe(preview);
            expect(blockLink(input)).toBe(block);
        });
    }
    it('an empty block link stays empty (RenderBlocks rewrites a non-empty link only)', () => {
        expect(blockLink("")).toBe("");
    });
});

describe("R4 — an http: or https: scheme in any letter case is external, written with the scheme in lower case", () => {
    const ROWS: [string, string][] = [
        ["Https://github.com/a/B", "https://github.com/a/B"],
        ["HTTPS://GitHub.com/A", "https://GitHub.com/A"],
        ["Http://example.test/x?q=1#f", "http://example.test/x?q=1#f"],
        ["hTTp://example.test", "http://example.test"],
        ["HTTPS:example.test", "https:example.test"],
    ];
    for (const [input, out] of ROWS) {
        it(`${input} → ${out} at both decision sites`, () => {
            nav.pathname = "/about";
            expect(paragraphHref(input)).toBe(out);
            nav.pathname = "/_site/t1/about";
            expect(paragraphHref(input)).toBe(out);
            expect(blockLink(input)).toBe(out);
        });
    }
});

// ── R3: robots.txt ───────────────────────────────────────────────────────────────────────────────────────────────────
describe("R3 — robots.txt keeps /cdn-cgi/ out of the crawl", () => {
    async function robots(config: Record<string, unknown> | null) {
        dynamo.getTenantConfig.mockResolvedValue(config);
        const { GET } = await import("@/app/[siteId]/robots.txt/route");
        const res = await GET(new Request("https://t1.test/robots.txt"), { params: Promise.resolve({ siteId: "t1" }) });
        return { status: res.status, type: res.headers.get("content-type"), body: await res.text() };
    }
    it("LIVE tenant: every former line kept, `Disallow: /cdn-cgi/` added to the one group (for all agents)", async () => {
        expect(await robots(tenant())).toEqual({ status: 200, type: "text/plain", body: "User-agent: *\nAllow: /\nDisallow: /cdn-cgi/\n\nSitemap: https://t1.test/sitemap.xml" });
    });
    it("non-LIVE tenant: unchanged (`Disallow: /` already covers /cdn-cgi/)", async () => {
        expect(await robots(tenant({ status: "STAGING" }))).toEqual({ status: 200, type: "text/plain", body: "User-agent: *\nDisallow: /" });
    });
    it("unknown host: unchanged (404, `Disallow: /`)", async () => {
        const r = await robots(null);
        expect([r.status, r.body]).toEqual([404, "User-agent: *\nDisallow: /"]);
    });
});
