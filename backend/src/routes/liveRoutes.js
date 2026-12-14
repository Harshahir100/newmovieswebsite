
import express from "express";

import {
  fetchAndMergeChannels,
  getCategoriesWithCounts,
} from "../services/iptvService.js";

const router = express.Router();

// ==========================
// CACHE CONFIGURATION
// ==========================

const CACHE_TTL = 5 * 60 * 1000;

let cachedChannels = null;
let cachedAt = 0;
let pendingRequest = null;

const getChannels = async () => {
  const now = Date.now();

  if (
    cachedChannels &&
    now - cachedAt < CACHE_TTL
  ) {
    return cachedChannels;
  }

  if (pendingRequest) {
    return pendingRequest;
  }

  pendingRequest = (async () => {
    try {
      const channels = await fetchAndMergeChannels();

      if (!Array.isArray(channels)) {
        throw new Error("Invalid channel data");
      }

      cachedChannels = channels;
      cachedAt = Date.now();

      return cachedChannels;
    } catch (error) {
      if (cachedChannels) {
        return cachedChannels;
      }

      throw error;
    } finally {
      pendingRequest = null;
    }
  })();

  return pendingRequest;
};

// ==========================
// METADATA CACHE HEADERS
// ==========================

const setCacheHeaders = (res) => {
  res.set(
    "Cache-Control",
    "private, max-age=60"
  );
};

const normalize = (value) =>
  String(value || "").trim().toLowerCase();

// ==========================
// CLEAN STREAM URLS
// ==========================

const getDirectUrls = (channel) => {
  const values = Array.isArray(channel.urls)
    ? channel.urls
    : [channel.url];

  return [...new Set(
    values
      .map((item) =>
        typeof item === "string" ? item : item?.url
      )
      .filter((url) => {
        if (typeof url !== "string") return false;

        try {
          const parsed = new URL(url);

          if (
            !["http:", "https:"].includes(
              parsed.protocol
            )
          ) {
            return false;
          }

          // Prevent old backend proxy URLs.
          if (
            parsed.pathname.includes("/api/live/proxy")
          ) {
            return false;
          }

          return true;
        } catch {
          return false;
        }
      })
  )].sort((a, b) => {
    return Number(b.startsWith("https:")) -
      Number(a.startsWith("https:"));
  });
};

// ==========================
// CHANNEL RESPONSE FORMAT
// ==========================

const formatChannel = (channel) => ({
  id: channel.id,
  name: channel.name,
  logo: channel.logo || "",
  category: channel.category || "Undefined",
  country: channel.country || "",
  language: channel.language || "",
  urls: getDirectUrls(channel),
});

// ==========================
// GET CATEGORIES
// ==========================

router.get("/categories", async (req, res) => {
  try {
    const categories =
      await getCategoriesWithCounts();

    setCacheHeaders(res);

    return res.json(categories);
  } catch (error) {
    console.error(
      "Categories error:",
      error.message
    );

    return res.status(500).json({
      error: "Failed to load categories",
    });
  }
});

// ==========================
// GET CHANNELS
// ==========================

router.get("/channels", async (req, res) => {
  try {
    let channels = await getChannels();

    const {
      category,
      country,
      language,
      search,
    } = req.query;

    const page = Math.max(
      1,
      parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        parseInt(req.query.limit, 10) || 50
      )
    );

    // CATEGORY FILTER

    if (
      category &&
      ![
        "All Channels",
        "Favorites",
        "Recently Watched",
      ].includes(category)
    ) {
      if (category === "Indian TV") {
        channels = channels.filter(
          (channel) =>
            normalize(channel.country) === "in"
        );
      } else if (category === "International") {
        channels = channels.filter(
          (channel) =>
            channel.country &&
            normalize(channel.country) !== "in"
        );
      } else {
        channels = channels.filter(
          (channel) =>
            normalize(channel.category) ===
            normalize(category)
        );
      }
    }

    // COUNTRY FILTER

    if (country && normalize(country) !== "all") {
      channels = channels.filter(
        (channel) =>
          normalize(channel.country) ===
          normalize(country)
      );
    }

    // LANGUAGE FILTER

    if (language && normalize(language) !== "all") {
      channels = channels.filter(
        (channel) =>
          normalize(channel.language) ===
          normalize(language)
      );
    }

    // SEARCH FILTER

    if (search) {
      const query = normalize(search);

      channels = channels.filter(
        (channel) =>
          normalize(channel.name).includes(query)
      );
    }

    // PAGINATION

    const total = channels.length;
    const startIndex = (page - 1) * limit;

    const result = channels
      .slice(startIndex, startIndex + limit)
      .map(formatChannel);

    setCacheHeaders(res);

    return res.json({
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      channels: result,
    });
  } catch (error) {
    console.error(
      "Channels error:",
      error.message
    );

    return res.status(500).json({
      error: "Failed to load channels",
    });
  }
});

