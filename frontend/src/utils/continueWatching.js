import { useEffect, useRef } from "react";

const KEY = "continueWatching";

function readHistory() {
  try {
    const items = JSON.parse(
      localStorage.getItem(KEY) || "[]"
    );

    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function writeHistory(items) {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify(items.slice(0, 20))
    );

    window.dispatchEvent(
      new Event("continueWatchingChanged")
    );
  } catch {}
}

function mediaKey(id, type, season, episode) {
  return JSON.stringify([
    String(id),
    type,
    type === "tv" ? String(season ?? "") : "",
    type === "tv" ? String(episode ?? "") : "",
  ]);
}

function entryKey(item) {
  return mediaKey(
    item.tmdb_id,
    item.media_type,
    item.season,
    item.episode
  );
}

/* ---------- Stable stream identity ---------- */

export function streamIdentity(stream) {
  if (!stream) return "";

  return JSON.stringify([
    stream.name || "",
    stream.file_title || "",
    stream.quality || "",
    stream.size_bytes || stream.size || "",
    stream.source || "",
  ]);
}

/* ---------- Restore saved session ---------- */

export function useResumeSession({
  movie,
  mediaType,
  season,
  episode,
  resumeAt = 0,
  preferSavedStream = true,
}) {
  const ref = useRef(null);

  const id = movie?.tmdb_id ?? movie?.id;

  const type =
    mediaType ||
    (movie?.media_type === "tv" || season != null
      ? "tv"
      : "movie");

  const key = mediaKey(
    id,
    type,
    season,
    episode
  );

  if (!ref.current || ref.current.key !== key) {
    const saved = readHistory().find(
      (item) => entryKey(item) === key
    );

    const savedTime = Number(
      saved?.resume_seconds || 0
    );

    const requestedTime = Number(resumeAt || 0);

    ref.current = {
      key,
      id,
      type,
      season,
      episode,

      position:
        Number.isFinite(savedTime) && savedTime > 0
          ? savedTime
          : Number.isFinite(requestedTime) &&
              requestedTime > 0
            ? requestedTime
            : 0,

      streamKey: saved?.stream_key || "",
      completed: false,
    };
  }

  ref.current.preferSavedStream =
    preferSavedStream && Number(resumeAt) > 0;

  return ref.current;
}

/* ---------- Previous stream preference ---------- */

export function pickResumeStream(
  streams,
  plans,
  session
) {
  if (
    session.preferSavedStream &&
    session.streamKey
  ) {
    const savedStream = streams.find(
      (stream) =>
        streamIdentity(stream) === session.streamKey &&
        plans.get(stream.token)?.engine
    );

    if (savedStream) return savedStream;
  }

  return streams.find(
    (stream) => plans.get(stream.token)?.engine
  );
}

/* ---------- Find actual player ---------- */

function findVideo(root) {
  if (!root) return null;

  const video = root.querySelector?.("video");

  if (video) return video;

  for (const element of root.querySelectorAll?.("*") || []) {
    if (element.shadowRoot) {
      const found = findVideo(element.shadowRoot);

      if (found) return found;
    }
  }

  return null;
}

function getPlayerTarget(playerRef, wrapRef) {
  const ref = playerRef.current;

  const candidates = [
    ref,
    ref?.element,
    ref?.current,
    findVideo(wrapRef.current),
  ];

  return (
    candidates.find(
      (candidate) =>
        candidate &&
        typeof candidate.addEventListener === "function" &&
        typeof candidate.currentTime === "number" &&
        typeof candidate.duration === "number"
    ) || null
  );
}

/* ---------- Playback tracking ---------- */

