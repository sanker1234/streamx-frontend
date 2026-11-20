/**
 * CineJoy / StreamX v2 — manga.js
 * Complete Manga & Comics Section Controller.
 * Features:
 *  - Proxied high-res image & poster pipeline (zero CORP/CORS failures).
 *  - Categorized browsing shelves: Trending Now, Latest Releases, Most Popular, Top Rated.
 *  - Multi-filter catalog search (Format: Manga/Manhwa/Manhua, Genres: Shonen/Action/Slice of Life/etc, Sort: Rating/Popularity/Latest, Status).
 *  - Numerical chapter sorting with instant quick-jump input (e.g. "Ch 42").
 *  - Multi-scan / Scanlator group detection with "Lock Scanner" preference & graceful fallback.
 *  - Distraction-free reading with auto-hiding header/footer on scroll & clean fullscreen exit.
 *  - Frosted glassmorphic UI matching CineJoy's obsidian & emerald design language.
 */

const Manga = (() => {
  // ── State ───────────────────────────────────────────────────────────────────
  let _initialized = false;
  let _searchQuery = "";
  let _searchDebounceTimer = null;
  let _selectedFormat = "all";
  let _selectedGenre = "all";
  let _selectedSort = "trending";
  let _selectedStatus = "all";

  // Dedicated Shelf "See All" Full Catalog State
  let _activeShelfKey = null; // null | 'trending' | 'latest' | 'popular' | 'top-rated'
  let _shelfPage = 1;
  let _shelfTotalPages = 1;
  let _shelfLoading = false;

  // Dedicated Hero Carousel State
  let _heroList = [];
  let _heroIdx = 0;
  let _heroTimer = null;
  let _heroTouchStartX = 0;

  // Global Manga Items Registry (for hover popovers & cards)
  const _mangaRegistry = new Map();

  // Desktop Card Hover Preview Popover State
  let _popoverEl = null;
  let _activeHoverCard = null;
  let _activeHoverItem = null;
  let _hoverShowTimer = null;
  let _hoverHideTimer = null;
  const HOVER_SHOW_DELAY = 260; // ms
  const HOVER_HIDE_DELAY = 180; // ms

  // Active Reading & Detail State
  let _currentManga = null;
  let _currentMangaId = null;
  let _currentChapterList = [];
  let _currentChapter = null;
  let _currentPages = [];
  let _readerMode = "webtoon"; // 'webtoon' | 'single' | 'double'
  let _currentPageIndex = 1;
  let _totalPages = 1;
  let _chapterSortOrder = "asc"; // 'asc' (Ch 1 -> End) | 'desc' (Latest -> Ch 1)
  let _pageIntersectionObserver = null;
  let _isRestoringScroll = false;

  // Scanlation & Multi-Group System (Matching comix.to)
  let _availableScanners = [];
  let _activeGroup = "all";
  let _isGroupLocked = localStorage.getItem("streamx_manga_lock_group") !== "false"; // default true
  let _detailGroupFilter = "all";
  let _detailSearchQuery = "";
  let _drawerGroupFilter = "all";
  let _drawerSearchQuery = "";
  let _drawerSortOrder = "desc";
  let _drawerPage = 1;
  const DRAWER_PAGE_SIZE = 25;

  // Foolproof fallback SVG placeholder
  const DEFAULT_MANGA_POSTER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 450' width='100%25' height='100%25'%3E%3Crect width='100%25' height='100%25' fill='%23121620'/%3E%3Cpath d='M150 170c-22 0-40 18-40 40s18 40 40 40 40-18 40-40-18-40-40-40zm0 65c-13.8 0-25-11.2-25-25s11.2-25 25-25 25 11.2 25 25-11.2 25-25 25z' fill='%23334155'/%3E%3Ctext x='150' y='290' fill='%2364748b' font-family='-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif' font-size='14' font-weight='600' text-anchor='middle'%3ECineJoy Manga%3C/text%3E%3C/svg%3E";

  // Display & Brightness Controls
  let _brightness = parseInt(localStorage.getItem("streamx_manga_brightness") || "100", 10);
  let _contrast = parseInt(localStorage.getItem("streamx_manga_contrast") || "100", 10);

  // Auto-hide UI in Reader
  let _lastScrollY = 0;
  let _uiIdleTimer = null;
  let _isUiHidden = false;

  // ── Backend Resolver & Proxied Image URL ───────────────────────────────────
  function _isLocalOrLanHost(hostname) {
    if (!hostname) return true;
    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0" || hostname === "[::1]") return true;
    if (/^192\.168\.\d+\.\d+$/.test(hostname)) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(hostname)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(hostname)) return true;
    if (hostname.endsWith(".local") || hostname.endsWith(".lan") || /^100\.\d+\.\d+\.\d+$/.test(hostname)) return true;
    return false;
  }

  function _getApiBase() {
    const custom = typeof localStorage !== "undefined" ? localStorage.getItem("streamx_backend_url") : null;
    if (custom && custom.trim()) {
      return custom.trim().replace(/\/+$/, "");
    }
    if (_isLocalOrLanHost(window.location.hostname)) {
      return `http://${window.location.hostname || "127.0.0.1"}:3000`;
    }
    if (typeof getStreamXBackendUrl === "function") {
      return getStreamXBackendUrl();
    }
    return `http://${window.location.hostname || "127.0.0.1"}:3000`;
  }

  function _getProxiedImageUrl(url) {
    if (!url) return DEFAULT_MANGA_POSTER;
    if (url.startsWith("assets/") || url.startsWith("data:")) return url;
    if (url.includes("/api/manga/image?url=")) return url;
    const base = _getApiBase();
    return `${base}/api/manga/image?url=${encodeURIComponent(url)}`;
  }

  async function _apiFetch(endpoint) {
    let base = _getApiBase();
    let url = `${base}${endpoint.startsWith("/") ? endpoint : "/" + endpoint}`;
    try {
      const res = await fetch(url, { headers: { "Accept": "application/json" } });
      if (!res.ok) {
        // Handle 404 gracefully without throwing hard exceptions or triggering backend failover
        if (res.status === 404) {
          if (endpoint.includes("/api/manga/pages") || endpoint.includes("/api/manga/read")) {
            return { success: true, pages: [], chapterId: endpoint.split("/").pop().split("?")[0], total: 0 };
          }
          if (endpoint.includes("/api/manga/details")) {
            return { success: true, id: endpoint.split("/").pop().split("?")[0], title: "Manga", chapters: [] };
          }
        }

        // Only server errors (5xx) trigger failover to alternate backend
        if (res.status >= 500 && typeof handleBackendFailover === "function" && base.includes("onrender.com")) {
          const failoverBase = handleBackendFailover(base);
          if (failoverBase && failoverBase !== base) {
            const failoverUrl = `${failoverBase}${endpoint.startsWith("/") ? endpoint : "/" + endpoint}`;
            const failoverRes = await fetch(failoverUrl, { headers: { "Accept": "application/json" } });
            if (failoverRes.ok) return failoverRes.json();
          }
        }
        throw new Error(`API error ${res.status}: ${res.statusText}`);
      }
      return res.json();
    } catch (err) {
      if (typeof handleBackendFailover === "function" && base.includes("onrender.com")) {
        const failoverBase = handleBackendFailover(base);
        if (failoverBase && failoverBase !== base) {
          const failoverUrl = `${failoverBase}${endpoint.startsWith("/") ? endpoint : "/" + endpoint}`;
          try {
            const failoverRes = await fetch(failoverUrl, { headers: { "Accept": "application/json" } });
            if (failoverRes.ok) return failoverRes.json();
          } catch (_) {}
        }
      }
      // If endpoint is read/pages/details, return clean fallback instead of throwing hard error
      if (endpoint.includes("/api/manga/read") || endpoint.includes("/api/manga/pages")) {
        return { success: true, pages: [], chapterId: endpoint.split("/").pop().split("?")[0], total: 0 };
      }
      if (endpoint.includes("/api/manga/details")) {
        return { success: true, id: endpoint.split("/").pop().split("?")[0], title: "Manga", chapters: [] };
      }
      throw err;
    }
  }

  // ── Parse Numeric Chapter Number ────────────────────────────────────────────
  function _parseChapterNum(ch) {
    if (!ch) return 0;
    if (typeof ch.number === "number" && !isNaN(ch.number)) return ch.number;
    if (typeof ch.number === "string") {
      const match = ch.number.match(/(\d+(?:\.\d+)?)/);
      if (match) return parseFloat(match[1]);
    }
    const titleMatch = String(ch.title || "").match(/(?:ch(?:apter)?|ep(?:isode)?|#|v(?:ol(?:ume)?)?\s*\d+\s*(?:ch|ep)?)\.?\s*(\d+(?:\.\d+)?)/i);
    if (titleMatch) return parseFloat(titleMatch[1]);
    const anyNum = String(ch.title || "").match(/(\d+(?:\.\d+)?)/);
    return anyNum ? parseFloat(anyNum[1]) : 0;
  }

  // ── Resolve Scanner Friendly Name ───────────────────────────────────────────
  function _resolveScannerName(scanlatorId, group) {
    if (!scanlatorId && !group) return "Primary Scan";
    const raw = String(group || scanlatorId || "").toLowerCase();
    if (raw.includes("asura") || raw === "cmo3e2t970003ktp80ip0n5hb") return "AsuraScans";
    if (raw.includes("flame")) return "FlameComics";
    if (raw.includes("reaper")) return "ReaperScans";
    if (raw.includes("void")) return "VoidScans";
    if (raw.includes("zero")) return "ZeroScans";
    if (raw.includes("mangadex")) return "MangaDex";
    if (raw.includes("lagoon")) return "Lagoon Scans";
    if (raw.includes("qi") || raw.includes("quantum")) return "QI Scans";
    if (raw.includes("alpha")) return "Alpha Scans";
    if (raw.includes("delta")) return "Delta Scans";
    if (raw.includes("reset")) return "Reset Scans";
    if (raw.includes("mangak")) return "MangaK";
    if (raw.includes("dusk")) return "Dusk Scans";
    if (raw.includes("webtoon")) return "Webtoon";
    if (group && typeof group === "string" && group.length < 30) return group;
    if (scanlatorId && typeof scanlatorId === "string" && scanlatorId.length <= 12) return `Scanner ${scanlatorId}`;
    return "Primary Scan";
  }

  // ── Format Upload Time Ago (e.g. 2d ago, 3w ago, matching comix.to) ─────────
  function _formatTimeAgo(dateString) {
    if (!dateString) return "";
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return "";
    const now = new Date();
    const diffSec = Math.max(0, Math.floor((now - date) / 1000));
    if (diffSec < 60) return "just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    const diffWeeks = Math.floor(diffDays / 7);
    if (diffWeeks < 5) return `${diffWeeks}w ago`;
    const diffMonths = Math.floor(diffDays / 30);
    if (diffMonths < 12) return `${diffMonths}mo ago`;
    const diffYears = Math.floor(diffDays / 365);
    return `${diffYears}y ago`;
  }

  // ── Floating Toast Notification ─────────────────────────────────────────────
  function showToast(message, type = "info") {
    let toast = document.getElementById("manga-floating-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "manga-floating-toast";
      toast.className = "manga-floating-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.className = `manga-floating-toast ${type} visible`;
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
      toast.classList.remove("visible");
    }, 3200);
  }
  const _showReaderToast = showToast;

  // ── Initialization ──────────────────────────────────────────────────────────
  function init() {
    if (_initialized) return;
    _initialized = true;

    // Listen to route/hash change to automatically tear down reader and detail modal
    window.addEventListener("hashchange", () => {
      const hash = window.location.hash || "";
      if (!hash.startsWith("#/manga") && !hash.startsWith("#/read/")) {
        closeReader();
        closeDetail();
      }
    });

    // Initialize desktop card hover preview popover
    _initMangaCardPreview();

    // Listen to history changes to re-render continue row
    window.addEventListener("manga_history:change", () => {
      renderContinueShelf();
    });

    // Close brightness popup when clicking outside
    document.addEventListener("click", (e) => {
      const popup = document.getElementById("manga-brightness-popup");
      const btn = document.getElementById("manga-brightness-btn");
      if (popup && popup.style.display === "block" && !popup.contains(e.target) && !btn?.contains(e.target)) {
        popup.style.display = "none";
      }
    });

    // Immediate Search on Enter Key
    const searchInput = document.getElementById("manga-search-input");
    if (searchInput && !searchInput.dataset.hasEnterListener) {
      searchInput.dataset.hasEnterListener = "true";
      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          clearTimeout(_searchDebounceTimer);
          applyFilters();
        }
      });
    }

    // Reader Canvas Double-Tap Fullscreen (Touchpad & Mobile Screen)
    const readerCanvas = document.getElementById("manga-reader-canvas");
    if (readerCanvas && !readerCanvas._hasDoubleTapBinding) {
      readerCanvas._hasDoubleTapBinding = true;
      // Touchpad double-click
      readerCanvas.addEventListener("dblclick", (e) => {
        if (e.target.closest("button, select, input, a, .manga-dock-btn, .manga-reader-header, .manga-reader-footer")) return;
        toggleFullscreen();
      });

      // Mobile screen double-tap
      let _lastCanvasTap = 0;
      readerCanvas.addEventListener("touchend", (e) => {
        if (e.target.closest("button, select, input, a, .manga-dock-btn, .manga-reader-header, .manga-reader-footer")) return;
        const now = Date.now();
        const diff = now - _lastCanvasTap;
        if (diff > 50 && diff < 340) {
          e.preventDefault();
          toggleFullscreen();
          _lastCanvasTap = 0;
        } else {
          _lastCanvasTap = now;
        }
      }, { passive: false });
    }

    // Keyboard navigation in reader (Smooth scroll down/up, Left/Right prev/next)
    window.addEventListener("keydown", (e) => {
      const readerModal = document.getElementById("manga-reader-modal");
      if (!readerModal || readerModal.style.display === "none") return;

      if (e.key === "Escape") {
        const popup = document.getElementById("manga-brightness-popup");
        if (popup && popup.style.display === "block") {
          popup.style.display = "none";
          return;
        }
        closeReader();
      } else if (e.key === "f" || e.key === "F") {
        if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
          e.preventDefault();
          toggleFullscreen();
        }
      } else if (e.key === "b" || e.key === "B") {
        if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
          e.preventDefault();
          toggleBrightnessPopup();
        }
      } else if (e.key === "ArrowDown") {
        if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
          e.preventDefault();
          const canvas = document.getElementById("manga-reader-canvas");
          if (canvas) canvas.scrollBy({ top: 380, behavior: "smooth" });
          window.scrollBy({ top: 380, behavior: "smooth" });
        }
      } else if (e.key === "ArrowUp") {
        if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
          e.preventDefault();
          const canvas = document.getElementById("manga-reader-canvas");
          if (canvas) canvas.scrollBy({ top: -380, behavior: "smooth" });
          window.scrollBy({ top: -380, behavior: "smooth" });
        }
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
          e.preventDefault();
          if (_readerMode !== "webtoon") {
            nextSinglePage();
          } else {
            nextChapter();
          }
        }
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
          e.preventDefault();
          if (_readerMode !== "webtoon") {
            prevSinglePage();
          } else {
            prevChapter();
          }
        }
      }
    });
  }

  // ── Page Loading ────────────────────────────────────────────────────────────
  async function loadPage() {
    init();
    const pageEl = document.getElementById("page-manga");
    if (!pageEl) return;

    renderContinueShelf();

    // Check if shelves are already populated
    const trendingRow = document.getElementById("manga-trending-row");
    if (!trendingRow || trendingRow.children.length === 0) {
      await fetchAndRenderShelves();
    }
  }

  // ── Continue Reading Shelf ──────────────────────────────────────────────────
  function renderContinueShelf() {
    const shelfContainer = document.getElementById("manga-continue-container");
    if (!shelfContainer) return;

    const history = typeof MangaHistory !== "undefined" ? MangaHistory.getHistory() : [];
    if (!history || history.length === 0) {
      shelfContainer.style.display = "none";
      shelfContainer.innerHTML = "";
      return;
    }

    // Register history items in registry for preview popover
    history.forEach(item => {
      _mangaRegistry.set(String(item.mangaId), {
        id: item.mangaId,
        title: item.title,
        cover: item.cover,
        type: "MANGA",
        status: "Ongoing"
      });
    });

    shelfContainer.style.display = "block";
    shelfContainer.innerHTML = `
      <div class="manga-section-header">
        <div class="manga-section-title-wrap">
          <h2 class="manga-section-title">Continue Reading</h2>
        </div>
        <button class="manga-clear-history-btn" onclick="MangaHistory.clearAll()" title="Clear Reading History">Clear History</button>
      </div>
      <div class="manga-cards-scroll-row" id="manga-continue-row">
        ${history.map(item => `
          <div class="manga-continue-card" data-manga-id="${item.mangaId}" onclick="Manga.resumeReading('${item.mangaId}')">
            <div class="manga-continue-poster-wrap">
              <img src="${_getProxiedImageUrl(item.cover)}" alt="${_escapeHtml(item.title)}" class="manga-continue-poster" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='assets/placeholder.svg';" />
              <button class="manga-continue-remove-btn" onclick="event.stopPropagation(); MangaHistory.removeItem('${item.mangaId}')" title="Remove from history" aria-label="Remove">✕</button>
              <div class="manga-continue-progress-bar">
                <div class="manga-continue-progress-fill" style="width: ${item.percentage || 0}%"></div>
              </div>
            </div>
            <div class="manga-continue-meta">
              <div class="manga-continue-title" title="${_escapeHtml(item.title)}">${_escapeHtml(item.title)}</div>
              <div class="manga-continue-chapter-info">${_escapeHtml(item.chapterTitle)} • ${item.percentage || 0}%</div>
              <button class="manga-resume-action-pill">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                <span>Resume</span>
              </button>
            </div>
          </div>
        `).join("")}
      </div>
    `;
  }

  // ── Fetch & Render All Curated Shelves ───────────────────────────────────────
  async function fetchAndRenderShelves() {
    const heroEl = document.getElementById("manga-hero");
    const trendingRow = document.getElementById("manga-trending-row");
    const latestRow = document.getElementById("manga-latest-row");
    const popularRow = document.getElementById("manga-popular-row");
    const topRatedRow = document.getElementById("manga-top-rated-row");

    // Loading skeleton in rows
    const loadingHtml = `<div class="manga-shelf-loading"><div class="spinner-ring small"></div><span>Loading titles...</span></div>`;
    if (trendingRow) trendingRow.innerHTML = loadingHtml;
    if (latestRow) latestRow.innerHTML = loadingHtml;
    if (popularRow) popularRow.innerHTML = loadingHtml;
    if (topRatedRow) topRatedRow.innerHTML = loadingHtml;

    try {
      // Fetch shelves concurrently
      const [trendingData, latestData, popularData, topRatedData] = await Promise.allSettled([
        _apiFetch("/api/manga/trending?page=1"),
        _apiFetch("/api/manga/latest?page=1"),
        _apiFetch("/api/manga/popular?page=1"),
        _apiFetch("/api/manga/top-rated?page=1"),
      ]);

      const trendingList = trendingData.status === "fulfilled" ? (trendingData.value?.results || []) : [];
      const latestList = latestData.status === "fulfilled" ? (latestData.value?.results || []) : [];
      const popularList = popularData.status === "fulfilled" ? (popularData.value?.results || []) : [];
      const topRatedList = topRatedData.status === "fulfilled" ? (topRatedData.value?.results || []) : [];

      // Setup Moving Hero Carousel from top trending & popular titles
      _heroList = (trendingList.length ? trendingList : popularList).slice(0, 8);
      _heroIdx = 0;
      if (heroEl && _heroList.length > 0) {
        _renderHeroSlide(_heroIdx);
        _startHeroTimer();
      }

      // Populate individual shelves with limited titles (18 items) and See All card
      _renderShelfCards(trendingRow, trendingList, "trending", "Trending Manga");
      _renderShelfCards(latestRow, latestList.length ? latestList : trendingList, "latest", "Latest Releases");
      _renderShelfCards(popularRow, popularList.length ? popularList : trendingList, "popular", "Popular Manga");
      _renderShelfCards(topRatedRow, topRatedList.length ? topRatedList : trendingList, "top-rated", "Top Rated");

      // Populate default catalog grid
      const gridEl = document.getElementById("manga-grid");
      if (gridEl) {
        _renderMangaGrid(popularList.length ? popularList : trendingList);
        const countBadge = document.getElementById("manga-results-count");
        if (countBadge) {
          countBadge.textContent = `${(popularList.length || trendingList.length)} titles`;
        }
      }
    } catch (err) {
      console.error("[Manga] Error fetching curated shelves:", err);
      if (trendingRow) trendingRow.innerHTML = `<div class="manga-empty-state"><p>Failed to load shelf: ${err.message}</p></div>`;
    }
  }

  // ── Render Manga Card HTML ──────────────────────────────────────────────────
  function _renderMangaCardHTML(item, isShelf) {
    if (!item) return "";
    _mangaRegistry.set(String(item.id), item);
    const title = item.title || item.englishTitle || item.name || "Untitled";
    const rawCover = item.cover || item.poster || item.poster_path || (item.coverImage ? (item.coverImage.extraLarge || item.coverImage.large) : "");
    const cover = _getProxiedImageUrl(rawCover);

    let rawStatus = (item.status || "Ongoing").trim();
    let statusClass = "ongoing";
    let statusText = "Ongoing";
    const sLower = rawStatus.toLowerCase();
    if (sLower.includes("complete") || sLower.includes("finished")) {
      statusClass = "completed";
      statusText = "Completed";
    } else if (sLower.includes("hiatus")) {
      statusClass = "hiatus";
      statusText = "Hiatus";
    } else {
      statusClass = "ongoing";
      statusText = "Ongoing";
    }

    const isNovel = item.medium === "Novel" || item.type === "novel" || (item.title || "").toLowerCase().includes("(novel)");

    return `
      <div class="manga-card ${isShelf ? 'shelf-card' : ''}" data-manga-id="${item.id}" data-manga-title="${_escapeHtml(title)}" onclick="Manga.openDetail('${item.id}', '${_escapeHtml(title).replace(/'/g, "\\'")}', '${encodeURIComponent(rawCover || '')}')" tabindex="0" role="button" aria-label="${_escapeHtml(title)}" title="${_escapeHtml(title)}">
        <div class="manga-card-poster-wrap">
          <img src="${cover}" data-fallback-url="${rawCover || ''}" alt="${_escapeHtml(title)}" class="manga-card-poster" loading="lazy" referrerpolicy="no-referrer" onerror="if(this.dataset.fallbackUrl && this.src !== this.dataset.fallbackUrl){ this.src = this.dataset.fallbackUrl; } else { this.onerror=null; this.src=Manga.DEFAULT_POSTER || 'assets/placeholder.svg'; }" />
          <div class="manga-card-gradient-overlay"></div>
          ${isNovel ? `
            <div class="manga-card-type-pill novel-badge">
              <span>📖 NOVEL</span>
            </div>
          ` : ""}
          <div class="manga-card-status-pill status-${statusClass}">
            <span class="manga-status-indicator-dot"></span>
            <span>${statusText}</span>
          </div>
        </div>
      </div>
    `;
  }

  // ── Render Shelf Horizontal Cards (Limited to 18 + See All Card) ──────────
  function _renderShelfCards(containerEl, list, sortKey = "trending", shelfLabel = "Manga") {
    if (!containerEl) return;
    if (!list || list.length === 0) {
      containerEl.innerHTML = `<div class="manga-empty-state"><p>No titles currently available.</p></div>`;
      return;
    }
    // Limit shelf to 18 titles instead of endless loading
    const displayList = list.slice(0, 18);
    const cardsHtml = displayList.map(item => _renderMangaCardHTML(item, true)).join("");
    const seeAllCardHtml = `
      <div class="manga-card shelf-card manga-shelf-see-all-card" onclick="Manga.viewAllShelf('${sortKey}')" tabindex="0" role="button" aria-label="See all ${shelfLabel}" title="See all ${shelfLabel}">
        <div class="manga-see-all-card-inner">
          <div class="manga-see-all-icon-circle">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </div>
          <span class="manga-see-all-card-title">See All</span>
          <span class="manga-see-all-card-sub">${shelfLabel}</span>
        </div>
      </div>
    `;
    containerEl.innerHTML = cardsHtml + seeAllCardHtml;
  }

  // ── Shelf Configurations for Dedicated "See All" Full Catalog ──────────────
  const SHELF_CONFIGS = {
    trending: {
      key: "trending",
      title: "Trending Manga",
      endpoint: "/api/manga/trending",
      sortParam: "trending",
    },
    latest: {
      key: "latest",
      title: "Latest Releases",
      endpoint: "/api/manga/latest",
      sortParam: "updated",
    },
    popular: {
      key: "popular",
      title: "Popular Manga",
      endpoint: "/api/manga/popular",
      sortParam: "popularity",
    },
    "top-rated": {
      key: "top-rated",
      title: "Top Rated Manga",
      endpoint: "/api/manga/top-rated",
      sortParam: "score",
    },
  };

  // ── View All Shelf Action (Dedicated Full Collection View) ──────────────────
  async function viewAllShelf(sortKey, skipHash = false) {
    let key = sortKey || "trending";
    if (key === "updated") key = "latest";
    if (key === "popularity") key = "popular";
    if (key === "score") key = "top-rated";
    const config = SHELF_CONFIGS[key] || SHELF_CONFIGS.trending;

    _activeShelfKey = config.key;
    _shelfPage = 1;
    _shelfTotalPages = 1;
    _shelfLoading = false;

    if (!skipHash) {
      if (window.location.hash !== `#/manga/${config.key}`) {
        window.location.hash = `#/manga/${config.key}`;
      }
    }

    // Hide hero, continue reading, and shelves container
    _updateShelvesVisibility();

    // Update Header in #manga-catalog-section with Back to Shelves button & title
    const titleWrap = document.querySelector("#manga-catalog-section .manga-section-title-wrap");
    if (titleWrap) {
      titleWrap.innerHTML = `
        <button class="manga-back-to-shelves-btn" onclick="Manga.exitShelfView()" title="Back to All Shelves">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
          <span>All Shelves</span>
        </button>
        <h2 class="manga-section-title">${config.title}</h2>
      `;
    }

    // Sync sort dropdown
    const sortSelect = document.getElementById("manga-filter-sort");
    if (sortSelect) sortSelect.value = config.sortParam;
    _selectedSort = config.sortParam;

    // Clear search input quietly
    _searchQuery = "";
    const searchInput = document.getElementById("manga-search-input");
    if (searchInput) searchInput.value = "";
    const clearBtn = document.getElementById("manga-search-clear-btn");
    if (clearBtn) clearBtn.style.display = "none";

    const gridEl = document.getElementById("manga-grid");
    if (gridEl) {
      gridEl.innerHTML = `<div class="manga-loading-spinner"><div class="manga-spinner"></div><p>Loading ${config.title}...</p></div>`;
    }
    const countBadge = document.getElementById("manga-results-count");
    if (countBadge) countBadge.textContent = "Loading...";

    const existingLoadMore = document.getElementById("manga-load-more-container");
    if (existingLoadMore) existingLoadMore.remove();

    _shelfLoading = true;
    try {
      const data = await _apiFetch(`${config.endpoint}?page=1`);
      _shelfLoading = false;
      const results = data?.results || [];
      _shelfTotalPages = data?.totalPages || (data?.hasNextPage ? 99 : 1);

      if (gridEl) {
        _renderMangaGrid(results, false);
      }
      if (countBadge) {
        countBadge.textContent = `${results.length} titles (Page 1)`;
      }
      _renderLoadMoreButton(config);
    } catch (err) {
      _shelfLoading = false;
      console.error(`[Manga] Error loading full shelf collection for ${config.key}:`, err);
      if (gridEl) {
        gridEl.innerHTML = `<div class="manga-empty-state"><p>Failed to load ${config.title}: ${err.message}</p><button class="manga-retry-btn" onclick="Manga.viewAllShelf('${config.key}')">Retry</button></div>`;
      }
    }

    const catalogSec = document.getElementById("manga-catalog-section");
    if (catalogSec) {
      catalogSec.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // ── Render Load More Button for Dedicated Shelf View ─────────────────────────
  function _renderLoadMoreButton(config) {
    const existing = document.getElementById("manga-load-more-container");
    if (existing) existing.remove();

    const catalogArea = document.querySelector("#manga-catalog-section .manga-content-area");
    if (!catalogArea) return;

    if (_shelfPage >= _shelfTotalPages) return;

    const container = document.createElement("div");
    container.id = "manga-load-more-container";
    container.className = "manga-load-more-container";
    container.innerHTML = `
      <button id="manga-load-more-btn" class="manga-load-more-btn" onclick="Manga.loadNextShelfPage()">
        <span>Load More ${config.title}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 5v14M5 12l7 7 7-7"/></svg>
      </button>
    `;
    catalogArea.appendChild(container);
  }

  // ── Load Next Shelf Page ─────────────────────────────────────────────────────
  async function loadNextShelfPage() {
    if (!_activeShelfKey || _shelfLoading) return;
    const config = SHELF_CONFIGS[_activeShelfKey];
    if (!config) return;

    if (_shelfPage >= _shelfTotalPages) {
      const btn = document.getElementById("manga-load-more-btn");
      if (btn) {
        btn.textContent = "All Titles Loaded";
        btn.disabled = true;
      }
      return;
    }

    _shelfLoading = true;
    const btn = document.getElementById("manga-load-more-btn");
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="manga-btn-spinner"></span> Loading page ${_shelfPage + 1}...`;
    }

    try {
      const nextPage = _shelfPage + 1;
      const data = await _apiFetch(`${config.endpoint}?page=${nextPage}`);
      _shelfLoading = false;
      const results = data?.results || [];
      if (results.length > 0) {
        _shelfPage = nextPage;
        _renderMangaGrid(results, true);
        if (data.totalPages) _shelfTotalPages = data.totalPages;
        if (!data.hasNextPage && !data.totalPages) _shelfTotalPages = _shelfPage;
      } else {
        _shelfTotalPages = _shelfPage;
      }

      const totalItems = document.querySelectorAll("#manga-grid .manga-card").length;
      const countBadge = document.getElementById("manga-results-count");
      if (countBadge) {
        countBadge.textContent = `${totalItems} titles (Page ${_shelfPage})`;
      }

      if (_shelfPage >= _shelfTotalPages || results.length === 0) {
        if (btn) {
          btn.textContent = "All Titles Loaded";
          btn.disabled = true;
        }
      } else if (btn) {
        btn.disabled = false;
        btn.innerHTML = `<span>Load More ${config.title} (Page ${_shelfPage + 1})</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 5v14M5 12l7 7 7-7"/></svg>`;
      }
    } catch (err) {
      _shelfLoading = false;
      console.error("[Manga] Error loading next shelf page:", err);
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Retry Loading More";
      }
    }
  }

  // ── Exit Dedicated Shelf View ───────────────────────────────────────────────
  function exitShelfView(skipHash = false) {
    _activeShelfKey = null;
    _shelfPage = 1;
    _shelfTotalPages = 1;
    _shelfLoading = false;

    if (!skipHash && window.location.hash !== "#/manga" && window.location.hash !== "#/manga/") {
      window.location.hash = "#/manga";
    }

    const titleWrap = document.querySelector("#manga-catalog-section .manga-section-title-wrap");
    if (titleWrap) {
      titleWrap.innerHTML = `<h2 class="manga-section-title">Browse &amp; Search Catalog</h2>`;
    }

    const loadMoreContainer = document.getElementById("manga-load-more-container");
    if (loadMoreContainer) loadMoreContainer.remove();

    _updateShelvesVisibility();
    applyFilters();

    const shelvesEl = document.getElementById("manga-shelves-container");
    if (shelvesEl) {
      shelvesEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // ── Smooth Shelf Horizontal Scroll ──────────────────────────────────────────
  function scrollShelf(rowId, direction) {
    const row = document.getElementById(rowId);
    if (!row) return;
    const scrollAmount = row.clientWidth * 0.75 * direction;
    row.scrollBy({ left: scrollAmount, behavior: "smooth" });
  }

  // ── Moving Hero Carousel ───────────────────────────────────────────────────
  function _startHeroTimer() {
    _stopHeroTimer();
    if (!_heroList || _heroList.length <= 1) return;
    _heroTimer = setInterval(() => {
      nextHero();
    }, 6500);
  }

  function _stopHeroTimer() {
    if (_heroTimer) {
      clearInterval(_heroTimer);
      _heroTimer = null;
    }
  }

  function nextHero() {
    if (!_heroList || _heroList.length === 0) return;
    _heroIdx = (_heroIdx + 1) % _heroList.length;
    _renderHeroSlide(_heroIdx);
  }

  function prevHero() {
    if (!_heroList || _heroList.length === 0) return;
    _heroIdx = (_heroIdx - 1 + _heroList.length) % _heroList.length;
    _renderHeroSlide(_heroIdx);
  }

  function goHero(idx) {
    if (!_heroList || idx < 0 || idx >= _heroList.length) return;
    _heroIdx = idx;
    _renderHeroSlide(_heroIdx);
    _startHeroTimer();
  }

  function _renderHeroSlide(idx) {
    const heroEl = document.getElementById("manga-hero");
    if (!heroEl || !_heroList.length) return;
    const item = _heroList[idx];
    if (!item) return;

    _mangaRegistry.set(String(item.id), item);
    const title = item.title || item.englishTitle || "Featured Manga";
    const cover = _getProxiedImageUrl(item.cover || item.poster || item.poster_path || (item.coverImage ? (item.coverImage.extraLarge || item.coverImage.large) : ""));
    const type = (item.type || (item.countryOfOrigin === "KR" ? "MANHWA" : item.countryOfOrigin === "CN" ? "MANHUA" : "MANGA")).toUpperCase();
    const rating = item.rating ? `★ ${item.rating}` : "★ 9.0";
    const status = item.status || "Ongoing";
    const authors = item.authors && item.authors.length ? item.authors.join(", ") : "Top Creators";
    const synopsis = item.synopsis || item.description || "Explore this thrilling manga series with instant chapter reading, multiple scanlations, and continuous progress tracking.";
    const progress = typeof MangaHistory !== "undefined" ? MangaHistory.getProgress(item.id) : null;
    const hasProgress = Boolean(progress && progress.chapterId);

    heroEl.innerHTML = `
      <div class="manga-hero-backdrop" style="background-image: url('${cover}')"></div>
      <div class="manga-hero-gradient"></div>
      <div class="manga-hero-content">
        <div class="manga-hero-badges">
          <span class="manga-badge type-badge">${type}</span>
          <span class="manga-badge rating-badge">${rating}</span>
          <span class="manga-badge status-badge">${status}</span>
        </div>
        <h1 class="manga-hero-title">${_escapeHtml(title)}</h1>
        <div class="manga-hero-authors">By ${_escapeHtml(authors)}</div>
        <p class="manga-hero-overview">${_escapeHtml(synopsis.slice(0, 260))}${synopsis.length > 260 ? "…" : ""}</p>
        <div class="manga-hero-actions">
          ${hasProgress ? `
            <button class="theme-btn-primary hero-play-btn" onclick="Manga.resumeReading('${item.id}')">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
              <span>Resume ${progress.chapterTitle || `Ch ${progress.chapterNum}`}</span>
            </button>
          ` : `
            <button class="theme-btn-primary hero-play-btn" onclick="Manga.startReading('${item.id}')">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z"/></svg>
              <span>Start Reading</span>
            </button>
          `}
          <button class="theme-btn-secondary hero-circle-btn" onclick="Manga.openDetail('${item.id}')" aria-label="More Info" title="Chapters & Details">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>
          </button>
        </div>
      </div>
      <!-- Prev & Next Hero Slide Navigation Arrows -->
      <button class="hero-nav-arrow hero-nav-prev" onclick="Manga.prevHero()" aria-label="Previous Featured Slide" title="Previous Slide">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
      </button>
      <button class="hero-nav-arrow hero-nav-next" onclick="Manga.nextHero()" aria-label="Next Featured Slide" title="Next Slide">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
      </button>
      <!-- Hero Indicator Dots -->
      <div class="hero-dots">
        ${_heroList.map((_, i) => `
          <button class="hero-dot${i === _heroIdx ? ' active' : ''}" onclick="Manga.goHero(${i})" aria-label="Go to slide ${i + 1}"></button>
        `).join("")}
      </div>
    `;

    heroEl.onmouseenter = _stopHeroTimer;
    heroEl.onmouseleave = _startHeroTimer;

    _setupHeroTouch(heroEl);
  }

  function _setupHeroTouch(el) {
    if (!el || el._hasMangaTouchBound) return;
    el._hasMangaTouchBound = true;
    el.addEventListener("touchstart", (e) => {
      if (e.touches && e.touches[0]) _heroTouchStartX = e.touches[0].clientX;
    }, { passive: true });
    el.addEventListener("touchend", (e) => {
      if (e.changedTouches && e.changedTouches[0]) {
        const diff = e.changedTouches[0].clientX - _heroTouchStartX;
        if (Math.abs(diff) > 40) {
          if (diff > 0) prevHero();
          else nextHero();
        }
      }
    }, { passive: true });
  }

  // ── Card Click Preview Popover (Click triggered, no cursor hover) ────────────
  function _initMangaCardPreview() {
    _popoverEl = document.getElementById("manga-hover-popover");
    if (!_popoverEl) return;

    // Dismiss on scroll or Escape key
    window.addEventListener("scroll", () => {
      if (_popoverEl && _popoverEl.classList.contains("visible")) {
        _hideHoverImmediate();
      }
    }, { passive: true });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") _hideHoverImmediate();
    });

    const readBtn = document.getElementById("mhp-read-btn");
    if (readBtn) {
      readBtn.onclick = (e) => {
        e.stopPropagation();
        readFromHover();
      };
    }

    const detailBtn = document.getElementById("mhp-detail-btn");
    if (detailBtn) {
      detailBtn.onclick = (e) => {
        e.stopPropagation();
        openDetailFromHover();
      };
    }

    const backdropWrap = _popoverEl.querySelector(".chp-backdrop-wrap");
    if (backdropWrap) {
      backdropWrap.style.cursor = "pointer";
      backdropWrap.onclick = (e) => {
        e.stopPropagation();
        openDetailFromHover();
      };
    }
  }

  function openDetailFromHover() {
    const item = _activeHoverItem;
    const card = _activeHoverCard;
    const mangaId = (item && item.id) || (card && (card.getAttribute("data-manga-id") || card.getAttribute("data-card-id")));
    const title = (item && (item.title || item.englishTitle || item.name)) || (card && card.getAttribute("data-manga-title")) || "";
    const cover = (item && (item.cover || item.poster)) || "";
    _hideHoverImmediate();
    if (mangaId) {
      openDetail(mangaId, title, cover);
    }
  }

  function readFromHover() {
    const item = _activeHoverItem;
    const card = _activeHoverCard;
    const mangaId = (item && item.id) || (card && (card.getAttribute("data-manga-id") || card.getAttribute("data-card-id")));
    _hideHoverImmediate();
    if (mangaId) {
      const progress = typeof MangaHistory !== "undefined" ? MangaHistory.getProgress(mangaId) : null;
      if (progress && progress.chapterId) {
        resumeReading(mangaId);
      } else {
        startReading(mangaId);
      }
    }
  }

  function _startHoverHideTimer() {
    if (_hoverHideTimer) clearTimeout(_hoverHideTimer);
    _hoverHideTimer = setTimeout(() => {
      _hideHoverImmediate();
    }, HOVER_HIDE_DELAY);
  }

  function _hideHoverImmediate() {
    if (_hoverShowTimer) { clearTimeout(_hoverShowTimer); _hoverShowTimer = null; }
    if (_hoverHideTimer) { clearTimeout(_hoverHideTimer); _hoverHideTimer = null; }
    _activeHoverCard = null;
    _activeHoverItem = null;
    if (_popoverEl) {
      _popoverEl.classList.remove("visible");
      _popoverEl.style.display = "none";
    }
  }

  function isHoverVisible() {
    return Boolean(_popoverEl && _popoverEl.classList.contains("visible") && _popoverEl.style.display !== "none");
  }

  function getActiveHoverCard() {
    return _activeHoverCard;
  }

  function registerMangaItem(item) {
    if (item && item.id) {
      _mangaRegistry.set(String(item.id), item);
    }
  }

  function _showHoverForCard(card) {
    if (!card || !card.isConnected) return;
    const mangaId = card.getAttribute("data-manga-id") || card.getAttribute("data-card-id");
    if (!mangaId) return;

    let item = _mangaRegistry.get(String(mangaId));
    if (!item && window.App && typeof App.getCardItem === "function") {
      item = App.getCardItem("manga", mangaId) || App.getCardItem("movie", mangaId);
    }
    if (!item) {
      // Fallback: build an item from the card's DOM attributes
      const img = card.querySelector(".manga-card-poster, .card-img, img");
      const title = card.getAttribute("data-manga-title") || card.getAttribute("aria-label") || card.getAttribute("title") || "Manga";
      const statusPill = card.querySelector(".manga-card-status-pill span:last-child");
      const status = statusPill ? statusPill.textContent.trim() : "Ongoing";
      const posterSrc = img ? (img.getAttribute("data-src") || img.getAttribute("data-fallback-url") || img.src) : "";
      item = {
        id: mangaId,
        title: title,
        cover: posterSrc,
        poster: posterSrc,
        status: status,
        rating: 9.0,
        type: "MANGA"
      };
      _mangaRegistry.set(String(mangaId), item);
    }

    _activeHoverCard = card;
    _activeHoverItem = item;

    if (!_popoverEl) {
      _createHoverPopover();
    }
    if (!_popoverEl) {
      openDetail(mangaId);
      return;
    }

    const img = document.getElementById("mhp-img");
    const title = document.getElementById("mhp-title");
    const typeBadge = document.getElementById("mhp-type-badge");
    const ratingEl = document.getElementById("mhp-rating");
    const statusEl = document.getElementById("mhp-status");
    const genresEl = document.getElementById("mhp-genres");
    const progressWrap = document.getElementById("mhp-progress-wrap");
    const progressFill = document.getElementById("mhp-progress-fill");
    const progressText = document.getElementById("mhp-progress-text");
    const readBtn = document.getElementById("mhp-read-btn");

    const coverUrl = _getProxiedImageUrl(item.cover || item.poster || item.poster_path || (item.coverImage ? (item.coverImage.extraLarge || item.coverImage.large) : ""));
    if (img) img.src = coverUrl;
    if (title) title.textContent = item.title || item.englishTitle || "Manga";

    const type = (item.type || (item.countryOfOrigin === "KR" ? "MANHWA" : item.countryOfOrigin === "CN" ? "MANHUA" : "MANGA")).toUpperCase();
    if (typeBadge) typeBadge.textContent = type;

    const ratingVal = item.rating ? `★ ${item.rating}` : "★ 9.0";
    if (ratingEl) ratingEl.textContent = ratingVal;

    const statusVal = item.status || "Ongoing";
    if (statusEl) statusEl.textContent = statusVal;

    let genreText = "";
    if (item.genres && Array.isArray(item.genres) && item.genres.length) {
      genreText = item.genres.slice(0, 3).map(g => (typeof g === "string" ? g : g.name || "")).filter(Boolean).join(" • ");
    }
    if (genresEl) genresEl.textContent = genreText;

    const progress = typeof MangaHistory !== "undefined" ? MangaHistory.getProgress(item.id) : null;
    if (progress && progress.chapterId && progressWrap && progressFill && progressText) {
      progressFill.style.width = `${progress.percentage || 0}%`;
      progressText.textContent = `${progress.chapterTitle || `Ch ${progress.chapterNum}`} • ${progress.percentage || 0}%`;
      progressWrap.style.display = "flex";
      if (readBtn) {
        readBtn.title = `Resume ${progress.chapterTitle || `Ch ${progress.chapterNum}`}`;
      }
    } else if (progressWrap) {
      progressWrap.style.display = "none";
      if (readBtn) {
        readBtn.title = "Start Reading";
      }
    }

    const anchorEl = card.querySelector(".manga-card-poster-wrap, .card-poster") || card;
    const rect = anchorEl.getBoundingClientRect();
    const popoverWidth = 320;
    let left = rect.left + (rect.width - popoverWidth) / 2;
    left = Math.max(16, Math.min(window.innerWidth - popoverWidth - 16, left));

    let top = rect.top + window.scrollY - 16;
    if (top < window.scrollY + 76) {
      top = window.scrollY + 76;
    }

    _popoverEl.style.left = `${Math.round(left)}px`;
    _popoverEl.style.top = `${Math.round(top)}px`;
    _popoverEl.style.display = "block";

    requestAnimationFrame(() => {
      _popoverEl.classList.add("visible");
    });
  }

  // ── Render Manga Catalog Grid ───────────────────────────────────────────────
  function _renderMangaGrid(list, append = false) {
    const gridEl = document.getElementById("manga-grid");
    if (!gridEl) return;

    if (!append && (!list || list.length === 0)) {
      gridEl.innerHTML = `<div class="manga-empty-state"><p>No manga matched your active filters or search query.</p><button class="manga-retry-btn" onclick="Manga.resetFilters()">Reset Filters</button></div>`;
      return;
    }

    const cardsHtml = (list || []).map(item => _renderMangaCardHTML(item, false)).join("");
    if (append) {
      gridEl.insertAdjacentHTML("beforeend", cardsHtml);
    } else {
      gridEl.innerHTML = cardsHtml;
    }
  }

  // ── Update Shelves Visibility During Search or Dedicated Shelf View ─────────
  function _updateShelvesVisibility() {
    const isSearching = Boolean(_searchQuery && _searchQuery.trim().length > 0);
    const hideHomeBlocks = isSearching || Boolean(_activeShelfKey);
    const heroEl = document.getElementById("manga-hero");
    const continueEl = document.getElementById("manga-continue-container");
    const shelvesEl = document.getElementById("manga-shelves-container");

    if (heroEl) {
      heroEl.style.display = hideHomeBlocks ? "none" : "";
    }
    if (continueEl) {
      if (hideHomeBlocks) {
        continueEl.style.display = "none";
      } else {
        renderContinueShelf();
      }
    }
    if (shelvesEl) {
      shelvesEl.style.display = hideHomeBlocks ? "none" : "";
    }
  }

  // ── Multi-Filter Catalog Search ─────────────────────────────────────────────
  function onSearchInput(val) {
    _searchQuery = (val || "").trim();
    clearTimeout(_searchDebounceTimer);

    const clearBtn = document.getElementById("manga-search-clear-btn");
    if (clearBtn) {
      clearBtn.style.display = _searchQuery ? "block" : "none";
    }

    _updateShelvesVisibility();

    _searchDebounceTimer = setTimeout(() => {
      applyFilters();
    }, 350);
  }

  function clearSearch() {
    _searchQuery = "";
    const input = document.getElementById("manga-search-input");
    if (input) input.value = "";
    const clearBtn = document.getElementById("manga-search-clear-btn");
    if (clearBtn) clearBtn.style.display = "none";
    _updateShelvesVisibility();
    applyFilters();
  }

  function setFormatFilter(fmt, btnEl) {
    _selectedFormat = fmt || "all";

    // Toggle active pill styling
    const pills = document.querySelectorAll(".manga-filter-pills .manga-filter-pill");
    pills.forEach(p => p.classList.remove("active"));
    if (btnEl) btnEl.classList.add("active");

    applyFilters();
  }

  async function applyFilters() {
    if (_activeShelfKey) {
      _activeShelfKey = null;
      const loadMoreContainer = document.getElementById("manga-load-more-container");
      if (loadMoreContainer) loadMoreContainer.remove();
      const titleWrap = document.querySelector("#manga-catalog-section .manga-section-title-wrap");
      if (titleWrap) {
        titleWrap.innerHTML = `<h2 class="manga-section-title">Browse &amp; Search Catalog</h2>`;
      }
    }

    const genreSelect = document.getElementById("manga-filter-genre");
    const sortSelect = document.getElementById("manga-filter-sort");
    const statusSelect = document.getElementById("manga-filter-status");

    _selectedGenre = genreSelect ? genreSelect.value : "all";
    _selectedSort = sortSelect ? sortSelect.value : "trending";
    _selectedStatus = statusSelect ? statusSelect.value : "all";

    _updateShelvesVisibility();

    const gridEl = document.getElementById("manga-grid");
    const countBadge = document.getElementById("manga-results-count");
    if (!gridEl) return;

    gridEl.innerHTML = `<div class="manga-loading-spinner"><div class="spinner-ring"></div><span>Searching manga catalog...</span></div>`;
    if (countBadge) countBadge.textContent = "Searching...";

    try {
      // Build query string
      const params = new URLSearchParams();
      if (_searchQuery) params.set("q", _searchQuery);
      if (_selectedGenre && _selectedGenre !== "all") params.set("genre", _selectedGenre);
      if (_selectedSort) params.set("sort", _selectedSort);
      if (_selectedStatus && _selectedStatus !== "all") params.set("status", _selectedStatus);

      // Handle format: manga / manhwa / manhua / novel
      if (_selectedFormat === "novel") {
        params.set("format", "novel");
        params.set("medium", "Novel");
      } else if (_selectedFormat === "manhwa") {
        params.set("country", "KR");
        params.set("format", "manhwa");
      } else if (_selectedFormat === "manhua") {
        params.set("country", "CN");
        params.set("format", "manhua");
      } else if (_selectedFormat === "MANGA") {
        params.set("country", "JP");
        params.set("format", "MANGA");
      }

      params.set("page", "1");

      const data = await _apiFetch(`/api/manga/search?${params.toString()}`);
      const list = data?.results || [];

      _renderMangaGrid(list);

      if (countBadge) {
        countBadge.textContent = `${list.length} titles found`;
      }
    } catch (err) {
      console.error("[Manga] Filter/Search error:", err);
      gridEl.innerHTML = `<div class="manga-empty-state error"><p>Search error: ${err.message}</p><button class="manga-retry-btn" onclick="Manga.applyFilters()">Retry</button></div>`;
      if (countBadge) countBadge.textContent = "Error";
    }
  }

  function resetFilters() {
    _searchQuery = "";
    _selectedFormat = "all";
    _selectedGenre = "all";
    _selectedSort = "trending";
    _selectedStatus = "all";

    const input = document.getElementById("manga-search-input");
    if (input) input.value = "";
    const clearBtn = document.getElementById("manga-search-clear-btn");
    if (clearBtn) clearBtn.style.display = "none";

    const pills = document.querySelectorAll(".manga-filter-pills .manga-filter-pill");
    pills.forEach(p => {
      if (p.getAttribute("data-format") === "all") p.classList.add("active");
      else p.classList.remove("active");
    });

    const genreSelect = document.getElementById("manga-filter-genre");
    if (genreSelect) genreSelect.value = "all";
    const sortSelect = document.getElementById("manga-filter-sort");
    if (sortSelect) sortSelect.value = "trending";
    const statusSelect = document.getElementById("manga-filter-status");
    if (statusSelect) statusSelect.value = "all";

    _updateShelvesVisibility();
    applyFilters();
  }

  // ── Manga Detail Modal ──────────────────────────────────────────────────────
  async function openDetail(id, titleFallback, coverFallback) {
    if (!id) return;
    init();
    _currentMangaId = String(id);
    const modal = document.getElementById("manga-detail-modal");
    if (!modal) return;

    modal.style.display = "flex";
    modal.style.visibility = "visible";
    modal.style.opacity = "1";
    document.body.classList.add("has-modal-open");

    // Look up cached registry item if fallback is not provided
    if (!titleFallback && _mangaRegistry.has(String(id))) {
      const reg = _mangaRegistry.get(String(id));
      titleFallback = reg?.title || reg?.englishTitle || reg?.name || "";
      if (!coverFallback) coverFallback = reg?.cover || reg?.poster || "";
    }

    const bodyEl = document.getElementById("manga-detail-body");
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="manga-detail-loading">
          <div class="spinner-ring"></div>
          <span>Loading manga details and chapters...</span>
        </div>
      `;
    }

    try {
      let endpoint = `/api/manga/details/${encodeURIComponent(id)}`;
      const qp = [];
      if (titleFallback && titleFallback.trim()) {
        qp.push(`title=${encodeURIComponent(titleFallback.trim())}`);
      }
      if (coverFallback && coverFallback.trim()) {
        qp.push(`cover=${encodeURIComponent(coverFallback.trim())}`);
      }
      if (qp.length) {
        endpoint += `?${qp.join("&")}`;
      }
      let data = await _apiFetch(endpoint);

      // If primary lookup returned 0 chapters, try auto-healing by querying chapters with title
      if ((!data.chapters || data.chapters.length === 0) && (titleFallback || data.title)) {
        try {
          const searchTitle = titleFallback || data.title;
          const chRes = await _apiFetch(`/api/manga/chapters/${encodeURIComponent(id)}?title=${encodeURIComponent(searchTitle)}`);
          if (chRes && Array.isArray(chRes.chapters) && chRes.chapters.length > 0) {
            data.chapters = chRes.chapters;
            data.totalChapters = chRes.chapters.length;
          }
        } catch (_) {}
      }

      // If requested title is an unillustrated text novel, automatically bridge to readable comic adaptation
      const isNovel = data.medium === "Novel" || data.type === "novel" || (data.title || "").toLowerCase().includes("(novel)");
      if (isNovel) {
        const comicRel = (data.relations || []).find(r => r.medium === "Comic" || r.typeFormat === "Manwha" || r.typeFormat === "Manga" || r.typeFormat === "Manhua");
        if (comicRel && comicRel.id && String(comicRel.id) !== String(id)) {
          showToast(`Opening illustrated ${comicRel.typeFormat || 'comic'} adaptation: ${comicRel.title}`, "info");
          return openDetail(comicRel.id, comicRel.title, comicRel.poster);
        } else {
          showToast("No reading availability for this novel", "info");
          closeDetail();
          return;
        }
      }

      _currentManga = data;

      // Extract raw chapters and ensure parsed numeric values & scanners
      const rawChapters = data.chapters || [];
      _currentChapterList = rawChapters.map(ch => {
        const num = _parseChapterNum(ch);
        const scanner = ch.scanlatorName || _resolveScannerName(ch.scanlatorId, ch.group);
        return {
          ...ch,
          number: num,
          scanlatorName: scanner,
        };
      });

      // Sort chapters numerically
      _sortChaptersList();

      // Extract unique scan teams
      _availableScanners = Array.from(new Set(_currentChapterList.map(c => c.scanlatorName).filter(Boolean)));

      _detailGroupFilter = "all";
      _detailSearchQuery = "";

      _renderDetailModalContent(data);
    } catch (err) {
      console.error("[Manga] Details failed for", id, err);
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div class="manga-empty-state error">
            <p>Could not load manga: ${err.message}</p>
            <button class="manga-retry-btn" onclick="Manga.openDetail('${id}')">Retry</button>
          </div>
        `;
      }
    }
  }

  function _sortChaptersList() {
    _currentChapterList.sort((a, b) => {
      const numA = (typeof a.number === "number" && !isNaN(a.number)) ? a.number : _parseChapterNum(a);
      const numB = (typeof b.number === "number" && !isNaN(b.number)) ? b.number : _parseChapterNum(b);
      if (numA !== numB) {
        return _chapterSortOrder === "desc" ? numB - numA : numA - numB;
      }
      return _chapterSortOrder === "desc"
        ? String(b.title || "").localeCompare(String(a.title || ""), undefined, { numeric: true })
        : String(a.title || "").localeCompare(String(a.title || ""), undefined, { numeric: true });
    });
  }

  function _renderDetailModalContent(manga) {
    const bodyEl = document.getElementById("manga-detail-body");
    if (!bodyEl) return;

    const progress = typeof MangaHistory !== "undefined" ? MangaHistory.getProgress(manga.id) : null;
    const hasProgress = Boolean(progress && progress.chapterId);

    const title = manga.title || manga.englishTitle || "Untitled";
    const rawCover = manga.cover || manga.poster || manga.poster_path || (manga.coverImage ? (manga.coverImage.extraLarge || manga.coverImage.large) : "");
    const cover = _getProxiedImageUrl(rawCover);
    const type = (manga.type || "Manga").toUpperCase();
    const status = manga.status || "Ongoing";
    const rating = manga.rating ? `★ ${manga.rating}` : "★ 9.0";
    const genres = manga.genres || [];
    const authors = manga.authors || [];
    const synopsis = manga.synopsis || manga.description || "No synopsis available.";
    const uniqueChapters = new Set(
      _currentChapterList
        .map(c => (typeof c.number === "number" && !isNaN(c.number)) ? c.number : _parseChapterNum(c))
        .filter(n => typeof n === "number" && !isNaN(n) && n > 0)
    );
    const maxChapterNum = uniqueChapters.size > 0 ? Math.floor(Math.max(...uniqueChapters)) : 0;
    const totalChapters = (manga.totalChapters && manga.totalChapters > 0 && (!maxChapterNum || manga.totalChapters <= maxChapterNum * 1.5))
      ? manga.totalChapters
      : (maxChapterNum || uniqueChapters.size || _currentChapterList.length);

    const isNovel = manga.medium === "Novel" || manga.type === "novel" || (manga.title || "").toLowerCase().includes("(novel)");
    const comicRel = (manga.relations || []).find(r => r.medium === "Comic" || r.typeFormat === "Manwha" || r.typeFormat === "Manga" || r.typeFormat === "Manhua");
    const novelRel = (manga.relations || []).find(r => r.medium === "Novel" || (r.title || "").toLowerCase().includes("novel"));
    const cleanTitle = (manga.title || "").replace(/\s*\(Novel\)/i, "");

    bodyEl.innerHTML = `
      <div class="manga-detail-header-wrap">
        <div class="manga-detail-cover-box">
          <img src="${cover}" alt="${_escapeHtml(title)}" class="manga-detail-cover-img" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='assets/placeholder.svg';" />
        </div>
        <div class="manga-detail-main-info">
          <div class="manga-detail-badges">
            <span class="manga-badge type-badge ${isNovel ? 'manga-badge-novel' : ''}">${isNovel ? '📖 LIGHT NOVEL' : type}</span>
            <span class="manga-badge rating-badge">${rating}</span>
            <span class="manga-badge status-badge">${status}</span>
          </div>
          <h2 class="manga-detail-title">${_escapeHtml(title)}</h2>
          ${manga.englishTitle && manga.englishTitle !== title ? `<div class="manga-detail-alt-title">${_escapeHtml(manga.englishTitle)}</div>` : ""}
          <div class="manga-detail-creators">
            ${authors.length ? `<span><strong>Author:</strong> ${authors.join(", ")}</span>` : ""}
            <span><strong>Total Chapters:</strong> ${totalChapters}</span>
            ${_availableScanners.length ? `<span><strong>Scans:</strong> ${_availableScanners.join(", ")}</span>` : ""}
          </div>
          ${genres.length ? `
            <div class="manga-detail-genres">
              ${genres.map(g => `<span class="manga-genre-tag">${_escapeHtml(g)}</span>`).join("")}
            </div>
          ` : ""}
          <div class="manga-detail-actions">
            ${hasProgress ? `
              <button class="manga-action-btn resume" onclick="Manga.resumeReading('${manga.id}')">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                <span>Resume ${progress.chapterTitle} (${progress.percentage}%)</span>
              </button>
            ` : ""}
            <button class="manga-action-btn start" onclick="Manga.startReading('${manga.id}')">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z"/></svg>
              <span>Start from Chapter 1</span>
            </button>
            ${isNovel ? `
              <a href="https://www.novelupdates.com/?s=${encodeURIComponent(cleanTitle)}" target="_blank" rel="noopener noreferrer" class="manga-action-btn novelupdates" style="text-decoration:none;">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
                <span>Read on NovelUpdates</span>
              </a>
            ` : ""}
          </div>
        </div>
      </div>

      <div class="manga-detail-synopsis-box">
        <h3 class="manga-synopsis-heading">Synopsis</h3>
        <p class="manga-synopsis-text">${_escapeHtml(synopsis)}</p>
      </div>

      ${isNovel && comicRel ? `
        <div class="manga-novel-adaptation-banner">
          <div class="manga-novel-adaptation-content">
            <div class="manga-novel-adaptation-tag">🎨 ILLUSTRATED COMIC ADAPTATION AVAILABLE</div>
            <div class="manga-novel-adaptation-title">${_escapeHtml(comicRel.title)} (${_escapeHtml(comicRel.typeFormat || 'Manhwa')})</div>
            <div class="manga-novel-adaptation-desc">Read the full illustrated comic with high-definition image panels.</div>
          </div>
          <button class="manga-novel-adaptation-btn" onclick="Manga.openDetail('${comicRel.id}')">
            <span>Read Illustrated ${_escapeHtml(comicRel.typeFormat || 'Comic')}</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"></polyline></svg>
          </button>
        </div>
      ` : ""}

      ${(manga.relations || []).filter(rel => rel.medium !== 'Novel' && rel.typeFormat !== 'novel' && !(rel.title || '').toLowerCase().includes('(novel)')).length > 0 ? `
        <div class="manga-relations-section">
          <h3 class="manga-relations-heading">Related Works & Adaptations</h3>
          <div class="manga-relations-grid">
            ${manga.relations
              .filter(rel => rel.medium !== 'Novel' && rel.typeFormat !== 'novel' && !(rel.title || '').toLowerCase().includes('(novel)'))
              .map(rel => `
              <div class="manga-relation-card" onclick="Manga.openDetail('${rel.id}')" tabindex="0" role="button">
                ${rel.poster ? `<img src="${_getProxiedImageUrl(rel.poster)}" class="manga-relation-poster" alt="${_escapeHtml(rel.title)}" loading="lazy" onerror="this.onerror=null; this.src='assets/placeholder.svg';" />` : '<div class="manga-relation-poster placeholder">📖</div>'}
                <div class="manga-relation-info">
                  <span class="manga-relation-type">${_escapeHtml(rel.type || 'Related')}</span>
                  <div class="manga-relation-title">${_escapeHtml(rel.title)}</div>
                  <span class="manga-relation-badge comic">${'🎨 ' + (_escapeHtml(rel.typeFormat || 'Comic'))}</span>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ""}

      <div class="manga-detail-chapters-section">
        <div class="manga-chapters-toolbar">
          <div class="manga-chapters-title-wrap">
            <h3 class="manga-chapters-heading">Chapters</h3>
            <span class="manga-chapters-count" id="manga-chapters-count-badge">${totalChapters} Chapters</span>
          </div>
          <div class="manga-chapters-controls">
            <div class="manga-chapter-search-box">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
              <input type="text" id="manga-chapter-search" class="manga-chapter-search-input" placeholder="Search chapter..." oninput="Manga.filterChapters(this.value)" />
            </div>
            <select id="manga-detail-group-select" class="manga-detail-group-select" onchange="Manga.onDetailGroupFilterChange(this.value)" title="Scanlation group filter">
              <option value="all">👥 All groups (${totalChapters})</option>
              ${_availableScanners.map(s => {
                const count = _currentChapterList.filter(c => c.scanlatorName === s).length;
                return `<option value="${s}" ${_detailGroupFilter === s ? "selected" : ""}>${_escapeHtml(s)} (${count})</option>`;
              }).join("")}
            </select>
            <button class="manga-sort-btn" id="manga-sort-toggle" onclick="Manga.toggleChapterSort()" title="Toggle Sort Order">
              <span>${_chapterSortOrder === 'desc' ? 'Latest First ↓' : 'Oldest First ↑'}</span>
            </button>
          </div>
        </div>

        <div class="manga-chapters-grid" id="manga-chapters-list">
          ${_renderChaptersItems(_getFilteredDetailChapters())}
        </div>
      </div>
    `;
  }

  /**
   * Unified canonical chapter list provider.
   * Guarantees 100% full-series continuity (Ch 1 to latest).
   * If groupFilter is specified and that scanlator translated the chapter, it is used.
   * If the chosen scanlator missed that chapter (e.g. only scanned partial slices),
   * it seamlessly fills it in from the alternate scanlator with `_isFallback: true`.
   */
  function _getCanonicalChaptersList(groupFilter = "all", searchQuery = "") {
    if (!_currentChapterList || !_currentChapterList.length) return [];

    let list = [];
    const prefScanner = _currentChapter?.scanlatorName || (_availableScanners.length ? _availableScanners[0] : "");

    // Group chapters by numeric chapter number
    const mapByNum = new Map();
    for (const ch of _currentChapterList) {
      const num = (typeof ch.number === "number" && !isNaN(ch.number)) ? ch.number : _parseChapterNum(ch);
      if (!mapByNum.has(num)) mapByNum.set(num, []);
      mapByNum.get(num).push({ ...ch, number: num });
    }

    if (groupFilter && groupFilter !== "all") {
      const targetGroup = groupFilter;
      for (const [num, chList] of mapByNum.entries()) {
        const directMatch = chList.find(c => c.scanlatorName === targetGroup);
        if (directMatch) {
          list.push({
            ...directMatch,
            _allScansCount: chList.length,
            _allScanners: chList.map(c => c.scanlatorName),
          });
        } else {
          const fallback = chList.find(c => c.scanlatorName === prefScanner) || chList[0];
          list.push({
            ...fallback,
            _isFallback: true,
            _targetGroup: targetGroup,
            _fallbackGroup: fallback.scanlatorName,
            _allScansCount: chList.length,
            _allScanners: chList.map(c => c.scanlatorName),
          });
        }
      }
    } else {
      // Canonical All Groups Mode: 1 clean card per chapter number
      for (const [num, chList] of mapByNum.entries()) {
        const prefMatch = chList.find(c => c.scanlatorName === prefScanner);
        const chosen = prefMatch || chList[0];
        list.push({
          ...chosen,
          _allScansCount: chList.length,
          _allScanners: chList.map(c => c.scanlatorName),
        });
      }
    }

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(c => {
        const t = (c.title || "").toLowerCase();
        const num = String(c.number || "");
        const scanner = (c.scanlatorName || "").toLowerCase();
        const fbScanner = (c._fallbackGroup || "").toLowerCase();
        return t.includes(q) || num.includes(q) || scanner.includes(q) || fbScanner.includes(q);
      });
    }

    return list;
  }

  function _getFilteredDetailChapters() {
    const list = _getCanonicalChaptersList(_detailGroupFilter, _detailSearchQuery);
    list.sort((a, b) => {
      const numA = (typeof a.number === "number" && !isNaN(a.number)) ? a.number : _parseChapterNum(a);
      const numB = (typeof b.number === "number" && !isNaN(b.number)) ? b.number : _parseChapterNum(b);
      return _chapterSortOrder === "desc" ? numB - numA : numA - numB;
    });
    return list;
  }

  function onDetailGroupFilterChange(groupName) {
    _detailGroupFilter = groupName || "all";
    const filtered = _getFilteredDetailChapters();
    const container = document.getElementById("manga-chapters-list");
    if (container) {
      container.innerHTML = _renderChaptersItems(filtered);
    }
    const countBadge = document.getElementById("manga-chapters-count-badge");
    if (countBadge) {
      const uniqueChapters = new Set(
        _currentChapterList
          .map(c => (typeof c.number === "number" && !isNaN(c.number)) ? c.number : _parseChapterNum(c))
          .filter(n => typeof n === "number" && !isNaN(n) && n > 0)
      );
      const maxChapterNum = uniqueChapters.size > 0 ? Math.floor(Math.max(...uniqueChapters)) : 0;
      const canonicalTotal = (_currentManga && _currentManga.totalChapters > 0 && (!maxChapterNum || _currentManga.totalChapters <= maxChapterNum * 1.5))
        ? _currentManga.totalChapters
        : (maxChapterNum || uniqueChapters.size || _currentChapterList.length);
      const directCount = _detailGroupFilter === "all" ? canonicalTotal : _currentChapterList.filter(c => c.scanlatorName === _detailGroupFilter).length;
      const label = _detailGroupFilter === "all" ? "Complete Series" : `${_detailGroupFilter} (${directCount} direct / ${canonicalTotal} total)`;
      countBadge.textContent = `${canonicalTotal} Chapters • ${label}`;
    }
  }

  function _renderChaptersItems(chapters) {
    if (!chapters || chapters.length === 0) {
      return `<div class="manga-empty-state"><p>No chapters found matching your filter.</p></div>`;
    }

    const progress = typeof MangaHistory !== "undefined" ? MangaHistory.getProgress(_currentManga?.id) : null;
    const activeChapterId = progress ? String(progress.chapterId) : null;

    return chapters.map(ch => {
      const isCurrent = activeChapterId === String(ch.id);
      const title = ch.title || `Chapter ${ch.number}`;
      const pages = ch.pageCount ? `${ch.pageCount} pages` : "";
      const isFallback = Boolean(ch._isFallback);
      const scanner = ch.scanlatorName || "Primary Scan";
      const scannerBadge = isFallback
        ? `<span class="manga-scanner-badge fallback" title="Selected scanlator did not release this chapter. Seamlessly filled in from ${ch._fallbackGroup}">${_escapeHtml(ch._fallbackGroup)} (Fill-in)</span>`
        : `<span class="manga-scanner-badge">${_escapeHtml(scanner)}</span>`;
      const altCountBadge = ch._allScansCount && ch._allScansCount > 1
        ? `<span class="manga-scanner-badge alt-count" title="${ch._allScansCount} scanlation groups available">+${ch._allScansCount - 1} scans</span>`
        : "";
      const timeAgo = ch.uploadedAt || ch.createdAt ? _formatTimeAgo(ch.uploadedAt || ch.createdAt) : "";
      const targetMangaId = (_currentManga && _currentManga.id) || _currentMangaId || '';

      return `
        <div class="manga-chapter-item ${isCurrent ? 'reading-active' : ''} ${isFallback ? 'is-fillin' : ''}" onclick="Manga.openReader('${targetMangaId}', '${ch.id}')" tabindex="0" role="button">
          <div class="manga-chapter-info">
            <div class="manga-chapter-name">
              ${isCurrent ? '<span class="manga-reading-dot" title="Currently Reading"></span>' : ''}
              <span>${_escapeHtml(title)}</span>
            </div>
            <div class="manga-chapter-meta">
              ${scannerBadge}
              ${altCountBadge}
              ${timeAgo ? `<span class="manga-time-badge">• ${timeAgo}</span>` : ""}
              ${pages ? `<span class="manga-pages-badge">• ${pages}</span>` : ""}
            </div>
          </div>
          <button class="manga-read-arrow-btn" aria-label="Read Chapter">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8.59 16.59L13.17 12 8.59 7.41 10 6l6 6-6 6-1.41-1.41z"/></svg>
          </button>
        </div>
      `;
    }).join("");
  }

  function toggleChapterSort() {
    _chapterSortOrder = _chapterSortOrder === "desc" ? "asc" : "desc";
    const sortBtn = document.getElementById("manga-sort-toggle");
    if (sortBtn) {
      sortBtn.querySelector("span").textContent = _chapterSortOrder === "desc" ? "Latest First ↓" : "Oldest First ↑";
    }

    _sortChaptersList();
    const container = document.getElementById("manga-chapters-list");
    if (container) {
      container.innerHTML = _renderChaptersItems(_getFilteredDetailChapters());
    }
  }

  function filterChapters(query) {
    _detailSearchQuery = (query || "").trim();
    const filtered = _getFilteredDetailChapters();
    const container = document.getElementById("manga-chapters-list");
    if (container) {
      container.innerHTML = _renderChaptersItems(filtered);
    }
    const countBadge = document.getElementById("manga-chapters-count-badge");
    if (countBadge) {
      countBadge.textContent = `${filtered.length} Chapters`;
    }
  }

  function closeDetail() {
    const modal = document.getElementById("manga-detail-modal");
    if (modal) {
      modal.style.display = "none";
      modal.style.visibility = "hidden";
    }
    document.body.classList.remove("has-modal-open");
    if (window.location.hash && window.location.hash.startsWith("#/manga/")) {
      history.replaceState(null, "", "#/manga");
    }
  }

  // ── Resume and Start Reading Handlers ────────────────────────────────────────
  async function resumeReading(mangaId) {
    let progress = typeof MangaHistory !== "undefined" ? MangaHistory.getProgress(mangaId) : null;
    if (!progress && _currentManga && _currentManga.title) {
      progress = MangaHistory.getProgress(null, _currentManga.title);
    }

    if (progress && progress.chapterId) {
      closeDetail();
      let targetChapterId = progress.chapterId;
      let targetPage = progress.pageIndex || 1;

      // Smart next-chapter advance if user finished this chapter (>=95% or last page)
      const isFinished = (progress.percentage && progress.percentage >= 95) || (progress.totalPages > 1 && progress.pageIndex >= progress.totalPages);
      if (isFinished) {
        try {
          if (!_currentChapterList || !_currentChapterList.length || String(_currentManga?.id) !== String(mangaId)) {
            const details = await _apiFetch(`/api/manga/details/${mangaId}`);
            _currentManga = details;
            const raw = details.chapters || [];
            _currentChapterList = raw.map(ch => ({
              ...ch,
              number: _parseChapterNum(ch),
              scanlatorName: ch.scanlatorName || _resolveScannerName(ch.scanlatorId, ch.group),
            }));
          }

          if (_currentChapterList && _currentChapterList.length) {
            const currCh = _currentChapterList.find(c => String(c.id) === String(progress.chapterId));
            const currNum = currCh ? currCh.number : (progress.chapterNumber ?? 0);
            const sorted = [..._currentChapterList].sort((a, b) => a.number - b.number);
            const nextCh = sorted.find(c => c.number > currNum);
            if (nextCh) {
              targetChapterId = nextCh.id;
              targetPage = 1;
              showToast(`Resuming next release: Chapter ${nextCh.number}`, "info");
            } else {
              targetPage = 1;
            }
          }
        } catch (e) {
          console.warn("[Manga] Next chapter lookup fallback:", e);
        }
      }

      await openReader(mangaId, targetChapterId, targetPage);
    } else {
      await startReading(mangaId);
    }
  }

  async function startReading(mangaId) {
    closeDetail();
    try {
      let details = _currentManga;
      if (!details || String(details.id) !== String(mangaId)) {
        details = await _apiFetch(`/api/manga/details/${mangaId}`);
        _currentManga = details;
        const raw = details.chapters || [];
        _currentChapterList = raw.map(ch => ({
          ...ch,
          number: _parseChapterNum(ch),
          scanlatorName: ch.scanlatorName || _resolveScannerName(ch.scanlatorId, ch.group),
        }));
      }

      if (!_currentChapterList || _currentChapterList.length === 0) {
        showToast("No chapters available for this manga.", "error");
        return;
      }

      // Start from lowest chapter number (Chapter 1)
      const sortedAsc = [..._currentChapterList].sort((a, b) => a.number - b.number);
      const firstChapter = sortedAsc[0];
      await openReader(mangaId, firstChapter.id, 1);
    } catch (err) {
      console.error("[Manga] Failed to start reading:", err);
      showToast(`Could not start reading: ${err.message}`, "error");
    }
  }

  // ── Cinematic Manga Reader ──────────────────────────────────────────────────
  async function openReader(mangaId, chapterId, initialPage = 1) {
    if (!mangaId) return;
    init();
    _currentMangaId = String(mangaId);
    const readerModal = document.getElementById("manga-reader-modal");
    if (!readerModal) return;

    readerModal.style.display = "flex";
    readerModal.style.visibility = "visible";
    document.body.classList.add("has-modal-open");
    document.body.classList.add("manga-reader-active");
    const topHdr = document.getElementById("top-header");
    if (topHdr) topHdr.style.display = "none";
    const mobNav = document.getElementById("mobile-bottom-nav");
    if (mobNav) mobNav.style.display = "none";
    closeDetail();

    const canvasEl = document.getElementById("manga-reader-canvas");
    if (canvasEl) {
      canvasEl.innerHTML = `
        <div class="manga-reader-loading">
          <div class="spinner-ring"></div>
          <span>Loading high-res panels...</span>
        </div>
      `;
    }

    try {
      if (!_currentManga || String(_currentManga.id) !== String(mangaId)) {
        try {
          _currentManga = await _apiFetch(`/api/manga/details/${mangaId}`);
        } catch (detailErr) {
          console.warn(`[Manga] Details fetch failed during openReader for '${mangaId}':`, detailErr.message);
          _currentManga = _currentManga || {
            id: mangaId,
            title: "Manga",
            chapters: []
          };
        }
        const isNovel = _currentManga && (_currentManga.medium === "Novel" || _currentManga.type === "novel" || (_currentManga.title || "").toLowerCase().includes("(novel)"));
        if (isNovel) {
          const comicRel = (_currentManga.relations || []).find(r => r.medium === "Comic" || r.typeFormat === "Manwha" || r.typeFormat === "Manga" || r.typeFormat === "Manhua");
          if (comicRel && comicRel.id && String(comicRel.id) !== String(mangaId)) {
            showToast(`Opening illustrated ${comicRel.typeFormat || 'comic'} adaptation: ${comicRel.title}`, "info");
            return openDetail(comicRel.id);
          } else {
            showToast("No reading availability for this novel", "info");
            closeReader();
            if (window.location.hash.startsWith("#/read/")) {
              window.location.hash = "#/manga";
            }
            return;
          }
        }
        const raw = _currentManga.chapters || [];
        _currentChapterList = raw.map(ch => ({
          ...ch,
          number: _parseChapterNum(ch),
          scanlatorName: ch.scanlatorName || _resolveScannerName(ch.scanlatorId, ch.group),
        }));
      }

      _currentChapter = _currentChapterList.find(c => String(c.id) === String(chapterId)) || {
        id: chapterId,
        number: 1,
        title: `Chapter`,
        scanlatorName: "Primary Scan",
      };

      // Extract unique scanners
      _availableScanners = Array.from(new Set(_currentChapterList.map(c => c.scanlatorName).filter(Boolean)));

      // Synchronize active scanlator group
      const savedGroup = _currentManga?.id ? localStorage.getItem("streamx_manga_group_" + _currentManga.id) : null;
      if (savedGroup && _availableScanners.includes(savedGroup)) {
        _activeGroup = savedGroup;
      } else if (_currentChapter.scanlatorName) {
        _activeGroup = _currentChapter.scanlatorName;
      } else {
        _activeGroup = "all";
      }

      // Sync URL hash without triggering route re-entry
      const readHash = `#/read/${mangaId}/${chapterId}`;
      if (window.location.hash !== readHash) {
        history.replaceState(null, "", readHash);
      }

      let data;
      try {
        data = await _apiFetch(`/api/manga/pages?chapterId=${encodeURIComponent(chapterId)}&mangaId=${encodeURIComponent(mangaId || "")}`);
      } catch (pagesErr) {
        try {
          data = await _apiFetch(`/api/manga/read/${encodeURIComponent(mangaId)}/${encodeURIComponent(chapterId)}`);
        } catch (_) {
          try {
            data = await _apiFetch(`/api/manga/pages/${encodeURIComponent(chapterId)}?mangaId=${encodeURIComponent(mangaId)}`);
          } catch (_) {}
        }
      }
      if ((!data || !data.pages || data.pages.length === 0) && chapterId.includes("~")) {
        try {
          const slashChId = chapterId.replace(/~/g, "/");
          data = await _apiFetch(`/api/manga/pages?chapterId=${encodeURIComponent(slashChId)}&mangaId=${encodeURIComponent(mangaId || "")}`);
        } catch (_) {}
      }
      if ((!data || !data.pages || data.pages.length === 0) && chapterId.includes("/")) {
        try {
          const tildeChId = chapterId.replace(/\//g, "~");
          data = await _apiFetch(`/api/manga/pages?chapterId=${encodeURIComponent(tildeChId)}&mangaId=${encodeURIComponent(mangaId || "")}`);
        } catch (_) {}
      }
      _currentPages = data?.pages || [];
      if (!_currentPages.length) {
        const isNovel = _currentManga && (_currentManga.medium === "Novel" || (_currentManga.title || "").toLowerCase().includes("novel"));
        const comicRel = _currentManga?.relations?.find(r => r.medium === "Comic" || r.typeFormat === "Manwha" || r.typeFormat === "Manga" || r.typeFormat === "Manhua");
        if (isNovel && comicRel && comicRel.id && String(comicRel.id) !== String(mangaId)) {
          showToast(`Opening illustrated adaptation: ${comicRel.title}`, "info");
          return openDetail(comicRel.id);
        } else if (isNovel) {
          showToast("No reading availability for this novel", "info");
          closeReader();
          if (window.location.hash.startsWith("#/read/")) {
            window.location.hash = "#/manga";
          }
          return;
        }
      }
      _totalPages = _currentPages.length;
      let requestedPage = parseInt(initialPage) || 1;
      // If requestedPage was not explicitly specified (>1), check if this chapter has an active uncompleted page in history
      if (requestedPage === 1 && typeof MangaHistory !== "undefined") {
        const savedProg = MangaHistory.getProgress(mangaId, _currentManga?.title);
        if (savedProg && String(savedProg.chapterId) === String(chapterId) && savedProg.pageIndex > 1 && (savedProg.percentage || 0) < 95) {
          requestedPage = savedProg.pageIndex;
        }
      }
      _currentPageIndex = Math.min(Math.max(1, requestedPage), _totalPages || 1);

      // Record in history
      if (typeof MangaHistory !== "undefined") {
        MangaHistory.recordProgress(_currentManga, _currentChapter, _currentPageIndex, _totalPages);
      }

      _setupReaderUI();
      _renderPages();
      applyImageFilters();
      _preloadNextPages();
      _setupAutoAutoHide();
    } catch (err) {
      console.error("[Manga] Failed to load chapter pages:", err);
      const isNovel = _currentManga && (_currentManga.medium === "Novel" || (_currentManga.title || "").toLowerCase().includes("novel"));
      const comicRel = _currentManga?.relations?.find(r => r.medium === "Comic" || r.typeFormat === "Manwha" || r.typeFormat === "Manga" || r.typeFormat === "Manhua");
      if (isNovel && comicRel && comicRel.id && String(comicRel.id) !== String(mangaId)) {
        showToast(`Opening illustrated adaptation: ${comicRel.title}`, "info");
        return openDetail(comicRel.id);
      } else if (isNovel) {
        showToast("No reading availability for this novel", "info");
        closeReader();
        if (window.location.hash.startsWith("#/read/")) {
          window.location.hash = "#/manga";
        }
        return;
      }
      if (canvasEl) {
        const friendlyMsg = err && err.message && err.message.includes("404")
          ? "No scanned pages available for this chapter from the provider. Try choosing another chapter or scanlation team from the list."
          : (err?.message || "An unexpected error occurred while loading pages.");
        canvasEl.innerHTML = `
          <div class="manga-empty-state">
            <h3 style="font-size:20px; font-weight:700; color:#fff; margin-bottom:10px;">Chapter Pages Unavailable</h3>
            <p style="color:rgba(255,255,255,0.7); font-size:14px; max-width:480px; margin-bottom:24px; line-height:1.6;">
              ${_escapeHtml(friendlyMsg)}
            </p>
            <div style="display:flex; gap:12px; justify-content:center; flex-wrap:wrap;">
              <button class="manga-retry-btn" onclick="Manga.openReader('${mangaId}', '${chapterId}')">Retry</button>
              <button class="manga-retry-btn" onclick="Manga.backToDetails()">Back to Details</button>
              <button class="manga-retry-btn secondary" onclick="Manga.toggleReaderChapterDrawer(true)" style="background:rgba(255,255,255,0.12); color:#fff;">Choose Chapter</button>
            </div>
          </div>
        `;
      }
    }
  }

  function _setupReaderUI() {
    // Title
    const titleEl = document.getElementById("manga-reader-title");
    if (titleEl) {
      titleEl.textContent = _currentManga ? (_currentManga.title || _currentManga.englishTitle) : "Manga Reader";
      titleEl.title = titleEl.textContent;
    }

    // Populate Reader Header Scanlator Group Dropdown
    const groupSelectEl = document.getElementById("manga-reader-group-select");
    if (groupSelectEl && _currentChapterList.length) {
      const uniqueCount = new Set(_currentChapterList.map(c => (typeof c.number === "number" && !isNaN(c.number)) ? c.number : _parseChapterNum(c))).size;
      let groupHtml = `<option value="all">👥 All Groups (${uniqueCount} chapters)</option>`;
      _availableScanners.forEach(s => {
        const count = _currentChapterList.filter(c => c.scanlatorName === s).length;
        groupHtml += `<option value="${_escapeHtml(s)}" ${_activeGroup === s ? 'selected' : ''}>${_escapeHtml(s)} (${count} direct / ${uniqueCount} total)</option>`;
      });
      groupSelectEl.innerHTML = groupHtml;
      groupSelectEl.value = _activeGroup;
    }

    // Update Lock Button State
    _updateLockGroupButtonUI();

    // Populate Filtered Chapter Dropdown (Guarantees All Chapters + Fallbacks)
    _renderReaderChapterDropdown();

    // Chapter quick jump input sync
    const jumpInput = document.getElementById("manga-reader-jump-input");
    if (jumpInput && _currentChapter) {
      jumpInput.value = _currentChapter.number || "";
    }

    // Reading Mode Select
    const modeSelect = document.getElementById("manga-reader-mode-select");
    if (modeSelect) {
      modeSelect.value = _readerMode;
    }

    _updateProgressFooter();
  }

  // ── Render Filtered Reader Chapter Dropdown (Guarantees All Chapters + Fallbacks) ──────────
  function _renderReaderChapterDropdown() {
    const selectEl = document.getElementById("manga-reader-chapter-select");
    if (!selectEl || !_currentChapterList.length) return;

    const chaptersToRender = _getCanonicalChaptersList(_activeGroup);

    // Sort ascending numerically (Ch 1 -> End)
    const sortedAsc = [...chaptersToRender].sort((a, b) => {
      const numA = (typeof a.number === "number" && !isNaN(a.number)) ? a.number : _parseChapterNum(a);
      const numB = (typeof b.number === "number" && !isNaN(b.number)) ? b.number : _parseChapterNum(b);
      if (numA !== numB) return numA - numB;
      return String(a.title || "").localeCompare(String(b.title || ""), undefined, { numeric: true });
    });

    selectEl.innerHTML = sortedAsc.map(ch => {
      const isFallback = Boolean(ch._isFallback);
      let scanInfo = "";
      if (isFallback) {
        scanInfo = ` (${ch._fallbackGroup} - Fill-in)`;
      } else if (_activeGroup === "all" && ch.scanlatorName) {
        scanInfo = ` (${ch.scanlatorName})`;
      }
      const baseLabel = ch.title || `Chapter ${ch.number}`;
      const label = `${baseLabel}${scanInfo}`;
      const isSelected = String(ch.id) === String(_currentChapter?.id) || ch.number === _currentChapter?.number;
      return `
        <option value="${ch.id}" ${isSelected ? 'selected' : ''}>
          ${_escapeHtml(label)}
        </option>
      `;
    }).join("");

    selectEl.onchange = (e) => {
      openReader(_currentManga.id, e.target.value, 1);
    };
  }

  function onReaderGroupChange(val) {
    _activeGroup = val || "all";
    if (_currentManga?.id) {
      localStorage.setItem("streamx_manga_group_" + _currentManga.id, _activeGroup);
    }
    _renderReaderChapterDropdown();

    // If current chapter is not from the newly selected group, switch to matching chapter in this group
    if (_activeGroup !== "all" && _currentChapter?.scanlatorName !== _activeGroup) {
      const targetNum = _currentChapter?.number;
      const groupChapters = _currentChapterList.filter(c => c.scanlatorName === _activeGroup);
      if (groupChapters.length > 0) {
        let match = groupChapters.find(c => c.number === targetNum);
        if (!match) {
          match = groupChapters.reduce((prev, curr) => {
            return Math.abs(curr.number - targetNum) < Math.abs(prev.number - targetNum) ? curr : prev;
          });
        }
        if (match && String(match.id) !== String(_currentChapter?.id)) {
          showToast(`Switched to ${_activeGroup} (Ch. ${match.number})`, "info");
          openReader(_currentManga.id, match.id, _currentPageIndex || 1);
        }
      }
    }
  }

  function toggleLockGroup() {
    _isGroupLocked = !_isGroupLocked;
    localStorage.setItem("streamx_manga_lock_group", String(_isGroupLocked));
    _updateLockGroupButtonUI();
    const cb = document.getElementById("manga-drawer-lock-checkbox");
    if (cb) cb.checked = _isGroupLocked;
    showToast(_isGroupLocked ? "Scanner navigation locked" : "Scanner navigation unlocked", "info");
  }

  function setGroupLock(locked) {
    _isGroupLocked = Boolean(locked);
    localStorage.setItem("streamx_manga_lock_group", String(_isGroupLocked));
    _updateLockGroupButtonUI();
    const cb = document.getElementById("manga-drawer-lock-checkbox");
    if (cb) cb.checked = _isGroupLocked;
  }

  function _updateLockGroupButtonUI() {
    const btn = document.getElementById("manga-reader-lock-btn");
    const txt = document.getElementById("manga-lock-btn-text");
    if (btn) {
      if (_isGroupLocked) {
        btn.classList.add("locked");
        if (txt) txt.textContent = "Locked";
      } else {
        btn.classList.remove("locked");
        if (txt) txt.textContent = "Lock Group";
      }
    }
  }

  // ── In-Reader Chapters Drawer (Matching comix.to modal) ──────────────────────
  function toggleReaderChapterDrawer(force) {
    const drawer = document.getElementById("manga-reader-drawer-modal");
    if (!drawer) return;
    const isVisible = drawer.style.display === "flex";
    const open = (force !== undefined) ? force : !isVisible;
    drawer.style.display = open ? "flex" : "none";
    if (open) {
      _initReaderDrawer();
    }
  }

  function _initReaderDrawer() {
    const groupSelect = document.getElementById("manga-drawer-group-select");
    if (groupSelect && _currentChapterList.length) {
      const uniqueCount = new Set(_currentChapterList.map(c => (typeof c.number === "number" && !isNaN(c.number)) ? c.number : _parseChapterNum(c))).size;
      let html = `<option value="all">👥 All Groups (${uniqueCount} chapters)</option>`;
      _availableScanners.forEach(s => {
        const count = _currentChapterList.filter(c => c.scanlatorName === s).length;
        html += `<option value="${_escapeHtml(s)}" ${_drawerGroupFilter === s ? 'selected' : ''}>${_escapeHtml(s)} (${count} direct / ${uniqueCount} total)</option>`;
      });
      groupSelect.innerHTML = html;
      groupSelect.value = _drawerGroupFilter || _activeGroup || "all";
    }

    const lockCheckbox = document.getElementById("manga-drawer-lock-checkbox");
    if (lockCheckbox) {
      lockCheckbox.checked = _isGroupLocked;
    }

    const sortBtn = document.getElementById("manga-drawer-sort-btn");
    if (sortBtn) {
      sortBtn.textContent = _drawerSortOrder === "desc" ? "↓ Chapter" : "↑ Chapter";
    }

    _renderDrawerChaptersList();
  }

  function onDrawerGroupChange(val) {
    _drawerGroupFilter = val || "all";
    if (_isGroupLocked && val !== "all") {
      _activeGroup = val;
      const rGroup = document.getElementById("manga-reader-group-select");
      if (rGroup) rGroup.value = _activeGroup;
      _renderReaderChapterDropdown();
    }
    _renderDrawerChaptersList();
  }

  function toggleDrawerSort() {
    _drawerSortOrder = _drawerSortOrder === "desc" ? "asc" : "desc";
    const sortBtn = document.getElementById("manga-drawer-sort-btn");
    if (sortBtn) {
      sortBtn.textContent = _drawerSortOrder === "desc" ? "↓ Chapter" : "↑ Chapter";
    }
    _renderDrawerChaptersList();
  }

  function filterDrawerChapters(query) {
    _drawerSearchQuery = (query || "").trim();
    _renderDrawerChaptersList();
  }

  function setDrawerPage(p) {
    _drawerPage = Math.max(1, parseInt(p) || 1);
    _renderDrawerChaptersList(false);
  }

  function _renderDrawerChaptersList(autoFindCurrentPage = true) {
    const listEl = document.getElementById("manga-drawer-list");
    const paginationEl = document.getElementById("manga-drawer-pagination");
    if (!listEl) return;

    const list = _getCanonicalChaptersList(_drawerGroupFilter, _drawerSearchQuery);

    const sorted = [...list].sort((a, b) => {
      const numA = (typeof a.number === "number" && !isNaN(a.number)) ? a.number : _parseChapterNum(a);
      const numB = (typeof b.number === "number" && !isNaN(b.number)) ? b.number : _parseChapterNum(b);
      return _drawerSortOrder === "desc" ? numB - numA : numA - numB;
    });

    if (!sorted.length) {
      listEl.innerHTML = `<div class="manga-empty-state"><p>No chapters matched your filter.</p></div>`;
      if (paginationEl) paginationEl.innerHTML = "";
      return;
    }

    const DRAWER_PAGE_SIZE = 50;
    const totalPages = Math.ceil(sorted.length / DRAWER_PAGE_SIZE) || 1;
    if (autoFindCurrentPage && _currentChapter) {
      const currIdx = sorted.findIndex(c => String(c.id) === String(_currentChapter.id) || c.number === _currentChapter.number);
      if (currIdx !== -1) {
        _drawerPage = Math.floor(currIdx / DRAWER_PAGE_SIZE) + 1;
      }
    }
    if (_drawerPage > totalPages) _drawerPage = totalPages;
    if (_drawerPage < 1) _drawerPage = 1;

    const startIdx = (_drawerPage - 1) * DRAWER_PAGE_SIZE;
    const pageItems = sorted.slice(startIdx, startIdx + DRAWER_PAGE_SIZE);

    listEl.innerHTML = pageItems.map(ch => {
      const isCurrent = String(ch.id) === String(_currentChapter?.id) || ch.number === _currentChapter?.number;
      const timeAgo = ch.uploadedAt || ch.createdAt ? _formatTimeAgo(ch.uploadedAt || ch.createdAt) : "";
      const isFallback = Boolean(ch._isFallback);
      const scanner = ch.scanlatorName || "Primary Scan";
      const title = ch.title || `Chapter ${ch.number}`;
      const scannerBadge = isFallback
        ? `<span class="manga-scanner-badge fallback" title="Selected scanlator did not release this chapter. Seamlessly filled in from ${ch._fallbackGroup}">${_escapeHtml(ch._fallbackGroup)} (Fill-in)</span>`
        : `<span class="manga-scanner-badge">${_escapeHtml(scanner)}</span>`;

      return `
        <div class="manga-drawer-item ${isCurrent ? 'active' : ''} ${isFallback ? 'is-fillin' : ''}" onclick="Manga.openFromDrawer('${ch.id}', '${_escapeHtml(ch.scanlatorName || scanner)}')" tabindex="0" role="button">
          <div class="manga-drawer-item-title">
            <span>${_escapeHtml(title)}</span>
          </div>
          <div class="manga-drawer-item-meta">
            ${scannerBadge}
            ${timeAgo ? `<span class="manga-time-badge">${timeAgo}</span>` : ''}
          </div>
        </div>
      `;
    }).join("");

    // Render Pagination Bar (comix.to style: 1 2 3 ... > >>)
    if (paginationEl) {
      if (totalPages <= 1) {
        paginationEl.innerHTML = `<span style="font-size:11.5px; color:rgba(255,255,255,0.45);">${sorted.length} chapters</span>`;
      } else {
        let pagHtml = "";
        pagHtml += `<button class="manga-drawer-page-btn" onclick="Manga.setDrawerPage(1)" ${_drawerPage === 1 ? 'disabled' : ''} title="First Page">«</button>`;
        pagHtml += `<button class="manga-drawer-page-btn" onclick="Manga.setDrawerPage(${_drawerPage - 1})" ${_drawerPage === 1 ? 'disabled' : ''} title="Previous Page">‹</button>`;

        let startP = Math.max(1, _drawerPage - 2);
        let endP = Math.min(totalPages, startP + 4);
        if (endP - startP < 4) startP = Math.max(1, endP - 4);

        for (let p = startP; p <= endP; p++) {
          pagHtml += `<button class="manga-drawer-page-btn ${p === _drawerPage ? 'active' : ''}" onclick="Manga.setDrawerPage(${p})">${p}</button>`;
        }

        pagHtml += `<button class="manga-drawer-page-btn" onclick="Manga.setDrawerPage(${_drawerPage + 1})" ${_drawerPage === totalPages ? 'disabled' : ''} title="Next Page">›</button>`;
        pagHtml += `<button class="manga-drawer-page-btn" onclick="Manga.setDrawerPage(${totalPages})" ${_drawerPage === totalPages ? 'disabled' : ''} title="Last Page">»</button>`;
        paginationEl.innerHTML = pagHtml;
      }
    }

    setTimeout(() => {
      const activeEl = listEl.querySelector(".manga-drawer-item.active");
      if (activeEl) {
        activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }, 100);
  }

  function openFromDrawer(chapterId, scannerName) {
    if (scannerName && scannerName !== "undefined") {
      _activeGroup = scannerName;
      if (_currentManga?.id) {
        localStorage.setItem("streamx_manga_group_" + _currentManga.id, _activeGroup);
      }
    }
    toggleReaderChapterDrawer(false);
    openReader(_currentManga.id, chapterId, 1);
  }

  // ── Quick Jump to Chapter Number ────────────────────────────────────────────
  function jumpToChapterNumber(val) {
    if (!val) return;
    const targetNum = parseFloat(val);
    if (isNaN(targetNum)) {
      showToast("Please enter a valid chapter number.", "error");
      return;
    }

    let match = _currentChapterList.find(c => c.number === targetNum);
    if (!match && _currentChapterList.length > 0) {
      match = _currentChapterList.reduce((prev, curr) => {
        return Math.abs(curr.number - targetNum) < Math.abs(prev.number - targetNum) ? curr : prev;
      });
    }

    if (match) {
      openReader(_currentManga.id, match.id, 1);
    } else {
      showToast(`Chapter ${targetNum} not found.`, "error");
    }
  }

  function _updateProgressFooter() {
    const progressEl = document.getElementById("manga-reader-progress-text");
    if (progressEl) {
      const pct = Math.round((_currentPageIndex / Math.max(1, _totalPages)) * 100);
      progressEl.textContent = `Page ${_currentPageIndex} / ${_totalPages} (${pct}%)`;
    }

    const { prevChapter, nextChapter } = _getAdjacentChapters();
    const prevBtn = document.getElementById("manga-reader-prev-chapter-btn");
    const nextBtn = document.getElementById("manga-reader-next-chapter-btn");

    if (prevBtn) {
      prevBtn.disabled = !prevChapter;
      prevBtn.title = prevChapter ? `Previous: ${prevChapter.title || `Chapter ${prevChapter.number}`}` : "No previous chapter";
    }
    if (nextBtn) {
      nextBtn.disabled = !nextChapter;
      nextBtn.title = nextChapter ? `Next: ${nextChapter.title || `Chapter ${nextChapter.number}`}` : "No next chapter";
    }
  }

  function _getAdjacentChapters() {
    if (!_currentChapterList || _currentChapterList.length === 0 || !_currentChapter) {
      return { prevChapter: null, nextChapter: null };
    }

    const currentNum = (typeof _currentChapter.number === "number" && !isNaN(_currentChapter.number))
      ? _currentChapter.number
      : _parseChapterNum(_currentChapter);

    const activeFilter = (_activeGroup && _activeGroup !== "all") ? _activeGroup : "all";
    const canonList = _getCanonicalChaptersList(activeFilter).sort((a, b) => {
      const numA = (typeof a.number === "number" && !isNaN(a.number)) ? a.number : _parseChapterNum(a);
      const numB = (typeof b.number === "number" && !isNaN(b.number)) ? b.number : _parseChapterNum(b);
      return numA - numB;
    });

    const idx = canonList.findIndex(c => String(c.id) === String(_currentChapter.id) || c.number === currentNum);

    let prevChapter = null;
    let nextChapter = null;

    if (idx !== -1) {
      if (idx > 0) prevChapter = canonList[idx - 1];
      if (idx < canonList.length - 1) nextChapter = canonList[idx + 1];
    } else {
      const prevCandidates = canonList.filter(c => c.number < currentNum);
      if (prevCandidates.length > 0) prevChapter = prevCandidates[prevCandidates.length - 1];
      const nextCandidates = canonList.filter(c => c.number > currentNum);
      if (nextCandidates.length > 0) nextChapter = nextCandidates[0];
    }

    return { prevChapter, nextChapter };
  }

  // ── Render Pages Canvas ─────────────────────────────────────────────────────
  function _renderPages() {
    const canvasEl = document.getElementById("manga-reader-canvas");
    if (!canvasEl) return;

    if (!_currentPages || _currentPages.length === 0) {
      const isNovel = _currentManga && (_currentManga.medium === "Novel" || (_currentManga.title || "").toLowerCase().includes("novel"));
      const comicRel = _currentManga?.relations?.find(r => r.medium === "Comic" || r.typeFormat === "Manwha" || r.typeFormat === "Manga" || r.typeFormat === "Manhua");

      if (isNovel && comicRel && comicRel.id && String(comicRel.id) !== String(_currentMangaId)) {
        showToast(`Opening illustrated adaptation: ${comicRel.title}`, "info");
        closeReader();
        openDetail(comicRel.id);
        return;
      }

      canvasEl.innerHTML = `
        <div class="manga-empty-state">
          <div style="font-size:48px; margin-bottom:14px;">📖</div>
          <h3 style="font-size:20px; font-weight:700; margin-bottom:10px; color:#fff;">No Scanned Pages Found</h3>
          <p style="max-width:480px; color:rgba(255,255,255,0.7); line-height:1.6; font-size:14px; margin-bottom:24px;">
            No scanned image panels are available for this specific chapter. Try choosing another chapter or scanlation team from the drawer.
          </p>
          <div style="display:flex; gap:12px; justify-content:center; flex-wrap:wrap;">
            <button class="manga-retry-btn" onclick="Manga.openReader('${_currentMangaId}', '${_currentChapter?.id}')">Retry</button>
            <button class="manga-retry-btn" onclick="Manga.backToDetails()">Back to Details</button>
            <button class="manga-retry-btn secondary" onclick="Manga.toggleReaderChapterDrawer(true)" style="background:rgba(255,255,255,0.12); color:#fff;">View Chapters List</button>
          </div>
        </div>
      `;
      return;
    }

    if (_readerMode === "webtoon") {
      canvasEl.className = "manga-reader-canvas mode-webtoon";
      canvasEl.innerHTML = `
        <div class="manga-webtoon-strip" id="manga-webtoon-strip">
          ${_currentPages.map((page, idx) => {
            const pageNum = idx + 1;
            const isNearResume = Math.abs(pageNum - _currentPageIndex) <= 2;
            const isEager = idx < 3 || isNearResume;
            return `
            <div class="manga-page-wrapper" data-page-index="${pageNum}" id="manga-page-${pageNum}">
              <div class="manga-page-placeholder">
                <div class="spinner-ring small"></div>
              </div>
              <img src="${_getProxiedImageUrl(page.url)}"
                   data-fallback-url="${page.url}"
                   alt="Page ${pageNum}"
                   class="manga-page-img"
                   loading="${isEager ? 'eager' : 'lazy'}"
                   referrerpolicy="no-referrer"
                   onload="this.previousElementSibling.style.display='none'"
                   onerror="Manga.handleImageError(this)" />
            </div>
          `;
          }).join("")}

          <div class="manga-chapter-end-card">
            <div class="manga-end-card-icon">✓</div>
            <h3>Completed ${_escapeHtml(_currentChapter?.title || "Chapter")}</h3>
            <p>Ready for the next release?</p>
            <div class="manga-end-actions">
              <button class="manga-end-btn next" onclick="Manga.nextChapter()">Read Next Chapter</button>
              <button class="manga-end-btn back" onclick="Manga.closeReader()">Back to Manga</button>
            </div>
          </div>
        </div>
      `;

      // Set scroll restoration lock BEFORE setting up intersection observer
      _isRestoringScroll = _currentPageIndex > 1;

      _setupScrollObserver(canvasEl);

      if (_currentPageIndex > 1) {
        const resumeTargetPage = _currentPageIndex;
        const doScrollToTarget = () => {
          const targetEl = document.getElementById(`manga-page-${resumeTargetPage}`);
          if (targetEl) {
            canvasEl.scrollTop = targetEl.offsetTop - 12;
            targetEl.scrollIntoView({ behavior: "auto", block: "start" });
          }
        };

        // Scroll immediately
        doScrollToTarget();

        // Scroll again after microtask & when images settle
        requestAnimationFrame(() => doScrollToTarget());

        setTimeout(() => {
          doScrollToTarget();
          _isRestoringScroll = false;
        }, 350);

        // Unlock restoration lock early if user initiates touch or wheel scroll
        const unlockOnUserScroll = () => {
          _isRestoringScroll = false;
          canvasEl.removeEventListener("wheel", unlockOnUserScroll);
          canvasEl.removeEventListener("touchmove", unlockOnUserScroll);
        };
        canvasEl.addEventListener("wheel", unlockOnUserScroll, { passive: true, once: true });
        canvasEl.addEventListener("touchmove", unlockOnUserScroll, { passive: true, once: true });
      } else {
        _isRestoringScroll = false;
        canvasEl.scrollTop = 0;
      }
    } else if (_readerMode === "double") {
      canvasEl.className = "manga-reader-canvas mode-double";
      _renderDoublePage();
    } else {
      canvasEl.className = "manga-reader-canvas mode-single";
      _renderSinglePage();
    }

    applyImageFilters();
  }

  function _setupScrollObserver(canvasEl) {
    if (_pageIntersectionObserver) {
      _pageIntersectionObserver.disconnect();
    }

    if (!canvasEl) {
      canvasEl = document.getElementById("manga-reader-canvas");
    }

    _pageIntersectionObserver = new IntersectionObserver((entries) => {
      // Do not overwrite progress during initial scroll restoration
      if (_isRestoringScroll) return;

      for (const entry of entries) {
        if (entry.isIntersecting) {
          const pageNum = parseInt(entry.target.getAttribute("data-page-index"), 10);
          if (pageNum && pageNum !== _currentPageIndex) {
            _currentPageIndex = pageNum;
            _updateProgressFooter();
            _preloadNextPages();
            if (typeof MangaHistory !== "undefined" && _currentManga && _currentChapter) {
              MangaHistory.recordProgress(_currentManga, _currentChapter, _currentPageIndex, _totalPages);
            }
          }
        }
      }
    }, { root: canvasEl || null, threshold: 0.15 });

    const pageWrappers = canvasEl ? canvasEl.querySelectorAll(".manga-page-wrapper") : [];
    pageWrappers.forEach(p => _pageIntersectionObserver.observe(p));
  }

  function _renderSinglePage() {
    const canvasEl = document.getElementById("manga-reader-canvas");
    if (!canvasEl) return;

    const page = _currentPages[_currentPageIndex - 1];
    if (!page) return;

    canvasEl.innerHTML = `
      <div class="manga-single-page-container">
        <button class="manga-page-nav-hotspot left" onclick="Manga.prevSinglePage()" aria-label="Previous Page">
          <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
        </button>
        <div class="manga-single-page-img-box">
          <div class="manga-page-placeholder">
            <div class="spinner-ring small"></div>
          </div>
          <img src="${_getProxiedImageUrl(page.url)}"
               data-fallback-url="${page.url}"
               alt="Page ${_currentPageIndex}"
               class="manga-single-page-img"
               referrerpolicy="no-referrer"
               onload="this.previousElementSibling.style.display='none'"
               onerror="Manga.handleImageError(this)" />
        </div>
        <button class="manga-page-nav-hotspot right" onclick="Manga.nextSinglePage()" aria-label="Next Page">
          <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
        </button>
      </div>
    `;

    _updateProgressFooter();
    applyImageFilters();
    _preloadNextPages();

    if (typeof MangaHistory !== "undefined" && _currentManga && _currentChapter) {
      MangaHistory.recordProgress(_currentManga, _currentChapter, _currentPageIndex, _totalPages);
    }
  }

  function _renderDoublePage() {
    const canvasEl = document.getElementById("manga-reader-canvas");
    if (!canvasEl) return;

    const page1 = _currentPages[_currentPageIndex - 1];
    const page2 = _currentPageIndex < _totalPages ? _currentPages[_currentPageIndex] : null;

    canvasEl.innerHTML = `
      <div class="manga-double-page-container">
        <button class="manga-page-nav-hotspot left" onclick="Manga.prevDoublePage()" aria-label="Previous Pages">
          <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
        </button>
        <div class="manga-double-spread-wrap">
          <div class="manga-spread-side">
            <div class="manga-page-placeholder"><div class="spinner-ring small"></div></div>
            <img src="${_getProxiedImageUrl(page1?.url)}"
                 data-fallback-url="${page1?.url}"
                 alt="Page ${_currentPageIndex}"
                 class="manga-single-page-img"
                 referrerpolicy="no-referrer"
                 onload="this.previousElementSibling.style.display='none'"
                 onerror="Manga.handleImageError(this)" />
          </div>
          ${page2 ? `
            <div class="manga-spread-side">
              <div class="manga-page-placeholder"><div class="spinner-ring small"></div></div>
              <img src="${_getProxiedImageUrl(page2.url)}"
                   data-fallback-url="${page2.url}"
                   alt="Page ${_currentPageIndex + 1}"
                   class="manga-single-page-img"
                   referrerpolicy="no-referrer"
                   onload="this.previousElementSibling.style.display='none'"
                   onerror="Manga.handleImageError(this)" />
            </div>
          ` : ""}
        </div>
        <button class="manga-page-nav-hotspot right" onclick="Manga.nextDoublePage()" aria-label="Next Pages">
          <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
        </button>
      </div>
    `;

    _updateProgressFooter();
    applyImageFilters();
    _preloadNextPages();

    if (typeof MangaHistory !== "undefined" && _currentManga && _currentChapter) {
      MangaHistory.recordProgress(_currentManga, _currentChapter, _currentPageIndex, _totalPages);
    }
  }

  // ── Auto-Hide Header / Footer on Scroll & Idle ───────────────────────────────
  function _setupAutoAutoHide() {
    const canvas = document.getElementById("manga-reader-canvas");
    const header = document.getElementById("manga-reader-header");
    const footer = document.getElementById("manga-reader-footer");
    if (!canvas || !header) return;

    // Toggle on canvas background click/tap
    canvas.onclick = (e) => {
      // If clicking inside an action button or image hotspot, ignore
      if (e.target.closest("button, select, input, .manga-chapter-end-card")) return;
      _toggleReaderUI();
    };

    // Scroll listener on webtoon canvas
    canvas.onscroll = () => {
      const currentY = canvas.scrollTop;
      const diff = currentY - _lastScrollY;

      if (diff > 25 && currentY > 80) {
        // Scrolling down -> hide UI
        _hideReaderUI();
      } else if (diff < -15 || currentY <= 30) {
        // Scrolling up or at top -> show UI
        _showReaderUI();
      }
      _lastScrollY = currentY;
    };

    // Reveal UI on mouse movement near viewport top (< 60px)
    document.onmousemove = (e) => {
      const modal = document.getElementById("manga-reader-modal");
      if (!modal || modal.style.display === "none") return;
      if (e.clientY <= 60 && _isUiHidden) {
        _showReaderUI();
      }
    };
  }

  function _hideReaderUI() {
    const header = document.getElementById("manga-reader-header");
    const footer = document.getElementById("manga-reader-footer");
    if (header) header.classList.add("manga-ui-hidden");
    if (footer) footer.classList.add("manga-ui-hidden");
    _isUiHidden = true;
  }

  function _showReaderUI() {
    const header = document.getElementById("manga-reader-header");
    const footer = document.getElementById("manga-reader-footer");
    if (header) header.classList.remove("manga-ui-hidden");
    if (footer) footer.classList.remove("manga-ui-hidden");
    _isUiHidden = false;
  }

  function _toggleReaderUI() {
    if (_isUiHidden) {
      _showReaderUI();
    } else {
      _hideReaderUI();
    }
  }

  function _preloadNextPages() {
    if (!_currentPages || _currentPages.length === 0) return;
    const start = _currentPageIndex;
    const end = Math.min(_totalPages, _currentPageIndex + 3);
    for (let i = start; i < end; i++) {
      const p = _currentPages[i];
      if (p?.url) {
        const img = new Image();
        img.src = _getProxiedImageUrl(p.url);
      }
    }
  }

  function handleImageError(img) {
    img.classList.add("error");
    const placeholder = img.previousElementSibling;
    if (placeholder) {
      placeholder.style.display = "flex";
      placeholder.innerHTML = `
        <div class="manga-img-error-box">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
          <span>Panel failed to load</span>
          <button class="manga-img-retry-pill" onclick="event.stopPropagation(); Manga.retryImage(this)">Retry Panel</button>
        </div>
      `;
    }
  }

  function retryImage(btn) {
    const box = btn.closest(".manga-page-wrapper, .manga-single-page-img-box, .manga-spread-side");
    if (!box) return;
    const img = box.querySelector("img");
    if (!img) return;
    const placeholder = box.querySelector(".manga-page-placeholder");
    if (placeholder) {
      placeholder.style.display = "flex";
      placeholder.innerHTML = '<div class="spinner-ring small"></div>';
    }
    const fallback = img.getAttribute("data-fallback-url");
    const current = img.src;
    if (current.includes("/api/manga/image")) {
      img.src = `${fallback}?t=${Date.now()}`;
    } else {
      img.src = `${_getProxiedImageUrl(fallback)}&t=${Date.now()}`;
    }
  }

  function nextSinglePage() {
    if (_currentPageIndex < _totalPages) {
      _currentPageIndex++;
      _renderSinglePage();
    } else {
      nextChapter();
    }
  }

  function prevSinglePage() {
    if (_currentPageIndex > 1) {
      _currentPageIndex--;
      _renderSinglePage();
    } else {
      prevChapter();
    }
  }

  function nextDoublePage() {
    if (_currentPageIndex + 2 <= _totalPages) {
      _currentPageIndex += 2;
      _renderDoublePage();
    } else if (_currentPageIndex < _totalPages) {
      _currentPageIndex = _totalPages;
      _renderDoublePage();
    } else {
      nextChapter();
    }
  }

  function prevDoublePage() {
    if (_currentPageIndex > 2) {
      _currentPageIndex -= 2;
      _renderDoublePage();
    } else if (_currentPageIndex > 1) {
      _currentPageIndex = 1;
      _renderDoublePage();
    } else {
      prevChapter();
    }
  }

  function setReaderMode(mode) {
    _readerMode = mode || "webtoon";
    const modeSelect = document.getElementById("manga-reader-mode-select");
    if (modeSelect) modeSelect.value = _readerMode;
    const icons = { webtoon: "📜", single: "📖", double: "📑" };
    const iconEl = document.getElementById("manga-dock-mode-icon");
    if (iconEl) iconEl.textContent = icons[_readerMode] || "📜";
    _renderPages();
  }

  function cycleReaderMode() {
    const modes = ["webtoon", "single", "double"];
    const labels = { webtoon: "Webtoon Strip", single: "Single Page", double: "Double Spread" };
    const curIdx = modes.indexOf(_readerMode || "webtoon");
    const nextMode = modes[(curIdx + 1) % modes.length];
    setReaderMode(nextMode);
    showToast(`Reading Mode: ${labels[nextMode]}`);
  }

  // ── Brightness & Contrast Controls ──────────────────────────────────────────
  function applyImageFilters() {
    const canvas = document.getElementById("manga-reader-canvas");
    if (canvas) {
      canvas.style.setProperty("--manga-brightness", `${_brightness}%`);
      canvas.style.setProperty("--manga-contrast", `${_contrast}%`);
    }
    const bText = document.getElementById("manga-brightness-text");
    if (bText) bText.textContent = `${_brightness}%`;
    const bDisp = document.getElementById("manga-bright-disp");
    if (bDisp) bDisp.textContent = `${_brightness}%`;
    const cDisp = document.getElementById("manga-contrast-disp");
    if (cDisp) cDisp.textContent = `${_contrast}%`;

    const bSlider = document.getElementById("manga-brightness-slider");
    if (bSlider) bSlider.value = _brightness;
    const cSlider = document.getElementById("manga-contrast-slider");
    if (cSlider) cSlider.value = _contrast;
  }

  function toggleBrightnessPopup(force) {
    const popup = document.getElementById("manga-brightness-popup");
    if (!popup) return;
    const isVisible = popup.style.display === "block";
    popup.style.display = (force !== undefined ? force : !isVisible) ? "block" : "none";
  }

  function setBrightness(val) {
    _brightness = Math.min(200, Math.max(50, parseInt(val, 10) || 100));
    localStorage.setItem("streamx_manga_brightness", String(_brightness));
    applyImageFilters();
  }

  function setContrast(val) {
    _contrast = Math.min(180, Math.max(60, parseInt(val, 10) || 100));
    localStorage.setItem("streamx_manga_contrast", String(_contrast));
    applyImageFilters();
  }

  function setPreset(b, c) {
    setBrightness(b);
    setContrast(c);
  }

  // ── Fullscreen Controls ─────────────────────────────────────────────────────
  function toggleFullscreen() {
    const doc = document;
    const isFull = Boolean(
      doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement
    );
    const target = doc.getElementById("manga-reader-modal") || doc.documentElement;

    if (!isFull) {
      if (target.requestFullscreen) {
        target.requestFullscreen().catch(() => doc.documentElement.requestFullscreen?.().catch(() => {}));
      } else if (target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      }
      const fullText = document.getElementById("manga-fullscreen-text");
      if (fullText) fullText.textContent = "Exit Fullscreen";
    } else {
      _exitFullscreenIfActive();
      const fullText = document.getElementById("manga-fullscreen-text");
      if (fullText) fullText.textContent = "Fullscreen";
    }
  }

  function _exitFullscreenIfActive() {
    const doc = document;
    if (doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement) {
      try {
        if (doc.exitFullscreen) {
          doc.exitFullscreen().catch(() => {});
        } else if (doc.webkitExitFullscreen) {
          doc.webkitExitFullscreen();
        } else if (doc.mozCancelFullScreen) {
          doc.mozCancelFullScreen();
        } else if (doc.msExitFullscreen) {
          doc.msExitFullscreen();
        }
      } catch (e) {}
    }
    const fullText = document.getElementById("manga-fullscreen-text");
    if (fullText) fullText.textContent = "Fullscreen";
  }

  // ── Next / Previous Chapter ────────────────────────────────────────────────
  function nextChapter() {
    const { nextChapter } = _getAdjacentChapters();
    if (!nextChapter) {
      showToast("You have reached the latest chapter!", "info");
      return;
    }
    if (nextChapter._isFallback) {
      _activeGroup = nextChapter.scanlatorName;
      if (_currentManga?.id) {
        localStorage.setItem("streamx_manga_group_" + _currentManga.id, _activeGroup);
      }
      showToast(`Chapter ${nextChapter.number} not found in ${nextChapter._prevGroup}. Switched to ${nextChapter.scanlatorName}.`, "info");
      _setupReaderUI();
    }
    openReader(_currentManga.id, nextChapter.id, 1);
  }

  function prevChapter() {
    const { prevChapter } = _getAdjacentChapters();
    if (!prevChapter) {
      showToast("This is the first chapter!", "info");
      return;
    }
    if (prevChapter._isFallback) {
      _activeGroup = prevChapter.scanlatorName;
      if (_currentManga?.id) {
        localStorage.setItem("streamx_manga_group_" + _currentManga.id, _activeGroup);
      }
      showToast(`Chapter ${prevChapter.number} not found in ${prevChapter._prevGroup}. Switched to ${prevChapter.scanlatorName}.`, "info");
      _setupReaderUI();
    }
    openReader(_currentManga.id, prevChapter.id, 1);
  }

  // ── Close Reader (Always cleanly exits fullscreen) ──────────────────────────
  function closeReader(restoreHash = true) {
    _exitFullscreenIfActive();

    if (_pageIntersectionObserver) {
      _pageIntersectionObserver.disconnect();
      _pageIntersectionObserver = null;
    }

    toggleBrightnessPopup(false);
    toggleReaderChapterDrawer(false);
    _showReaderUI();

    const readerModal = document.getElementById("manga-reader-modal");
    if (readerModal) {
      readerModal.style.display = "none";
      readerModal.style.visibility = "hidden";
    }
    const canvasEl = document.getElementById("manga-reader-canvas");
    if (canvasEl) {
      canvasEl.innerHTML = "";
    }
    document.body.classList.remove("has-modal-open");
    document.body.classList.remove("manga-reader-active");
    const topHdr = document.getElementById("top-header");
    if (topHdr) topHdr.style.display = "";
    const mobNav = document.getElementById("mobile-bottom-nav");
    if (mobNav) mobNav.style.display = "";

    // Clean up document mouse listener
    document.onmousemove = null;

    if (restoreHash && window.location.hash && window.location.hash.startsWith("#/read/")) {
      window.location.hash = "#/manga";
    }

    renderContinueShelf();
  }

  // ── Back to Manga Details (Requested by User) ──────────────────────────────
  function backToDetails() {
    let mangaId = _currentMangaId;
    if (!mangaId && _currentManga && _currentManga.id) {
      mangaId = String(_currentManga.id);
    }
    if (!mangaId && window.location.hash) {
      const readMatch = window.location.hash.match(/#\/read\/([a-zA-Z0-9_-]+)/);
      if (readMatch) mangaId = readMatch[1];
    }
    if (!mangaId && window.location.hash) {
      const detailMatch = window.location.hash.match(/#\/manga\/([a-zA-Z0-9_-]+)/);
      if (detailMatch) mangaId = detailMatch[1];
    }
    closeReader(false);
    if (mangaId) {
      _currentMangaId = mangaId;
      window.location.hash = `#/manga/${mangaId}`;
      openDetail(mangaId);
    } else {
      window.location.hash = "#/manga";
    }
  }

  function _escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  return {
    init,
    loadPage,
    fetchAndRenderShelves,
    nextHero,
    prevHero,
    goHero,
    scrollShelf,
    viewAllShelf,
    exitShelfView,
    loadNextShelfPage,
    renderContinueShelf,
    onSearchInput,
    clearSearch,
    setFormatFilter,
    applyFilters,
    resetFilters,
    openDetail,
    closeDetail,
    openDetailFromHover,
    readFromHover,
    toggleChapterSort,
    filterChapters,
    onDetailGroupFilterChange,
    onReaderGroupChange,
    toggleLockGroup,
    setGroupLock,
    toggleReaderChapterDrawer,
    onDrawerGroupChange,
    toggleDrawerSort,
    filterDrawerChapters,
    setDrawerPage,
    openFromDrawer,
    jumpToChapterNumber,
    resumeReading,
    startReading,
    openReader,
    setReaderMode,
    toggleFullscreen,
    toggleBrightnessPopup,
    setBrightness,
    setContrast,
    setPreset,
    applyImageFilters,
    handleImageError,
    retryImage,
    nextChapter,
    prevChapter,
    nextSinglePage,
    prevSinglePage,
    nextDoublePage,
    prevDoublePage,
    closeReader,
    backToDetails,
    cycleReaderMode,
    showToast,
    showReaderToast: showToast,
    showHoverForCard: _showHoverForCard,
    hideHoverImmediate: _hideHoverImmediate,
    isHoverVisible,
    getActiveHoverCard,
    registerMangaItem,
    getProxiedImageUrl: _getProxiedImageUrl,
    DEFAULT_POSTER: DEFAULT_MANGA_POSTER,
  };
})();

window.Manga = Manga;
