/**
 * StreamX v2 — tmdb.js
 * Pure TMDB API layer. Every piece of content data originates here.
 * NO hard-coded movie, TV, anime, or trending arrays.
 */

const TMDB = (() => {
  // Bounded in-memory LRU cache + in-flight request deduplication
  const _cache = new Map();
  const _inFlight = new Map();
  const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
  const MAX_CACHE_ENTRIES = 160;

  function _cacheSet(key, data) {
    if (_cache.has(key)) _cache.delete(key);
    _cache.set(key, { data, ts: Date.now() });
    if (_cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = _cache.keys().next().value;
      if (oldestKey !== undefined) _cache.delete(oldestKey);
    }
  }

  // ── Core fetch ────────────────────────────────────────────────────────
  function _getApiBase() {
    const base = typeof getStreamXBackendUrl === "function" ? getStreamXBackendUrl() : "http://127.0.0.1:3000";
    return `${base}/api`;
  }

  async function _fetch(endpoint, params = {}, opts = {}) {
    const primaryBase = _getApiBase();
    const url = new URL(`${primaryBase}${endpoint}`);

    url.searchParams.set("language", "en-US");

    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, v);
      }
    });

    const cacheKey = url.toString();
    const cached = _cache.get(cacheKey);

    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      _cache.delete(cacheKey);
      _cache.set(cacheKey, cached);
      return cached.data;
    }

    const externalSignal = opts && opts.signal ? opts.signal : null;
    if (!externalSignal && _inFlight.has(cacheKey)) {
      return _inFlight.get(cacheKey);
    }

    const runner = (async () => {
      // Attempt 1: Fetch with 7s timeout (+ optional caller AbortSignal)
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 7000);
        const onAbort = () => ctrl.abort();
        if (externalSignal) {
          if (externalSignal.aborted) ctrl.abort();
          else externalSignal.addEventListener("abort", onAbort, { once: true });
        }
        try {
          const res = await fetch(url, { signal: ctrl.signal });
          if (res.ok) {
            const data = await res.json();
            _cacheSet(cacheKey, data);
            return data;
          }
          throw new Error(`Backend HTTP ${res.status}`);
        } finally {
          clearTimeout(t);
          if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
        }
      } catch (err) {
        if (err && err.name === "AbortError" && externalSignal?.aborted) {
          throw err;
        }
        console.warn(`[TMDB] Primary fetch to ${url.pathname} failed (${err.message}). Trying failover...`);

        // Attempt 2: Failover to alternate backend if available
        const altBase = window.handleBackendFailover ? window.handleBackendFailover(primaryBase) : null;
        if (altBase && `${altBase}/api` !== primaryBase) {
          try {
            const altUrl = new URL(`${altBase}/api${endpoint}`);
            url.searchParams.forEach((v, k) => altUrl.searchParams.set(k, v));
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 7000);
            const res = await fetch(altUrl, { signal: ctrl.signal });
            clearTimeout(t);
            if (res.ok) {
              const data = await res.json();
              _cacheSet(cacheKey, data);
              return data;
            }
          } catch (altErr) {
            console.warn("[TMDB] Failover backend also failed:", altErr.message);
          }
        }

        throw err;
      }
    })();

    if (!externalSignal) {
      _inFlight.set(cacheKey, runner);
      try {
        return await runner;
      } finally {
        _inFlight.delete(cacheKey);
      }
    }
    return runner;
  }

  // ── Image helpers ─────────────────────────────────────────────────────
  function posterUrl(path, size = "poster_md") {
    return path ? `${IMG[size]}${path}` : null;
  }
  function backdropUrl(path, size = "backdrop_lg") {
    return path ? `${IMG[size]}${path}` : null;
  }
  function profileUrl(path) {
    return path ? `${IMG.profile}${path}` : null;
  }

  // ── Normalise items so app layer has a consistent shape ───────────────
  function _normalise(item, forcedMedia) {
    const media = forcedMedia || item.media_type || (item.first_air_date ? "tv" : "movie");
    return {
      id          : item.id,
      media       : media,
      title       : item.title || item.name || "Untitled",
      overview    : item.overview || "",
      year        : (item.release_date || item.first_air_date || "").slice(0, 4),
      release_date: item.release_date || item.first_air_date || "",
      rating      : parseFloat((item.vote_average || 0).toFixed(1)),
      votes       : item.vote_count || 0,
      popularity  : item.popularity || 0,
      poster      : posterUrl(item.poster_path),
      poster_lg   : posterUrl(item.poster_path, "poster_lg"),
      backdrop    : backdropUrl(item.backdrop_path),
      backdrop_sm : backdropUrl(item.backdrop_path, "backdrop_sm"),
      genre_ids   : item.genre_ids || [],
      genres      : (item.genres || []).map(g => g.name),
      origin_country: item.origin_country || [],
      original_language: item.original_language || "",
      adult       : item.adult || false,
      // TV-only
      seasons     : item.number_of_seasons || null,
      episodes    : item.number_of_episodes || null,
      status      : item.status || null,
      networks    : (item.networks || []).map(n => n.name),
      // Movie-only
      runtime     : item.runtime || null,
      budget      : item.budget || null,
      revenue     : item.revenue || null,
      tagline     : item.tagline || "",
    };
  }

  // ── Trending ──────────────────────────────────────────────────────────
  async function getTrending(mediaType = "all", timeWindow = "week", page = 1) {
    const data = await _fetch(`/trending/${mediaType}/${timeWindow}`, { page });
    return {
      results     : data.results.map(i => _normalise(i)),
      total_pages : data.total_pages,
      page        : data.page,
    };
  }

  // ── Popular / Top Rated / Now Playing / Upcoming ──────────────────────
  async function getList(mediaType, listName, page = 1) {
    // listName: popular | top_rated | now_playing | upcoming | on_the_air | airing_today
    const data = await _fetch(`/${mediaType}/${listName}`, { page });
    return {
      results     : data.results.map(i => _normalise(i, mediaType)),
      total_pages : data.total_pages,
      page        : data.page,
    };
  }

  // ── Discover ──────────────────────────────────────────────────────────
  async function discover(mediaType, params = {}, opts = {}) {
    const data = await _fetch(`/discover/${mediaType}`, params, opts);
    return {
      results     : data.results.map(i => _normalise(i, mediaType)),
      total_pages : data.total_pages,
      page        : data.page || 1,
    };
  }

  // ── Streaming Platform Titles (Watch Providers Filtering) ───────────────
  async function getPlatformTitles(providerId, options = {}) {
    const {
      mediaType = "all", // "all", "movie", "tv"
      sortBy = "popularity.desc",
      page = 1,
      region = "US",
      signal = null
    } = options;

    const baseParams = {
      with_watch_providers: providerId,
      watch_region: region,
      sort_by: sortBy,
      page: page
    };
    const fetchOpts = signal ? { signal } : {};

    if (mediaType === "movie") {
      return await discover("movie", baseParams, fetchOpts);
    } else if (mediaType === "tv") {
      return await discover("tv", baseParams, fetchOpts);
    } else {
      // Parallel fetch for movies & TV series
      const [moviesRes, tvRes] = await Promise.all([
        discover("movie", baseParams, fetchOpts).catch(err => { if (err?.name === "AbortError") throw err; return { results: [] }; }),
        discover("tv", baseParams, fetchOpts).catch(err => { if (err?.name === "AbortError") throw err; return { results: [] }; })
      ]);

      const movies = moviesRes.results || [];
      const tvShows = tvRes.results || [];

      // Interleave movies & TV series smoothly
      const combined = [];
      const maxLen = Math.max(movies.length, tvShows.length);
      for (let i = 0; i < maxLen; i++) {
        if (tvShows[i]) combined.push(tvShows[i]);
        if (movies[i]) combined.push(movies[i]);
      }

      return {
        results: combined,
        movies: movies,
        tv: tvShows,
        page: 1,
        total_pages: Math.max(moviesRes.total_pages || 1, tvRes.total_pages || 1)
      };
    }
  }

  // ── Generic row fetcher (driven by HOME_ROWS config) ─────────────────
  async function fetchRow(row, page = 1) {
    // endpoint may include query params already (e.g. /discover/tv?with_genres=16)
    const [path, qs] = row.endpoint.split("?");
    const params     = { page };
    if (qs) qs.split("&").forEach(pair => { const [k,v] = pair.split("="); params[k] = v; });

    const data = await _fetch(path, params);
    const media = row.media === "mixed" ? null : row.media;
    return {
      results     : (data.results || []).map(i => _normalise(i, media)),
      total_pages : data.total_pages || 1,
      page        : data.page || 1,
    };
  }

  // ── Details ───────────────────────────────────────────────────────────
  async function getDetails(mediaType, id) {
    const data = await _fetch(`/${mediaType}/${id}`, {
      append_to_response: "credits,recommendations,similar,videos,images,external_ids",
    });
    const norm = _normalise(data, mediaType);

    // Cast
    norm.cast = (data.credits?.cast || []).slice(0, 15).map(p => ({
      id      : p.id,
      name    : p.name,
      character: p.character || p.roles?.[0]?.character || "",
      photo   : profileUrl(p.profile_path),
    }));

    // Videos — pick best trailer
    const vids = data.videos?.results || [];
    norm.trailer = vids.find(v => v.type === "Trailer" && v.official && v.site === "YouTube")
                || vids.find(v => v.type === "Trailer" && v.site === "YouTube")
                || vids.find(v => v.type === "Teaser" && v.site === "YouTube")
                || vids.find(v => v.site === "YouTube")
                || null;

    // Recommendations
    norm.recommendations = (data.recommendations?.results || [])
      .slice(0, 12)
      .map(i => _normalise(i, mediaType));

    // Season list for TV
    norm.season_list = (data.seasons || []).filter(s => s.season_number > 0);

    // Director & Studio metadata
    const directorObj = data.credits?.crew?.find(c => c.job === "Director")
      || (data.created_by && data.created_by[0]);
    norm.director = directorObj ? (directorObj.name || "") : "";
    norm.created_by = (data.created_by || []).map(c => (typeof c === "object" ? c.name : c)).filter(Boolean);
    norm.production_companies = data.production_companies || [];
    norm.release_date_full = data.release_date || data.first_air_date || "";
    norm.first_air_date = data.first_air_date || "";
    norm.last_air_date = data.last_air_date || "";

    return norm;
  }

  // ── TV Season detail ──────────────────────────────────────────────────
  async function getSeason(tvId, seasonNum) {
    const data = await _fetch(`/tv/${tvId}/season/${seasonNum}`);
    return {
      season_number : data.season_number,
      name          : data.name,
      overview      : data.overview,
      poster        : posterUrl(data.poster_path),
      air_date      : data.air_date,
      episodes      : (data.episodes || []).map(ep => ({
        id             : ep.id,
        episode_number : ep.episode_number,
        name           : ep.name,
        overview       : ep.overview,
        still          : ep.still_path ? `${IMG.still}${ep.still_path}` : null,
        air_date       : ep.air_date,
        runtime        : ep.runtime,
        rating         : ep.vote_average,
      })),
    };
  }

  // ── Search ────────────────────────────────────────────────────────────
  async function search(query, page = 1) {
    if (!query?.trim()) return { results: [], total_pages: 0, page: 1 };
    const data = await _fetch("/search/multi", { query: query.trim(), page, include_adult: false });
    return {
      results : (data.results || [])
        .filter(i => ["movie","tv"].includes(i.media_type) && i.poster_path)
        .map(i => _normalise(i)),
      total_pages : data.total_pages,
      page        : data.page,
    };
  }

  // ── Genre lists ───────────────────────────────────────────────────────
  async function getGenres(mediaType) {
    const data = await _fetch(`/genre/${mediaType}/list`);
    return data.genres || [];
  }

  // ── Person ────────────────────────────────────────────────────────────
  async function getPerson(id) {
    const data = await _fetch(`/person/${id}`, { append_to_response: "combined_credits" });
    return {
      id       : data.id,
      name     : data.name,
      bio      : data.biography,
      birthday : data.birthday,
      photo    : profileUrl(data.profile_path),
      known_for: data.known_for_department,
      credits  : (data.combined_credits?.cast || [])
        .filter(c => c.poster_path)
        .slice(0, 20)
        .map(i => _normalise(i)),
    };
  }

  // ── Dedicated Fast Trailer Resolver ───────────────────────────────────
  const _trailerCache = new Map();
  async function getTrailer(mediaType, id) {
    if (!id) return null;
    const cleanMedia = (mediaType === "drama" || mediaType === "tv") ? "tv" : "movie";
    const cacheKey = `${cleanMedia}_${id}`;
    if (_trailerCache.has(cacheKey)) return _trailerCache.get(cacheKey);

    try {
      const data = await _fetch(`/${cleanMedia}/${id}/videos`);
      const vids = data.results || [];
      const best = vids.find(v => v.type === "Trailer" && v.official && v.site === "YouTube")
                || vids.find(v => v.type === "Trailer" && v.site === "YouTube")
                || vids.find(v => v.type === "Teaser" && v.site === "YouTube")
                || vids.find(v => v.site === "YouTube")
                || null;

      const res = best ? { site: "YouTube", key: best.key, name: best.name } : null;
      _trailerCache.set(cacheKey, res);
      return res;
    } catch (err) {
      console.warn(`[TMDB] Trailer fetch for ${cleanMedia}/${id} failed:`, err.message);
      _trailerCache.set(cacheKey, null);
      return null;
    }
  }

  // ── Expose public API ─────────────────────────────────────────────────
  return {
    getTrending,
    getList,
    discover,
    getPlatformTitles,
    fetchRow,
    getDetails,
    getTrailer,
    getSeason,
    search,
    getGenres,
    getPerson,
    posterUrl,
    backdropUrl,
    _normalise,
  };
})();

window.TMDB = TMDB;