
import React, { useState, useEffect, useRef } from "react";
import Hls from "hls.js";
import mpegts from "mpegts.js";

import {
  Tv,
  Heart,
  History,
  Newspaper,
  Trophy,
  Clapperboard,
  Film,
  Music,
  Smile,
  Compass,
  MapPin,
  List,
  Calendar,
  Share2,
  Search,
  Loader2,
  Globe,
  AlertCircle,
  Play,
  Pause,
  Volume2,
  Maximize,
  VolumeX,
  RefreshCw,
  BookOpen,
} from "lucide-react";

const API_URL = import.meta.env.DEV
  ? "/api/live"
  : `${(import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "")}/api/live`;

const glass =
  "bg-[#0d0709]/80 backdrop-blur-2xl border border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.7)]";

const getIconForCategory = (cat) => {
  switch (cat) {
    case "All Channels":
      return Tv;
    case "Favorites":
      return Heart;
    case "Recently Watched":
      return History;
    case "News":
      return Newspaper;
    case "Sports":
      return Trophy;
    case "Entertainment":
      return Clapperboard;
    case "Movies":
      return Film;
    case "Series":
      return Tv;
    case "Music":
      return Music;
    case "Kids":
      return Smile;
    case "Documentary":
      return Compass;
    case "Regional":
      return MapPin;
    case "Indian TV":
      return MapPin;
    case "International":
      return Globe;
    case "Devotional":
      return BookOpen;
    default:
      return Tv;
  }
};

const readStorage = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch {
    return [];
  }
};

const saveStorage = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

const getStreamUrls = (channel) => {
  const values = Array.isArray(channel?.urls)
    ? channel.urls
    : [channel?.url];

  return [...new Set(
    values
      .map((item) =>
        typeof item === "string" ? item : item?.url
      )
      .filter((url) =>
        typeof url === "string" &&
        /^https?:\/\//i.test(url)
      )
  )].sort((a, b) => {
    return Number(b.startsWith("https:")) -
      Number(a.startsWith("https:"));
  });
};

const getFormats = (url) => {
  try {
    const path = new URL(url).pathname.toLowerCase();

    if (path.endsWith(".m3u8")) return ["hls"];
    if (path.endsWith(".ts")) return ["mpegts"];
    if (path.endsWith(".mp4")) return ["native"];
    if (path.endsWith(".webm")) return ["native"];
    if (path.endsWith(".flv")) return ["flv"];

    // Extensionless Xtream / IPTV URLs
    return ["hls", "mpegts", "native"];
  } catch {
    return ["native"];
  }
};