// ==========================
// GET SINGLE CHANNEL
// ==========================

router.get("/channel/:id", async (req, res) => {
  try {
    const channels = await getChannels();

    const channel = channels.find(
      (item) =>
        String(item.id) === String(req.params.id)
    );

    if (!channel) {
      return res.status(404).json({
        error: "Channel not found",
      });
    }

    setCacheHeaders(res);

    return res.json(formatChannel(channel));
  } catch (error) {
    return res.status(500).json({
      error: "Failed to load channel",
    });
  }
});

// ==========================
// GET COUNTRIES
// ==========================

router.get("/countries", async (req, res) => {
  try {
    const channels = await getChannels();

    const countries = [
      ...new Set(
        channels
          .map((channel) => channel.country)
          .filter(Boolean)
      ),
    ].sort();

    setCacheHeaders(res);

    return res.json(countries);
  } catch (error) {
    return res.status(500).json({
      error: "Failed to load countries",
    });
  }
});

// ==========================
// GET LANGUAGES
// ==========================

router.get("/languages", async (req, res) => {
  try {
    const channels = await getChannels();

    const languages = [
      ...new Set(
        channels
          .map((channel) => channel.language)
          .filter(Boolean)
      ),
    ].sort();

    setCacheHeaders(res);

    return res.json(languages);
  } catch (error) {
    return res.status(500).json({
      error: "Failed to load languages",
    });
  }
});

// ==========================
// GET STATISTICS
// ==========================

router.get("/stats", async (req, res) => {
  try {
    const channels = await getChannels();

    let totalStreams = 0;
    let httpsStreams = 0;
    let httpStreams = 0;

    const categoryCounts = {};

    for (const channel of channels) {
      const urls = getDirectUrls(channel);

      totalStreams += urls.length;

      for (const url of urls) {
        if (url.startsWith("https:")) {
          httpsStreams++;
        } else {
          httpStreams++;
        }
      }

      const category =
        channel.category || "Undefined";

      categoryCounts[category] =
        (categoryCounts[category] || 0) + 1;
    }

    setCacheHeaders(res);

    return res.json({
      totalChannels: channels.length,
      totalStreams,
      httpsStreams,
      httpStreams,
      categories: categoryCounts,
      playbackMode: "direct",
      videoProxyEnabled: false,
      cachedAt: new Date(cachedAt).toISOString(),
    });
  } catch (error) {
    return res.status(500).json({
      error: "Failed to load statistics",
    });
  }
});

// ==========================
// EPG PLACEHOLDER
// ==========================

router.get("/epg/:id", (req, res) => {
  return res.json({
    channelId: req.params.id,
    available: false,
    now: null,
    next: null,
    message: "Program information unavailable",
  });
});

// ==========================
// VIDEO PROXY DISABLED
// ==========================

// No video fetching.
// No manifest rewriting.
// No TS segment transfer.
// No FFmpeg.
// No server-side video streaming.

router.get("/proxy", (req, res) => {
  return res.status(410).json({
    error: "Video proxy disabled",
    message:
      "Use direct IPTV stream URLs for playback.",
  });
});

export default router;
