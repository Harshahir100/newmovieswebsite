import React, { useState, useEffect, useRef } from "react";
import Hls from "hls.js";
import {
  Tv, Heart, History, Newspaper, Trophy, Clapperboard, Film,
  Music, Smile, Compass, MapPin, List, Calendar, Share2,
  Search, Loader2, Globe, AlertCircle, Play, Pause, Volume2, Maximize, VolumeX
} from "lucide-react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api/live";
const glass = "bg-[#0d0709]/80 backdrop-blur-2xl border border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.7)]";

const getIconForCategory = (cat) => {
  switch (cat) {
    case "All Channels": return Tv;
    case "Favorites": return Heart;
    case "Recently Watched": return History;
    case "News": return Newspaper;
    case "Sports": return Trophy;
    case "Entertainment": return Clapperboard;
    case "Movies": return Film;
    case "Music": return Music;
    case "Kids": return Smile;
    case "Documentary": return Compass;
    case "Regional": return MapPin;
    case "Indian TV": return MapPin;
    case "International": return Globe;
    default: return Tv;
  }
};

const readStorage = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch {
    return [];
  }
};

export default function LiveTV() {
  const [categories, setCategories] = useState([]);
  const [channels, setChannels] = useState([]);
  const [activeCategory, setActiveCategory] = useState("All Channels");
  const [activeChannel, setActiveChannel] = useState(null);
  const [urlIndex, setUrlIndex] = useState(0); // kaunsa stream URL try ho raha hai
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const [countries, setCountries] = useState([]);
  const [languages, setLanguages] = useState([]);
  const [selectedCountry, setSelectedCountry] = useState("All");
  const [selectedLanguage, setSelectedLanguage] = useState("All");

  const [favorites, setFavorites] = useState(() => readStorage("liveFavs"));
  const [recentlyWatched, setRecentlyWatched] = useState(() => readStorage("liveRecent"));

  // Player states
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const [playError, setPlayError] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);

  // 1. Fetch initial data
  useEffect(() => {
    fetch(`${API_URL}/categories`).then((res) => res.json()).then(setCategories).catch(console.error);
    fetch(`${API_URL}/countries`).then((res) => res.json()).then(setCountries).catch(console.error);
    fetch(`${API_URL}/languages`).then((res) => res.json()).then(setLanguages).catch(console.error);
  }, []);

  // 2. Fetch channels (Favorites / Recently Watched local list se aati hain)
  useEffect(() => {
    if (activeCategory === "Favorites") {
      setChannels(favorites);
      setLoading(false);
      return;
    }
    if (activeCategory === "Recently Watched") {
      setChannels(recentlyWatched);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      limit: 100,
      category: activeCategory,
      country: selectedCountry,
      language: selectedLanguage,
    });
    if (search) params.append("search", search);

    fetch(`${API_URL}/channels?${params.toString()}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((data) => {
        setChannels(data.channels || []);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name !== "AbortError") setLoading(false);
      });

    return () => controller.abort();
    // favorites / recentlyWatched yahan dependency nahi hain, isliye
    // channel select ya heart click par list dobara fetch nahi hoti.
  }, [activeCategory, search, selectedCountry, selectedLanguage]);

  // Favorites / Recent tab khula ho to list live update ho
  useEffect(() => {
    if (activeCategory === "Favorites") setChannels(favorites);
  }, [favorites, activeCategory]);

  useEffect(() => {
    if (activeCategory === "Recently Watched") setChannels(recentlyWatched);
  }, [recentlyWatched, activeCategory]);

  // 3. HLS.js playback (proxy ke through)
  useEffect(() => {
    if (!activeChannel || !videoRef.current) return;
    setPlayError(null);
    setIsPlaying(false);

    const video = videoRef.current;
    const rawUrl = activeChannel.urls?.[urlIndex];

    if (!rawUrl) {
      setPlayError("Is channel ke sabhi stream URLs fail ho gaye.");
      return;
    }

    const streamUrl = `${API_URL}/proxy?url=${encodeURIComponent(rawUrl)}`;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const tryPlay = () => {
      video.muted = true;
      setIsMuted(true);
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    };

    const failOrNext = () => {
      if (activeChannel.urls?.[urlIndex + 1]) {
        setUrlIndex((i) => i + 1); // next URL try karo
      } else {
        setPlayError("Stream offline hai ya load nahi ho raha.");
      }
    };

    if (Hls.isSupported()) {
      const hls = new Hls({
        maxBufferLength: 10,
        maxMaxBufferLength: 30,
        enableWorker: true,
        lowLatencyMode: true,
      });
      hlsRef.current = hls;

      hls.loadSource(streamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, tryPlay);

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        console.error("HLS Error:", data);

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          failOrNext();
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      // Native HLS (Safari)
      video.src = streamUrl;
      video.onerror = failOrNext;
      tryPlay();
    } else {
      setPlayError("Ye format is browser mein support nahi hai.");
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.onerror = null;
    };
  }, [activeChannel, urlIndex]);

  // Channel select + recently watched save (effect ke bahar)
  const selectChannel = (ch) => {
    setUrlIndex(0);
    setActiveChannel(ch);

    const updated = [ch, ...recentlyWatched.filter((c) => c.id !== ch.id)].slice(0, 20);
    setRecentlyWatched(updated);
    try {
      localStorage.setItem("liveRecent", JSON.stringify(updated));
    } catch {}
  };

  const toggleFavorite = (ch, e) => {
    if (e) e.stopPropagation();
    const isFav = favorites.some((f) => f.id === ch.id);
    const newFavs = isFav ? favorites.filter((f) => f.id !== ch.id) : [...favorites, ch];
    setFavorites(newFavs);
    try {
      localStorage.setItem("liveFavs", JSON.stringify(newFavs));
    } catch {}
  };

  // Custom player controls
  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const goFullscreen = () => {
    videoRef.current?.requestFullscreen?.();
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white pt-24 px-4 md:px-6 pb-10">
      <div className="max-w-[1700px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* LEFT SIDEBAR */}
        <div className={`lg:col-span-2 rounded-2xl p-4 ${glass} h-[80vh] overflow-y-auto custom-scrollbar`}>
          <div className="flex flex-col gap-1">
            {categories.map((cat) => {
              const Icon = getIconForCategory(cat.name);
              const isActive = activeCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  onClick={() => { setActiveCategory(cat.name); setSearch(""); }}
                  className={`flex items-center justify-between px-3 py-3 rounded-xl transition ${
                    isActive
                      ? "bg-gradient-to-r from-red-600 to-red-800 text-white shadow-[0_0_20px_rgba(229,9,20,0.4)]"
                      : "hover:bg-white/5 text-white/70 hover:text-white"
                  }`}
                >
                  <div className="flex items-center gap-2"><Icon size={16} /><span className="text-sm font-medium">{cat.name}</span></div>
                  <span className="text-xs opacity-60">({cat.count})</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* MIDDLE - Channel List */}
        <div className={`lg:col-span-4 rounded-2xl flex flex-col h-[80vh] ${glass}`}>
          <div className="p-4 border-b border-white/10 flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <button className="flex items-center gap-2 px-4 py-1.5 bg-white/10 rounded-lg text-sm font-medium border border-white/10"><List size={16} /> Channel List</button>
              <button className="flex items-center gap-2 px-4 py-1.5 hover:bg-white/5 rounded-lg text-sm font-medium text-white/60"><Calendar size={16} /> EPG</button>
            </div>
            <div className="flex gap-2">
              <select value={selectedCountry} onChange={(e) => setSelectedCountry(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg py-1.5 px-3 text-xs focus:outline-none w-1/2 text-white">
                <option value="All">All Countries</option>{countries.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={selectedLanguage} onChange={(e) => setSelectedLanguage(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg py-1.5 px-3 text-xs focus:outline-none w-1/2 text-white">
                <option value="All">All Languages</option>{languages.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 text-white/50" size={16} />
              <input type="text" placeholder="Search channels..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full bg-black/50 border border-white/10 rounded-lg py-2 pl-9 pr-4 text-sm focus:outline-none focus:border-red-500 text-white" />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
            {loading ? (
              <div className="flex justify-center items-center h-full"><Loader2 className="animate-spin text-red-500" size={32} /></div>
            ) : channels.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-white/50"><Tv size={40} className="mb-2 opacity-50" /><p>No channels found</p></div>
            ) : (
              channels.map((ch, index) => (
                <button
                  key={`${ch.id}-${index}`}
                  onClick={() => selectChannel(ch)}
                  className={`w-full flex items-center justify-between p-3 rounded-xl transition ${
                    activeChannel?.id === ch.id
                      ? "bg-red-900/40 border border-red-500/50 shadow-[0_0_15px_rgba(229,9,20,0.3)]"
                      : "hover:bg-white/5 border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-3 w-full overflow-hidden">
                    <div className="w-10 h-10 bg-white rounded-md flex items-center justify-center p-1 overflow-hidden shrink-0">
                      <img src={ch.logo || "https://via.placeholder.com/40"} alt={ch.name} className="w-full h-full object-contain" loading="lazy" />
                    </div>
                    <div className="text-left overflow-hidden">
                      <p className="text-sm font-medium truncate">{ch.name}</p>
                      <p className="text-xs text-white/50 truncate">{ch.category} • {ch.country}</p>
                    </div>
                  </div>
                  <Heart
                    size={16}
                    onClick={(e) => toggleFavorite(ch, e)}
                    className={`shrink-0 ml-2 ${favorites.some((f) => f.id === ch.id) ? "fill-red-500 text-red-500" : "text-white/40"}`}
                  />
                </button>
              ))
            )}
          </div>
        </div>

        {/* RIGHT - Player Area */}
        <div className="lg:col-span-6 flex flex-col gap-4">
          <div className="relative rounded-2xl overflow-hidden aspect-video bg-black border border-white/10 group">

            <video ref={videoRef} className="w-full h-full object-contain" controls={false} playsInline />

            {/* Custom Controls Overlay */}
            {activeChannel && !playError && (
              <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 to-transparent p-4 flex flex-col gap-2 opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-10">
                <div className="flex items-center gap-4">
                  <button onClick={togglePlay} className="text-white hover:text-red-500 transition">
                    {isPlaying ? <Pause size={24} /> : <Play size={24} />}
                  </button>
                  <button onClick={toggleMute} className="text-white/80 hover:text-white transition">
                    {isMuted ? <VolumeX size={20} /> : <Volume2 size={20} />}
                  </button>

                  <div className="flex-1 h-1.5 bg-white/20 rounded-full overflow-hidden relative">
                    <div className="absolute top-0 left-0 h-full bg-red-600 w-full"></div>
                  </div>

                  <span className="text-xs text-red-500 font-bold flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span> Live
                  </span>
                  <button onClick={goFullscreen} className="text-white/80 hover:text-white transition">
                    <Maximize size={20} />
                  </button>
                </div>
              </div>
            )}

            {/* Error Overlay */}
            {playError && (
              <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center z-20 p-4 text-center">
                <AlertCircle size={48} className="text-red-500 mb-3" />
                <p className="text-white font-medium mb-2">Playback Error</p>
                <p className="text-white/60 text-sm max-w-md">{playError}</p>
                <p className="text-white/40 text-xs mt-4">Try selecting another channel.</p>
              </div>
            )}

            {/* Live Badge & Logo */}
            {activeChannel && (
              <>
                <div className="absolute top-4 left-4 bg-red-600 text-white text-xs font-bold px-3 py-1 rounded-md flex items-center gap-1 z-10 pointer-events-none">
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" /> LIVE
                </div>
                {activeChannel.logo && (
                  <div className="absolute top-4 right-4 bg-black/50 p-2 rounded-lg backdrop-blur-sm z-10 pointer-events-none">
                    <img src={activeChannel.logo} alt="logo" className="h-8 object-contain" />
                  </div>
                )}
              </>
            )}
          </div>

          {activeChannel && (
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="text-2xl font-bold">{activeChannel.name}</h1>
                  <p className="text-sm text-white/50 mt-1">
                    {activeChannel.category} • {activeChannel.country} • {activeChannel.language}
                    {activeChannel.urls?.length > 1 && ` • Stream ${urlIndex + 1}/${activeChannel.urls.length}`}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={(e) => toggleFavorite(activeChannel, e)}
                    className={`w-10 h-10 rounded-full flex items-center justify-center border ${
                      favorites.some((f) => f.id === activeChannel.id)
                        ? "bg-red-600/20 text-red-500 border-red-500/30"
                        : "bg-white/10 text-white border-white/20"
                    }`}
                  >
                    <Heart size={18} className={favorites.some((f) => f.id === activeChannel.id) ? "fill-red-500" : ""} />
                  </button>
                  <button className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition"><Share2 size={18} /></button>
                </div>
              </div>
              <div className={`p-4 rounded-xl border-l-4 border-red-600 ${glass}`}>
                <p className="text-xs font-bold text-red-500 mb-1">Now Playing</p>
                <h3 className="font-semibold text-white/80">Program information unavailable.</h3>
                <p className="text-sm text-white/40 mt-1">EPG integration coming soon.</p>
              </div>
            </div>
          )}
        </div>
      </div>
      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 6px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 10px; }
      `}</style>
    </div>
  );
}