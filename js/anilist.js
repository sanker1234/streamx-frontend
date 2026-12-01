/**
 * StreamX v2 — anilist.js
 * API layer for AniList.
 */

const Anilist = (() => {
  const _cache = new Map();
  const _inFlight = new Map();
  const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
  const MAX_CACHE_ENTRIES = 120;

  function _cacheSet(key, data) {
    if (_cache.has(key)) _cache.delete(key);
    _cache.set(key, { data, ts: Date.now() });
    if (_cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = _cache.keys().next().value;
      if (oldestKey !== undefined) _cache.delete(oldestKey);
    }
  }

  function _getApiBase() {
    const base = typeof getStreamXBackendUrl === "function" ? getStreamXBackendUrl() : "http://127.0.0.1:3000";
    return `${base}/api/anime`;
  }

  async function _fetch(endpoint, params = {}) {
    const primaryBase = _getApiBase();
    const url = new URL(`${primaryBase}${endpoint}`);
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

    if (_inFlight.has(cacheKey)) {
      return _inFlight.get(cacheKey);
    }

    const runner = (async () => {
      // Attempt 1: Fetch with 7s timeout
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 7000);
        const res = await fetch(url, { signal: ctrl.signal });
        clearTimeout(t);

        if (res.ok) {
          const data = await res.json();
          _cacheSet(cacheKey, data);
          return data;
        }
        throw new Error(`AniList Backend HTTP ${res.status}`);
      } catch (err) {
        console.warn(`[AniList] Primary fetch to ${url.pathname} failed (${err.message}). Trying failover...`);

        // Attempt 2: Failover to alternate backend if available
        const altBase = window.handleBackendFailover ? window.handleBackendFailover(primaryBase) : null;
        if (altBase && `${altBase}/api/anime` !== primaryBase) {
          try {
            const altUrl = new URL(`${altBase}/api/anime${endpoint}`);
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
            console.warn("[AniList] Failover backend also failed:", altErr.message);
          }
        }

        throw err;
      }
    })();

    _inFlight.set(cacheKey, runner);
    try {
      return await runner;
    } finally {
      _inFlight.delete(cacheKey);
    }
  }

  function _normalise(item, forcedMedia) {
    if (!item) return null;
    const origin = item.countryOfOrigin || "";
    const isDonghua = origin === "CN" || origin === "TW" || item.media === "donghua";
    const detectedMedia = forcedMedia || (isDonghua ? "donghua" : (item.media || "anime"));
    return {
      id: item.id,
      idMal: item.idMal,
      media: detectedMedia,
      countryOfOrigin: origin,
      title: item.title || "Untitled",
      format: item.format || "TV",
      overview: item.overview || "",
      year: item.year || "",
      rating: item.vote_average || 0,
      votes: item.vote_count || 0,
      popularity: item.popularity || 0,
      poster: item.poster_path || "",
      poster_lg: item.poster_path || "",
      backdrop: item.backdrop_path || "",
      genres: (item.genres || []).map(g => g.name || g),
      genre_ids: item.genre_ids || [],
      seasons: item.number_of_seasons || 1,
      episodes: item.number_of_episodes || 1,
      status: item.status || "",
      tagline: item.tagline || "",
      trailer: item.trailer || null,
    };
  }

  async function getTrending(origin, page = 1) {
    const data = await _fetch("/trending", { origin, page });
    const mediaType = origin === "CN" ? "donghua" : "anime";
    return {
      results: (data.results || []).map(i => _normalise(i, mediaType)),
      total_pages: data.total_pages || 1,
      page: data.page || 1
    };
  }

  async function getList(listType, origin, page = 1) {
    const mediaType = origin === "CN" ? "donghua" : "anime";
    if (listType === "top") {
      return getPopular(origin, page, "SCORE_DESC");
    }

    const data = await _fetch(`/${listType}`, { page, origin });
    return {
      results: (data.results || []).map(i => _normalise(i, mediaType)),
      total_pages: data.total_pages || 1,
      page: data.page || 1
    };
  }

  async function getPopular(origin, page = 1, sort = "POPULARITY_DESC") {
    const mediaType = origin === "CN" ? "donghua" : "anime";
    const params = { page, sort };
    if (origin) params.origin = origin;
    const data = await _fetch("/popular", params);
    return {
      results: (data.results || []).map(i => _normalise(i, mediaType)),
      total_pages: data.total_pages || 1,
      page: data.page || 1
    };
  }

  async function getDetails(id, mediaType = "anime") {
    const data = await _fetch(`/details/${id}`, { media: mediaType });
    const norm = _normalise(data, mediaType);
    if (!norm) return null;

    norm.format = data.format || norm.format || "TV";
    norm.cast = data.cast || [];
    norm.trailer = data.trailer || null;
    norm.recommendations = (data.recommendations || []).map(i => _normalise(i, mediaType));
    norm.season_list = data.season_list || [{ season_number: 1, name: "Season 1" }];
    norm.episodes_list = data.episodes_list || [];
    norm.relations = data.relations || [];

    return norm;
  }

  // ── Franchise Prequel / Sequel Chain Traversal ──────────────────────────
  const _franchiseCache = new Map();

  async function getFranchiseRelations(media) {
    if (!media || !media.id) return [];
    if (_franchiseCache.has(media.id)) {
      return _franchiseCache.get(media.id);
    }

    const collected = new Map();
    const visited = new Set([media.id]);

    (media.relations || []).forEach(rel => {
      collected.set(rel.id, rel);
    });

    // Walk PREQUELs backwards (e.g. S4 -> S3 -> S2 P2 -> S2 -> S1)
    let currentPrequels = (media.relations || []).filter(r => r.relationType === "PREQUEL");
    let depth = 0;
    while (currentPrequels.length > 0 && depth < 8) {
      depth++;
      const nextPrequels = [];
      for (const p of currentPrequels) {
        if (visited.has(p.id)) continue;
        visited.add(p.id);
        try {
          const pDetails = await getDetails(p.id, media.media || "anime");
          if (pDetails && pDetails.relations) {
            pDetails.relations.forEach(rel => {
              if (!collected.has(rel.id)) collected.set(rel.id, rel);
              if (rel.relationType === "PREQUEL" && !visited.has(rel.id)) {
                nextPrequels.push(rel);
              }
            });
          }
        } catch (e) {
          console.warn("[Franchise] Prequel lookup failed:", e.message);
        }
      }
      currentPrequels = nextPrequels;
    }

    // Walk SEQUELs forwards (e.g. S1 -> S2 -> S3 -> S4)
    let currentSequels = (media.relations || []).filter(r => r.relationType === "SEQUEL");
    depth = 0;
    while (currentSequels.length > 0 && depth < 8) {
      depth++;
      const nextSequels = [];
      for (const s of currentSequels) {
        if (visited.has(s.id)) continue;
        visited.add(s.id);
        try {
          const sDetails = await getDetails(s.id, media.media || "anime");
          if (sDetails && sDetails.relations) {
            sDetails.relations.forEach(rel => {
              if (!collected.has(rel.id)) collected.set(rel.id, rel);
              if (rel.relationType === "SEQUEL" && !visited.has(rel.id)) {
                nextSequels.push(rel);
              }
            });
          }
        } catch (e) {
          console.warn("[Franchise] Sequel lookup failed:", e.message);
        }
      }
      currentSequels = nextSequels;
    }

    const results = Array.from(collected.values());
    visited.forEach(vId => {
      _franchiseCache.set(vId, results);
    });

    return results;
  }

  async function search(query, page = 1) {
    if (!query?.trim()) return { results: [], total_pages: 0, page: 1 };
    const data = await _fetch("/search", { query: query.trim(), q: query.trim(), page });
    return {
      results: (data.results || []).map(i => _normalise(i)),
      total_pages: data.total_pages || 1,
      page: data.page || 1
    };
  }

  const _trailerCache = new Map();
  async function getTrailer(id, mediaType = "anime") {
    if (!id) return null;
    const cacheKey = `${mediaType}_${id}`;
    if (_trailerCache.has(cacheKey)) return _trailerCache.get(cacheKey);

    try {
      const details = await getDetails(id, mediaType);
      const trailer = details?.trailer || null;
      _trailerCache.set(cacheKey, trailer);
      return trailer;
    } catch (err) {
      console.warn(`[AniList] Trailer fetch for ${id} failed:`, err.message);
      _trailerCache.set(cacheKey, null);
      return null;
    }
  }

  return {
    getTrending,
    getList,
    getPopular,
    getDetails,
    getTrailer,
    getFranchiseRelations,
    search,
    _normalise
  };
})();

window.Anilist = Anilist;
