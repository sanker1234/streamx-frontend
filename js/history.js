/**
 * CineJoy / StreamX v2 — history.js (Schema v3)
 * Centralized watch-history manager storing independent records per movie
 * and per individual TV/anime episode, including confirmed provider/server.
 * Preserves legacy `streamx_v2_watch_history` and recently-viewed storage.
 */

const History = (() => {
  const WATCH_KEY_V3     = "cinejoy_watch_history_v3";
  const WATCH_KEY_LEGACY = "streamx_v2_watch_history";
  const RECENT_KEY       = "streamx_v2_recent";
  const WATCHED_EPS_KEY  = "streamx_watched_episodes";
  const SCHEMA_VERSION   = 3;
  const MAX_RECORDS      = 300; // Per-episode cap so binge-watching does not evict titles
  const LEGACY_MEDIA_MAP = {
    movie   : "movie",
    movies  : "movie",
    film    : "movie",
    films   : "movie",
    tv      : "tv",
    series  : "tv",
    show    : "tv",
    shows   : "tv",
    drama   : "tv",
    kdrama  : "tv",
    cdrama  : "tv",
    jdrama  : "tv",
    anime   : "anime",
    donghua : "donghua"
  };
  const AUDIO_ALIAS_MAP = {
    sub        : "SUB",
    dub        : "DUB",
    hsub       : "HSUB",
    "h-sub"    : "HSUB",
    "h_sub"    : "HSUB",
    "hard sub" : "HSUB",
    "hard-sub" : "HSUB",
    "hard_sub" : "HSUB",
    default    : "DEFAULT"
  };

  function _getDisplayLimit() {
    if (typeof APP_CONFIG !== "undefined" && APP_CONFIG && Number(APP_CONFIG.history_limit) > 0) {
      return Number(APP_CONFIG.history_limit);
    }
    return 50;
  }

  function _getStorage() {
    try {
      if (typeof localStorage !== "undefined" && localStorage) return localStorage;
    } catch (_) {}
    return null;
  }

  function _dispatchChange() {
    try {
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent("history:change"));
      }
    } catch (_) {}
  }

  function _safeParseJSON(raw, fallback) {
    if (typeof raw !== "string" || !raw.trim()) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed != null ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  // Canonical string key representation for internal recordKey generation and lookups
  function _normalizeId(id) {
    if (id == null) return "";
    const s = String(id).trim();
    if (!s || s === "undefined" || s === "null") return "";
    const stripped = s.replace(/^(tmdb|anilist|mal|imdb)-/i, "");
    return stripped || s;
  }

  // Consistent public ID representation across returned records:
  // pure safe positive integers normalize to Number (matching TMDB/AniList and strict `===` callers);
  // non-numeric IDs remain normalized strings.
  function _toPublicId(id) {
    const norm = _normalizeId(id);
    if (!norm) return "";
    if (/^\d+$/.test(norm)) {
      const num = Number(norm);
      if (Number.isSafeInteger(num)) return num;
    }
    return norm;
  }

  function _idsMatch(id1, id2) {
    const a = _normalizeId(id1);
    const b = _normalizeId(id2);
    if (!a || !b) return false;
    return a === b;
  }

  function _isExcludedMedia(rawMedia) {
    const m = String(rawMedia || "").trim().toLowerCase();
    return m === "manga" || m === "manhwa" || m === "manwha" || m === "manhua" || m === "comic" || m === "novel";
  }

  function _normalizeMediaInfo(rawMedia) {
    const orig = String(rawMedia || "movie").trim().toLowerCase() || "movie";
    const canonical = LEGACY_MEDIA_MAP[orig] || orig;
    const mediaGroup = (canonical === "anime" || canonical === "donghua")
      ? "anime"
      : (canonical === "tv" ? "tv" : "movie");
    return {
      media: canonical,
      mediaGroup,
      originalMedia: orig !== canonical ? orig : null
    };
  }

  function _mediaMatches(m1, m2) {
    if (!m1 || !m2) return true;
    const a = _normalizeMediaInfo(m1);
    const b = _normalizeMediaInfo(m2);
    if (a.media === b.media) return true;
    return a.mediaGroup === b.mediaGroup;
  }

  function _normalizeAudio(audio) {
    if (audio == null) return null;
    const raw = String(audio).trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (AUDIO_ALIAS_MAP[lower]) return AUDIO_ALIAS_MAP[lower];
    return raw.toUpperCase().replace(/-/g, "_");
  }

  function _cleanNumber(val) {
    if (val == null || val === "") return null;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return null;
    return n;
  }

  function _cleanPositiveInt(val) {
    if (val == null || val === "") return null;
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.floor(n);
  }

  function _cleanString(val) {
    if (val == null) return null;
    const s = String(val).trim();
    return s || null;
  }

  function _cleanList(list) {
    return (list || []).filter(i => i && !_isExcludedMedia(i.media));
  }

  function _mergeProviderEpisodeIds(existingMap, incomingMap, providerKey, episodeId) {
    const out = (existingMap && typeof existingMap === "object" && !Array.isArray(existingMap))
      ? { ...existingMap }
      : {};
    if (incomingMap && typeof incomingMap === "object" && !Array.isArray(incomingMap)) {
      for (const [k, v] of Object.entries(incomingMap)) {
        const cleanK = _cleanString(k);
        const cleanV = _cleanString(v);
        if (cleanK && cleanV) out[cleanK] = cleanV;
      }
    }
    const cleanEpId = _cleanString(episodeId);
    if (cleanEpId) {
      const cleanProv = _cleanString(providerKey);
      out[cleanProv || "_last"] = cleanEpId;
    }
    return Object.keys(out).length ? out : null;
  }

  function _hasProviderEpisodeId(record, epId) {
    if (!record || !epId) return false;
    if (record.episodeId && String(record.episodeId) === epId) return true;
    if (record.providerEpisodeIds && typeof record.providerEpisodeIds === "object") {
      return Object.values(record.providerEpisodeIds).some(v => String(v) === epId);
    }
    return false;
  }

  // Deterministic v3 record key builder:
  // - Movie: `movie:{normalizedId}`
  // - TV/Drama: `tv:{normalizedId}:s{season}:e{episode}` (or `:legacy` if incomplete)
  // - Anime/Donghua: prefers logical episode number `anime:{normalizedId}:episode:{episodeNumber}:audio:{audioMode}`;
  //   falls back to `:episode:id_{episodeId}:audio:{audioMode}` only when episode number is absent;
  //   otherwise `:legacy:audio:{audioMode}`.
  function _buildRecordKey({ id, media, mediaGroup, season, episode, episodeId, audio }) {
    const normId = _normalizeId(id);
    if (!normId) return "";

    const info = mediaGroup ? { mediaGroup } : _normalizeMediaInfo(media);
    if (info.mediaGroup === "movie") {
      return `movie:${normId}`;
    }

    if (info.mediaGroup === "tv") {
      const s = _cleanPositiveInt(season);
      const e = _cleanPositiveInt(episode);
      if (s !== null && e !== null) {
        return `tv:${normId}:s${s}:e${e}`;
      }
      return `tv:${normId}:legacy`;
    }

    const audioMode = _normalizeAudio(audio) || "DEFAULT";
    const epNum = _cleanPositiveInt(episode);
    if (epNum !== null) {
      return `anime:${normId}:episode:${epNum}:audio:${audioMode}`;
    }
    const stableEpId = _cleanString(episodeId);
    if (stableEpId !== null) {
      return `anime:${normId}:episode:id_${stableEpId}:audio:${audioMode}`;
    }
    return `anime:${normId}:legacy:audio:${audioMode}`;
  }

  function _normalizeRecord(raw, fallbackNow = 0) {
    if (!raw || typeof raw !== "object") return null;
    const rawId = raw.id != null ? raw.id : raw.animeId;
    const normId = _normalizeId(rawId);
    if (!normId) return null;
    if (_isExcludedMedia(raw.media)) return null;

    const publicId = _toPublicId(normId);
    const mInfo = _normalizeMediaInfo(raw.media || raw.type || raw.media_type);
    const isMovie = mInfo.mediaGroup === "movie";
    const season = isMovie ? null : _cleanPositiveInt(raw.season);
    const episode = isMovie ? null : _cleanPositiveInt(raw.episode);
    const episodeId = isMovie ? null : _cleanString(raw.episodeId != null ? raw.episodeId : raw.epId);
    const audio = _normalizeAudio(raw.audio);
    const provider = _cleanString(raw.provider);
    const server = _cleanString(raw.server);
    const providerEpisodeIds = isMovie
      ? null
      : _mergeProviderEpisodeIds(null, raw.providerEpisodeIds, provider || server, episodeId);

    const rawProg = _cleanNumber(raw.progress != null ? raw.progress : raw.position);
    const progress = rawProg != null ? rawProg : 0;
    const rawDur = _cleanNumber(raw.duration);
    const duration = rawDur != null ? rawDur : 0;
    const rawWatchedAt = _cleanNumber(raw.watchedAt != null ? raw.watchedAt : raw.updatedAt);
    const watchedAt = rawWatchedAt != null ? rawWatchedAt : fallbackNow;

    const recordKey = _buildRecordKey({
      id: normId,
      media: mInfo.media,
      mediaGroup: mInfo.mediaGroup,
      season,
      episode,
      episodeId,
      audio
    });
    if (!recordKey) return null;

    const rec = {
      recordKey,
      id           : publicId,
      animeId      : publicId,
      media        : mInfo.media,
      mediaGroup   : mInfo.mediaGroup,
      title        : _cleanString(raw.title || raw.name) || "Untitled",
      year         : raw.year != null && raw.year !== "" ? raw.year : null,
      poster       : _cleanString(raw.poster),
      rating       : raw.rating != null && raw.rating !== "" ? Number(raw.rating) : null,

      season,
      episode,
      episodeId,

      provider,
      server,
      audio,

      progress,
      position     : progress,
      duration,

      completed    : Boolean(raw.completed),
      watchedAt,
      schemaVersion: SCHEMA_VERSION
    };

    if (providerEpisodeIds) {
      rec.providerEpisodeIds = providerEpisodeIds;
    }
    if (mInfo.originalMedia || raw.originalMedia) {
      rec.originalMedia = raw.originalMedia || mInfo.originalMedia;
    }
    if ((mInfo.mediaGroup === "tv" && (season === null || episode === null)) ||
        (mInfo.mediaGroup === "anime" && episode === null && episodeId === null)) {
      rec.isLegacyIncomplete = true;
    }

    return rec;
  }

  function _mergeRecords(existing, incoming) {
    if (!existing) return incoming;
    if (!incoming) return existing;
    const incomingNewer = (incoming.watchedAt || 0) >= (existing.watchedAt || 0);
    const primary = incomingNewer ? incoming : existing;
    const secondary = incomingNewer ? existing : incoming;

    const prog = (primary.progress > 0)
      ? primary.progress
      : (secondary.progress > 0 ? secondary.progress : 0);
    const dur = (primary.duration > 0)
      ? primary.duration
      : (secondary.duration > 0 ? secondary.duration : 0);

    const providerEpisodeIds = _mergeProviderEpisodeIds(
      secondary.providerEpisodeIds,
      primary.providerEpisodeIds,
      primary.provider || primary.server,
      primary.episodeId || secondary.episodeId
    );

    const merged = {
      ...secondary,
      ...primary,
      id        : primary.id,
      animeId   : primary.animeId,
      title     : primary.title && primary.title !== "Untitled" ? primary.title : secondary.title,
      year      : primary.year != null ? primary.year : secondary.year,
      poster    : primary.poster || secondary.poster,
      rating    : primary.rating != null ? primary.rating : secondary.rating,
      season    : primary.season != null ? primary.season : secondary.season,
      episode   : primary.episode != null ? primary.episode : secondary.episode,
      episodeId : primary.episodeId || secondary.episodeId,
      provider  : primary.provider || secondary.provider,
      server    : primary.server || secondary.server,
      audio     : primary.audio || secondary.audio,
      progress  : prog,
      position  : prog,
      duration  : dur,
      completed : Boolean(existing.completed || incoming.completed),
      watchedAt : Math.max(existing.watchedAt || 0, incoming.watchedAt || 0),
      schemaVersion: SCHEMA_VERSION
    };
    if (providerEpisodeIds) {
      merged.providerEpisodeIds = providerEpisodeIds;
    }
    return merged;
  }

  // Enforce retention policy:
  // Sort descending by watchedAt, protect at least one latest record for up to
  // APP_CONFIG.history_limit distinct titles before capping total per-episode
  // entries at MAX_RECORDS (300) so long series cannot crowd out other titles.
  function _applyRetention(records) {
    const sorted = [...records].sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
    if (sorted.length <= MAX_RECORDS) return sorted;

    const titleCap = _getDisplayLimit();
    const protectedTitles = new Set();
    const kept = [];
    const overflow = [];

    for (const rec of sorted) {
      const titleKey = `${rec.mediaGroup}:${_normalizeId(rec.id)}`;
      if (!protectedTitles.has(titleKey) && protectedTitles.size < titleCap) {
        protectedTitles.add(titleKey);
        kept.push(rec);
      } else {
        overflow.push(rec);
      }
    }

    const remainingSlots = Math.max(0, MAX_RECORDS - kept.length);
    const finalList = kept.concat(overflow.slice(0, remainingSlots));
    return finalList.sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
  }

  function _readV3Envelope() {
    const storage = _getStorage();
    if (!storage) return null;
    try {
      const raw = storage.getItem(WATCH_KEY_V3);
      if (!raw) return null;
      const parsed = _safeParseJSON(raw, null);
      if (!parsed || typeof parsed !== "object" || Number(parsed.schemaVersion) !== SCHEMA_VERSION || !Array.isArray(parsed.records)) {
        return null;
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function _writeV3Records(records) {
    const storage = _getStorage();
    if (!storage) return false;
    const retained = _applyRetention(records);
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(),
      records: retained
    };
    try {
      storage.setItem(WATCH_KEY_V3, JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  // Idempotent migration from legacy `streamx_v2_watch_history` into `cinejoy_watch_history_v3`.
  // Never mutates or deletes `streamx_v2_watch_history`.
  function migrateLegacyHistory() {
    const storage = _getStorage();
    if (!storage) {
      return { ok: false, migratedCount: 0, records: [], reason: "storage_unavailable" };
    }

    const existingEnv = _readV3Envelope();
    const existingRecords = existingEnv ? existingEnv.records.map(r => _normalizeRecord(r, r.watchedAt || 0)).filter(Boolean) : [];
    const byKey = new Map();
    for (const r of existingRecords) {
      byKey.set(r.recordKey, _mergeRecords(byKey.get(r.recordKey), r));
    }

    let legacyRaw = null;
    try {
      legacyRaw = storage.getItem(WATCH_KEY_LEGACY);
    } catch (_) {
      legacyRaw = null;
    }

    const parsedLegacy = _safeParseJSON(legacyRaw, []);
    const legacyList = Array.isArray(parsedLegacy) ? parsedLegacy : [];
    let imported = 0;

    if (!existingEnv) {
      for (let i = 0; i < legacyList.length; i++) {
        const rec = _normalizeRecord(legacyList[i], Date.now() - i);
        if (!rec) continue;
        byKey.set(rec.recordKey, _mergeRecords(byKey.get(rec.recordKey), rec));
        imported++;
      }
      const migratedList = _applyRetention(Array.from(byKey.values()));
      const persisted = _writeV3Records(migratedList);
      return {
        ok: persisted,
        migratedCount: persisted ? imported : 0,
        records: migratedList,
        reason: persisted ? null : "write_failed"
      };
    }

    return {
      ok: true,
      migratedCount: 0,
      records: _applyRetention(Array.from(byKey.values())),
      reason: null
    };
  }

  function _loadV3Records() {
    const existing = _readV3Envelope();
    if (existing) {
      const normalized = existing.records.map(r => _normalizeRecord(r, r.watchedAt || 0)).filter(Boolean);
      const deduped = new Map();
      for (const rec of normalized) {
        deduped.set(rec.recordKey, _mergeRecords(deduped.get(rec.recordKey), rec));
      }
      return _applyRetention(Array.from(deduped.values()));
    }
    const migration = migrateLegacyHistory();
    return migration.records || [];
  }

  function _saveV3Records(records) {
    const persisted = _writeV3Records(records);
    _dispatchChange();
    return persisted;
  }

  function _loadRaw(key) {
    const storage = _getStorage();
    if (!storage) return [];
    try {
      const parsed = _safeParseJSON(storage.getItem(key), []);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function _saveRaw(key, list) {
    const storage = _getStorage();
    const limit = _getDisplayLimit();
    let ok = false;
    if (storage) {
      try {
        storage.setItem(key, JSON.stringify((list || []).slice(0, limit)));
        ok = true;
      } catch (_) {
        ok = false;
      }
    }
    _dispatchChange();
    return ok;
  }

  // Locate matching index inside loaded v3 records for lookup/update/confirm/complete/reset
  function _findMatchingIndex(records, { id, media = null, season = null, episode = null, episodeId = null, audio = null, strictAudio = false }) {
    const normId = _normalizeId(id);
    if (!normId) return -1;

    const hasMedia = Boolean(media);
    const mInfo = hasMedia ? _normalizeMediaInfo(media) : null;
    const normAudio = _normalizeAudio(audio);
    const sNum = _cleanPositiveInt(season);
    const eNum = _cleanPositiveInt(episode);
    const epId = _cleanString(episodeId);

    // 1. Exact recordKey match when media is known
    if (mInfo) {
      const exactKey = _buildRecordKey({
        id: normId,
        media: mInfo.media,
        mediaGroup: mInfo.mediaGroup,
        season: sNum,
        episode: eNum,
        episodeId: epId,
        audio: normAudio
      });
      const exactIdx = records.findIndex(r => r.recordKey === exactKey);
      if (exactIdx !== -1) return exactIdx;
    }

    // 2. Match within same mediaGroup + episode/audio identity without guessing across opaque epIds
    return records.findIndex(r => {
      if (!_idsMatch(r.id, normId)) return false;
      if (hasMedia && !_mediaMatches(r.media, media)) return false;

      if (r.mediaGroup === "movie") return true;

      if (r.mediaGroup === "tv") {
        if (sNum !== null && eNum !== null) {
          return r.season === sNum && r.episode === eNum;
        }
        if (sNum !== null && r.season !== null && r.season !== sNum) return false;
        return true; // Caller omitted episode details -> return most recent entry (sorted desc)
      }

      // Anime/Donghua
      if (normAudio) {
        if (strictAudio) {
          if ((r.audio || "DEFAULT") !== normAudio) return false;
        } else if (r.audio && r.audio !== normAudio) {
          return false;
        }
      }
      if (epId && _hasProviderEpisodeId(r, epId)) return true;
      if (eNum !== null && r.episode !== null) return r.episode === eNum;
      if (epId || eNum !== null) return false;
      return true; // Caller omitted episode details -> return most recent episode for anime/audio
    });
  }

  // ── Continue Watching & History API ──────────────────────────────────────
  function recordWatch(item, season = null, episode = null, provider = null, audio = null, server = null) {
    if (!item || item.id == null) return null;
    if (_isExcludedMedia(item.media || item.type)) return null;

    const mInfo = _normalizeMediaInfo(item.media || item.type || "movie");
    const normId = _normalizeId(item.id);
    if (!normId) return null;
    const publicId = _toPublicId(normId);

    const sNum = mInfo.mediaGroup === "movie" ? null : _cleanPositiveInt(season != null ? season : item.season);
    const eNum = mInfo.mediaGroup === "movie" ? null : _cleanPositiveInt(episode != null ? episode : item.episode);
    const epId = mInfo.mediaGroup === "movie" ? null : _cleanString(item.episodeId != null ? item.episodeId : item.epId);
    const normAudio = _normalizeAudio(audio != null ? audio : item.audio);
    const cleanProv = _cleanString(provider != null ? provider : item.provider);
    const cleanSrv = _cleanString(server != null ? server : item.server);

    const records = _loadV3Records();
    const recordKey = _buildRecordKey({
      id: normId,
      media: mInfo.media,
      mediaGroup: mInfo.mediaGroup,
      season: sNum,
      episode: eNum,
      episodeId: epId,
      audio: normAudio
    });

    const idx = records.findIndex(r => r.recordKey === recordKey);
    const existing = idx !== -1 ? records[idx] : null;
    const resetProgress = Boolean(item._resetProgress);
    const preservedProg = resetProgress ? 0 : (existing ? existing.progress : (_cleanNumber(item.progress) || 0));
    const preservedDur = existing && existing.duration > 0 ? existing.duration : (_cleanNumber(item.duration) || 0);

    const providerKey = cleanProv !== null ? cleanProv : (existing ? existing.provider : null);
    const serverKey = cleanSrv !== null ? cleanSrv : (existing ? existing.server : null);
    const mergedEpIds = mInfo.mediaGroup === "movie"
      ? null
      : _mergeProviderEpisodeIds(
          existing?.providerEpisodeIds,
          item.providerEpisodeIds,
          providerKey || serverKey,
          epId || existing?.episodeId
        );

    const nextRecord = {
      recordKey,
      id           : publicId,
      animeId      : publicId,
      media        : mInfo.media,
      mediaGroup   : mInfo.mediaGroup,
      title        : _cleanString(item.title || item.name) || (existing ? existing.title : "Untitled"),
      year         : item.year != null && item.year !== "" ? item.year : (existing ? existing.year : null),
      poster       : _cleanString(item.poster) || (existing ? existing.poster : null),
      rating       : item.rating != null && item.rating !== "" ? Number(item.rating) : (existing ? existing.rating : null),

      season       : sNum,
      episode      : eNum,
      episodeId    : epId || (existing ? existing.episodeId : null),

      provider     : providerKey,
      server       : serverKey,
      audio        : normAudio || (existing ? existing.audio : null),

      progress     : preservedProg,
      position     : preservedProg,
      duration     : preservedDur,

      completed    : resetProgress ? false : (existing ? Boolean(existing.completed) : false),
      watchedAt    : Date.now(),
      schemaVersion: SCHEMA_VERSION
    };
    if (mergedEpIds) {
      nextRecord.providerEpisodeIds = mergedEpIds;
    }
    if (mInfo.originalMedia || existing?.originalMedia) {
      nextRecord.originalMedia = mInfo.originalMedia || existing.originalMedia;
    }

    if (idx !== -1) {
      records.splice(idx, 1);
    }
    records.unshift(nextRecord);
    _saveV3Records(records);
    return nextRecord;
  }

  function updateProgress(id, media, progress, duration, season = null, episode = null, provider = null, audio = null, server = null) {
    const normId = _normalizeId(id);
    if (!normId) return null;

    const validProg = _cleanNumber(progress);
    const validDur = _cleanNumber(duration);
    if (validProg === null && validDur === null) return null;

    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, { id: normId, media, season, episode, audio });
    if (idx === -1) return null;

    const entry = records[idx];
    const cleanProv = _cleanString(provider);
    const cleanSrv = _cleanString(server);
    const normAudio = _normalizeAudio(audio);

    // Do not overwrite positive saved progress with 0 from a non-reporting embed
    if (validProg !== null && (validProg > 0 || entry.progress <= 0)) {
      entry.progress = validProg;
      entry.position = validProg;
    }
    // Do not erase a known positive duration when upstream omits it
    if (validDur !== null && validDur > 0) {
      entry.duration = validDur;
    }
    if (entry.mediaGroup !== "movie") {
      const sNum = _cleanPositiveInt(season);
      const eNum = _cleanPositiveInt(episode);
      if (sNum !== null && entry.season === null) entry.season = sNum;
      if (eNum !== null && entry.episode === null) entry.episode = eNum;
    }
    if (cleanProv !== null) entry.provider = cleanProv;
    if (cleanSrv !== null) entry.server = cleanSrv;
    if (normAudio !== null && !entry.audio) entry.audio = normAudio;
    entry.watchedAt = Date.now();
    entry.schemaVersion = SCHEMA_VERSION;

    // Recompute recordKey if legacy record just gained season/episode
    const updatedKey = _buildRecordKey(entry);
    let finalRec = entry;
    if (updatedKey && updatedKey !== entry.recordKey) {
      const dupeIdx = records.findIndex((r, i) => i !== idx && r.recordKey === updatedKey);
      entry.recordKey = updatedKey;
      delete entry.isLegacyIncomplete;
      if (dupeIdx !== -1) {
        finalRec = _mergeRecords(records[dupeIdx], entry);
        const hi = Math.max(idx, dupeIdx);
        const lo = Math.min(idx, dupeIdx);
        records.splice(hi, 1);
        records.splice(lo, 1);
      } else {
        records.splice(idx, 1);
      }
    } else {
      records.splice(idx, 1);
    }

    records.unshift(finalRec);
    _saveV3Records(records);
    return finalRec;
  }

  function recordProgress(item, cur, dur, season = null, episode = null, provider = null, audio = null, server = null) {
    if (!item || item.id == null) return null;
    const s = season != null ? season : (item.season != null ? item.season : null);
    const e = episode != null ? episode : (item.episode != null ? item.episode : null);
    const p = provider != null ? provider : (item.provider || null);
    const a = audio != null ? audio : (item.audio || null);
    const srv = server != null ? server : (item.server || null);
    return updateProgress(item.id, item.media, cur, dur, s, e, p, a, srv);
  }

  // Explicitly reset playback progress & completion on a single movie or episode record
  // without altering provider, server, duration, episode identity, or sibling episodes.
  function resetProgress(id, media = null, season = null, episode = null, audio = null) {
    const normId = _normalizeId(id);
    if (!normId) {
      return { ok: false, reset: false, reason: "invalid_id", record: null };
    }

    const storage = _getStorage();
    if (!storage) {
      return { ok: false, reset: false, reason: "storage_unavailable", record: null };
    }

    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, { id: normId, media, season, episode, audio, strictAudio: Boolean(_normalizeAudio(audio)) });
    if (idx === -1) {
      return { ok: false, reset: false, reason: "not_found", record: null };
    }

    const entry = records[idx];
    const nextEntry = {
      ...entry,
      progress : 0,
      position : 0,
      completed: false,
      watchedAt: Date.now(),
      schemaVersion: SCHEMA_VERSION
    };

    const nextRecords = records.slice();
    nextRecords.splice(idx, 1);
    nextRecords.unshift(nextEntry);

    const persisted = _writeV3Records(nextRecords);
    if (!persisted) {
      return { ok: false, reset: false, reason: "write_failed", record: null };
    }

    _dispatchChange();
    return { ok: true, reset: true, reason: null, record: nextEntry };
  }

  function confirmProvider(id, media, season = null, episode = null, provider = null, server = null, audio = null) {
    const cleanProv = _cleanString(provider);
    const cleanSrv = _cleanString(server);
    if (cleanProv === null && cleanSrv === null) return null;

    const normId = _normalizeId(id);
    if (!normId) return null;

    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, { id: normId, media, season, episode, audio, strictAudio: Boolean(_normalizeAudio(audio)) });
    if (idx === -1) return null;

    const entry = records[idx];
    if (cleanProv !== null) entry.provider = cleanProv;
    if (cleanSrv !== null) entry.server = cleanSrv;
    entry.watchedAt = Date.now();
    records.splice(idx, 1);
    records.unshift(entry);
    _saveV3Records(records);
    return entry;
  }

  function markCompleted(id, media = null, season = null, episode = null, audio = null) {
    const normId = _normalizeId(id);
    if (!normId) return null;

    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, { id: normId, media, season, episode, audio, strictAudio: Boolean(_normalizeAudio(audio)) });
    if (idx === -1) return null;

    const entry = records[idx];
    entry.completed = true;
    entry.watchedAt = Date.now();
    records.splice(idx, 1);
    records.unshift(entry);
    _saveV3Records(records);
    return entry;
  }

  function getEpisodeRecord(id, media, season = null, episode = null, audio = null, episodeId = null) {
    const normId = _normalizeId(id);
    if (!normId) return null;
    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, {
      id: normId,
      media,
      season,
      episode,
      episodeId,
      audio,
      strictAudio: Boolean(_normalizeAudio(audio))
    });
    return idx !== -1 ? records[idx] : null;
  }

  function getMovieRecord(id) {
    const normId = _normalizeId(id);
    if (!normId) return null;
    const records = _loadV3Records();
    const key = `movie:${normId}`;
    return records.find(r => r.recordKey === key) || records.find(r => r.mediaGroup === "movie" && _idsMatch(r.id, normId)) || null;
  }

  function getProgress(id, media = null, season = null, episode = null, audio = null) {
    const normId = _normalizeId(id);
    if (!normId) return null;
    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, { id: normId, media, season, episode, audio });
    if (idx === -1) return null;
    const entry = records[idx];
    const prog = entry.progress || entry.position || 0;
    return {
      progress   : prog,
      position   : prog,
      currentTime: prog,
      duration   : entry.duration || 0,
      completed  : Boolean(entry.completed),
      provider   : entry.provider || null,
      server     : entry.server || null,
      season     : entry.season,
      episode    : entry.episode,
      audio      : entry.audio || null
    };
  }

  // Last watched episode for a TV show or anime
  function getLastEpisode(id, audio = null) {
    const normId = _normalizeId(id);
    if (!normId) return null;
    const normAudio = _normalizeAudio(audio);
    const records = _loadV3Records();
    const entry = records.find(i =>
      _idsMatch(i.id, normId) &&
      (i.mediaGroup === "tv" || i.mediaGroup === "anime") &&
      (!normAudio || i.audio === normAudio)
    );
    if (!entry) return null;
    const prog = entry.progress || entry.position || 0;
    return {
      recordKey: entry.recordKey,
      season   : entry.season,
      episode  : entry.episode,
      episodeId: entry.episodeId || null,
      provider : entry.provider || null,
      server   : entry.server || null,
      audio    : entry.audio || null,
      progress : prog,
      position : prog,
      duration : entry.duration || 0,
      completed: Boolean(entry.completed),
      watchedAt: entry.watchedAt || 0
    };
  }

  // Title-grouped Continue Watching items: selects the most recently watched unfinished
  // movie or episode per title. Completed items remain in getWatchHistory().
  function getContinueWatchingList() {
    const records = _cleanList(_loadV3Records());
    const limit = _getDisplayLimit();
    const grouped = new Map();

    for (const rec of records) {
      if (rec.completed) continue;
      const titleKey = `${rec.mediaGroup}:${_normalizeId(rec.id)}`;
      if (!grouped.has(titleKey)) {
        grouped.set(titleKey, rec);
      }
      if (grouped.size >= limit) break;
    }

    return Array.from(grouped.values());
  }

  // Compatibility helper:
  // - 2 args (animeId, episodeIdOrNum): preserves existing `streamx_watched_episodes` lookup,
  //   with fallback check against v3 anime history records (and providerEpisodeIds).
  // - 3 args (id, season, episode): checks TV/episode records in v3 watch history.
  function hasWatchedEpisode(idOrAnimeId, seasonOrEpisodeId, maybeEpisode) {
    const normId = _normalizeId(idOrAnimeId);
    if (!normId) return false;

    const storage = _getStorage();
    if (arguments.length === 2 || maybeEpisode === undefined) {
      const epIdent = String(seasonOrEpisodeId != null ? seasonOrEpisodeId : "").trim();
      if (!epIdent) return false;
      if (storage) {
        try {
          const watched = _safeParseJSON(storage.getItem(WATCHED_EPS_KEY), {});
          const rawKey = String(idOrAnimeId);
          const list = (watched && (watched[rawKey] || watched[normId])) || null;
          if (Array.isArray(list) && (list.includes(seasonOrEpisodeId) || list.includes(epIdent))) {
            return true;
          }
        } catch (_) {}
      }
      const epNum = _cleanPositiveInt(epIdent);
      const records = _loadV3Records();
      return records.some(r =>
        _idsMatch(r.id, normId) &&
        (r.mediaGroup === "anime" || r.mediaGroup === "tv") &&
        (_hasProviderEpisodeId(r, epIdent) || (epNum !== null && r.episode === epNum))
      );
    }

    const sNum = _cleanPositiveInt(seasonOrEpisodeId);
    const eNum = _cleanPositiveInt(maybeEpisode);
    if (eNum === null) return false;
    const records = _loadV3Records();
    return records.some(r =>
      _idsMatch(r.id, normId) &&
      (sNum === null || r.season === null || r.season === sNum) &&
      r.episode === eNum
    );
  }

  function isWatched(id, media = null, season = null, episode = null, audio = null) {
    const normId = _normalizeId(id);
    if (!normId) return false;
    const records = _loadV3Records();
    const idx = _findMatchingIndex(records, { id: normId, media, season, episode, audio });
    return idx !== -1;
  }

  function toggleWatchedStatus(item, season = null, episode = null, provider = null, audio = null, server = null) {
    if (!item || item.id == null) return false;
    const existing = getEpisodeRecord(item.id, item.media, season, episode, audio);
    if (existing && existing.completed) {
      const remaining = _loadV3Records().filter(r => r.recordKey !== existing.recordKey);
      _saveV3Records(remaining);
      return false;
    }
    recordWatch(item, season, episode, provider, audio, server);
    markCompleted(item.id, item.media, season, episode, audio);
    return true;
  }

  function getWatchHistory()   { return _cleanList(_loadV3Records()); }
  function clearWatchHistory() {
    const storage = _getStorage();
    if (storage) {
      try { storage.removeItem(WATCH_KEY_LEGACY); } catch (_) {}
    }
    _saveV3Records([]);
  }

  function removeFromWatch(id, media) {
    const records = _loadV3Records().filter(i => {
      const matchId = _idsMatch(i.id, id) || _idsMatch(i.animeId, id);
      if (!matchId) return true;
      if (media && i.media && !_mediaMatches(i.media, media)) return true;
      return false;
    });
    _saveV3Records(records);
  }

  // ── Recently Viewed (detail modal views) ─────────────────────────────────
  function recordView(item) {
    if (!item || item.id == null) return;
    const publicId = _toPublicId(item.id) || item.id;
    const list = _loadRaw(RECENT_KEY).filter(
      i => !((_idsMatch(i.id, item.id) || _idsMatch(i.animeId, item.id)) && _mediaMatches(i.media, item.media))
    );
    list.unshift({
      id      : publicId,
      media   : item.media,
      title   : item.title,
      year    : item.year,
      poster  : item.poster,
      rating  : item.rating,
      viewedAt: Date.now(),
    });
    _saveRaw(RECENT_KEY, list);
  }

  function getRecentlyViewed()   { return _cleanList(_loadRaw(RECENT_KEY)); }
  function clearRecentlyViewed() { _saveRaw(RECENT_KEY, []); }

  function removeFromRecent(id, media) {
    _saveRaw(RECENT_KEY, _loadRaw(RECENT_KEY).filter(i => {
      const matchId = _idsMatch(i.id, id) || _idsMatch(i.animeId, id);
      if (!matchId) return true;
      if (media && i.media && !_mediaMatches(i.media, media)) return true;
      return false;
    }));
  }

  function clearHistory() {
    clearWatchHistory();
    clearRecentlyViewed();
    const storage = _getStorage();
    if (storage) {
      try {
        storage.removeItem(WATCH_KEY_V3);
        storage.removeItem(WATCH_KEY_LEGACY);
        storage.removeItem(RECENT_KEY);
      } catch (_) {}
    }
    _dispatchChange();
  }

  return {
    SCHEMA_VERSION,
    WATCH_KEY_V3,
    WATCH_KEY_LEGACY,
    recordWatch,
    getWatchHistory,
    clearWatchHistory,
    removeFromWatch,
    recordView,
    getRecentlyViewed,
    clearRecentlyViewed,
    removeFromRecent,
    getLastEpisode,
    updateProgress,
    recordProgress,
    resetProgress,
    clearHistory,
    getProgress,
    getEpisodeRecord,
    getMovieRecord,
    getContinueWatchingList,
    confirmProvider,
    markCompleted,
    hasWatchedEpisode,
    isWatched,
    toggleWatchedStatus,
    migrateLegacyHistory
  };
})();

if (typeof window !== "undefined") {
  window.StreamXHistory = History;
  window.CineJoyHistory = History;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = History;
}
