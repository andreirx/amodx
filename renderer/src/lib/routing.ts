"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * BLOG-SEO-1 R4 — which links the two link rewriters (`useTenantUrl().getUrl` below and RenderBlocks' `basePath` function)
 * emit WITHOUT the tenant prefix, so the two agree. Returns the href to emit as it is, or `null` when the caller's
 * internal-path rule (leading `/`, preview prefix) applies.
 *  - A link whose scheme is `http:` or `https:` in any letter case (`Https://x`) → returned with the scheme in lower case.
 *  - A text that starts with `http` but has no such scheme (`http-guide`, a relative reference) → returned unchanged: the
 *    result of the former `startsWith("http")` test, kept (F-BSEO1-HTTP-PREFIX).
 *  - Anything else → `null` (also `mailto:`, `tel:` and `#…`, as before — F-BSEO1-MAILTO).
 */
export function hrefWithoutTenantPrefix(slug: string): string | null {
    const scheme = /^https?:/i.exec(slug);
    if (scheme) return scheme[0].toLowerCase() + slug.slice(scheme[0].length);
    if (slug.startsWith("http")) return slug;
    return null;
}

export function useTenantUrl() {
    const pathname = usePathname(); // e.g. "/_site/client-123/about" or "/about"
    const [cookiePrefix, setCookiePrefix] = useState("");
    useEffect(() => {
        // A preview pathname is authoritative. Do not read or decode an unused cookie.
        if (pathname?.startsWith("/_site/")) return;
        const match = document.cookie.match(/amodx_preview_base=([^;]+)/);
        setCookiePrefix(match ? decodeURIComponent(match[1]) : "");
    }, [pathname]);

    // Detect if we are in the special preview path
    // Pattern: /_site/[tenantId]/...
    let isPreview = pathname?.startsWith("/_site/");
    let prefix = "";

    if (isPreview) {
        const parts = pathname.split("/");
        // parts[0] = empty, parts[1] = _site, parts[2] = tenantId
        if (parts.length >= 3) {
            prefix = `/${parts[1]}/${parts[2]}`; // "/_site/client-123"
        }
    } else {
        // The cookie fallback is browser-only state, read after hydration.
        if (cookiePrefix) {
            prefix = cookiePrefix;
            isPreview = true;
        }
    }

    // Function to rewrite a raw slug to the correct URL
    const getUrl = (slug: string) => {
        if (!slug) return "#";
        const unprefixed = hrefWithoutTenantPrefix(slug);
        if (unprefixed !== null) return unprefixed; // External links (scheme in lower case) and the legacy `http…` text

        // Ensure slug starts with /
        const cleanSlug = slug.startsWith("/") ? slug : `/${slug}`;

        // Prevent double prefixing if slug already has it (edge case)
        if (cleanSlug.startsWith(prefix)) return cleanSlug;

        return `${prefix}${cleanSlug}`;
    };

    return { getUrl, isPreview, prefix };
}
