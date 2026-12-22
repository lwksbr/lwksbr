// Adds link-preview tags (WhatsApp, Facebook, Telegram, X, etc.) to every HTML page on the site,
// including pages added in future. Each page's own <title> and <meta name="description"> are used;
// a page that already has its own og:/twitter: tag keeps it. Anything that is not an HTML page,
// and every /api/* request, passes through untouched.

const SITE_NAME = "GMCKS Lightworkers Brahamaputra";
// Square 800x800 copy of images/lwks-ph-comb-logo.png with the whole logo inside it: WhatsApp shows
// previews as a square thumbnail and crops the middle out of wide images.
const IMAGE_PATH = "/images/lwks-ph-comb-logo-square.jpg";
const IMAGE_WIDTH = "800";
const IMAGE_HEIGHT = "800";
const DEFAULT_DESCRIPTION = "Pranic Healing and Arhatic Yoga Centre, Guwahati. Classes, healings and services by GMCKS Lightworkers Brahamaputra.";

export async function onRequest(context) {
  const response = await context.next();
  try {
    const url = new URL(context.request.url);
    if (context.request.method !== "GET" || response.status !== 200) return response;
    if (url.pathname.startsWith("/api/")) return response;
    if (!(response.headers.get("content-type") || "").includes("text/html")) return response;

    const page = { title: "", description: "", present: new Set() };
    return new HTMLRewriter()
      .on("head title", { text(chunk) { page.title += chunk.text; } })
      .on("head meta", {
        element(el) {
          const key = (el.getAttribute("property") || el.getAttribute("name") || "").trim().toLowerCase();
          if (!key) return;
          page.present.add(key);
          if (key === "description") page.description = el.getAttribute("content") || "";
        },
      })
      .on("head", {
        element(el) {
          el.onEndTag((end) => { end.before(previewTags(page, url), { html: true }); });
        },
      })
      .transform(response);
  } catch (error) {
    console.error("Link preview tags were not added.", error);
    return response;
  }
}

/** Builds the tags the page does not already have. */
export function previewTags(page, url) {
  const title = previewTitle(page.title);
  const description = tidy(decodeEntities(page.description)) || DEFAULT_DESCRIPTION;
  const image = url.origin + IMAGE_PATH;
  const tags = [
    ["name", "description", description],
    ["property", "og:type", "website"],
    ["property", "og:site_name", SITE_NAME],
    ["property", "og:title", title],
    ["property", "og:description", description],
    ["property", "og:url", url.origin + url.pathname],
    ["property", "og:image", image],
    ["property", "og:image:secure_url", image],
    ["property", "og:image:type", "image/jpeg"],
    ["property", "og:image:width", IMAGE_WIDTH],
    ["property", "og:image:height", IMAGE_HEIGHT],
    ["property", "og:image:alt", "Lightworkers and Pranic Healing logos"],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", title],
    ["name", "twitter:description", description],
    ["name", "twitter:image", image],
  ];
  return "\n" + tags
    .filter(([, key]) => !page.present.has(key))
    .map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeAttr(value)}">`)
    .join("\n") + "\n";
}

/** "Bank Transfer | Lightworkers Brahamaputra" -> "Bank Transfer | GMCKS Lightworkers Brahamaputra". */
export function previewTitle(rawTitle) {
  const title = tidy(decodeEntities(rawTitle));
  if (!title) return SITE_NAME;
  const name = tidy(title.split("|")[0]);
  return name && name !== title ? `${name} | ${SITE_NAME}` : title === SITE_NAME ? title : `${title} | ${SITE_NAME}`;
}

function tidy(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function escapeAttr(text) {
  return String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
