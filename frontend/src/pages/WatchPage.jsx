import { useState, useEffect, useMemo, useRef } from "react";
import {
  useParams,
  useNavigate,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import api from "../api/client";
import PlayerModal from "../components/PlayerModal";
import StreamingSection from "../components/StreamingSection";
import { isHindi, isCached, isH264, sizeOf } from "../utils/streamHelpers";

const IMG = "https://image.tmdb.org/t/p";
const STORAGE_KEY = "continueWatching";

/* ---------- Find player video ---------- */

function findVideo(root) {
  if (!root) return null;

  const video = root.querySelector?.("video");

  if (video) return video;

  const elements = root.querySelectorAll?.("*") || [];

  for (const element of elements) {
    if (element.shadowRoot) {
      const found = findVideo(element.shadowRoot);

      if (found) return found;
    }
  }

  return null;
}

function findMedia(root) {
  return findVideo(root) || root?.querySelector?.("canvas") || null;
}

/* ---------- Image URL ---------- */

function imageUrl(path, size = "w342") {
  if (!path) return null;

  if (/^https?:\/\//i.test(path)) {
    return path.replace(
      /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\//,
      `${IMG}/${size}/`,
    );
  }

  return `${IMG}/${size}/${path.replace(/^\/+/, "")}`;
}

/* ---------- Ambient Background ---------- */

function AmbientBackground({ posterUrl, playerBoxRef }) {
  const canvasRef = useRef(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const cvs = canvasRef.current;

    if (!cvs) return;

    const ctx = cvs.getContext("2d");

    if (!ctx) return;

    let media = null;

    const id = setInterval(() => {
      if (!media || !media.isConnected) {
        media = findMedia(playerBoxRef.current);
      }

      if (!media) {
        setLive(false);
        return;
      }

      const isVideo = media.tagName === "VIDEO";

      const w = isVideo ? media.videoWidth : media.width;

      const ready = isVideo ? media.readyState >= 2 : w > 0;

      if (!ready || !w) {
        setLive(false);
        return;
      }

      try {
        ctx.drawImage(media, 0, 0, cvs.width, cvs.height);
        setLive(true);
      } catch {
        setLive(false);
      }
    }, 120);

    return () => clearInterval(id);
  }, [playerBoxRef]);

  return (
    <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#0b0b0b]">
      {posterUrl && (
        <img
          src={posterUrl}
          alt=""
          decoding="async"
          className={`absolute inset-0 w-full h-full object-cover scale-125 blur-[80px] saturate-150 transition-opacity duration-1000 ${
            live ? "opacity-0" : "opacity-80"
          }`}
        />
      )}

      <canvas
        ref={canvasRef}
        width={48}
        height={27}
        className={`absolute inset-0 w-full h-full scale-125 blur-[70px] saturate-150 transition-opacity duration-1000 ${
          live ? "opacity-80" : "opacity-0"
        }`}
      />

      <div className="absolute inset-0 bg-[#0b0b0b]/55 backdrop-blur-sm" />

      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-[#0b0b0b]/90" />
    </div>
  );
}

/* ==========================================
   CONTINUE WATCHING STORAGE
========================================== */

function readContinueWatching() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];

    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeContinueWatching(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 20)));

    window.dispatchEvent(new Event("continueWatchingChanged"));
  } catch {
    // Storage unavailable or full.
  }
}

function matchesMedia(item, { id, type, season, episode }) {
  if (String(item.tmdb_id) !== String(id)) {
    return false;
  }

  if (item.media_type !== type) {
    return false;
  }

  if (type === "tv") {
    return (
      String(item.season ?? "") === String(season ?? "") &&
      String(item.episode ?? "") === String(episode ?? "")
    );
  }

  return true;
}

/* ---------- Read saved playback position ---------- */

