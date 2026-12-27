import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  X,
  AlertTriangle,
  Loader2,
  ChevronDown,
  SkipForward,
  Maximize,
  Minimize,
} from "lucide-react";

import {
  useResumeSession,
  useTrackPlayback,
  pickResumeStream,
} from "../utils/continueWatching";

const MoviPlayer = lazy(() =>
  import("movi-player/react").then((m) => ({ default: m.MoviPlayer })),
);

const API_BASE = import.meta.env.DEV
  ? ""
  : (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");

const PREFERRED_QUALITY = ["1080p", "720p", "2160p", "480p", "Unknown"];
const UNSUPPORTED_AUDIO = ["DTS", "DTS-HD", "TrueHD"];

const PLAY_TIMEOUT_MS = 10000;
const PLAY_TIMEOUT_MOBILE_MS = 10000;

const ALLOW_HEVC_IF_SUPPORTED = true;

const fallbackUrl = (s) => `${API_BASE}/api/play/${s.token}`;

const isHevc = (s) => Boolean(s?.codec?.includes("HEVC"));
const isH264 = (s) => Boolean(s?.codec?.includes("H.264"));
const isCached = (s) => Boolean(s?.cached || s?.is_torbox_cached);

function containerOf(s) {
  const f = String(s.file_title || "").toLowerCase();

  if (/\.(mp4|m4v|mov)\b/.test(f)) return "mp4";

  if (/\.webm\b/.test(f)) return "webm";

  return "mkv";
}

/* ==========================================
   DEVICE SUPPORT DETECTION
========================================== */

async function detectSupport() {
  const v = document.createElement("video");

  const can = (t) => {
    try {
      return !!v.canPlayType(t);
    } catch {
      return false;
    }
  };

  const ua = navigator.userAgent || "";

  const isIOS =
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const isSafari = /^((?!chrome|chromium|android|edg).)*safari/i.test(ua);

  const isMobile = isIOS || /Android/i.test(ua);

  const native = {
    h264: can('video/mp4; codecs="avc1.640028"'),
    hevc: can('video/mp4; codecs="hvc1.1.6.L120.90"'),
    hevc4k: can('video/mp4; codecs="hvc1.1.6.L153.90"'),
    av1: can('video/mp4; codecs="av01.0.08M.08"'),
    eac3: can('audio/mp4; codecs="ec-3"'),
  };

  let wc = null;

  if (typeof VideoDecoder !== "undefined" && VideoDecoder.isConfigSupported) {
    const test = async (codec, w, h) => {
      try {
        const r = await VideoDecoder.isConfigSupported({
          codec,
          codedWidth: w,
          codedHeight: h,
          hardwareAcceleration: "prefer-hardware",
        });

        return Boolean(r?.supported);
      } catch {
        return false;
      }
    };

    const [h264, hevc, hevc4k, av1] = await Promise.all([
      test("avc1.640028", 1920, 1080),
      test("hvc1.1.6.L120.90", 1920, 1080),
      test("hvc1.1.6.L153.90", 3840, 2160),
      test("av01.0.08M.08", 1920, 1080),
    ]);

    wc = {
      h264,
      hevc,
      hevc4k,
      av1,
    };
  }

  return {
    isApple: isIOS || isSafari,
    isMobile,
    native,
    wc,
    secure: window.isSecureContext,
  };
}

/* ==========================================
   PLAYBACK ENGINE PLAN
========================================== */

function plan(s, sup) {
  const container = containerOf(s);
  const is4k = s.quality === "2160p";

  const hevc = isHevc(s);
  const av1 = Boolean(s.codec?.includes("AV1"));

  const audio = s.audio || [];

  const aac = audio.includes("AAC");
  const dd = audio.includes("DD+") || audio.includes("Atmos");

  // HEVC compatibility
  if (hevc) {
    const nativeHevc = is4k
      ? sup.native.hevc4k
      : sup.native.hevc;

    const wcHevc = is4k
      ? sup.wc?.hevc4k
      : sup.wc?.hevc;

    const hevcOk =
      ALLOW_HEVC_IF_SUPPORTED && (nativeHevc || wcHevc);

    if (!hevcOk) {
      return {
        engine: null,
        ok: false,
        reasons: [
          "Is device par HEVC (H.265) decode nahi hota (black screen aati hai).",
        ],
      };
    }
  }

  const vNative = av1
    ? sup.native.av1
    : hevc
      ? is4k
        ? sup.native.hevc4k
        : sup.native.hevc
      : sup.native.h264;

  const aNative = aac || !dd || sup.native.eac3;

  const nativeOk =
    (container === "mp4" || container === "webm") &&
    vNative &&
    aNative;

  const moviOk = Boolean(
    sup.wc &&
      (av1
        ? sup.wc.av1
        : hevc
          ? is4k
            ? sup.wc.hevc4k
            : sup.wc.hevc
          : sup.wc.h264),
  );

  const engine = nativeOk
    ? "native"
    : moviOk
      ? "movi"
      : null;

  const reasons = [];

  if (!engine) {
    if (container === "mkv" && !sup.wc) {
      reasons.push(
        sup.secure === false
          ? "MKV ke liye HTTPS chahiye. Site ko https:// (ya localhost) par kholiye, http://IP par WebCodecs band rehta hai"
          : "MKV is device/browser par nahi chalti (WebCodecs support nahi hai, browser update ya Chrome try kijiye)",
      );
    } else if (av1) {
      reasons.push("AV1 decode support nahi hai");
    } else {
      reasons.push("Ye format is device par support nahi hota");
    }
  }

  if (
    audio.some((a) => UNSUPPORTED_AUDIO.includes(a)) &&
    !aac
  ) {
    reasons.push("DTS/TrueHD audio ho sakta hai");
  }

  if (is4k && sup.isMobile) {
    reasons.push("4K phone par bahut heavy hai");
  }

  return {
    engine,
    ok: engine !== null && reasons.length === 0,
    reasons,
  };
}

/* ==========================================
   STREAM LABEL
========================================== */

function streamLabel(s, i, p) {
  const langs = s.languages?.length
    ? s.languages.map((l) => l.name).join("+")
    : "Other";

  const parts = [
    s.quality,

    s.codec?.length
      ? s.codec.join("/")
      : null,

    s.audio?.length
      ? s.audio.join("/")
      : null,

    s.size && s.size !== "Size not provided"
      ? s.size
      : null,

    langs,

    isCached(s) ? "Cached" : null,

    p?.engine
      ? p.engine === "native"
        ? "Native"
        : "Movi"
      : null,
  ].filter(Boolean);

  return `${!p || p.ok ? "✅" : "⚠️"} ${i + 1}. ${parts.join(" · ")}`;
}

/* ==========================================
   NATIVE PLAYER
========================================== */

function NativePlayer({
  url,
  startAt,
  playerRef,
  onFail,
  onSuccess,
  timeoutMs = PLAY_TIMEOUT_MS,
}) {
  const [tracks, setTracks] = useState([]);

  const failFn = useRef(onFail);
  const timeoutRef = useRef(null);

  failFn.current = onFail;

  useEffect(() => {
    clearTimeout(timeoutRef.current);

    timeoutRef.current = setTimeout(() => {
      const v = playerRef.current;

      if (v && v.readyState < 3) {
        failFn.current();
      }
    }, timeoutMs);

    return () => {
      clearTimeout(timeoutRef.current);
    };
  }, [url, playerRef, timeoutMs]);

  const readTracks = (v) => {
    const list = v.audioTracks;

    if (!list || list.length < 2) {
      return setTracks([]);
    }

    const out = [];

    for (let i = 0; i < list.length; i++) {
      out.push({
        i,
        label:
          list[i].label ||
          list[i].language ||
          `Audio ${i + 1}`,
        on: Boolean(list[i].enabled),
      });
    }

    setTracks(out);
  };

  const pickTrack = (i) => {
    const list = playerRef.current?.audioTracks;

    if (!list) return;

    for (let k = 0; k < list.length; k++) {
      list[k].enabled = k === i;
    }

    readTracks(playerRef.current);
  };

  return (
    <>
      <video
        ref={playerRef}
        src={url}
        controls
        controlsList="nofullscreen"
        autoPlay
        playsInline
        webkit-playsinline="true"
        preload="auto"
        className="w-full h-full bg-black"
        style={{ background: "#000" }}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;

          // Continue Watching: restore saved playback time.
          if (
            startAt > 0 &&
            Number.isFinite(v.duration) &&
            v.duration > 0
          ) {
            try {
              v.currentTime = Math.min(
                startAt,
                Math.max(0, v.duration - 0.25),
              );
            } catch {}
          }

          readTracks(v);

          v.play?.()?.catch?.(() => {});
        }}
        onPlaying={() => {
          clearTimeout(timeoutRef.current);

          onSuccess?.();
        }}
        onError={(e) => {
          clearTimeout(timeoutRef.current);

          onFail?.(e);
        }}
      />

      {tracks.length > 1 && (
        <select
          value={tracks.find((t) => t.on)?.i ?? 0}
          onChange={(e) =>
            pickTrack(Number(e.target.value))
          }
          className="absolute top-2 right-2 z-10 bg-black/70 border border-white/20 text-white text-xs rounded px-2 py-1"
          title="Audio track"
        >
          {tracks.map((t) => (
            <option key={t.i} value={t.i}>
              {t.label}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

/* ==========================================
   PLAYER MODAL
========================================== */

export default function PlayerModal({
  streams,
  initialStream,
  title,
  movie,
  season,
  episode,
  onClose,

  inline = false,
  onNext = null,
  nextLabel = "Next Ep",
  episodeKey = null,
  loading = false,

  // Continue Watching props
  mediaType = null,
  watchPath = null,
  resumeAt = 0,
  preferSavedStream = true,
}) {
  /* ---------- Continue Watching Session ---------- */

  const resumeSession = useResumeSession({
    movie,
    mediaType,
    season,
    episode,
    resumeAt,
    preferSavedStream,
  });

  /* ---------- Existing player refs ---------- */

  const playerRef = useRef(null);
  const failRef = useRef({});
  const autoPicked = useRef(false);
  const moviTried = useRef({});
  const tried = useRef(new Set());
  const failedAttempt = useRef(null);

  /* ---------- Existing player states ---------- */

  const [support, setSupport] = useState(undefined);

  const [resolved, setResolved] = useState(null);
  const [override, setOverride] = useState({});
  const [moviDirect, setMoviDirect] = useState({});
  const [attempt, setAttempt] = useState(0);

  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [hintDismissed, setHintDismissed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [started, setStarted] = useState(false);

  /* ---------- Fullscreen ---------- */

  const wrapRef = useRef(null);

  const [isFs, setIsFs] = useState(false);

  const cssFs = useRef(false);

  const [uiVisible, setUiVisible] = useState(true);

  const uiTimer = useRef(null);

  /* ---------- Server dropdown ---------- */

  const pickerBtnRef = useRef(null);
  const menuRef = useRef(null);

  const [menuPos, setMenuPos] = useState(null);

  const computeMenuPos = () => {
    const btn = pickerBtnRef.current;

    if (!btn) return;

    const r = btn.getBoundingClientRect();

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const width = Math.min(512, vw - 16);

    const left = Math.max(
      8,
      Math.min(r.right - width, vw - width - 8),
    );

    const top = r.bottom + 6;

    const maxHeight = Math.max(
      160,
      Math.min(vh * 0.5, vh - top - 8),
    );

    setMenuPos({
      left,
      top,
      width,
      maxHeight,
    });
  };

  useEffect(() => {
    if (!menuOpen) return;

    computeMenuPos();

    const onScroll = (e) => {
      if (
        menuRef.current &&
        menuRef.current.contains(e.target)
      ) {
        return;
      }

      setMenuOpen(false);
    };

    const onResize = () => computeMenuPos();

    window.addEventListener("scroll", onScroll, true);

    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("scroll", onScroll, true);

      window.removeEventListener("resize", onResize);
    };
  }, [menuOpen, isFs]);

  /* ---------- Player UI visibility ---------- */

  const bumpUi = () => {
    setUiVisible(true);

    clearTimeout(uiTimer.current);

    uiTimer.current = setTimeout(
      () => setUiVisible(false),
      3000,
    );
  };

  const posterPath =
    movie?.backdrop_path || movie?.poster_path;

  const posterUrl = posterPath
    ? `https://image.tmdb.org/t/p/w780${posterPath}`
    : null;

  useEffect(() => {
    bumpUi();

    return () => clearTimeout(uiTimer.current);
  }, []);

  /* ---------- Fullscreen event ---------- */

  useEffect(() => {
    const onFs = () => {
      const current =
        document.fullscreenElement ||
        document.webkitFullscreenElement;

      const wrap = wrapRef.current;

      setIsFs(
        cssFs.current ||
          Boolean(wrap && current === wrap),
      );

      bumpUi();
    };

    document.addEventListener(
      "fullscreenchange",
      onFs,
    );

    document.addEventListener(
      "webkitfullscreenchange",
      onFs,
    );

    return () => {
      document.removeEventListener(
        "fullscreenchange",
        onFs,
      );

      document.removeEventListener(
        "webkitfullscreenchange",
        onFs,
      );
    };
  }, []);

  /* ---------- Fullscreen toggle ---------- */

  const toggleFullscreen = async () => {
    const wrap = wrapRef.current;

    if (!wrap) return;

    bumpUi();

    if (cssFs.current) {
      cssFs.current = false;

      setIsFs(false);

      return;
    }

    const current =
      document.fullscreenElement ||
      document.webkitFullscreenElement;

    try {
      if (current) {
        const exit =
          document.exitFullscreen ||
          document.webkitExitFullscreen;

        if (exit) {
          await exit.call(document);
        }

        return;
      }

      const request =
        wrap.requestFullscreen ||
        wrap.webkitRequestFullscreen;

      if (request) {
        await request.call(wrap);

        return;
      }
    } catch (err) {
      console.warn("Fullscreen fallback:", err);
    }

    cssFs.current = true;

    setIsFs(true);
  };

  /* ---------- Series orientation handling ---------- */

  useEffect(() => {
    if (episodeKey == null || !isFs) return;

    const wrap = wrapRef.current;

    if (!wrap) return;

    let frame = 0;
    let timer = 0;

    const refresh = () => {
      cancelAnimationFrame(frame);

      clearTimeout(timer);

      frame = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          window.dispatchEvent(
            new Event("resize"),
          );
        }, 120);
      });
    };

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(refresh)
        : null;

    observer?.observe(wrap);

    window.addEventListener(
      "orientationchange",
      refresh,
    );

    refresh();

    return () => {
      observer?.disconnect();

      window.removeEventListener(
        "orientationchange",
        refresh,
      );

      cancelAnimationFrame(frame);

      clearTimeout(timer);
    };
  }, [isFs, episodeKey]);

  /* ---------- Stream search states ---------- */

  const [searchQueue, setSearchQueue] = useState([]);
  const [currentIdx, setCurrentIdx] = useState(0);

  useEffect(() => {
    let alive = true;

    detectSupport().then((s) => {
      if (alive) {
        setSupport(s);
      }
    });

    return () => {
      alive = false;
    };
  }, []);

  /* ---------- Escape keyboard handling ---------- */

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;

      if (cssFs.current) {
        cssFs.current = false;

        setIsFs(false);

        return;
      }

      if (
        !document.fullscreenElement &&
        !document.webkitFullscreenElement &&
        !inline
      ) {
        onClose();
      }
    };

    window.addEventListener("keydown", onKey);

    return () =>
      window.removeEventListener("keydown", onKey);
  }, [onClose, inline]);

  /* ==========================================
     BUILD STREAM QUEUE
  ========================================== */

  useEffect(() => {
    if (!streams.length) {
      setSearchQueue([]);

      return;
    }

    const cached = streams.filter(isCached);

    const others = streams.filter(
      (s) => !isCached(s),
    );

    const rank = (a, b) =>
      Number(isH264(b)) - Number(isH264(a));

    const queue = [
      ...cached.sort(rank),
      ...others.sort(rank),
    ];

    tried.current.clear();

    failRef.current = {};

    autoPicked.current = false;

    setSearchQueue(queue);

    const idx = queue.findIndex(
      (s) => s.token === initialStream?.token,
    );

    setCurrentIdx(idx >= 0 ? idx : 0);
  }, [streams, initialStream]);

  /* ---------- Current stream ---------- */

  const current = loading
    ? null
    : searchQueue[currentIdx] || null;

  useEffect(() => {
    setStarted(false);
  }, [current?.token, attempt]);

  /* ---------- Episode changes ---------- */

  const prevEpKey = useRef(episodeKey);

  useEffect(() => {
    if (prevEpKey.current === episodeKey) {
      return;
    }

    prevEpKey.current = episodeKey;

    failRef.current = {};

    tried.current.clear();

    moviTried.current = {};

    autoPicked.current = false;

    setOverride({});
    setMoviDirect({});
    setError(null);
    setNotice(null);
    setHintDismissed(false);
    setMenuOpen(false);
    setResolved(null);

    setAttempt((a) => a + 1);
  }, [episodeKey]);

  /* ---------- Supported stream plans ---------- */

  const plans = useMemo(() => {
    const map = new Map();

    if (support) {
      streams.forEach((s) =>
        map.set(s.token, plan(s, support)),
      );
    }

    return map;
  }, [streams, support]);

  const currentPlan = plans.get(current?.token);

  /* ---------- Best alternative stream ---------- */

  const bestAlt = useMemo(() => {
    const score = (s) => {
      const p = plans.get(s.token);

      if (!p?.ok) return -1;

      if (!isH264(s)) return -1;

      let n = isCached(s) ? 40 : 30;

      const q = PREFERRED_QUALITY.indexOf(
        s.quality,
      );

      return n * 100 - (q === -1 ? 99 : q);
    };

    return (
      streams
        .filter(
          (s) =>
            s.token !== current?.token &&
            plans.get(s.token)?.ok &&
            isH264(s),
        )
        .sort((a, b) => score(b) - score(a))[0] ||
      null
    );
  }, [streams, plans, current?.token]);

  /* ---------- Find next stream ---------- */

  const findNextStream = () => {
    if (current) {
      tried.current.add(current.token);
    }

    const nextIdx = searchQueue.findIndex(
      (s) =>
        !tried.current.has(s.token) &&
        plans.get(s.token)?.engine,
    );

    if (nextIdx < 0) {
      setError(
        "Ye video is device par kisi bhi stream se nahi chal pa raha.",
      );

      return;
    }

    setCurrentIdx(nextIdx);
    setError(null);
    setNotice(null);
    setHintDismissed(false);
    setResolved(null);

    setAttempt((a) => a + 1);
  };

  const findNextRef = useRef(findNextStream);

  findNextRef.current = findNextStream;

  /* ---------- Manual stream selection ---------- */

  const switchTo = (next, msg) => {
    if (
      !next ||
      next.token === current?.token
    ) {
      return;
    }

    if (
      isHevc(next) &&
      !plans.get(next.token)?.engine
    ) {
      setNotice(
        "⚠️ Ye HEVC (H.265) stream is device par decode nahi hoti. Kripya H.264 stream chuniye.",
      );

      return;
    }

    const newIdx = searchQueue.findIndex(
      (s) => s.token === next.token,
    );

    if (newIdx >= 0) {
      setCurrentIdx(newIdx);
    }

    delete failRef.current[next.token];

    tried.current.delete(next.token);

    setError(null);
    setHintDismissed(false);
    setNotice(msg || null);
    setResolved(null);

    setAttempt((a) => a + 1);
  };

  /* ==========================================
     AUTO SELECT PREVIOUS STREAM
     Continue Watching + existing fallback
  ========================================== */

  useEffect(() => {
    if (
      !support ||
      autoPicked.current ||
      loading ||
      !searchQueue.length
    ) {
      return;
    }

    autoPicked.current = true;

    const best = pickResumeStream(
      searchQueue,
      plans,
      resumeSession,
    );

    if (
      best &&
      best.token !== current?.token
    ) {
      setCurrentIdx(
        searchQueue.findIndex(
          (s) => s.token === best.token,
        ),
      );
    }
  }, [
    support,
    currentPlan,
    searchQueue,
    plans,
    current,
    loading,
    resumeSession,
  ]);

  /* ==========================================
     RESOLVE STREAM URL
  ========================================== */

  useEffect(() => {
    if (
      !current ||
      !support ||
      !autoPicked.current ||
      !currentPlan?.engine ||
      error
    ) {
      return;
    }

    const best = pickResumeStream(
      searchQueue,
      plans,
      resumeSession,
    );

    if (
      attempt === 0 &&
      best &&
      best.token !== current.token
    ) {
      return;
    }

    const ctrl = new AbortController();

    let alive = true;

    setResolved(null);

    const fresh = failRef.current[current.token]?.fresh
      ? "?fresh=1"
      : "";

    fetch(
      `${API_BASE}/api/resolve/${current.token}${fresh}`,
      {
        signal: ctrl.signal,
        cache: "no-store",
      },
    )
      .then(async (r) => {
        if (!r.ok) {
          throw Object.assign(
            new Error(`HTTP ${r.status}`),
            {
              status: r.status,
            },
          );
        }

        return r.json();
      })
      .then((d) => {
        if (alive && d.url) {
          setResolved({
            token: current.token,
            url: d.url,
          });
        }
      })
      .catch((err) => {
        if (
          !alive ||
          err.name === "AbortError"
        ) {
          return;
        }

        if ([401, 403, 429].includes(err.status)) {
          setError(
            "Provider denied access or rate limit reached. Please try later.",
          );
        } else {
          onNativeFail();
        }
      });

    return () => {
      alive = false;

      ctrl.abort();
    };
  }, [
    current?.token,
    attempt,
    support,
    currentPlan?.engine,
    error,
    resumeSession,
  ]);

  /* ---------- Engine and resolved URL ---------- */

  const engine =
    override[current?.token] ||
    (currentPlan
      ? currentPlan.engine
      : "native");

  const url =
    resolved &&
    current &&
    resolved.token === current.token
      ? resolved.url
      : null;

  /* ==========================================
     CONTINUE WATCHING PLAYBACK TRACKING
  ========================================== */

  useTrackPlayback({
    session: resumeSession,
    movie,
    title,
    stream: current,
    url: error ? null : url,
    engine,
    attempt,
    watchPath,
    playerRef,
    wrapRef,
  });

  /* ---------- Native player failure ---------- */

  const onNativeFail = () => {
    const st = (failRef.current[current.token] ||= {
      n: 0,
      fresh: false,
    });

    st.n += 1;

    if (st.n === 1) {
      st.fresh = true;

      setAttempt((a) => a + 1);
    } else if (st.n === 2 && support?.wc) {
      setOverride((o) => ({
        ...o,
        [current.token]: "movi",
      }));

      setNotice(
        "Native player fail hua, Movi se try ho raha hai.",
      );
    } else {
      findNextStream();
    }
  };

  /* ==========================================
     MOVI PLAYER TIMEOUT
  ========================================== */

  useEffect(() => {
    if (
      engine !== "movi" ||
      !url ||
      error
    ) {
      return;
    }

    let cancelled = false;
    let timer = null;
    let target = null;

    const attach = (n = 0) => {
      if (cancelled) return;

      const r = playerRef.current;

      const el =
        r &&
        (
          typeof r.addEventListener === "function"
            ? r
            : r.element || r.current
        );

      if (!el) {
        if (n < 40) {
          timer = setTimeout(
            () => attach(n + 1),
            250,
          );
        }

        return;
      }

      target = el;
    };

    attach();

    let didStart = false;

    const markStarted = () => {
      didStart = true;

      setStarted(true);
    };

    const evs = [
      "playing",
      "loadeddata",
      "canplay",
      "timeupdate",
    ];

    const bindStart = () => {
      if (cancelled) return;

      if (!target) {
        setTimeout(bindStart, 250);

        return;
      }

      evs.forEach((e) =>
        target.addEventListener(e, markStarted),
      );
    };

    bindStart();

    const playTimer = setTimeout(
      () => {
        if (cancelled) return;

        const t = target;

        const playing =
          didStart ||
          (
            t &&
            (
              t.paused === false ||
              t.currentTime > 0 ||
              t.readyState >= 3
            )
          );

        if (!playing) {
          onNativeFail();
        } else {
          setStarted(true);
        }
      },
      support?.isMobile
        ? PLAY_TIMEOUT_MOBILE_MS
        : PLAY_TIMEOUT_MS,
    );

    return () => {
      cancelled = true;

      clearTimeout(timer);

      clearTimeout(playTimer);

      if (target) {
        evs.forEach((e) =>
          target.removeEventListener(
            e,
            markStarted,
          ),
        );
      }
    };
  }, [
    engine,
    url,
    error,
    current?.token,
    attempt,
    moviDirect,
    support?.isMobile,
  ]);

  /* ---------- Compatibility warning ---------- */

  const showHint =
    currentPlan &&
    currentPlan.engine &&
    !currentPlan.ok &&
    bestAlt &&
    !hintDismissed &&
    !error;

  /* ==========================================
     SERVER SELECTOR
  ========================================== */

  const serverPicker = (
    <>
      {searchQueue.length > 1 && current && (
        <>
          <button
            ref={pickerBtnRef}
            type="button"
            onClick={() =>
              setMenuOpen((o) => !o)
            }
            className="bg-black/50 backdrop-blur-xl border border-white/20 text-white text-[11px] sm:text-xs rounded px-2 py-1.5 outline-none max-w-[48%] sm:max-w-md flex items-center gap-1 min-w-0"
            title="✅ = is device par chalegi, ⚠️ = problem ho sakti hai"
          >
            <span className="truncate">
              {streamLabel(
                current,
                searchQueue.findIndex(
                  (s) => s.token === current.token,
                ),
                currentPlan,
              )}
            </span>

            <ChevronDown
              size={14}
              className={`shrink-0 transition ${
                menuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {menuOpen &&
            menuPos &&
            createPortal(
              <>
                <div
                  className="fixed inset-0 z-[9998]"
                  onClick={() =>
                    setMenuOpen(false)
                  }
                />

                <div
                  ref={menuRef}
                  className="fixed z-[9999] overflow-y-auto overscroll-contain bg-zinc-900/95 backdrop-blur-2xl border border-white/15 rounded-lg shadow-2xl"
                  style={{
                    left: menuPos.left,
                    top: menuPos.top,
                    width: menuPos.width,
                    maxHeight: menuPos.maxHeight,
                  }}
                >
                  {searchQueue.map((s, i) => {
                    const isCur =
                      s.token === current.token;

                    return (
                      <button
                        key={s.token}
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);

                          switchTo(s);
                        }}
                        className={`w-full text-left px-3 py-2 text-[11px] sm:text-xs break-words border-b border-white/5 last:border-b-0 ${
                          isCur
                            ? "bg-red-600/30 text-white"
                            : "text-gray-200 hover:bg-white/10"
                        }`}
                      >
                        {streamLabel(
                          s,
                          i,
                          plans.get(s.token),
                        )}
                      </button>
                    );
                  })}
                </div>
              </>,

              isFs && wrapRef.current
                ? wrapRef.current
                : document.body,
            )}
        </>
      )}
    </>
  );

  /* ==========================================
     PLAYER UI
  ========================================== */

  return (
    <div
      className={
        inline
          ? "w-full"
          : "fixed inset-0 z-[200] bg-black/90 flex items-center justify-center p-0 sm:p-3 md:p-6"
      }
    >
      <div
        className={
          inline
            ? "w-full bg-black/40 rounded-xl sm:rounded-2xl flex flex-col border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.5)]"
            : "w-full md:max-w-5xl lg:max-w-6xl bg-black sm:rounded-xl flex flex-col max-h-full"
        }
      >
        {/* ---------- Top bar ---------- */}

        <div
          className={`flex items-center gap-2 sm:gap-3 px-3 py-2 border-b border-white/10 rounded-t-xl sm:rounded-t-2xl ${
            inline
              ? "bg-black/30 backdrop-blur-xl"
              : "bg-zinc-950"
          }`}
        >
          <h3 className="flex-1 min-w-0 truncate text-white font-semibold text-sm sm:text-base text-left">
            {title}
          </h3>

          {!isFs && serverPicker}

          <button
            onClick={onClose}
            className="bg-white/10 hover:bg-white/20 p-1.5 rounded-full text-white shrink-0"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* ---------- Player notice ---------- */}

        {notice && (
          <div className="px-3 py-1.5 bg-blue-500/10 border-b border-blue-500/30 text-blue-200 text-[11px] sm:text-xs">
            {notice}
          </div>
        )}

        {/* ---------- Codec compatibility hint ---------- */}

        {showHint && (
          <div className="flex items-start gap-2 px-3 py-2 bg-yellow-500/10 border-b border-yellow-500/30 text-yellow-200 text-[11px] sm:text-xs">
            <AlertTriangle
              size={14}
              className="shrink-0 mt-0.5"
            />

            <span className="flex-1 text-left">
              {currentPlan.reasons.join(". ")}.
            </span>

            <button
              onClick={() => switchTo(bestAlt)}
              className="bg-yellow-400 text-black font-semibold px-2 py-1 rounded shrink-0"
            >
              {bestAlt.quality} chalao
            </button>

            <button
              onClick={() =>
                setHintDismissed(true)
              }
              className="text-yellow-200/70 hover:text-yellow-100 shrink-0"
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        )}

        /* ---------- Video player wrapper ---------- */

        <div
          ref={wrapRef}
          data-series-fullscreen={
            episodeKey != null && isFs
              ? "true"
              : undefined
          }
          onPointerMove={bumpUi}
          onPointerDown={bumpUi}
          onTouchStart={bumpUi}
          className={
            isFs
              ? "fixed inset-0 z-[99999] w-full h-[100dvh] bg-black overflow-hidden"
              : "relative w-full aspect-video max-h-[75vh] bg-black overflow-hidden rounded-b-xl sm:rounded-b-2xl"
          }
          style={
            isFs
              ? {
                  width:
                    episodeKey != null
                      ? "100vw"
                      : "100%",

                  height: "100dvh",

                  minWidth:
                    episodeKey != null
                      ? "100vw"
                      : undefined,

                  minHeight:
                    episodeKey != null
                      ? "100dvh"
                      : undefined,

                  margin:
                    episodeKey != null
                      ? 0
                      : undefined,

                  maxWidth: "none",
                  maxHeight: "none",
                  background: "#000",
                }
              : undefined
          }
        >
          {episodeKey != null && (
            <style>{`
              [data-series-fullscreen="true"] {
                position: fixed !important;
                inset: 0 !important;
                width: 100vw !important;
                height: 100dvh !important;
                max-width: none !important;
                max-height: none !important;
                aspect-ratio: auto !important;
                margin: 0 !important;
              }

              [data-series-fullscreen="true"] > video {
                position: absolute;
                inset: 0;
                width: 100% !important;
                height: 100% !important;
                object-fit: contain;
              }

              div:has(> [data-series-fullscreen="true"]) {
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
              }
            `}</style>
          )}

          {/* ---------- Fullscreen button ---------- */}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();

              toggleFullscreen();
            }}
            aria-label={
              isFs
                ? "Exit fullscreen"
                : "Fullscreen"
            }
            className={`absolute right-3 top-16 z-[100]
              bg-black/70 text-white p-2.5 rounded-lg
              border border-white/20 transition-opacity
              ${
                uiVisible
                  ? "opacity-100"
                  : "opacity-0 pointer-events-none"
              }`}
          >
            {isFs
              ? <Minimize size={20} />
              : <Maximize size={20} />
            }
          </button>

          {/* ---------- Fullscreen top bar ---------- */}

          {isFs && (
            <div
              className={`absolute top-0 inset-x-0 z-30 flex items-center gap-3 px-4 py-3 bg-gradient-to-b from-black/80 to-transparent transition-opacity duration-300 ${
                uiVisible || menuOpen
                  ? "opacity-100"
                  : "opacity-0 pointer-events-none"
              }`}
            >
              <h3 className="flex-1 min-w-0 truncate text-white font-semibold text-sm sm:text-lg text-left">
                {title}
              </h3>

              {serverPicker}
            </div>
          )}

          {/* ---------- Next Episode ---------- */}

          {onNext &&
            !error &&
            !loading &&
            current && (
              <button
                onClick={onNext}
                className={`absolute right-3 bottom-16 sm:bottom-20 z-30 flex items-center gap-1.5 bg-black/70 hover:bg-white hover:text-black backdrop-blur-md border border-white/40 text-white text-xs sm:text-sm font-bold px-3 sm:px-4 py-1.5 sm:py-2 rounded-md transition-all duration-300 ${
                  uiVisible
                    ? "opacity-100"
                    : "opacity-0 pointer-events-none"
                }`}
              >
                {nextLabel}

                <SkipForward
                  size={14}
                  fill="currentColor"
                />
              </button>
            )}

          {/* ---------- No streams ---------- */}

          {!current && !loading && (
            <div className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm">
              Is episode ke liye koi stream nahi mili.
            </div>
          )}

          {/* ---------- Loading poster ---------- */}

          {!error &&
            (current || loading) &&
            !started && (
              <div className="absolute inset-0 z-10 pointer-events-none">
                {posterUrl && (
                  <>
                    <img
                      src={posterUrl}
                      alt=""
                      className="absolute inset-0 w-full h-full object-cover"
                    />

                    <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" />
                  </>
                )}

                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2
                    className="animate-spin text-red-500"
                    size={40}
                  />
                </div>
              </div>
            )}

          {/* ==========================================
              NATIVE PLAYER + RESUME PLAYBACK
          ========================================== */}

          {support &&
            url &&
            !error &&
            engine === "native" && (
              <NativePlayer
                key={`${current.token}:n:${attempt}`}
                url={url}
                startAt={resumeSession.position}
                playerRef={playerRef}
                onFail={onNativeFail}
                onSuccess={() => {
                  setNotice(null);

                  setStarted(true);
                }}
                timeoutMs={
                  support?.isMobile
                    ? PLAY_TIMEOUT_MOBILE_MS
                    : PLAY_TIMEOUT_MS
                }
              />
            )}

          {/* ==========================================
              MOVI PLAYER + RESUME TRACKING
          ========================================== */}

          {support &&
            url &&
            !error &&
            engine === "movi" && (
              <Suspense
                fallback={
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Loader2
                      className="animate-spin text-red-500"
                      size={40}
                    />
                  </div>
                }
              >
                <MoviPlayer
                  key={`${current.token}:m:${attempt}:${moviDirect[current.token] ? "d" : "r"}`}
                  ref={playerRef}
                  src={url}
                  autoplay
                  playsinline
                  controls
                  fallback="native"
                  theme="dark"
                  style={{
                    width: "100%",
                    height: "100%",
                    display: "block",

                    ...(episodeKey != null && isFs
                      ? {
                          position: "absolute",
                          inset: 0,
                          maxWidth: "none",
                          maxHeight: "none",
                        }
                      : {}),

                    background: "#000",
                  }}
                  onError={onNativeFail}
                />
              </Suspense>
            )}

          {/* ---------- Unsupported stream ---------- */}

          {support &&
            engine === null &&
            !error && (
              <div className="absolute inset-0 z-20 flex items-center justify-center p-4 bg-black">
                <div className="max-w-md w-full bg-zinc-900 border border-yellow-500/50 rounded-xl p-5 text-center">
                  <AlertTriangle
                    className="mx-auto text-yellow-400 mb-3"
                    size={28}
                  />

                  <p className="text-sm text-gray-100 mb-2">
                    {currentPlan?.reasons?.join(". ") ||
                      "Ye stream is device par nahi chal sakti"}
                    .
                  </p>

                  <div className="flex flex-col sm:flex-row gap-2 justify-center">
                    {bestAlt && (
                      <button
                        onClick={() =>
                          switchTo(bestAlt)
                        }
                        className="bg-white text-black hover:bg-gray-200 px-4 py-2 rounded-md text-sm font-bold"
                      >
                        {bestAlt.quality} chalao (H.264)
                      </button>
                    )}

                    <button
                      onClick={onClose}
                      className="bg-zinc-700 hover:bg-zinc-600 text-white px-4 py-2 rounded-md text-sm"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            )}

          {/* ---------- Error screen ---------- */}

          {error && (
            <div className="absolute inset-0 z-20 flex items-center justify-center p-4 bg-black/80">
              <div className="max-w-md w-full bg-zinc-900 border border-red-500/50 rounded-xl p-5 text-center">
                <AlertTriangle
                  className="mx-auto text-red-400 mb-3"
                  size={28}
                />

                <p className="text-sm text-gray-200 mb-4">
                  {error}
                </p>

                {bestAlt && (
                  <button
                    onClick={() =>
                      switchTo(bestAlt)
                    }
                    className="bg-white text-black hover:bg-gray-200 px-4 py-2 rounded-md text-sm font-bold"
                  >
                    {bestAlt.quality} H.264 stream try karein
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}