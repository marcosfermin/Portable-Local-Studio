const https = require("https");

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LocalAIStudio/1.0";

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));
}

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
}

function requestText(url, timeoutMs = 12000, form = null) {
  return new Promise((resolve, reject) => {
    const body = form ? Buffer.from(new URLSearchParams(form).toString()) : null;
    // GET uses https.get (which ends the request itself); POST is only for the Lite form.
    const send = body ? (u, o, cb) => https.request(u, { ...o, method: "POST" }, cb) : https.get;
    const req = send(url, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ...(body ? { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": body.length } : {}),
      },
      timeout: timeoutMs,
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(requestText(new URL(res.headers.location, url).toString(), timeoutMs));
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        reject(new Error(`Search provider returned HTTP ${res.statusCode}`));
        return;
      }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
        if (body.length > 2_000_000) req.destroy(new Error("Search response too large."));
      });
      res.on("end", () => resolve(body));
    });
    req.on("timeout", () => req.destroy(new Error("Search provider timed out.")));
    req.on("error", reject);
    if (body) req.end(body);
  });
}

// DuckDuckGo answers automated-looking traffic with a challenge page instead of results.
function isBotChallenge(html) {
  return /anomaly-modal|anomaly\.js|class="[^"]*anomaly|challenge-form/i.test(html) && !/result__a|result-link/.test(html);
}

function extractDuckDuckGoUrl(rawHref) {
  const href = decodeHtml(rawHref);
  try {
    const parsed = new URL(href, "https://duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    if (uddg) return uddg;
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
  } catch (_) {}
  return "";
}

function parseDuckDuckGoHtml(html, limit) {
  const results = [];
  const resultRegex = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
  let match;
  while ((match = resultRegex.exec(html)) && results.length < limit) {
    const url = extractDuckDuckGoUrl(match[1]);
    const title = stripTags(match[2]);
    const snippet = stripTags(match[3] || match[4] || "");
    if (!url || !title || results.some((item) => item.url === url)) continue;
    results.push({ title, url, snippet, provider: "duckduckgo" });
  }
  return results;
}

function normalizeTimeFilter(timeFilter) {
  const value = String(timeFilter || "any").toLowerCase();
  if (value === "day") return "d";
  if (value === "week") return "w";
  if (value === "month") return "m";
  if (value === "year") return "y";
  return "";
}

async function searchDuckDuckGo(query, options = {}) {
  const limit = Math.max(1, Math.min(10, Number(options.limit) || 5));
  const params = new URLSearchParams({
    q: String(query || "").trim(),
    kl: "us-en",
  });
  const df = normalizeTimeFilter(options.timeFilter);
  if (df) params.set("df", df);
  const html = await requestText(`https://html.duckduckgo.com/html/?${params.toString()}`);
  if (isBotChallenge(html)) throw Object.assign(new Error("DuckDuckGo is rate-limiting searches."), { rateLimited: true });
  return parseDuckDuckGoHtml(html, limit);
}

function parseDuckDuckGoLiteHtml(html, limit) {
  const results = [];
  const linkRegex = /<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]+class=['"]result-link['"]|$)/gi;
  let match;
  while ((match = linkRegex.exec(html)) && results.length < limit) {
    const url = extractDuckDuckGoUrl(match[1]);
    const title = stripTags(match[2]);
    const snippet = stripTags(match[3].match(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/i)?.[1] || "");
    if (!url || !title || /duckduckgo\.com\/y\.js/.test(url) || results.some((item) => item.url === url)) continue;
    results.push({ title, url, snippet, provider: "duckduckgo-lite" });
  }
  return results;
}

async function searchDuckDuckGoLite(query, options = {}) {
  const limit = Math.max(1, Math.min(10, Number(options.limit) || 5));
  const form = { q: String(query || "").trim(), kl: "us-en" };
  const df = normalizeTimeFilter(options.timeFilter);
  if (df) form.df = df;
  const html = await requestText("https://lite.duckduckgo.com/lite/", 12000, form);
  if (isBotChallenge(html)) throw Object.assign(new Error("DuckDuckGo Lite is rate-limiting searches."), { rateLimited: true });
  return parseDuckDuckGoLiteHtml(html, limit);
}

async function searchWikipedia(query, options = {}) {
  const limit = Math.max(1, Math.min(10, Number(options.limit) || 5));
  const params = new URLSearchParams({ action: "query", list: "search", srsearch: query, format: "json", srlimit: String(limit), utf8: "1" });
  const data = JSON.parse(await requestText(`https://en.wikipedia.org/w/api.php?${params.toString()}`));
  return (data?.query?.search || []).map((item) => ({
    title: `${item.title} - Wikipedia`,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`,
    snippet: stripTags(item.snippet || ""),
    provider: "wikipedia",
  }));
}

// Tries DuckDuckGo, then DuckDuckGo Lite, then Wikipedia, so a temporary block on one
// (DuckDuckGo limits bursts of automated searches) doesn't leave chats and research empty.
async function webSearch(query, options = {}) {
  const trimmed = String(query || "").trim();
  if (!trimmed) return [];
  const providers = options.providers || [searchDuckDuckGo, searchDuckDuckGoLite, searchWikipedia];
  const errors = [];
  for (const provider of providers) {
    try {
      const results = await provider(trimmed, options);
      if (results.length) return results;
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length && errors.every((err) => err.rateLimited || /HTTP 4(03|29)/.test(err.message))) {
    throw new Error("Web search is temporarily rate-limited. Wait a few minutes and try again.");
  }
  if (errors.length === providers.length) throw errors[0];
  return [];
}

module.exports = {
  parseDuckDuckGoHtml,
  parseDuckDuckGoLiteHtml,
  isBotChallenge,
  searchDuckDuckGoLite,
  searchWikipedia,
  webSearch,
};
