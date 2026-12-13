import express from "express";
import { Readable } from "stream";
import { fetchAndMergeChannels, getCategoriesWithCounts } from "../services/iptvService.js";

const router = express.Router();

// Production mein yahan apne IPTV hosts ki list daalo, warna ye open proxy ban jayega.
// Khali array = sab hosts allowed (sirf development ke liye).
const ALLOWED_HOSTS = []; // e.g. ["149.100.11.252", "170.83.49.66"]

router.get("/categories", async (req, res) => {
  try { res.json(await getCategoriesWithCounts()); } catch (e) { res.status(500).json({ error: "Failed" }); }
});

router.get("/channels", async (req, res) => {
  try {
    let channels = await fetchAndMergeChannels();
    const { category, country, language, search, page = 1, limit = 50 } = req.query;

    if (category && !["All Channels", "Favorites", "Recently Watched"].includes(category)) {
      if (category === "Indian TV") channels = channels.filter(c => c.country === "IN");
      else if (category === "International") channels = channels.filter(c => c.country !== "IN");
      else channels = channels.filter(c => c.category.toLowerCase() === category.toLowerCase());
    }

    if (country && country !== "All") channels = channels.filter(c => c.country === country.toUpperCase());
    if (language && language !== "All") channels = channels.filter(c => c.language === language.toLowerCase());
    if (search) {
      const q = search.toLowerCase();
      channels = channels.filter(c => c.name.toLowerCase().includes(q));
    }

    const total = channels.length;
    const startIndex = (Number(page) - 1) * Number(limit);
    res.json({ total, page: Number(page), totalPages: Math.ceil(total / limit), channels: channels.slice(startIndex, startIndex + Number(limit)) });
  } catch (e) { res.status(500).json({ error: "Failed" }); }
});

router.get("/countries", async (req, res) => {
  try {
    const channels = await fetchAndMergeChannels();
    res.json([...new Set(channels.map(c => c.country))].filter(Boolean).sort());
  } catch (e) { res.status(500).json({ error: "Failed" }); }
});

router.get("/languages", async (req, res) => {
  try {
    const channels = await fetchAndMergeChannels();
    res.json([...new Set(channels.map(c => c.language))].filter(Boolean).sort());
  } catch (e) { res.status(500).json({ error: "Failed" }); }
});

// ===================== STREAM PROXY (CORS + mixed content fix) =====================
// Use: GET /api/live/proxy?url=<encoded stream url>
router.get("/proxy", async (req, res) => {
  const target = req.query.url;

  if (!target || !/^https?:\/\//i.test(target)) {
    return res.status(400).send("Invalid url");
  }

  let targetUrl;
  try {
    targetUrl = new URL(target);
  } catch {
    return res.status(400).send("Invalid url");
  }

  if (ALLOWED_HOSTS.length && !ALLOWED_HOSTS.includes(targetUrl.hostname)) {
    return res.status(403).send("Host not allowed");
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  res.on("close", () => ctrl.abort());

  try {
    const headers = { "User-Agent": "Mozilla/5.0" };
    if (req.headers.range) headers.Range = req.headers.range;

    const r = await fetch(target, { signal: ctrl.signal, redirect: "follow", headers });
    clearTimeout(timer);

    if (!r.ok && r.status !== 206) return res.status(r.status).end();

    res.set("Access-Control-Allow-Origin", "*");

    const ct = r.headers.get("content-type") || "";
    const isM3u8 =
      targetUrl.pathname.includes(".m3u8") ||
      ct.includes("mpegurl") ||
      ct.includes("m3u8");

    if (isM3u8) {
      // req.baseUrl = "/api/live" (jahan ye router mount hai)
      const origin = `${req.protocol}://${req.get("host")}`;
      const wrap = (u, base) =>
        `${origin}${req.baseUrl}/proxy?url=${encodeURIComponent(new URL(u, base).href)}`;

      const text = await r.text();
      const out = text
        .split("\n")
        .map((line) => {
          const l = line.trim();
          if (!l) return line;
          if (l.startsWith("#")) {
            // #EXT-X-KEY, #EXT-X-MAP jaise tags ke andar URI="..." ko bhi wrap karo
            return line.replace(/URI="([^"]+)"/g, (m, u) => `URI="${wrap(u, r.url)}"`);
          }
          return wrap(l, r.url);
        })
        .join("\n");

      res.set("Content-Type", "application/vnd.apple.mpegurl");
      res.set("Cache-Control", "no-cache");
      return res.send(out);
    }

    // .ts segments / mp4 / baaki sab seedha stream karo
    res.status(r.status);
    res.set("Content-Type", ct || "application/octet-stream");
    const len = r.headers.get("content-length");
    if (len) res.set("Content-Length", len);
    const range = r.headers.get("content-range");
    if (range) res.set("Content-Range", range);

    Readable.fromWeb(r.body).pipe(res);
  } catch (e) {
    clearTimeout(timer);
    if (!res.headersSent) res.status(502).send("Proxy error");
  }
});

export default router;