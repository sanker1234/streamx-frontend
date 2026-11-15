/**
 * CineJoy / StreamX v2 — mangaHistory.js
 * High-performance client-side Manga reading history & resume tracking.
 * Stores chapter progress, page indexes, timestamps, and percentages in localStorage.
 */

const MangaHistory = (() => {
  const STORAGE_KEY = "streamx_manga_history";
  const MAX_ITEMS = 50;

  function _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      console.warn("[MangaHistory] Failed to load history from localStorage:", e);
      return [];
    }
  }

  function _save(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_ITEMS)));
    } catch (e) {
      console.warn("[MangaHistory] Failed to save history to localStorage:", e);
    }
    window.dispatchEvent(new CustomEvent("manga_history:change", { detail: list }));
  }

  return {
    /**
     * Record reading progress for a manga chapter.
     */
    recordProgress(item, chapter, pageIndex = 1, totalPages = 1) {
      if (!item || (!item.id && !item.mangaId)) return;
      const mangaId = String(item.id || item.mangaId);
      const chId = chapter ? String(chapter.id || chapter.chapterId) : null;
      if (!chId) return;

      const page = Math.max(1, parseInt(pageIndex) || 1);
      const total = Math.max(page, parseInt(totalPages) || 1);
      const pct = Math.min(100, Math.round((page / total) * 100));

      const list = _load().filter(i => String(i.mangaId) !== mangaId);
      list.unshift({
        mangaId,
        title: item.title || item.name || item.englishTitle || "Untitled Manga",
        cover: item.cover || item.poster || item.image || "",
        chapterId: chId,
        chapterNumber: chapter.number ?? null,
        chapterTitle: chapter.title || `Chapter ${chapter.number ?? 1}`,
        pageIndex: page,
        totalPages: total,
        percentage: pct,
        updatedAt: Date.now(),
      });

      _save(list);
    },

    /**
     * Get reading progress for a specific manga by ID or Title.
     */
    getProgress(mangaId, title = null) {
      if (!mangaId && !title) return null;
      const list = _load();
      const mStr = mangaId ? String(mangaId).toLowerCase().trim() : "";
      const tStr = title ? String(title).toLowerCase().trim() : "";

      return list.find(i => {
        if (mStr && String(i.mangaId).toLowerCase().trim() === mStr) return true;
        if (tStr && i.title && i.title.toLowerCase().trim() === tStr) return true;
        return false;
      }) || null;
    },

    /**
     * Get all reading history entries sorted newest first.
     */
    getHistory() {
      return _load();
    },

    /**
     * Remove an item from history.
     */
    removeItem(mangaId) {
      if (!mangaId) return;
      const list = _load().filter(i => String(i.mangaId) !== String(mangaId));
      _save(list);
    },

    /**
     * Clear all reading history.
     */
    clearAll() {
      _save([]);
    },
  };
})();

window.MangaHistory = MangaHistory;

