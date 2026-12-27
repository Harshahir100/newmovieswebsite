// frontend/src/pages/Home.jsx

import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";

import api from "../api/client";
import HeroSlider from "../components/HeroSlider";
import SectionRow from "../components/SectionRow";
import MovieCard from "../components/MovieCard";
import PlatformStrip from "../components/PlatformStrip";
import Top10Row from "../components/Top10Row";
import LazySection from "../components/LazySection";

import { Play } from "lucide-react";

const STORAGE_KEY = "continueWatching";

/* ---------- Glass loading skeleton ---------- */

function HomeSkeleton() {
  return (
    <div className="min-h-screen bg-[#09060a] px-3 md:px-6 pt-[72px] md:pt-24">
      <div className="h-[420px] rounded-3xl bg-white/5 border border-white/10 backdrop-blur-xl animate-pulse motion-reduce:animate-none" />

      <div className="mt-6 flex gap-3 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="min-w-[132px] md:min-w-[170px] aspect-[2/3] rounded-2xl bg-white/5 border border-white/10 backdrop-blur-xl animate-pulse motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}

/* ---------- Section skeleton ---------- */

function SectionSkeleton() {
  return (
    <div className="mt-8">
      <div className="h-6 w-40 rounded-lg bg-white/5 animate-pulse motion-reduce:animate-none mb-3" />

      <div className="flex gap-3 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="min-w-[132px] md:min-w-[170px] aspect-[2/3] rounded-2xl bg-white/5 border border-white/10 backdrop-blur-xl animate-pulse motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}

/* ---------- Format remaining playback time ---------- */

function formatRemainingTime(duration, current) {
  const remaining = Math.max(0, Number(duration || 0) - Number(current || 0));

  if (!remaining) return null;

  const hours = Math.floor(remaining / 3600);

  const minutes = Math.floor((remaining % 3600) / 60);

  if (hours > 0) {
    return `${hours}h ${minutes}m left`;
  }

  return `${Math.max(1, minutes)}m left`;
}

/* ---------- Continue Watching card ---------- */

function ContinueCard({ item, onResume }) {
  const progress = Math.min(100, Math.max(0, Number(item.progress) || 0));

  const remaining = formatRemainingTime(
    item.duration_seconds,
    item.resume_seconds,
  );

  return (
    <button
      type="button"
      onClick={() => onResume(item)}
      aria-label={`Continue watching ${item.title}`}
      className="group relative flex-shrink-0 w-[150px] md:w-[200px] text-left rounded-2xl overflow-hidden border border-white/20 bg-white/5 shadow-[0_10px_40px_-10px_rgba(0,0,0,0.8)] transition-transform duration-300 hover:-translate-y-1 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
    >
      {item.poster ? (
        <img
          src={item.poster}
          alt={item.title}
          loading="lazy"
          decoding="async"
          width={200}
          height={300}
          className="w-full aspect-[2/3] object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none"
        />
      ) : (
        <div className="w-full aspect-[2/3] bg-white/5" />
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-black/30" />

      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-300">
        <div className="h-14 w-14 rounded-full flex items-center justify-center bg-white/15 backdrop-blur-md border border-white/30 shadow-[0_0_30px_rgba(255,255,255,0.25)]">
          <Play fill="white" size={22} className="text-white ml-0.5" />
        </div>
      </div>

      <div className="absolute inset-x-2 bottom-2 rounded-xl bg-white/10 backdrop-blur-xl border border-white/15 px-3 pt-2.5 pb-3">
        <h3 className="text-white font-semibold truncate text-sm md:text-base">
          {item.title}
        </h3>

        {item.media_type === "tv" &&
          item.season != null &&
          item.episode != null && (
            <p className="text-xs text-white/70 mt-0.5">
              Season {item.season}, Episode {item.episode}
            </p>
          )}

        {remaining && <p className="text-xs text-white/60 mt-1">{remaining}</p>}

        <div className="mt-2 h-1 w-full rounded-full bg-white/20 overflow-hidden">
          <div
            className="h-full rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]"
            style={{
              width: `${progress}%`,
            }}
          />
        </div>
      </div>
    </button>
  );
}

/* ---------- Duplicate API request protection ---------- */

const inflight = new Map();

async function fetchResults(url) {
  if (inflight.has(url)) {
    return inflight.get(url);
  }

  const promise = api
    .get(url)
    .then((response) => {
      const results = response.data?.results;

      return Array.isArray(results) ? results : [];
    })
    .catch((error) => {
      console.error("API failed:", url, error);

      return [];
    })
    .finally(() => {
      inflight.delete(url);
    });

  inflight.set(url, promise);

  return promise;
}

/* ==========================================
   HOME PAGE
========================================== */

export default function Home({ onOpenDetails }) {
  const navigate = useNavigate();

  const [heroMovies, setHeroMovies] = useState([]);
  const [comingSoon, setComingSoon] = useState([]);
  const [inTheatres, setInTheatres] = useState([]);
  const [trending, setTrending] = useState([]);
  const [popularTV, setPopularTV] = useState([]);
  const [topTen, setTopTen] = useState([]);

  const [continueWatching, setContinueWatching] = useState([]);

  const [loading, setLoading] = useState(true);
  const [activeIdx, setActiveIdx] = useState(0);

  const requested = useRef(new Set());

  const viewAll = () => navigate("/categories");

  /* ---------- Read Continue Watching ---------- */

  useEffect(() => {
    const loadContinueWatching = () => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const list = raw ? JSON.parse(raw) : [];

        if (!Array.isArray(list)) {
          setContinueWatching([]);
          return;
        }

        const sorted = list
          .filter((item) => item && item.tmdb_id != null) 
          .sort(
            (a, b) => Number(b.updated_at || 0) - Number(a.updated_at || 0),
          );

        setContinueWatching(sorted);
      } catch {
        setContinueWatching([]);
      }
    };

    loadContinueWatching();

    window.addEventListener("continueWatchingChanged", loadContinueWatching);

    window.addEventListener("storage", loadContinueWatching);

    window.addEventListener("pageshow", loadContinueWatching);

    window.addEventListener("focus", loadContinueWatching);

    return () => {
      window.removeEventListener(
        "continueWatchingChanged",
        loadContinueWatching,
      );

      window.removeEventListener("storage", loadContinueWatching);

      window.removeEventListener("pageshow", loadContinueWatching);

      window.removeEventListener("focus", loadContinueWatching);
    };
  }, []);

  /* ---------- Resume playback ---------- */

  const handleResume = (item) => {
    const seconds = Math.max(0, Math.floor(Number(item.resume_seconds) || 0));

    const path = item.watch_path;

    // Use the actual watch route saved by WatchPage.
    if (
      typeof path === "string" &&
      path.startsWith("/") &&
      !path.startsWith("//") &&
      !path.includes("\\")
    ) {
      const url = new URL(path, window.location.origin);

      if (url.origin === window.location.origin) {
        url.searchParams.set("t", String(seconds));

        navigate(`${url.pathname}${url.search}`);

        return;
      }
    }

    // Compatibility with older Continue Watching entries.
    // Their saved playback time is read in WatchPage.
    onOpenDetails?.(item);
  };

  /* ---------- Load hero and trending ---------- */

  useEffect(() => {
    fetchResults("/trending?type=movie&category=popular")
      .then((movies) => {
        setHeroMovies(movies.filter((movie) => movie.backdrop).slice(0, 4));

        setTrending(movies.slice(0, 10));
      })
      .finally(() => setLoading(false));
  }, []);

  /* ---------- Lazy load Coming Soon ---------- */

  const loadComingSoon = () => {
    if (requested.current.has("comingSoon")) return;

    requested.current.add("comingSoon");

    fetchResults("/trending?type=movie&category=upcoming").then((movies) => {
      const today = new Date();

      const todayDate = [
        today.getFullYear(),

        String(today.getMonth() + 1).padStart(2, "0"),

        String(today.getDate()).padStart(2, "0"),
      ].join("-");

      setComingSoon(
        movies
          .filter(
            (movie) => movie.release_date && movie.release_date >= todayDate,
          )
          .sort((a, b) => a.release_date.localeCompare(b.release_date))
          .slice(0, 10),
      );
    });
  };

  /* ---------- Lazy load In Theatres ---------- */

  const loadInTheatres = () => {
    if (requested.current.has("inTheatres")) return;

    requested.current.add("inTheatres");

    fetchResults("/trending?type=movie&category=now_playing").then((movies) => {
      setInTheatres(movies.slice(0, 10));
    });
  };

  /* ---------- Lazy load Popular TV ---------- */

  const loadPopularTV = () => {
    if (requested.current.has("popularTV")) return;

    requested.current.add("popularTV");

    fetchResults("/trending?type=tv&category=popular").then((movies) => {
      setPopularTV(movies.slice(0, 10));
    });
  };

  /* ---------- Lazy load Top 10 ---------- */

  const loadTopTen = () => {
    if (requested.current.has("topTen")) return;

    requested.current.add("topTen");

    fetchResults("/trending?type=movie&category=top_rated").then((movies) => {
      setTopTen(movies.slice(0, 10));
    });
  };

  if (loading) {
    return <HomeSkeleton />;
  }

  return (
    <div className="relative w-full min-h-screen bg-[#09060a] text-white overflow-x-hidden">
      {/* ---------- Ambient background ---------- */}

      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#09060a]"
      >
        {heroMovies[activeIdx]?.backdrop && (
          <img
            src={heroMovies[activeIdx].backdrop.replace(
              /\/t\/p\/[^/]+\//,
              "/t/p/w300/",
            )}
            alt=""
            decoding="async"
            loading="lazy"
            fetchPriority="low"
            width={300}
            height={169}
            className="absolute inset-0 h-full w-full object-cover scale-150 blur-3xl saturate-[1.6] opacity-70"
          />
        )}

        <div className="absolute inset-0 bg-black/30" />

        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/60 to-transparent" />
      </div>

      <div className="relative z-10">
        <HeroSlider
          movies={heroMovies}
          onOpenDetails={onOpenDetails}
          onIndexChange={setActiveIdx}
        />

        <div className="relative z-20 w-full max-w-[1700px] mx-auto px-3 md:px-6 pb-16 -mt-16 md:-mt-24">
          <PlatformStrip />

          {/* ---------- Continue Watching ---------- */}

          {continueWatching.length > 0 && (
            <SectionRow title="Continue Watching">
              {continueWatching.map((item) => (
                <ContinueCard
                  key={`${item.media_type}-${item.tmdb_id}-${item.season ?? ""}-${item.episode ?? ""}`}
                  item={item}
                  onResume={handleResume}
                />
              ))}
            </SectionRow>
          )}

          {/* ---------- Trending Now ---------- */}

          <SectionRow title="Trending Now" onViewAll={viewAll}>
            {trending.map((movie, i) => (
              <MovieCard
                key={movie.tmdb_id}
                movie={movie}
                onClick={onOpenDetails}
                priority={i < 4}
              />
            ))}
          </SectionRow>

          {/* ---------- Coming Soon ---------- */}

          <LazySection fallback={<SectionSkeleton />}>
            <SectionGate onVisible={loadComingSoon} />

            <SectionRow title="Coming Soon" onViewAll={viewAll}>
              {comingSoon.map((movie) => (
                <MovieCard
                  key={movie.tmdb_id}
                  movie={movie}
                  onClick={onOpenDetails}
                />
              ))}
            </SectionRow>
          </LazySection>

          {/* ---------- Top 10 ---------- */}

          <LazySection fallback={<SectionSkeleton />}>
            <SectionGate onVisible={loadTopTen} />

            <Top10Row
              title="Top 10 Movies"
              movies={topTen.length ? topTen : trending}
              onOpenDetails={onOpenDetails}
              onViewAll={viewAll}
            />
          </LazySection>

          {/* ---------- In Theatres ---------- */}

          <LazySection fallback={<SectionSkeleton />}>
            <SectionGate onVisible={loadInTheatres} />

            <SectionRow title="In Theatres" onViewAll={viewAll}>
              {inTheatres.map((movie) => (
                <MovieCard
                  key={movie.tmdb_id}
                  movie={movie}
                  onClick={onOpenDetails}
                />
              ))}
            </SectionRow>
          </LazySection>

          {/* ---------- Popular TV ---------- */}

          <LazySection fallback={<SectionSkeleton />}>
            <SectionGate onVisible={loadPopularTV} />

            <SectionRow title="Popular TV Series" onViewAll={viewAll}>
              {popularTV.map((movie) => (
                <MovieCard
                  key={movie.tmdb_id}
                  movie={movie}
                  onClick={onOpenDetails}
                />
              ))}
            </SectionRow>
          </LazySection>
        </div>
      </div>
    </div>
  );
}

/* ---------- Lazy Section Loader ---------- */

function SectionGate({ onVisible }) {
  useEffect(() => {
    onVisible();
  }, [onVisible]);

  return null;
}
