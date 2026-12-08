import { getTenantConfig } from "@/lib/dynamo";
import { NextResponse } from "next/server";

export async function GET(
    request: Request,
    { params }: { params: Promise<{ siteId: string }> }
) {
    const { siteId } = await params;
    const config = await getTenantConfig(siteId);

    if (!config) return new NextResponse("User-agent: *\nDisallow: /", { status: 404 });

    const baseUrl = `https://${config.domain}`; // Assuming domain is the public URL
    const isLive = config.status === "LIVE";

    // BLOG-SEO-1 R3: `/cdn-cgi/` is Cloudflare's path on a proxied tenant domain (e.g. its e-mail obfuscation rewrites
    // every `mailto:` link to `/cdn-cgi/l/email-protection#…`, which answers 404 to a crawler); never a page of ours.
    // The non-LIVE answer's `Disallow: /` already covers it (a robots rule is a path prefix).
    const rules = isLive
        ? `User-agent: *\nAllow: /\nDisallow: /cdn-cgi/\n\nSitemap: ${baseUrl}/sitemap.xml`
        : `User-agent: *\nDisallow: /`;

    return new NextResponse(rules, {
        headers: { "Content-Type": "text/plain" },
    });
}