function getResumePosition(media) {
  const entry = readContinueWatching().find((item) =>
    matchesMedia(item, media),
  );

  const seconds = Number(entry?.resume_seconds || 0);

  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/* ---------- Save playback position ---------- */

function saveContinueWatching({
  id,
  type,
  season,
  episode,
  current,
  duration,
  title,
  poster,
  watchPath,
}) {
  if (!Number.isFinite(current) || current <= 0) return;

  if (!Number.isFinite(duration) || duration <= 0) return;

  const percentage = Math.min(100, Math.max(0, (current / duration) * 100));

  const entry = {
    tmdb_id: Number(id),
    title: title || "",
    poster: poster || "",
    media_type: type,

    ...(type === "tv"
      ? {
          season: season != null ? Number(season) : null,
          episode: episode != null ? Number(episode) : null,
        }
      : {}),

    progress: percentage,
    resume_seconds: Math.floor(current),
    duration_seconds: Math.floor(duration),
    watch_path: watchPath,
    updated_at: Date.now(),
  };

  const list = readContinueWatching().filter(
    (item) =>
      !matchesMedia(item, {
        id,
        type,
        season,
        episode,
      }),
  );

  list.unshift(entry);

  writeContinueWatching(list);
}

/* ---------- Remove completed movie ---------- */

function removeContinueWatching(media) {
  const list = readContinueWatching().filter(
    (item) => !matchesMedia(item, media),
  );

  writeContinueWatching(list);
}

/* ==========================================
   WATCH PAGE
========================================== */

export default function WatchPage() {
  const params = useParams();

  const id = params.id;
  const type = params.type === "tv" ? "tv" : "movie";
  const season = params.season;
  const episode = params.episode;

  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const playerBoxRef = useRef(null);
  const playbackSessionRef = useRef(null);
  const metadataRef = useRef({});

  const [details, setDetails] = useState(location.state?.movie || null);

  const [streams, setStreams] = useState([]);
  const [loadingStreams, setLoadingStreams] = useState(true);
  const [currentStream, setCurrentStream] = useState(null);

  const resumeSeconds = useMemo(() => {
    const seconds = Number(searchParams.get("t") || 0);

    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  }, [searchParams]);

  const playbackKey = [
    location.key,
    type,
    id,
    season ?? "",
    episode ?? "",
  ].join(":");

  /* ---------- Load movie details ---------- */

  useEffect(() => {
    window.scrollTo(0, 0);

    if (details && String(details.tmdb_id || details.id) === String(id)) {
      return;
    }

    let alive = true;

    setDetails(null);

    api
      .get(`/${type}/${id}/details`)
      .then((res) => {
        if (alive) {
          setDetails(res.data);
        }
      })
      .catch(() => {
        if (alive) {
          setDetails(null);
        }
      });

    return () => {
      alive = false;
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, type]);

  /* ---------- Load streams ---------- */

  useEffect(() => {
    let alive = true;

    setLoadingStreams(true);
    setCurrentStream(null);
    setStreams([]);

    // Existing backend endpoint preserved.
    api
      .get(`/movie/${id}/streams`)
      .then((res) => {
        if (alive) {
          setStreams(res?.data?.streams || []);
        }
      })
      .catch(() => {
        if (alive) {
          setStreams([]);
        }
      })
      .finally(() => {
        if (alive) {
          setLoadingStreams(false);
        }
      });

    return () => {
      alive = false;
    };
  }, [id]);

  /* ---------- Stream priority ---------- */

  const playOrder = useMemo(() => {
    const rank = (fn) => (stream) => (fn(stream) ? 0 : 1);

    const cacheRank = rank(isCached);
    const h264Rank = rank(isH264);
    const hindiRank = rank(isHindi);

    return [...streams].sort(
      (a, b) =>
        cacheRank(a) - cacheRank(b) ||
        h264Rank(a) - h264Rank(b) ||
        hindiRank(a) - hindiRank(b) ||
        sizeOf(a) - sizeOf(b),
    );
  }, [streams]);

  const active = currentStream || playOrder[0] || null;

  const title = details?.title || details?.name || "";

  const posterPath = details?.poster_path || details?.poster;

  const backdropPath =
    details?.backdrop_path || details?.backdrop || posterPath;

  const posterBg = imageUrl(backdropPath, "w780");

  const poster = imageUrl(posterPath || backdropPath, "w342");

  metadataRef.current = {
    title,
    poster,
    watchPath: location.pathname,
  };

  const hasDetails = Boolean(details);

  /* ==========================================
     AUTOMATIC RESUME + WATCH PROGRESS
  ========================================== */

  useEffect(() => {
    if (!active || loadingStreams || !hasDetails) {
      return;
    }

    const mediaInfo = {
      id,
      type,
      season,
      episode,
    };

    // Initialize playback once per watch-page navigation.
    if (playbackSessionRef.current?.key !== playbackKey) {
      playbackSessionRef.current = {
        key: playbackKey,
        position:
          resumeSeconds > 0 ? resumeSeconds : getResumePosition(mediaInfo),
        completed: false,
      };
    }

    const session = playbackSessionRef.current;

    let attachedVideo = null;
    let detachVideo = null;

    const attach = (video) => {
      let restored = false;
      let lastSave = 0;
      let lastSeekAttempt = 0;
      let seekAttempts = 0;

      /* ---------- Restore saved time ---------- */

      const restorePosition = () => {
        if (restored || session.completed) return;

        if (video.readyState < 1) return;

        if (!Number.isFinite(video.duration) || video.duration <= 0) {
          return;
        }

        const target = Math.max(
          0,
          Math.min(session.position, Math.max(0, video.duration - 0.25)),
        );

        if (
          target === 0 ||
          (Math.abs(video.currentTime - target) < 1.5 && !video.seeking)
        ) {
          restored = true;
          return;
        }

        if (video.seeking) return;

        const now = Date.now();

        if (now - lastSeekAttempt < 500) return;

        if (seekAttempts >= 6) return;

        lastSeekAttempt = now;
        seekAttempts += 1;

        try {
          video.currentTime = target;
        } catch (error) {
          console.warn("Resume seek failed:", error);
        }
      };

      /* ---------- Save latest playback time ---------- */

      const saveProgress = (force = false) => {
        if (!restored || session.completed || video.ended) {
          return;
        }

        if (video.readyState < 1 || video.seeking) {
          return;
        }

        const current = video.currentTime;
        const duration = video.duration;

        if (
          !Number.isFinite(current) ||
          current <= 0 ||
          !Number.isFinite(duration) ||
          duration <= 0
        ) {
          return;
        }

        session.position = current;

        const now = Date.now();

        if (!force && now - lastSave < 5000) {
          return;
        }

        lastSave = now;

        saveContinueWatching({
          ...mediaInfo,
          current,
          duration,
          ...metadataRef.current,
        });
      };

      const handleTimeUpdate = () => {
        if (!restored) {
          restorePosition();
        }

        saveProgress();
      };

      const handlePause = () => {
        saveProgress(true);
      };

      const handleSeeked = () => {
        restorePosition();
        saveProgress(true);

        // Remove old progress if user manually restarts.
        if (restored && !session.completed && video.currentTime === 0) {
          session.position = 0;
          removeContinueWatching(mediaInfo);
        }
      };

      const handleEnded = () => {
        session.completed = true;
        session.position = 0;

        removeContinueWatching(mediaInfo);
      };

      const handlePlay = () => {
        if (session.completed && video.currentTime < 2) {
          session.completed = false;
          session.position = 0;
          restored = true;
        }
      };

      // A new source may replace the previous stream.
      const handleLoadStart = () => {
        restored = false;
        seekAttempts = 0;
        lastSeekAttempt = 0;
      };

      const handlePageHide = () => {
        saveProgress(true);
      };

      const handleVisibilityChange = () => {
        if (document.visibilityState === "hidden") {
          saveProgress(true);
        }
      };

      video.addEventListener("loadedmetadata", restorePosition);

      video.addEventListener("durationchange", restorePosition);

      video.addEventListener("canplay", restorePosition);

      video.addEventListener("timeupdate", handleTimeUpdate);

      video.addEventListener("pause", handlePause);
      video.addEventListener("seeked", handleSeeked);
      video.addEventListener("ended", handleEnded);
      video.addEventListener("play", handlePlay);

      video.addEventListener("loadstart", handleLoadStart);

      window.addEventListener("pagehide", handlePageHide);

      document.addEventListener("visibilitychange", handleVisibilityChange);

      restorePosition();

      return {
        restore: restorePosition,
        cleanup: () => {
          saveProgress(true);

          video.removeEventListener("loadedmetadata", restorePosition);

          video.removeEventListener("durationchange", restorePosition);

          video.removeEventListener("canplay", restorePosition);

          video.removeEventListener("timeupdate", handleTimeUpdate);

          video.removeEventListener("pause", handlePause);

          video.removeEventListener("seeked", handleSeeked);

          video.removeEventListener("ended", handleEnded);

          video.removeEventListener("play", handlePlay);

          video.removeEventListener("loadstart", handleLoadStart);

          window.removeEventListener("pagehide", handlePageHide);

          document.removeEventListener(
            "visibilitychange",
            handleVisibilityChange,
          );
        },
      };
    };

    /* ---------- Detect video and stream changes ---------- */

    const checkVideo = () => {
      const video = findVideo(playerBoxRef.current);

      if (video !== attachedVideo) {
        detachVideo?.cleanup();

        attachedVideo = video;

        detachVideo = video ? attach(video) : null;
      }

      detachVideo?.restore();
    };

    checkVideo();

    const timer = setInterval(checkVideo, 500);

    return () => {
      clearInterval(timer);
      detachVideo?.cleanup();
    };
  }, [
    active,
    loadingStreams,
    hasDetails,
    playbackKey,
    resumeSeconds,
    id,
    type,
    season,
    episode,
  ]);

  /* ---------- UI ---------- */

  return (
    <div className="relative min-h-screen text-white pb-20 overflow-x-hidden">
      <AmbientBackground posterUrl={posterBg} playerBoxRef={playerBoxRef} />

      <div className="relative z-10 max-w-6xl mx-auto px-3 sm:px-6 pt-24">
        <button
          onClick={() => navigate(-1)}
          className="mb-4 flex items-center gap-2 bg-black/40 backdrop-blur-2xl hover:bg-red-600/80 border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.5)] px-4 py-2 rounded-xl font-semibold transition"
        >
          <ArrowLeft size={18} />
          Back
        </button>

        <div ref={playerBoxRef}>
          {loadingStreams || !details ? (
            <div className="relative w-full aspect-video rounded-2xl overflow-hidden border border-white/10 bg-black shadow-[0_8px_32px_rgba(0,0,0,0.5)]">
              {posterBg && (
                <>
                  <img
                    src={posterBg}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover"
                  />

                  <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" />
                </>
              )}

              <div className="absolute inset-0 flex items-center justify-center">
                <Loader2 className="animate-spin text-red-500" size={40} />
              </div>
            </div>
          ) : active ? (
            <PlayerModal
              key={active.token}
              inline
              streams={playOrder}
              initialStream={active}
              title={title}
              movie={details}
              mediaType={type}
              season={season}
              episode={episode}
              watchPath={location.pathname}
              resumeAt={resumeSeconds}
              preferSavedStream={!currentStream}
              onClose={() => navigate(-1)}
            />
          ) : (
            <div className="w-full aspect-video rounded-2xl flex items-center justify-center border border-white/10 bg-black/40 backdrop-blur-2xl text-gray-400">
              No streams found for this title.
            </div>
          )}
        </div>

        <div className="mt-8">
          <StreamingSection
            streams={playOrder}
            loadingStreams={loadingStreams}
            onPlay={(stream) => {
              setCurrentStream(stream);

              window.scrollTo({
                top: 0,
                behavior: "smooth",
              });
            }}
          />
        </div>
      </div>
    </div>
  );
}
