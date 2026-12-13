import axios from "axios";
import NodeCache from "node-cache";

const cache = new NodeCache({ stdTTL: 21600, checkperiod: 600 }); // 6 hours

const SOURCES = [
  "https://dearbulut.github.io/iptv/playlists/best.m3u",
  "https://nexonic-technologies.github.io/nexonic-iptv/playlists/all.m3u",
  "https://iptv-org.github.io/iptv/countries/in.m3u",
  "https://iptv-org.github.io/iptv/languages/hin.m3u",
  "https://iptv-org.github.io/iptv/categories/sports.m3u",
  "https://iptv-org.github.io/iptv/index.category.m3u",
  "https://iptv-org.github.io/iptv/languages/guj.m3u",
  "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8"
];

const normalizeCategory = (cat) => {
  if (!cat) return "General";
  const c = cat.toLowerCase().trim();
  if (["comedy", "family"].includes(c)) return "Entertainment";
  if (["animation"].includes(c)) return "Kids";
  if (["science", "education", "travel", "outdoor"].includes(c)) return "Documentary";
  if (["business", "weather"].includes(c)) return "News";
  if (["religious"].includes(c)) return "Devotional";
  if (["culture"].includes(c)) return "Regional";
  if (["shopping", "legislative", "auto", "interactive", "relax", "cooking"].includes(c)) return "Hidden";
  return cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase();
};

const parseM3USimple = (data) => {
  const lines = data.split("\n");
  const channels = [];
  let current = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      const nameMatch = line.match(/,(.*)$/);
      const tvgIdMatch = line.match(/tvg-id="([^"]*)"/);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/);
      const groupMatch = line.match(/group-title="([^"]*)"/);
      const countryMatch = line.match(/tvg-country="([^"]*)"/);
      const langMatch = line.match(/tvg-language="([^"]*)"/);

      let rawCountry = countryMatch ? countryMatch[1] : "";
      if (!rawCountry && tvgIdMatch) {
        const parts = tvgIdMatch[1].split('.');
        if (parts.length > 1) rawCountry = parts[parts.length - 1];
      }

      current = {
        name: nameMatch ? nameMatch[1].trim() : "Unknown",
        tvgId: tvgIdMatch ? tvgIdMatch[1] : "",
        logo: logoMatch ? logoMatch[1] : "",
        category: normalizeCategory(groupMatch ? groupMatch[1] : ""),
        country: rawCountry ? rawCountry.toUpperCase().slice(0, 2) : "IN",
        language: langMatch ? langMatch[1].toLowerCase() : "hin",
        urls: [],
      };
    } else if (line.startsWith("#EXTGRP:")) {
      if (current) current.category = normalizeCategory(line.replace("#EXTGRP:", "").trim());
    } else if (current && (line.startsWith("http") || line.includes(".m3u8") || line.includes(".mp4"))) {
      current.urls.push(line);
    } else if (current && !line.startsWith("#") && line.length > 5 && !line.includes(" ")) {
      current.urls.push(line);
    }

    const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : "";
    if (current && current.urls.length > 0 && (!nextLine || nextLine.startsWith("#EXTINF:"))) {
      if (current.category !== "Hidden") channels.push(current);
      current = null;
    }
  }
  return channels;
};

export const fetchAndMergeChannels = async () => {
  if (cache.get("all_channels")) return cache.get("all_channels");

  let allChannels = [];
  const promises = SOURCES.map(url => axios.get(url, { timeout: 15000 }).catch(() => null));
  const results = await Promise.allSettled(promises);

  for (const res of results) {
    if (res.status === "fulfilled" && res.value?.data) {
      try {
        allChannels = [...allChannels, ...parseM3USimple(res.value.data)];
      } catch (err) {}
    }
  }

  const mergedMap = new Map();
  allChannels.forEach((ch) => {
    if (!ch.name || ch.name === "Unknown") return;
    const key = ch.tvgId ? ch.tvgId : `${ch.name.toLowerCase().replace(/\s+/g, '')}_${ch.country}`;
    if (mergedMap.has(key)) {
      const existing = mergedMap.get(key);
      existing.urls = [...new Set([...existing.urls, ...ch.urls])];
      if (!existing.logo && ch.logo) existing.logo = ch.logo;
    } else {
      ch.id = Buffer.from(key).toString("base64").replace(/=/g, "").slice(0, 15);
      mergedMap.set(key, ch);
    }
  });

  const finalChannels = Array.from(mergedMap.values());
  cache.set("all_channels", finalChannels);
  return finalChannels;
};

export const getCategoriesWithCounts = async () => {
  const channels = await fetchAndMergeChannels();
  const counts = { "All Channels": channels.length };
  channels.forEach((ch) => { if (ch.category) counts[ch.category] = (counts[ch.category] || 0) + 1; });

  const order = ["All Channels", "Favorites", "Recently Watched", "Indian TV", "News", "Sports", "Entertainment", "Movies", "Series", "Music", "Kids", "Documentary", "Regional", "Devotional", "International"];
  
  return order.map(cat => {
    let count = counts[cat] || 0;
    if (cat === "Indian TV") count = channels.filter(c => c.country === "IN").length;
    if (cat === "International") count = channels.filter(c => c.country !== "IN").length;
    
    if (["All Channels", "Favorites", "Recently Watched"].includes(cat)) return { name: cat, count };
    if (count > 0) return { name: cat, count };
    return null;
  }).filter(Boolean);
};