export function useTrackPlayback({
  session,
  movie,
  title,
  stream,
  url,
  engine,
  attempt,
  watchPath,
  playerRef,
  wrapRef,
}) {
  useEffect(() => {
    if (!url || !stream || session.id == null) {
      return;
    }

    let player = null;
    let restored = false;
    let lastSave = 0;
    let lastSeek = 0;
    let seekAttempts = 0;

    const restore = () => {
      if (
        !player ||
        restored ||
        session.completed
      ) {
        return;
      }

      const duration = Number(player.duration);

      if (!Number.isFinite(duration) || duration <= 0) {
        return;
      }

      const target = Math.min(
        session.position,
        Math.max(0, duration - 0.25)
      );

      if (
        target === 0 ||
        (
          Math.abs(player.currentTime - target) < 1.5 &&
          !player.seeking
        )
      ) {
        restored = true;
        return;
      }

      if (player.seeking) return;

      if (Date.now() - lastSeek < 500) return;

      if (seekAttempts >= 6) return;

      lastSeek = Date.now();
      seekAttempts += 1;

      try {
        player.currentTime = target;
      } catch {}
    };

    const save = (force = false) => {
      if (
        !player ||
        !restored ||
        session.completed ||
        player.ended ||
        player.seeking
      ) {
        return;
      }

      const current = Number(player.currentTime);
      const duration = Number(player.duration);

      if (
        !Number.isFinite(current) ||
        current <= 0 ||
        !Number.isFinite(duration) ||
        duration <= 0
      ) {
        return;
      }

      session.position = current;
      session.streamKey = streamIdentity(stream);

      const now = Date.now();

      if (!force && now - lastSave < 5000) {
        return;
      }

      lastSave = now;

      const history = readHistory();

      const old = history.find(
        (item) => entryKey(item) === session.key
      );

      const entry = {
        ...old,

        tmdb_id: session.id,
        media_type: session.type,
        season: session.season ?? null,
        episode: session.episode ?? null,

        title:
          movie?.title ||
          movie?.name ||
          title ||
          old?.title ||
          "",

        poster: movie?.poster_path
          ? `https://image.tmdb.org/t/p/w342${movie.poster_path}`
          : movie?.poster || old?.poster || "",

        backdrop: movie?.backdrop_path
          ? `https://image.tmdb.org/t/p/w1280${movie.backdrop_path}`
          : movie?.backdrop || old?.backdrop || "",

        resume_seconds: Math.floor(current),

        duration_seconds: Math.floor(duration),

        progress: Math.min(
          100,
          (current / duration) * 100
        ),

        stream_key: session.streamKey,

        watch_path:
          watchPath ||
          old?.watch_path ||
          null,

        updatedAt: now,
        updated_at: now,
      };

      writeHistory([
        entry,
        ...history.filter(
          (item) => entryKey(item) !== session.key
        ),
      ]);
    };

    const onTimeUpdate = () => {
      restore();
      save();
    };

    const onPause = () => save(true);

    const onSeeked = () => {
      restore();
      save(true);
    };

    const onEnded = () => {
      session.completed = true;
      session.position = 0;

      writeHistory(
        readHistory().filter(
          (item) => entryKey(item) !== session.key
        )
      );
    };

    const onLoadStart = () => {
      restored = false;
      seekAttempts = 0;
      lastSeek = 0;
    };

    const onPageHide = () => save(true);

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        save(true);
      }
    };

    const detach = () => {
      if (!player) return;

      save(true);

      player.removeEventListener(
        "loadedmetadata",
        restore
      );

      player.removeEventListener("canplay", restore);

      player.removeEventListener(
        "durationchange",
        restore
      );

      player.removeEventListener(
        "timeupdate",
        onTimeUpdate
      );

      player.removeEventListener("pause", onPause);
      player.removeEventListener("seeked", onSeeked);
      player.removeEventListener("ended", onEnded);

      player.removeEventListener(
        "loadstart",
        onLoadStart
      );
    };

    const checkPlayer = () => {
      const target = getPlayerTarget(
        playerRef,
        wrapRef
      );

      if (target !== player) {
        detach();

        player = target;
        restored = false;
        seekAttempts = 0;
        lastSeek = 0;

        if (!player) return;

        player.addEventListener(
          "loadedmetadata",
          restore
        );

        player.addEventListener("canplay", restore);

        player.addEventListener(
          "durationchange",
          restore
        );

        player.addEventListener(
          "timeupdate",
          onTimeUpdate
        );

        player.addEventListener("pause", onPause);
        player.addEventListener("seeked", onSeeked);
        player.addEventListener("ended", onEnded);

        player.addEventListener(
          "loadstart",
          onLoadStart
        );
      }

      restore();
      save();
    };

    checkPlayer();

    const timer = setInterval(checkPlayer, 500);

    window.addEventListener(
      "pagehide",
      onPageHide
    );

    document.addEventListener(
      "visibilitychange",
      onVisibility
    );

    return () => {
      clearInterval(timer);

      detach();

      window.removeEventListener(
        "pagehide",
        onPageHide
      );

      document.removeEventListener(
        "visibilitychange",
        onVisibility
      );
    };
  }, [
    session,
    movie,
    title,
    stream,
    url,
    engine,
    attempt,
    watchPath,
    playerRef,
    wrapRef,
  ]);
}