export default function LiveTV() {
  const [categories, setCategories] = useState([]);
  const [channels, setChannels] = useState([]);
  const [activeCategory, setActiveCategory] =
    useState("All Channels");

  const [activeChannel, setActiveChannel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [countries, setCountries] = useState([]);
  const [languages, setLanguages] = useState([]);

  const [selectedCountry, setSelectedCountry] =
    useState("All");

  const [selectedLanguage, setSelectedLanguage] =
    useState("All");

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [favorites, setFavorites] = useState(
    () => readStorage("liveFavs")
  );

  const [recentlyWatched, setRecentlyWatched] =
    useState(() => readStorage("liveRecent"));

  const [activeTab, setActiveTab] = useState("channels");

  // Player states
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const mpegtsRef = useRef(null);

  const [playError, setPlayError] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playerStatus, setPlayerStatus] = useState("");
  const [streamIndex, setStreamIndex] = useState(0);
  const [streamTotal, setStreamTotal] = useState(0);
  const [retryKey, setRetryKey] = useState(0);

  // ==========================
  // INITIAL DATA
  // ==========================

  useEffect(() => {
    const controller = new AbortController();

    const load = async (path, setter) => {
      try {
        const response = await fetch(
          `${API_URL}/${path}`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error("API request failed");
        }

        const data = await response.json();
        setter(Array.isArray(data) ? data : []);
      } catch (error) {
        if (error.name !== "AbortError") {
          console.error(path, error);
        }
      }
    };

    load("categories", setCategories);
    load("countries", setCountries);
    load("languages", setLanguages);

    return () => controller.abort();
  }, []);

  // ==========================
  // SEARCH DEBOUNCE
  // ==========================

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);

    return () => clearTimeout(timer);
  }, [search]);

  // ==========================
  // FETCH CHANNELS
  // ==========================

  useEffect(() => {
    if (
      activeCategory === "Favorites" ||
      activeCategory === "Recently Watched"
    ) {
      return;
    }

    const controller = new AbortController();

    setLoading(true);

    const params = new URLSearchParams({
      limit: "100",
      page: String(page),
      category: activeCategory,
      country: selectedCountry,
      language: selectedLanguage,
    });

    if (debouncedSearch) {
      params.set("search", debouncedSearch);
    }

    fetch(`${API_URL}/channels?${params}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) {
          throw new Error("Channel request failed");
        }
        return res.json();
      })
      .then((data) => {
        setChannels(data.channels || []);
        setTotalPages(data.totalPages || 1);
        setLoading(false);
      })
      .catch((error) => {
        if (error.name !== "AbortError") {
          console.error(error);
          setChannels([]);
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    activeCategory,
    debouncedSearch,
    selectedCountry,
    selectedLanguage,
    page,
  ]);

  // ==========================
  // FAVORITES / RECENT
  // ==========================

  useEffect(() => {
    if (
      activeCategory !== "Favorites" &&
      activeCategory !== "Recently Watched"
    ) {
      return;
    }

    let list =
      activeCategory === "Favorites"
        ? favorites
        : recentlyWatched;

    if (debouncedSearch) {
      list = list.filter((channel) =>
        channel.name
          .toLowerCase()
          .includes(debouncedSearch.toLowerCase())
      );
    }

    if (selectedCountry !== "All") {
      list = list.filter(
        (channel) => channel.country === selectedCountry
      );
    }

    if (selectedLanguage !== "All") {
      list = list.filter(
        (channel) => channel.language === selectedLanguage
      );
    }

    setChannels(list);
    setTotalPages(1);
    setLoading(false);
  }, [
    activeCategory,
    favorites,
    recentlyWatched,
    debouncedSearch,
    selectedCountry,
    selectedLanguage,
  ]);

  // ==========================
  // DIRECT VIDEO PLAYBACK
  // NO BACKEND VIDEO PROXY
  // ==========================

  useEffect(() => {
    if (!activeChannel || !videoRef.current) return;

    const video = videoRef.current;
    const urls = getStreamUrls(activeChannel);

    let cancelled = false;
    let attemptId = 0;
    let timeout = null;
    let detachListeners = () => {};
    let savedHistory = false;

    let urlIndex = 0;
    let formatIndex = 0;

    setPlayError(null);
    setIsPlaying(false);
    setIsBuffering(true);
    setPlayerStatus("Connecting...");
    setStreamTotal(urls.length);

    const cleanupPlayer = () => {
      clearTimeout(timeout);

      detachListeners();
      detachListeners = () => {};

      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}

        hlsRef.current = null;
      }

      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.pause();
          mpegtsRef.current.unload();
          mpegtsRef.current.detachMediaElement();
          mpegtsRef.current.destroy();
        } catch {}

        mpegtsRef.current = null;
      }

      video.pause();
      video.removeAttribute("src");
      video.load();
    };

    const saveRecentlyWatched = () => {
      if (savedHistory || cancelled) return;

      savedHistory = true;

      setRecentlyWatched((previous) => {
        const updated = [
          activeChannel,
          ...previous.filter(
            (channel) => channel.id !== activeChannel.id
          ),
        ].slice(0, 20);

        saveStorage("liveRecent", updated);
        return updated;
      });
    };

    const startAttempt = () => {
      if (cancelled) return;

      const currentAttempt = ++attemptId;

      cleanupPlayer();

      // Skip incompatible HTTP streams on HTTPS websites.
      while (
        urlIndex < urls.length &&
        window.location.protocol === "https:" &&
        urls[urlIndex].startsWith("http:")
      ) {
        urlIndex++;
        formatIndex = 0;
      }

      if (urlIndex >= urls.length) {
        setIsPlaying(false);
        setIsBuffering(false);
        setPlayerStatus("");

        setPlayError(
          "No compatible stream available. The channel may be offline, HTTP-only, CORS blocked, or use an unsupported codec."
        );

        return;
      }

      // IMPORTANT:
      // Original IPTV URL is used directly.
      // No /api/live/proxy request.

      const streamUrl = urls[urlIndex];
      const formats = getFormats(streamUrl);
      const format = formats[formatIndex];

      setStreamIndex(urlIndex);
      setIsPlaying(false);
      setIsBuffering(true);
      setPlayError(null);

      setPlayerStatus(
        urlIndex === 0 && formatIndex === 0
          ? "Connecting..."
          : `Trying alternative stream ${urlIndex + 1}/${urls.length}...`
      );

      const isCurrent = () =>
        !cancelled && currentAttempt === attemptId;

      let failed = false;
      let mediaRecoveryCount = 0;

      const fail = (reason) => {
        if (!isCurrent() || failed) return;

        failed = true;

        console.warn(
          "Live TV playback attempt failed:",
          reason
        );

        clearTimeout(timeout);

        formatIndex++;

        if (formatIndex >= formats.length) {
          urlIndex++;
          formatIndex = 0;
        }

        startAttempt();
      };

      const armTimeout = (message, ms = 15000) => {
        clearTimeout(timeout);

        timeout = setTimeout(() => {
          fail(message);
        }, ms);
      };

      const tryPlay = async () => {
        if (!isCurrent()) return;

        try {
          await video.play();
        } catch (error) {
          if (!isCurrent()) return;

          if (error.name === "NotAllowedError") {
            video.muted = true;
            setIsMuted(true);

            try {
              await video.play();
            } catch {
              if (!isCurrent()) return;

              clearTimeout(timeout);
              setIsBuffering(false);
              setPlayerStatus("Press Play to start");
            }
          } else if (error.name !== "AbortError") {
            fail(error.name);
          }
        }
      };

      const onPlaying = () => {
        if (!isCurrent()) return;

        clearTimeout(timeout);

        setIsPlaying(true);
        setIsBuffering(false);
        setPlayerStatus("");
        setPlayError(null);

        saveRecentlyWatched();
      };

      const onWaiting = () => {
        if (!isCurrent()) return;

        setIsBuffering(true);
        setPlayerStatus("Buffering...");

        armTimeout("Buffering timeout", 20000);
      };

      const onPause = () => {
        if (!isCurrent()) return;

        clearTimeout(timeout);
        setIsPlaying(false);
        setIsBuffering(false);
      };

      const onError = () => {
        fail(video.error?.message || "Video error");
      };

      const onVolumeChange = () => {
        if (isCurrent()) {
          setIsMuted(video.muted);
        }
      };

      video.addEventListener("playing", onPlaying);
      video.addEventListener("waiting", onWaiting);
      video.addEventListener("pause", onPause);
      video.addEventListener("error", onError);
      video.addEventListener("volumechange", onVolumeChange);

      detachListeners = () => {
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("waiting", onWaiting);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("error", onError);
        video.removeEventListener(
          "volumechange",
          onVolumeChange
        );
      };

      video.playsInline = true;

      armTimeout("Connection timeout");

      // ==========================
      // HLS / M3U8
      // ==========================

      if (format === "hls") {
        if (
          video.canPlayType(
            "application/vnd.apple.mpegurl"
          )
        ) {
          // Native HLS for Safari / iOS.
          video.src = streamUrl;
          tryPlay();
          return;
        }

        if (!Hls.isSupported()) {
          fail("HLS not supported");
          return;
        }

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,

          maxBufferLength: 15,
          maxMaxBufferLength: 30,
          backBufferLength: 10,

          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 6,
        });

        hlsRef.current = hls;

        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (isCurrent()) {
            hls.loadSource(streamUrl);
          }
        });

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (isCurrent()) {
            tryPlay();
          }
        });

        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!isCurrent() || !data.fatal) return;

          if (
            data.type === Hls.ErrorTypes.MEDIA_ERROR &&
            mediaRecoveryCount < 1
          ) {
            mediaRecoveryCount++;

            try {
              hls.recoverMediaError();
              armTimeout("Media recovery timeout");
            } catch {
              fail("Media recovery failed");
            }

            return;
          }

          fail(data.details || "HLS playback error");
        });

        hls.attachMedia(video);

        return;
      }

      // ==========================
      // MPEG-TS / XTREAM / FLV
      // ==========================

      if (format === "mpegts" || format === "flv") {
        if (!mpegts.isSupported()) {
          fail("MPEG-TS not supported");
          return;
        }

        try {
          const player = mpegts.createPlayer(
            {
              type: format,
              isLive: true,
              url: streamUrl,
            },
            {
              enableWorker: true,
              enableStashBuffer: true,
              stashInitialSize: 128 * 1024,

              lazyLoad: false,
              autoCleanupSourceBuffer: true,
              autoCleanupMaxBackwardDuration: 30,
              autoCleanupMinBackwardDuration: 10,
            }
          );

          mpegtsRef.current = player;

          player.on(
            mpegts.Events.ERROR,
            (errorType, errorDetail) => {
              fail(`${errorType}: ${errorDetail}`);
            }
          );

          player.attachMediaElement(video);
          player.load();

          tryPlay();
        } catch (error) {
          fail(error.message);
        }

        return;
      }

      // ==========================
      // NATIVE VIDEO / MP4
      // ==========================

      video.src = streamUrl;
      tryPlay();
    };

    video.muted = true;
    setIsMuted(true);

    startAttempt();

    return () => {
      cancelled = true;
      attemptId++;
      cleanupPlayer();
    };
  }, [activeChannel, retryKey]);

  // ==========================
  // CHANNEL SELECTION
  // ==========================

  const selectChannel = (channel) => {
    setPlayError(null);
    setActiveChannel(channel);
    setRetryKey((previous) => previous + 1);
  };

  const toggleFavorite = (channel, event) => {
    event?.stopPropagation();

    setFavorites((previous) => {
      const exists = previous.some(
        (item) => item.id === channel.id
      );

      const updated = exists
        ? previous.filter(
            (item) => item.id !== channel.id
          )
        : [...previous, channel];

      saveStorage("liveFavs", updated);
      return updated;
    });
  };

  // ==========================
  // PLAYER CONTROLS
  // ==========================

  const togglePlay = async () => {
    const video = videoRef.current;

    if (!video) return;

    if (video.paused) {
      try {
        await video.play();
      } catch (error) {
        console.error("Play failed:", error);
      }
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;

    if (!video) return;

    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const goFullscreen = async () => {
    const video = videoRef.current;

    if (!video) return;

    try {
      if (video.requestFullscreen) {
        await video.requestFullscreen();
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      }
    } catch (error) {
      console.error(error);
    }
  };

  const goLive = () => {
    const video = videoRef.current;

    if (!video) return;

    if (video.seekable.length > 0) {
      const end = video.seekable.end(
        video.seekable.length - 1
      );

      video.currentTime = Math.max(
        video.seekable.start(
          video.seekable.length - 1
        ),
        end - 1
      );
    }

    video.play().catch(() => {});
  };

  const shareChannel = async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: activeChannel?.name || "V Films",
          url: window.location.href,
        });
      } else {
        await navigator.clipboard.writeText(
          window.location.href
        );
      }
    } catch {}
  };

  const retryPlayback = () => {
    setRetryKey((previous) => previous + 1);
  };

  // ==========================
  // CATEGORY COUNTS
  // ==========================

  const displayCategories = [
    {
      name: "All Channels",
      count:
        categories.find(
          (cat) => cat.name === "All Channels"
        )?.count || 0,
    },
    {
      name: "Favorites",
      count: favorites.length,
    },
    {
      name: "Recently Watched",
      count: recentlyWatched.length,
    },
    ...categories.filter(
      (cat) =>
        ![
          "All Channels",
          "Favorites",
          "Recently Watched",
        ].includes(cat.name) && cat.count > 0
    ),
  ];

  // ==========================
  // FRONTEND UI
  // ==========================

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white pt-24 px-4 md:px-6 pb-10">

      <div className="max-w-[1700px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5">

        {/* LEFT SIDEBAR */}

        <div
          className={`lg:col-span-2 rounded-2xl p-3 ${glass} max-h-[35vh] lg:h-[80vh] lg:max-h-none overflow-y-auto custom-scrollbar`}
        >
          <div className="flex flex-col gap-1">

            {displayCategories.map((cat) => {
              const Icon = getIconForCategory(cat.name);
              const isActive =
                activeCategory === cat.name;

              return (
                <button
                  key={cat.name}
                  onClick={() => {
                    setActiveCategory(cat.name);
                    setSearch("");
                    setPage(1);
                    setActiveTab("channels");
                  }}
                  className={`flex items-center justify-between px-3 py-3 rounded-xl transition ${
                    isActive
                      ? "bg-gradient-to-r from-red-600 to-red-800 text-white shadow-[0_0_20px_rgba(229,9,20,0.4)]"
                      : "hover:bg-white/5 text-white/70 hover:text-white"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Icon size={17} />

                    <span className="text-sm font-medium">
                      {cat.name}
                    </span>
                  </div>

                  <span className="text-xs opacity-60">
                    ({cat.count})
                  </span>
                </button>
              );
            })}

          </div>
        </div>

        {/* MIDDLE CHANNEL LIST */}

        <div
          className={`lg:col-span-4 rounded-2xl flex flex-col h-[55vh] lg:h-[80vh] ${glass}`}
        >
          <div className="p-4 border-b border-white/10 flex flex-col gap-3">

            {/* CHANNEL LIST / EPG */}

            <div className="flex items-center gap-2">

              <button
                onClick={() => setActiveTab("channels")}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm ${
                  activeTab === "channels"
                    ? "bg-red-900/50 border border-red-500/30"
                    : "hover:bg-white/5 text-white/60"
                }`}
              >
                <List size={16} />
                Channel List
              </button>

              <button
                onClick={() => setActiveTab("epg")}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm ${
                  activeTab === "epg"
                    ? "bg-red-900/50 border border-red-500/30"
                    : "hover:bg-white/5 text-white/60"
                }`}
              >
                <Calendar size={16} />
                EPG
              </button>

            </div>

            {/* COUNTRY AND LANGUAGE */}

            <div className="flex gap-2">

              <select
                value={selectedCountry}
                onChange={(event) => {
                  setSelectedCountry(event.target.value);
                  setPage(1);
                }}
                className="bg-black/50 border border-white/10 rounded-lg py-2 px-3 text-xs focus:outline-none w-1/2 text-white"
              >
                <option value="All">
                  All Countries
                </option>

                {countries.map((country) => (
                  <option key={country} value={country}>
                    {country}
                  </option>
                ))}
              </select>

              <select
                value={selectedLanguage}
                onChange={(event) => {
                  setSelectedLanguage(event.target.value);
                  setPage(1);
                }}
                className="bg-black/50 border border-white/10 rounded-lg py-2 px-3 text-xs focus:outline-none w-1/2 text-white"
              >
                <option value="All">
                  All Languages
                </option>

                {languages.map((language) => (
                  <option key={language} value={language}>
                    {language}
                  </option>
                ))}
              </select>

            </div>

            {/* SEARCH */}

            <div className="relative">

              <Search
                className="absolute left-3 top-2.5 text-white/50"
                size={16}
              />

              <input
                type="text"
                placeholder="Search channels..."
                value={search}
                onChange={(event) =>
                  setSearch(event.target.value)
                }
                className="w-full bg-black/50 border border-white/10 rounded-lg py-2 pl-9 pr-4 text-sm focus:outline-none focus:border-red-500 text-white"
              />

            </div>
          </div>

          {/* CHANNELS */}

          <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">

            {activeTab === "epg" ? (

              <div className="flex flex-col items-center justify-center h-full text-white/50">

                <Calendar
                  size={40}
                  className="mb-3"
                />

                <p>Program information unavailable.</p>

              </div>

            ) : loading ? (

              <div className="flex justify-center items-center h-full">

                <Loader2
                  className="animate-spin text-red-500"
                  size={32}
                />

              </div>

            ) : channels.length === 0 ? (

              <div className="flex flex-col items-center justify-center h-full text-white/50">

                <Tv
                  size={40}
                  className="mb-2 opacity-50"
                />

                <p>No channels found</p>

              </div>

            ) : (

              channels.map((channel, index) => (

                <div
                  key={`${channel.id}-${index}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => selectChannel(channel)}
                  onKeyDown={(event) => {
                    if (
                      event.target === event.currentTarget &&
                      ["Enter", " "].includes(event.key)
                    ) {
                      event.preventDefault();
                      selectChannel(channel);
                    }
                  }}
                  className={`w-full cursor-pointer flex items-center justify-between p-3 rounded-xl transition ${
                    activeChannel?.id === channel.id
                      ? "bg-red-900/40 border border-red-500/50 shadow-[0_0_15px_rgba(229,9,20,0.3)]"
                      : "hover:bg-white/5 border border-transparent"
                  }`}
                >

                  <div className="flex items-center gap-3 w-full overflow-hidden">

                    <span className="text-xs text-white/40 w-7 shrink-0">
                      {String(
                        (page - 1) * 100 + index + 1
                      ).padStart(3, "0")}
                    </span>

                    <div className="w-10 h-10 bg-white/10 rounded-md flex items-center justify-center p-1 overflow-hidden shrink-0">

                      {channel.logo ? (

                        <img
                          src={channel.logo}
                          alt={channel.name}
                          className="w-full h-full object-contain"
                          loading="lazy"
                          onError={(event) => {
                            event.currentTarget.style.display =
                              "none";
                          }}
                        />

                      ) : (

                        <Tv size={20} />

                      )}

                    </div>

                    <div className="text-left overflow-hidden">

                      <p className="text-sm font-medium truncate">
                        {channel.name}
                      </p>

                      <p className="text-xs text-white/50 truncate">
                        {channel.category} • {channel.country}
                      </p>

                    </div>
                  </div>

                  <button
                    aria-label="Toggle favorite"
                    onClick={(event) =>
                      toggleFavorite(channel, event)
                    }
                    className="shrink-0 ml-2 p-1"
                  >
                    <Heart
                      size={18}
                      className={
                        favorites.some(
                          (item) => item.id === channel.id
                        )
                          ? "fill-red-500 text-red-500"
                          : "text-white/40"
                      }
                    />
                  </button>

                </div>

              ))

            )}

          </div>

          {/* PAGINATION */}

          {activeTab === "channels" &&
            totalPages > 1 && (

            <div className="flex justify-between items-center p-3 border-t border-white/10">

              <button
                disabled={page <= 1}
                onClick={() =>
                  setPage((previous) => previous - 1)
                }
                className="px-3 py-2 text-xs rounded-lg bg-white/10 disabled:opacity-30"
              >
                Previous
              </button>

              <span className="text-xs text-white/50">
                {page} / {totalPages}
              </span>

              <button
                disabled={page >= totalPages}
                onClick={() =>
                  setPage((previous) => previous + 1)
                }
                className="px-3 py-2 text-xs rounded-lg bg-white/10 disabled:opacity-30"
              >
                Next
              </button>

            </div>

          )}

        </div>

        {/* RIGHT VIDEO PLAYER */}

        <div className="lg:col-span-6 flex flex-col gap-4">

          <div className="relative rounded-2xl overflow-hidden aspect-video bg-black border border-white/10 group">

            <video
              ref={videoRef}
              className="w-full h-full object-contain"
              controls={false}
              playsInline
            />

            {/* NO CHANNEL SELECTED */}

            {!activeChannel && (

              <div className="absolute inset-0 flex flex-col items-center justify-center text-white/40">

                <Tv size={48} className="mb-3" />

                <p>Select a channel to start watching</p>

              </div>

            )}

            {/* LOADING OVERLAY */}

            {activeChannel &&
              isBuffering &&
              !playError && (

              <div className="absolute inset-0 bg-black/40 flex flex-col items-center justify-center z-10 pointer-events-none">

                <Loader2
                  size={40}
                  className="animate-spin text-red-500 mb-3"
                />

                <p className="text-sm text-white">
                  {playerStatus || "Buffering..."}
                </p>

              </div>

            )}

            {/* AUTOPLAY BLOCKED */}

            {!isBuffering &&
              !isPlaying &&
              !playError &&
              playerStatus === "Press Play to start" && (

              <button
                onClick={togglePlay}
                className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-red-600 flex items-center justify-center z-20"
              >
                <Play size={30} />
              </button>

            )}

            {/* PLAYER CONTROLS */}

            {activeChannel && !playError && (

              <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 to-transparent p-4 flex flex-col gap-2 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-300 z-20">

                <div className="flex items-center gap-4">

                  <button
                    onClick={togglePlay}
                    className="text-white hover:text-red-500"
                  >
                    {isPlaying
                      ? <Pause size={24} />
                      : <Play size={24} />
                    }
                  </button>

                  <button
                    onClick={toggleMute}
                    className="text-white/80 hover:text-white"
                  >
                    {isMuted
                      ? <VolumeX size={20} />
                      : <Volume2 size={20} />
                    }
                  </button>

                  <div className="flex-1" />

                  <button
                    onClick={goLive}
                    className="text-xs text-red-500 font-bold flex items-center gap-1"
                  >
                    <span className="w-2 h-2 rounded-full bg-red-500" />

                    Live
                  </button>

                  <button
                    onClick={retryPlayback}
                    className="text-white/80 hover:text-white"
                  >
                    <RefreshCw size={18} />
                  </button>

                  <button
                    onClick={goFullscreen}
                    className="text-white/80 hover:text-white"
                  >
                    <Maximize size={20} />
                  </button>

                </div>
              </div>

            )}

            {/* PLAYBACK ERROR */}

            {playError && (

              <div className="absolute inset-0 bg-black/90 flex flex-col items-center justify-center z-30 p-4 text-center">

                <AlertCircle
                  size={42}
                  className="text-red-500 mb-3"
                />

                <p className="text-white font-medium mb-2">
                  Playback Error
                </p>

                <p className="text-white/60 text-sm max-w-md">
                  {playError}
                </p>

                <button
                  onClick={retryPlayback}
                  className="mt-4 flex items-center gap-2 bg-red-600 hover:bg-red-700 rounded-lg px-4 py-2 text-sm"
                >
                  <RefreshCw size={16} />
                  Retry
                </button>

              </div>

            )}

            {/* LIVE BADGE */}

            {activeChannel && isPlaying && (

              <div className="absolute top-4 left-4 bg-red-600 text-white text-xs font-bold px-3 py-1 rounded-md flex items-center gap-1 z-10 pointer-events-none">

                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />

                LIVE

              </div>

            )}

            {/* CHANNEL LOGO */}

            {activeChannel?.logo && (

              <div className="absolute top-4 right-4 bg-black/50 p-2 rounded-lg backdrop-blur-sm z-10 pointer-events-none">

                <img
                  src={activeChannel.logo}
                  alt="Channel logo"
                  className="h-8 object-contain"
                />

              </div>

            )}

          </div>

          {/* CHANNEL DETAILS */}

          {activeChannel && (

            <div className="flex flex-col gap-4">

              <div className="flex items-start justify-between">

                <div>

                  <h1 className="text-2xl font-bold">
                    {activeChannel.name}
                  </h1>

                  <p className="text-sm text-white/50 mt-1">

                    {activeChannel.category} •{" "}
                    {activeChannel.country} •{" "}
                    {activeChannel.language}

                  </p>

                  {isPlaying && (

                    <p className="text-xs text-green-500 mt-2">
                      Direct Playback
                    </p>

                  )}

                  {streamTotal > 1 && (

                    <p className="text-xs text-white/40 mt-1">
                      Stream {streamIndex + 1}/{streamTotal}
                    </p>

                  )}

                </div>

                <div className="flex gap-2">

                  <button
                    onClick={(event) =>
                      toggleFavorite(activeChannel, event)
                    }
                    className={`w-10 h-10 rounded-full flex items-center justify-center border ${
                      favorites.some(
                        (item) =>
                          item.id === activeChannel.id
                      )
                        ? "bg-red-600/20 text-red-500 border-red-500/30"
                        : "bg-white/10 text-white border-white/20"
                    }`}
                  >
                    <Heart
                      size={18}
                      className={
                        favorites.some(
                          (item) =>
                            item.id === activeChannel.id
                        )
                          ? "fill-red-500"
                          : ""
                      }
                    />
                  </button>

                  <button
                    onClick={shareChannel}
                    className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  >
                    <Share2 size={18} />
                  </button>

                </div>
              </div>

              {/* EPG INFORMATION */}

              <div
                className={`p-4 rounded-xl border-l-4 border-red-600 ${glass}`}
              >

                <p className="text-xs font-bold text-red-500 mb-1">
                  Now Playing
                </p>

                <h3 className="font-semibold text-white/80">
                  Program information unavailable.
                </h3>

              </div>

            </div>

          )}

        </div>

      </div>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }

        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255,255,255,0.1);
          border-radius: 10px;
        }
      `}</style>

    </div>
  );
}
