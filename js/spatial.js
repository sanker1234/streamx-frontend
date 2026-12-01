/**
 * CineJoy — Spatial UI System (spatial.js)
 * Reusable spatial components and delegated interaction controllers:
 *  - SpatialNavigation
 *  - SpatialCard
 *  - SpatialCarousel
 *  - SpatialPanel
 *  - SpatialModal
 *  - SpatialHero
 *  - SpatialDetailView
 *  - SpatialPlayerControls
 */

const SpatialUI = (() => {
  let _initialized = false;
  let _heroPaused = false;
  let _activeTiltCard = null;
  let _tiltRaf = 0;
  let _heroRaf = 0;
  let _pendingPointerEvent = null;
  let _pendingHeroEvent = null;
  let _lastModalTrigger = null;

  function isReducedMotion() {
    if (typeof window === "undefined") return false;
    const pref = localStorage.getItem("streamx_reduce_motion") === "true";
    const attr = document.documentElement.getAttribute("data-reduce-motion") === "true";
    const media = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return pref || attr || media;
  }

  function isFinePointer() {
    return Boolean(
      window.matchMedia &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches
    );
  }

  // ── 1. SpatialNavigation ──────────────────────────────────────────────────
  const SpatialNavigation = {
    init() {
      const navLinks = document.getElementById("nav-links");
      if (!navLinks || navLinks._spatialNavBound) return;
      navLinks._spatialNavBound = true;

      navLinks.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const items = Array.from(navLinks.querySelectorAll("a.glass-nav-item, button.glass-nav-icon-btn"));
        const idx = items.indexOf(document.activeElement);
        if (idx === -1) return;
        e.preventDefault();
        const nextIdx = e.key === "ArrowRight"
          ? (idx + 1) % items.length
          : (idx - 1 + items.length) % items.length;
        items[nextIdx]?.focus();
      });
    },
    syncActiveState() {
      document.querySelectorAll(".glass-nav-item, .mobile-bottom-nav-item").forEach((el) => {
        if (el.classList.contains("active")) {
          el.setAttribute("aria-current", "page");
        } else {
          el.removeAttribute("aria-current");
        }
      });
    }
  };

  // ── 2. SpatialCard (Delegated, rAF-throttled 3D Tilt + Specular Glare) ───
  const CARD_SELECTOR = ".card, .top10-item, .platform-card, .manga-card, .pm-floating-poster";

  function _resetCardTilt(card) {
    if (!card) return;
    card.style.removeProperty("--tilt-x");
    card.style.removeProperty("--tilt-y");
    card.style.removeProperty("--glare-x");
    card.style.removeProperty("--glare-y");
  }

  const SpatialCard = {
    init() {
      if (document._spatialCardBound) return;
      document._spatialCardBound = true;

      document.addEventListener("pointermove", (e) => {
        if (e.pointerType !== "mouse" || !isFinePointer() || isReducedMotion()) {
          if (_activeTiltCard) {
            _resetCardTilt(_activeTiltCard);
            _activeTiltCard = null;
          }
          return;
        }
        const card = e.target && typeof e.target.closest === "function"
          ? e.target.closest(CARD_SELECTOR)
          : null;

        if (!card) {
          if (_activeTiltCard) {
            _resetCardTilt(_activeTiltCard);
            _activeTiltCard = null;
          }
          return;
        }

        if (_activeTiltCard && _activeTiltCard !== card) {
          _resetCardTilt(_activeTiltCard);
        }
        _activeTiltCard = card;
        _pendingPointerEvent = { card, clientX: e.clientX, clientY: e.clientY };

        if (!_tiltRaf) {
          _tiltRaf = requestAnimationFrame(() => {
            _tiltRaf = 0;
            if (!_pendingPointerEvent) return;
            const { card: target, clientX, clientY } = _pendingPointerEvent;
            _pendingPointerEvent = null;
            if (!target || !target.isConnected) return;
            const rect = target.getBoundingClientRect();
            if (!rect.width || !rect.height) return;

            const px = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            const py = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
            const tiltY = ((px - 0.5) * 9).toFixed(2);
            const tiltX = ((0.5 - py) * 7).toFixed(2);

            target.style.setProperty("--tilt-x", `${tiltX}deg`);
            target.style.setProperty("--tilt-y", `${tiltY}deg`);
            target.style.setProperty("--glare-x", `${(px * 100).toFixed(1)}%`);
            target.style.setProperty("--glare-y", `${(py * 100).toFixed(1)}%`);
          });
        }
      }, { passive: true });

      document.addEventListener("pointerleave", () => {
        if (_activeTiltCard) {
          _resetCardTilt(_activeTiltCard);
          _activeTiltCard = null;
        }
      }, { passive: true });

      window.addEventListener("scroll", () => {
        if (_activeTiltCard) {
          _resetCardTilt(_activeTiltCard);
          _activeTiltCard = null;
        }
      }, { passive: true });
    },

    setSelected(card) {
      document.querySelectorAll(".spatial-selected").forEach((el) => {
        if (el !== card) el.classList.remove("spatial-selected");
      });
      if (card) card.classList.add("spatial-selected");
    },

    clearSelected() {
      document.querySelectorAll(".spatial-selected").forEach((el) => {
        el.classList.remove("spatial-selected");
      });
    }
  };

  // ── 3. SpatialCarousel (Keyboard & Focus Rail Navigation) ──────────────────
  const SpatialCarousel = {
    init() {
      if (document._spatialCarouselBound) return;
      document._spatialCarouselBound = true;

      document.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const rail = document.activeElement?.closest?.(".row-scroll, .platform-rail, .pm-episodes-carousel");
        if (!rail) return;
        const cards = Array.from(rail.querySelectorAll(".card, .top10-item, .platform-card, .pm-ep-card"));
        const idx = cards.indexOf(document.activeElement);
        if (idx === -1) return;
        e.preventDefault();
        const nextIdx = e.key === "ArrowRight"
          ? Math.min(cards.length - 1, idx + 1)
          : Math.max(0, idx - 1);
        const target = cards[nextIdx];
        if (target) {
          target.focus({ preventScroll: true });
          target.scrollIntoView({
            behavior: isReducedMotion() ? "auto" : "smooth",
            inline: "nearest",
            block: "nearest"
          });
        }
      });
    }
  };

  // ── 4. SpatialPanel & SpatialModal (View Transitions + Focus Return) ──────
  const SpatialPanel = {
    elevate(el) {
      if (el) el.classList.add("spatial-panel-active");
    },
    reset(el) {
      if (el) el.classList.remove("spatial-panel-active");
    }
  };

  const SpatialModal = {
    captureTrigger(el) {
      _lastModalTrigger = el || document.activeElement || null;
    },
    restoreTriggerFocus() {
      if (_lastModalTrigger && _lastModalTrigger.isConnected && typeof _lastModalTrigger.focus === "function") {
        try { _lastModalTrigger.focus({ preventScroll: true }); } catch (_) {}
      }
      _lastModalTrigger = null;
    },
    runTransition(updateDomFn) {
      if (typeof updateDomFn !== "function") return null;
      if (typeof document.startViewTransition === "function" && !isReducedMotion()) {
        try {
          const transition = document.startViewTransition(() => updateDomFn());
          if (transition) {
            if (transition.ready) transition.ready.catch(() => {});
            if (transition.finished) transition.finished.catch(() => {});
            if (transition.updateCallbackDone) transition.updateCallbackDone.catch(() => {});
          }
          return transition;
        } catch (_) {
          updateDomFn();
          return null;
        }
      }
      updateDomFn();
      return null;
    }
  };

  // ── 5. SpatialHero (Pointer Parallax, Line Title Reveal & Pause Control) ─
  let _heroLineSeq = 0;
  let _heroLineObserver = null;
  let _heroResizeTimer = 0;

  function _escapeHeroHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function _splitHeroTitleLines(heroEl, animate = true) {
    if (!heroEl) return;
    const titleEl = heroEl.querySelector(".hero-title");
    if (!titleEl) return;

    const rawTitle = (titleEl.dataset.rawTitle || titleEl.textContent || "").trim();
    if (!rawTitle) return;
    titleEl.dataset.rawTitle = rawTitle;

    if (!animate || isReducedMotion()) {
      titleEl.textContent = rawTitle;
      return;
    }

    const words = rawTitle.split(/\s+/).filter(Boolean);
    if (!words.length) return;

    // Measure actual visual line wraps using temporary word spans inside the live layout box
    titleEl.innerHTML = words
      .map((w) => `<span class="hero-word-probe" style="display:inline-block">${_escapeHeroHtml(w)}</span>`)
      .join(" ");

    const probes = titleEl.querySelectorAll(".hero-word-probe");
    const lines = [];
    let currentTop = null;
    let currentWords = [];

    probes.forEach((probe) => {
      const top = Math.round(probe.getBoundingClientRect().top);
      if (currentTop === null || Math.abs(top - currentTop) <= 4) {
        if (currentTop === null) currentTop = top;
        currentWords.push(probe.textContent);
      } else {
        if (currentWords.length) lines.push(currentWords.join(" "));
        currentTop = top;
        currentWords = [probe.textContent];
      }
    });
    if (currentWords.length) lines.push(currentWords.join(" "));

    titleEl.innerHTML = lines
      .map(
        (lineText, idx) =>
          `<span class="hero-title-line-mask"><span class="hero-title-line" style="--line-idx:${idx}">${_escapeHeroHtml(lineText)}${idx < lines.length - 1 ? " " : ""}</span></span>`
      )
      .join("");
  }

  const SpatialHero = {
    isPaused() {
      return _heroPaused;
    },
    prepareHeroSlide(heroEl) {
      if (!heroEl) return;
      const mySeq = ++_heroLineSeq;
      _splitHeroTitleLines(heroEl, true);
      heroEl.dataset.heroSeq = String(mySeq);
    },
    togglePause() {
      _heroPaused = !_heroPaused;
      if (_heroPaused) {
        if (window.App && typeof window.App.stopAllHeroRotations === "function") {
          window.App.stopAllHeroRotations();
        }
      } else {
        if (window.App && typeof window.App.resumeHeroRotations === "function") {
          window.App.resumeHeroRotations();
        }
      }
      this.syncPauseButtons();
      return _heroPaused;
    },
    syncPauseButtons() {
      document.querySelectorAll(".hero-pause-btn").forEach((btn) => {
        btn.setAttribute("aria-label", _heroPaused ? "Resume featured slides" : "Pause featured slides");
        btn.setAttribute("title", _heroPaused ? "Resume featured slides" : "Pause featured slides");
        btn.innerHTML = _heroPaused
          ? `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`
          : `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`;
      });
    },
    init() {
      if (document._spatialHeroBound) return;
      document._spatialHeroBound = true;

      const heroEl = document.getElementById("hero");
      if (heroEl && "MutationObserver" in window) {
        if (heroEl.querySelector(".hero-title")) {
          this.prepareHeroSlide(heroEl);
        }
        _heroLineObserver = new MutationObserver((mutations) => {
          const rebuilt = mutations.some((m) => m.type === "childList" && m.addedNodes.length > 0);
          if (!rebuilt) return;
          if (heroEl.querySelector(".hero-title") && !heroEl.querySelector(".hero-title-line")) {
            this.prepareHeroSlide(heroEl);
          }
        });
        _heroLineObserver.observe(heroEl, { childList: true });
      }

      window.addEventListener("resize", () => {
        clearTimeout(_heroResizeTimer);
        _heroResizeTimer = setTimeout(() => {
          const h = document.getElementById("hero");
          const t = h?.querySelector(".hero-title");
          if (h && t && t.dataset.rawTitle) {
            // Reflow line spans calmly after resize without replaying initial entrance
            _splitHeroTitleLines(h, false);
          }
        }, 180);
      }, { passive: true });

      document.addEventListener("pointermove", (e) => {
        if (e.pointerType !== "mouse" || !isFinePointer() || isReducedMotion()) return;
        if (document.body.classList.contains("has-modal-open") || document.body.classList.contains("big-player-active")) return;

        _pendingHeroEvent = { clientX: e.clientX, clientY: e.clientY };
        if (_heroRaf) return;
        _heroRaf = requestAnimationFrame(() => {
          _heroRaf = 0;
          if (!_pendingHeroEvent) return;
          const { clientX, clientY } = _pendingHeroEvent;
          _pendingHeroEvent = null;

          const nx = (clientX / (window.innerWidth || 1)) - 0.5;
          const ny = (clientY / (window.innerHeight || 1)) - 0.5;

          // Subtle ambient layer shift
          document.documentElement.style.setProperty("--ambient-x", `${(-nx * 18).toFixed(1)}px`);
          document.documentElement.style.setProperty("--ambient-y", `${(-ny * 12).toFixed(1)}px`);

          // Subtle hero stage parallax only when hero is near top of viewport
          if (window.scrollY < 480) {
            const hero = document.getElementById("hero");
            const animeHero = document.getElementById("anime-hero");
            const px = `${(-nx * 14).toFixed(1)}px`;
            const py = `${(-ny * 9).toFixed(1)}px`;
            if (hero) {
              hero.style.setProperty("--hero-px", px);
              hero.style.setProperty("--hero-py", py);
            }
            if (animeHero) {
              animeHero.style.setProperty("--hero-px", px);
              animeHero.style.setProperty("--hero-py", py);
            }
          }
        });
      }, { passive: true });
    }
  };

  // ── 6. SpatialDetailView (In-App Trailer Modal + Depth Coordination) ──────
  const SpatialDetailView = {
    openTrailerModal(ytKey, title = "Official Trailer") {
      if (!ytKey) return;
      this.closeTrailerModal();
      SpatialModal.captureTrigger();

      const backdrop = document.createElement("div");
      backdrop.id = "pm-trailer-modal-backdrop";
      backdrop.className = "pm-trailer-modal-backdrop";
      backdrop.setAttribute("role", "dialog");
      backdrop.setAttribute("aria-modal", "true");
      backdrop.setAttribute("aria-label", `${title} Trailer`);

      const safeKey = String(ytKey).replace(/[^a-zA-Z0-9_-]/g, "");
      backdrop.innerHTML = `
        <div class="pm-trailer-modal-card">
          <button type="button" class="pm-trailer-modal-close" aria-label="Close trailer" title="Close (Esc)">✕</button>
          <iframe
            title="${String(title).replace(/"/g, "&quot;")} Trailer"
            src="https://www.youtube-nocookie.com/embed/${safeKey}?autoplay=1&rel=0&modestbranding=1"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowfullscreen
            style="width:100%;height:100%;border:0;display:block;">
          </iframe>
        </div>
      `;

      const closeBtn = backdrop.querySelector(".pm-trailer-modal-close");
      closeBtn?.addEventListener("click", () => this.closeTrailerModal());
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) this.closeTrailerModal();
      });

      document.body.appendChild(backdrop);
      closeBtn?.focus();
    },
    closeTrailerModal() {
      const existing = document.getElementById("pm-trailer-modal-backdrop");
      if (existing) {
        existing.remove();
        SpatialModal.restoreTriggerFocus();
      }
    }
  };

  // ── 7. SpatialPlayerControls ──────────────────────────────────────────────
  const SpatialPlayerControls = {
    init() {
      if (document._spatialPlayerBound) return;
      document._spatialPlayerBound = true;

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (document.getElementById("pm-trailer-modal-backdrop")) {
            e.stopPropagation();
            SpatialDetailView.closeTrailerModal();
            return;
          }
          const openMenu = document.querySelector(".sx-menu-panel.open");
          if (openMenu) {
            openMenu.classList.remove("open");
          }
        }
      });
    }
  };

  function init() {
    if (_initialized) return;
    _initialized = true;
    SpatialNavigation.init();
    SpatialCard.init();
    SpatialCarousel.init();
    SpatialHero.init();
    SpatialPlayerControls.init();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  return {
    init,
    isReducedMotion,
    SpatialNavigation,
    SpatialCard,
    SpatialCarousel,
    SpatialPanel,
    SpatialModal,
    SpatialHero,
    SpatialDetailView,
    SpatialPlayerControls
  };
})();

window.SpatialUI = SpatialUI;
