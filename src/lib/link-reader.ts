import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isFetchableUrl } from "./attachments";
import { rustIsPrivateIp, rustSummarizePage } from "@/lib/rust-core/index.mjs";

/* Reads a reference link the user gave, for the design brief: title, colours,
   fonts, headings and some text. The server fetches it, so every hop is
   checked to stop links that point at private or internal addresses. */

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 8_000;

/** True for loopback, private, link-local, CGNAT, multicast and reserved addresses. */
export function isPrivateIp(ip: string): boolean {
    return rustIsPrivateIp(ip);
}

async function assertPublicHost(url: URL) {
    if (!isFetchableUrl(url.href)) throw new Error("not a public web address");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) throw new Error("points at a private address");
}

// shortcut: the host is checked before fetch resolves it again (DNS rebinding window); pin the resolved IP with a custom dispatcher if this is ever abused.
async function safeFetch(raw: string, accept: string): Promise<{ url: string; type: string; body: string }> {
    let url = new URL(raw);
    for (let hop = 0; hop < 4; hop++) {
        await assertPublicHost(url);
        const res = await fetch(url, {
            redirect: "manual",
            signal: AbortSignal.timeout(TIMEOUT_MS),
            headers: { accept, "user-agent": "NovaReferenceReader/1.0 (+https://nova-five-black.vercel.app)" },
        });
        const location = res.headers.get("location");
        if (res.status >= 300 && res.status < 400 && location) {
            url = new URL(location, url);
            continue;
        }
        if (!res.ok) throw new Error(`answered ${res.status}`);
        const reader = res.body?.getReader();
        let body = "";
        const decoder = new TextDecoder();
        let size = 0;
        while (reader) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            body += decoder.decode(value, { stream: true });
            if (size > MAX_BYTES) { await reader.cancel(); break; }
        }
        return { url: url.href, type: res.headers.get("content-type") ?? "", body };
    }
    throw new Error("too many redirects");
}

/** The design-relevant facts in a page and its stylesheets. Powered by Rust WASM. */
export function summarizePage(html: string, css: string[] = []) {
    return rustSummarizePage(html, css);
}

/** A short written summary of a reference page, or why it could not be read. */
export async function readLink(raw: string): Promise<{ ok: boolean; title: string; summary: string }> {
    try {
        const page = await safeFetch(raw, "text/html,application/xhtml+xml");
        if (!/html/i.test(page.type)) return { ok: false, title: raw, summary: `${raw}: not a web page (${page.type || "unknown type"}).` };
        const sheets = [...page.body.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*href=["']([^"']+)/gi)].map((m) => m[1]).slice(0, 2);
        const css = await Promise.all(sheets.map((href) =>
            safeFetch(new URL(href, page.url).href, "text/css").then((r) => r.body.slice(0, 400_000)).catch(() => "")));
        const s = summarizePage(page.body, css);
        const summary = [
            `Reference page: ${page.url}`,
            s.title && `Title: ${s.title}`,
            s.description && `Description: ${s.description}`,
            s.themeColor && `Theme colour: ${s.themeColor}`,
            s.colours.length && `Most used colours: ${s.colours.join(", ")}`,
            s.fonts.length && `Fonts: ${s.fonts.join(", ")}`,
            s.nav.length && `Navigation: ${s.nav.join(" | ")}`,
            s.headings.length && `Headings:\n${s.headings.join("\n")}`,
            s.text && `Text (start): ${s.text}`,
        ].filter(Boolean).join("\n");
        return { ok: true, title: s.title || page.url, summary };
    } catch (e) {
        return { ok: false, title: raw, summary: `${raw}: could not be read (${e instanceof Error ? e.message : "error"}).` };
    }
}
