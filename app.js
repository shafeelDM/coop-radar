(() => {
  const games = window.COOP_GAMES || [];
  const meta = window.COOP_META || { updatedLabel: "Dec 20, 2026" };
  const featuredGames = games.filter((g) => g.featured);
  const STORAGE_KEY = "coop_radar_saved_v1";

  const state = {
    tab: "all",           // all | upcoming | released | saved
    status: "all",        // all | released | early-access | upcoming
    modes: new Set(),     // online | local | crossplay | friends-pass
    squad: "any",         // any | 2p | 3-4p | 5p+
    genre: "All",
    search: "",
    sort: "featured",     // featured | newest | upcoming | players | price | alpha
    view: "grid",         // grid | roadmap
    heroIndex: 0,
    saved: loadSaved(),
    sharedIds: null,      // Set<number> when viewing a ?squad=... share link
    modalAppId: null,
    lastFocused: null
  };

  let currentFiltered = [];
  let heroTimer = null;
  let toastTimer = null;

  // DOM Elements
  const el = {
    heroEyebrow: document.getElementById("heroEyebrow"),
    heroMedia: document.getElementById("heroMedia"),
    heroStatusText: document.getElementById("heroStatusText"),
    heroTitle: document.getElementById("heroTitle"),
    heroDesc: document.getElementById("heroDesc"),
    heroMeta: document.getElementById("heroMeta"),
    heroDetailsBtn: document.getElementById("heroDetailsBtn"),
    heroSaveBtn: document.getElementById("heroSaveBtn"),
    heroSteamLink: document.getElementById("heroSteamLink"),
    heroSwitcher: document.getElementById("heroSwitcher"),
    searchInput: document.getElementById("searchInput"),
    sortSelect: document.getElementById("sortSelect"),
    gamesContainer: document.getElementById("gamesContainer"),
    emptyState: document.getElementById("emptyState"),
    emptyResetBtn: document.getElementById("emptyResetBtn"),
    clearFiltersBtn: document.getElementById("clearFiltersBtn"),
    sectionTitle: document.getElementById("sectionTitle"),
    sectionSub: document.getElementById("sectionSub"),
    savedCountBadge: document.getElementById("savedCountBadge"),
    savedBanner: document.getElementById("savedBanner"),
    savedBannerTitle: document.getElementById("savedBannerTitle"),
    savedBannerSub: document.getElementById("savedBannerSub"),
    savedBannerActions: document.getElementById("savedBannerActions"),
    importSharedBtn: document.getElementById("importSharedBtn"),
    shareListBtn: document.getElementById("shareListBtn"),
    copyListBtn: document.getElementById("copyListBtn"),
    clearSavedBtn: document.getElementById("clearSavedBtn"),
    dataStamp: document.getElementById("dataStamp"),
    footerStamp: document.getElementById("footerStamp"),
    spinBtn: document.getElementById("spinBtn"),
    modal: document.getElementById("gameModal"),
    modalCloseBtn: document.getElementById("modalCloseBtn"),
    modalMainImg: document.getElementById("modalMainImg"),
    modalStatusBadge: document.getElementById("modalStatusBadge"),
    modalThumbs: document.getElementById("modalThumbs"),
    modalStudio: document.getElementById("modalStudio"),
    modalTitle: document.getElementById("modalTitle"),
    modalPrice: document.getElementById("modalPrice"),
    modalDesc: document.getElementById("modalDesc"),
    modalWhy: document.getElementById("modalWhy"),
    modalSpecs: document.getElementById("modalSpecs"),
    modalTags: document.getElementById("modalTags"),
    modalSteamBtn: document.getElementById("modalSteamBtn"),
    modalSaveBtn: document.getElementById("modalSaveBtn"),
    modalCopyBtn: document.getElementById("modalCopyBtn"),
    modalPrevBtn: document.getElementById("modalPrevBtn"),
    modalNextBtn: document.getElementById("modalNextBtn"),
    toast: document.getElementById("toast")
  };

  function loadSaved() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  }

  function persistSaved() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...state.saved]));
    } catch {
      // ignore storage errors
    }
    el.savedCountBadge.textContent = String(state.saved.size);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2400);
  }

  function steamUrl(appid) {
    return `https://store.steampowered.com/app/${appid}/`;
  }

  function ratingTier(pct) {
    if (pct >= 85) return "great";
    if (pct >= 70) return "good";
    return "mixed";
  }

  function formatReviewCount(n) {
    if (!n || n <= 0) return "";
    if (n >= 1000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k`;
    return String(n);
  }

  function renderRatingBadges(g) {
    const parts = [];
    if (typeof g.steamRatingPct === "number" && g.steamRatingPct > 0 && typeof g.steamStars === "number") {
      const tier = ratingTier(g.steamRatingPct);
      const countTxt = formatReviewCount(g.steamReviewCount);
      const title = `${g.steamRatingLabel || "Steam Rating"}${countTxt ? ` (${countTxt} reviews)` : ""}`;
      parts.push(`<span class="rating-pill ${tier}" title="${escapeHtml(title)}">★ ${g.steamStars.toFixed(1)} · ${g.steamRatingPct}%</span>`);
    }
    if (typeof g.metacritic === "number" && g.metacritic > 0) {
      const mcTier = g.metacritic >= 75 ? "great" : g.metacritic >= 50 ? "good" : "";
      parts.push(`<span class="mc-pill ${mcTier}" title="Metacritic Critic Score">MC ${g.metacritic}</span>`);
    }
    return parts.length ? `<div class="card-ratings">${parts.join("")}</div>` : "";
  }

  function getBucket(g) {
    if (g.releaseBucket === "new" || g.releaseBucket === "upcoming" || g.releaseBucket === "current") {
      return g.releaseBucket;
    }
    if (g.status === "upcoming") return "upcoming";
    if (g.isNew) return "new";
    return "current";
  }

  function getBadgeVariant(g) {
    const bucket = getBucket(g);
    if (bucket === "upcoming") return "bucket-upcoming";
    if (bucket === "new") return "bucket-new";
    if (g.status === "early-access") return "bucket-ea";
    return "bucket-current";
  }

  function formatCardBadge(g) {
    const bucket = getBucket(g);
    if (bucket === "new") {
      if (g.statusLabel && g.statusLabel.toLowerCase().startsWith("new")) return g.statusLabel;
      return `New · ${g.statusLabel || "Out Now"}`;
    }
    if (bucket === "upcoming") {
      const when = g.releaseDate === "To be announced" ? "TBA" : g.releaseDate;
      return `Upcoming · ${when}`;
    }
    if (g.status === "early-access") return "Early Access";
    return g.statusLabel || "Out Now";
  }

  function formatFooterDate(g) {
    const bucket = getBucket(g);
    if (bucket === "upcoming") {
      return g.releaseDate === "To be announced" ? "Release: TBA" : `Releases ${g.releaseDate}`;
    }
    if (bucket === "new") {
      return `Released ${g.releaseDate}`;
    }
    if (g.status === "early-access") {
      if (g.releaseDate.startsWith("EA ")) return g.releaseDate;
      return `Early Access · ${g.releaseDate}`;
    }
    return `Out since ${g.releaseDate}`;
  }

  function formatHeroEyebrow(g) {
    const bucket = getBucket(g);
    if (bucket === "upcoming") {
      return `UPCOMING · ${g.releaseDate === "To be announced" ? "TBA" : g.releaseDate}`;
    }
    if (bucket === "new") {
      return `NEW RELEASE · ${g.releaseDate}`;
    }
    if (g.status === "early-access") {
      return `EARLY ACCESS · ${g.releaseDate}`;
    }
    return `PLAYABLE NOW · ${g.releaseDate}`;
  }

  // Stats strip & tab counts
  function renderStats() {
    const newCount = games.filter((g) => getBucket(g) === "new").length;
    const currentCount = games.filter((g) => getBucket(g) === "current").length;
    const upcomingCount = games.filter((g) => getBucket(g) === "upcoming").length;
    const local = games.filter((g) => g.coopModes.includes("local")).length;
    const pass = games.filter((g) => g.coopModes.includes("friends-pass")).length;
    document.getElementById("statNew").textContent = String(newCount);
    document.getElementById("statCurrent").textContent = String(currentCount);
    document.getElementById("statUpcoming").textContent = String(upcomingCount);
    document.getElementById("statLocal").textContent = String(local);
    document.getElementById("statPass").textContent = String(pass);
    document.getElementById("tabCountAll").textContent = String(games.length);
    document.getElementById("tabCountNew").textContent = String(newCount);
    document.getElementById("tabCountCurrent").textContent = String(currentCount);
    document.getElementById("tabCountUpcoming").textContent = String(upcomingCount);
  }

  // Hero Spotlight
  function renderHeroSwitcher() {
    el.heroSwitcher.innerHTML = featuredGames
      .map(
        (g, idx) => `
      <button
        type="button"
        class="switch-item ${idx === state.heroIndex ? "active" : ""}"
        data-hero-idx="${idx}"
        role="tab"
        aria-selected="${idx === state.heroIndex}"
      >
        <img class="switch-thumb" src="${escapeHtml(g.headerImage)}" alt="" loading="lazy" />
        <span class="switch-info">
          <span class="switch-name">${escapeHtml(g.name)}</span>
          <span class="switch-sub">${escapeHtml(g.statusLabel)}</span>
        </span>
      </button>`
      )
      .join("");
  }

  function renderHero() {
    const g = featuredGames[state.heroIndex];
    if (!g) return;

    el.heroMedia.classList.add("is-transitioning");
    const bgUrl = g.heroImage || g.headerImage;
    setTimeout(() => {
      el.heroMedia.style.backgroundImage = `url("${bgUrl}")`;
      el.heroMedia.classList.remove("is-transitioning");
    }, 120);

    const variant = getBadgeVariant(g);
    el.heroEyebrow.className = `hero-eyebrow ${variant}`;
    el.heroStatusText.textContent = formatHeroEyebrow(g);
    el.heroTitle.textContent = g.name;
    el.heroDesc.textContent = g.description;
    el.heroSteamLink.href = steamUrl(g.appid);

    const chips = [
      `<span class="meta-chip">${escapeHtml(g.playersLabel)}</span>`,
      `<span class="meta-chip">${escapeHtml(g.price)}</span>`
    ];
    if (typeof g.steamRatingPct === "number" && g.steamRatingPct > 0 && typeof g.steamStars === "number") {
      chips.push(`<span class="meta-chip rating">★ ${g.steamStars.toFixed(1)} · ${g.steamRatingPct}%</span>`);
    }
    if (typeof g.metacritic === "number" && g.metacritic > 0) {
      chips.push(`<span class="meta-chip">MC ${g.metacritic}</span>`);
    }
    if (g.coopModes.includes("crossplay")) {
      chips.push(`<span class="meta-chip cyan">Crossplay</span>`);
    }
    if (g.status === "early-access") {
      chips.push(`<span class="meta-chip amber">Early Access</span>`);
    }
    g.genres.slice(0, 2).forEach((genre) => {
      chips.push(`<span class="meta-chip">${escapeHtml(genre)}</span>`);
    });
    el.heroMeta.innerHTML = chips.join("");

    updateHeroSaveButton();
    renderHeroSwitcher();
  }

  function updateHeroSaveButton() {
    const g = featuredGames[state.heroIndex];
    if (!g) return;
    const isSaved = state.saved.has(g.appid);
    el.heroSaveBtn.classList.toggle("saved", isSaved);
    el.heroSaveBtn.querySelector("span").textContent = isSaved
      ? "Saved to Squad List"
      : "Save to Squad List";
  }

  function startHeroRotation() {
    clearInterval(heroTimer);
    heroTimer = setInterval(() => {
      if (state.modalAppId !== null) return;
      state.heroIndex = (state.heroIndex + 1) % featuredGames.length;
      renderHero();
    }, 9000);
  }

  function activeSquadSet() {
    return state.sharedIds && state.sharedIds.size > 0 ? state.sharedIds : state.saved;
  }

  function applyMetaStamps() {
    const label = meta.updatedLabel || "Dec 20, 2026";
    if (el.dataStamp) el.dataStamp.textContent = `Auto-updated · ${label}`;
    if (el.footerStamp) el.footerStamp.textContent = `last updated ${label}`;
  }

  function loadSharedFromUrl() {
    try {
      const param = new URLSearchParams(window.location.search).get("squad");
      if (!param) return;
      const validIds = new Set(games.map((g) => g.appid));
      const parsed = param
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && validIds.has(n));
      if (parsed.length > 0) {
        state.sharedIds = new Set(parsed);
        state.tab = "saved";
      }
    } catch {
      // ignore malformed URL params
    }
  }

  // Filtering & Sorting
  function getFilteredGames() {
    const q = state.search.trim().toLowerCase();
    const squadSet = activeSquadSet();

    const filtered = games.filter((g) => {
      if (state.tab === "saved" && !squadSet.has(g.appid)) return false;
      const bucket = getBucket(g);
      if (state.tab === "new" && bucket !== "new") return false;
      if (state.tab === "current" && bucket !== "current") return false;
      if (state.tab === "upcoming" && bucket !== "upcoming") return false;

      if (state.status !== "all") {
        if (state.status === "early-access") {
          if (g.status !== "early-access") return false;
        } else if (bucket !== state.status) {
          return false;
        }
      }
      if (state.squad !== "any" && !g.squadBuckets.includes(state.squad)) return false;
      if (state.genre !== "All" && !g.genres.includes(state.genre)) return false;

      for (const m of state.modes) {
        if (!g.coopModes.includes(m)) return false;
      }

      if (q) {
        const hay = [
          g.name,
          g.developer,
          g.publisher,
          g.description,
          g.genres.join(" "),
          g.coopTags.join(" ")
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    const sorted = [...filtered];
    switch (state.sort) {
      case "rating":
        sorted.sort((a, b) => {
          const ap = typeof a.steamRatingPct === "number" ? a.steamRatingPct : -1;
          const bp = typeof b.steamRatingPct === "number" ? b.steamRatingPct : -1;
          if (bp !== ap) return bp - ap;
          const am = typeof a.metacritic === "number" ? a.metacritic : -1;
          const bm = typeof b.metacritic === "number" ? b.metacritic : -1;
          if (bm !== am) return bm - am;
          return (b.steamReviewCount || 0) - (a.steamReviewCount || 0);
        });
        break;
      case "newest":
        sorted.sort((a, b) => b.sortDate.localeCompare(a.sortDate));
        break;
      case "upcoming":
        sorted.sort((a, b) => {
          const rank = (g) => (g.status === "upcoming" ? 0 : g.status === "early-access" ? 1 : 2);
          if (rank(a) !== rank(b)) return rank(a) - rank(b);
          return a.sortDate.localeCompare(b.sortDate);
        });
        break;
      case "players":
        sorted.sort((a, b) => b.maxPlayersNum - a.maxPlayersNum || a.name.localeCompare(b.name));
        break;
      case "price":
        sorted.sort((a, b) => a.priceValue - b.priceValue || a.name.localeCompare(b.name));
        break;
      case "alpha":
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "featured":
      default:
        sorted.sort((a, b) => {
          if (a.featured !== b.featured) return a.featured ? -1 : 1;
          if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
          return b.sortDate.localeCompare(a.sortDate);
        });
        break;
    }

    return sorted;
  }

  function hasActiveFilters() {
    return (
      state.status !== "all" ||
      state.modes.size > 0 ||
      state.squad !== "any" ||
      state.genre !== "All" ||
      state.search.trim().length > 0
    );
  }

  function renderHeaderCopy(count) {
    const isViewingShared = Boolean(state.sharedIds && state.sharedIds.size > 0);
    const map = {
      all: ["All PC Co-op Games", `${count} verified game${count === 1 ? "" : "s"} grouped by New, Upcoming, and Currently Playable.`],
      new: ["New Releases", `${count} co-op game${count === 1 ? "" : "s"} launched in the last 75 days.`],
      current: ["Currently Playable", `${count} established co-op hit${count === 1 ? "" : "s"} & Early Access games out right now (2024–2026).`],
      upcoming: ["Upcoming PC Co-op", `${count} anticipated co-op title${count === 1 ? "" : "s"} coming soon & TBA.`],
      saved: [
        isViewingShared ? "Shared Squad List" : "Your Squad List",
        `${count} ${isViewingShared ? "shared" : "saved"} title${count === 1 ? "" : "s"} ready for game night.`
      ]
    };
    const [title, sub] = map[state.tab] || map.all;
    el.sectionTitle.textContent = title;
    el.sectionSub.textContent = sub;

    if (state.tab === "saved") {
      el.savedBanner.hidden = false;
      const squadSet = activeSquadSet();
      const savedGames = games.filter((g) => squadSet.has(g.appid));
      if (savedGames.length === 0) {
        el.savedBannerTitle.textContent = "Your Squad List is empty";
        el.savedBannerSub.textContent = "Bookmark games across the catalog to compare players, prices, and share a shortlist.";
        el.savedBannerActions.hidden = true;
      } else {
        const knownCost = savedGames
          .filter((g) => !g.isFree && g.priceValue < 900)
          .reduce((acc, g) => acc + g.priceValue, 0);
        const freeCount = savedGames.filter((g) => g.isFree).length;
        const parts = [`${savedGames.length} game${savedGames.length === 1 ? "" : "s"} ${isViewingShared ? "shared" : "saved"}`];
        if (freeCount > 0) parts.push(`${freeCount} Free to Play`);
        if (knownCost > 0) parts.push(`$${knownCost.toFixed(2)} est. for 1 copy of priced titles`);
        el.savedBannerTitle.textContent = isViewingShared
          ? "Viewing shared Squad List"
          : "Ready to share with your group";
        el.savedBannerSub.textContent = parts.join(" · ");
        el.savedBannerActions.hidden = false;
        el.importSharedBtn.hidden = !isViewingShared;
        el.shareListBtn.hidden = isViewingShared;
        el.clearSavedBtn.textContent = isViewingShared ? "Exit Shared View" : "Clear List";
      }
    } else {
      el.savedBanner.hidden = true;
    }
  }

  function renderCardHtml(g, i) {
    const saved = state.saved.has(g.appid);
    const variant = getBadgeVariant(g);
    const priceCls = g.isFree ? "free" : g.price === "TBA" ? "tba" : "";
    const seenTags = new Set();
    const tags = [];
    g.coopTags.slice(0, 2).forEach((t) => {
      const key = t.toLowerCase();
      if (seenTags.has(key)) return;
      seenTags.add(key);
      const cls =
        t === "Friend's Pass"
          ? "tag pass"
          : t === "Crossplay" || t === "Split-Screen"
          ? "tag highlight"
          : "tag";
      tags.push(`<span class="${cls}">${escapeHtml(t)}</span>`);
    });
    g.genres.forEach((genre) => {
      if (tags.length >= 3) return;
      const key = genre.toLowerCase();
      if (seenTags.has(key)) return;
      seenTags.add(key);
      tags.push(`<span class="tag">${escapeHtml(genre)}</span>`);
    });

    return `
    <article class="game-card card-${variant}" data-appid="${g.appid}" tabindex="0" style="animation-delay:${Math.min(i * 22, 240)}ms">
      <div class="card-media">
        <img src="${escapeHtml(g.headerImage)}" alt="${escapeHtml(g.name)} cover art" loading="lazy" />
        <span class="status-badge ${variant}">${escapeHtml(formatCardBadge(g))}</span>
        <button
          type="button"
          class="save-icon-btn ${saved ? "saved" : ""}"
          data-save-appid="${g.appid}"
          aria-label="${saved ? "Remove from" : "Save to"} Squad List"
          title="${saved ? "Remove from Squad List" : "Save to Squad List"}"
        >
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M5 3.5h10a1 1 0 0 1 1 1v12l-6-3.5L4 16.5v-12a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>
      <div class="card-body">
        <div class="card-top">
          <h3 class="card-title">${escapeHtml(g.name)}</h3>
          <span class="card-price ${priceCls}">${escapeHtml(g.price)}</span>
        </div>
        <div class="card-subrow">
          <div class="card-studio">${escapeHtml(g.developer)}</div>
          ${renderRatingBadges(g)}
        </div>
        <p class="card-desc">${escapeHtml(g.description)}</p>
        <div class="card-tags">${tags.join("")}</div>
        <div class="card-footer">
          <span class="card-players">${escapeHtml(g.playersLabel)}</span>
          <span>${escapeHtml(formatFooterDate(g))}</span>
        </div>
      </div>
    </article>`;
  }

  function renderGrid(list) {
    const shouldGroup =
      state.tab === "all" &&
      state.status === "all" &&
      state.sort === "featured" &&
      !state.search.trim();

    if (!shouldGroup) {
      el.gamesContainer.className = "games-grid";
      el.gamesContainer.innerHTML = list.map((g, i) => renderCardHtml(g, i)).join("");
      return;
    }

    const sections = [
      { key: "new", title: "New Releases", sub: "Just launched in the last 75 days" },
      { key: "upcoming", title: "Upcoming", sub: "Coming soon to PC — wishlist & release radar" },
      { key: "current", title: "Currently Playable", sub: "Established PC co-op hits & Early Access out now (2024–2026)" }
    ];

    el.gamesContainer.className = "category-sections";
    el.gamesContainer.innerHTML = sections
      .map((sec) => {
        const items = list.filter((g) => getBucket(g) === sec.key);
        if (items.length === 0) return "";
        return `
        <section class="category-section" aria-label="${escapeHtml(sec.title)}">
          <div class="category-section-head">
            <div>
              <div class="category-title-wrap">
                <span class="status-dot ${sec.key}" aria-hidden="true"></span>
                <h3>${escapeHtml(sec.title)}</h3>
                <span class="category-pill ${sec.key}">${items.length}</span>
              </div>
              <p class="category-section-sub">${escapeHtml(sec.sub)}</p>
            </div>
            <button type="button" class="category-view-all" data-jump-tab="${sec.key}">View all →</button>
          </div>
          <div class="games-grid">
            ${items.map((g, i) => renderCardHtml(g, i)).join("")}
          </div>
        </section>`;
      })
      .join("");
  }

  function renderRoadmap(list) {
    el.gamesContainer.className = "games-roadmap";
    const groupMap = new Map();
    list.forEach((g) => {
      const label = g.roadmapGroup || "More Titles";
      const orderVal = typeof g.roadmapOrder === "number" ? g.roadmapOrder : 99;
      if (!groupMap.has(label)) {
        groupMap.set(label, { order: orderVal, items: [] });
      }
      const bucket = groupMap.get(label);
      bucket.order = Math.min(bucket.order, orderVal);
      bucket.items.push(g);
    });

    const sortedGroups = [...groupMap.entries()].sort((a, b) => a[1].order - b[1].order);
    const html = [];
    for (const [label, bucket] of sortedGroups) {
      const items = [...bucket.items].sort((a, b) => {
        if (a.status === "upcoming" && b.status === "upcoming") {
          return a.sortDate.localeCompare(b.sortDate);
        }
        return b.sortDate.localeCompare(a.sortDate);
      });
      if (items.length === 0) continue;
      html.push(`
        <section class="roadmap-group">
          <div class="roadmap-head">
            <h3>${escapeHtml(label)}</h3>
            <span class="roadmap-count">${items.length} title${items.length === 1 ? "" : "s"}</span>
          </div>
          <div class="roadmap-list">
            ${items
              .map(
                (g) => `
              <div class="roadmap-row" data-appid="${g.appid}" tabindex="0">
                <span class="roadmap-date">${escapeHtml(g.releaseDate)}</span>
                <img class="roadmap-thumb" src="${escapeHtml(g.headerImage)}" alt="" loading="lazy" />
                <div class="roadmap-info">
                  <h4>${escapeHtml(g.name)}</h4>
                  <p>${escapeHtml(g.developer)} · ${escapeHtml(g.genres.join(", "))}</p>
                </div>
                <div class="roadmap-right">
                  ${typeof g.steamStars === "number" && g.steamRatingPct ? `<span class="rating-pill ${ratingTier(g.steamRatingPct)}">★ ${g.steamStars.toFixed(1)}</span>` : ""}
                  <span class="tag">${escapeHtml(g.playersLabel)}</span>
                  <span class="card-price ${g.isFree ? "free" : g.price === "TBA" ? "tba" : ""}">${escapeHtml(g.price)}</span>
                </div>
              </div>`
              )
              .join("")}
          </div>
        </section>`);
    }
    el.gamesContainer.innerHTML = html.join("");
  }

  function render() {
    currentFiltered = getFilteredGames();
    renderHeaderCopy(currentFiltered.length);
    el.clearFiltersBtn.hidden = !hasActiveFilters();

    if (currentFiltered.length === 0) {
      el.gamesContainer.innerHTML = "";
      el.emptyState.hidden = state.tab === "saved" && state.saved.size === 0 && !hasActiveFilters();
      return;
    }

    el.emptyState.hidden = true;
    if (state.view === "roadmap") {
      renderRoadmap(currentFiltered);
    } else {
      renderGrid(currentFiltered);
    }
  }

  // Toggle saved state
  function toggleSave(appid) {
    const g = games.find((x) => x.appid === appid);
    if (!g) return;
    if (state.saved.has(appid)) {
      state.saved.delete(appid);
      showToast(`Removed ${g.name} from Squad List`);
    } else {
      state.saved.add(appid);
      showToast(`Saved ${g.name} to Squad List`);
    }
    persistSaved();
    updateHeroSaveButton();
    if (state.modalAppId === appid) updateModalSaveBtn(appid);
    render();
  }

  // Modal
  function updateModalSaveBtn(appid) {
    const saved = state.saved.has(appid);
    el.modalSaveBtn.classList.toggle("saved", saved);
    el.modalSaveBtn.textContent = saved ? "✓ Saved to Squad List" : "Save to Squad List";
  }

  function openModal(appid) {
    const g = games.find((x) => x.appid === appid);
    if (!g) return;

    if (state.modalAppId === null) {
      state.lastFocused = document.activeElement;
    }
    state.modalAppId = appid;

    const galleryImgs = [g.headerImage, ...g.screenshots];
    el.modalMainImg.src = g.screenshots[0]
      ? g.screenshots[0].replace(".600x338.jpg", ".1920x1080.jpg")
      : g.headerImage;
    el.modalMainImg.onerror = () => {
      el.modalMainImg.onerror = null;
      el.modalMainImg.src = g.headerImage;
    };
    el.modalMainImg.alt = `${g.name} screenshot`;

    const modalVariant = getBadgeVariant(g);
    el.modalStatusBadge.className = `modal-badge ${modalVariant}`;
    el.modalStatusBadge.textContent = formatHeroEyebrow(g);
    el.modalThumbs.innerHTML = galleryImgs
      .map(
        (src, i) => `
      <button type="button" class="modal-thumb-btn ${i === 1 ? "active" : ""}" data-thumb-src="${escapeHtml(src)}" aria-label="View image ${i + 1}">
        <img src="${escapeHtml(src)}" alt="" />
      </button>`
      )
      .join("");

    el.modalStudio.textContent = `${g.developer} · Published by ${g.publisher}`;
    el.modalTitle.textContent = g.name;
    el.modalPrice.textContent = g.price;
    el.modalDesc.textContent = g.description;
    el.modalWhy.textContent = g.whyCoop;

    const ratingText =
      typeof g.steamRatingPct === "number" && g.steamRatingPct > 0 && typeof g.steamStars === "number"
        ? `★ ${g.steamStars.toFixed(1)} · ${g.steamRatingPct}%`
        : "Not Rated Yet";
    const specs = [
      ["Release", g.releaseDate],
      ["Squad Size", g.playersLabel],
      ["Steam Rating", ratingText],
      ["Crossplay", g.coopModes.includes("crossplay") ? "Yes" : (g.coopModes.includes("local") ? "Couch / LAN" : "PC / TBA")]
    ];
    el.modalSpecs.innerHTML = specs
      .map(
        ([k, v]) => `
      <div class="spec-box">
        <span class="spec-label">${escapeHtml(k)}</span>
        <span class="spec-val">${escapeHtml(v)}</span>
      </div>`
      )
      .join("");

    const extraBadges = [];
    if (g.steamRatingLabel && g.steamReviewCount > 0) {
      extraBadges.push(`<span class="rating-pill ${ratingTier(g.steamRatingPct)}">${escapeHtml(g.steamRatingLabel)} (${formatReviewCount(g.steamReviewCount)})</span>`);
    }
    if (typeof g.metacritic === "number" && g.metacritic > 0) {
      const mcTier = g.metacritic >= 75 ? "great" : g.metacritic >= 50 ? "good" : "";
      extraBadges.push(`<span class="mc-pill ${mcTier}">Metacritic ${g.metacritic}</span>`);
    }
    el.modalTags.innerHTML = [
      ...extraBadges,
      ...[...new Set([...g.coopTags, ...g.genres])].map((t) => {
        const cls =
          t === "Friend's Pass"
            ? "tag pass"
            : t === "Crossplay" || t === "Split-Screen"
            ? "tag highlight"
            : "tag";
        return `<span class="${cls}">${escapeHtml(t)}</span>`;
      })
    ].join("");

    el.modalSteamBtn.href = steamUrl(g.appid);
    updateModalSaveBtn(appid);

    el.modal.hidden = false;
    document.body.style.overflow = "hidden";
    el.modalCloseBtn.focus();
  }

  function closeModal() {
    el.modal.hidden = true;
    document.body.style.overflow = "";
    state.modalAppId = null;
    if (state.lastFocused && typeof state.lastFocused.focus === "function") {
      state.lastFocused.focus();
    }
  }

  function stepModal(delta) {
    const list = currentFiltered.length > 0 ? currentFiltered : games;
    const idx = list.findIndex((g) => g.appid === state.modalAppId);
    if (idx === -1) return;
    const next = list[(idx + delta + list.length) % list.length];
    openModal(next.appid);
  }

  function resetAllFilters() {
    state.status = "all";
    state.modes.clear();
    state.squad = "any";
    state.genre = "All";
    state.search = "";
    el.searchInput.value = "";
    syncFilterUI();
    render();
  }

  function syncFilterUI() {
    document.querySelectorAll(".nav-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === state.tab);
    });
    document.querySelectorAll("[data-mode]").forEach((b) => {
      b.classList.toggle("active", state.modes.has(b.dataset.mode));
    });
    document.querySelectorAll("[data-squad]").forEach((b) => {
      b.classList.toggle("active", b.dataset.squad === state.squad);
    });
    document.querySelectorAll("[data-status]").forEach((b) => {
      b.classList.toggle("active", b.dataset.status === state.status);
    });
    document.querySelectorAll("[data-genre]").forEach((b) => {
      b.classList.toggle("active", b.dataset.genre === state.genre);
    });
    document.querySelectorAll("[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === state.view);
    });
  }

  // Event Listeners
  function bindEvents() {
    // Nav tabs
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.tab !== "saved" && state.sharedIds) {
          state.sharedIds = null;
          history.replaceState(null, "", window.location.pathname);
        }
        state.tab = btn.dataset.tab;
        syncFilterUI();
        render();
        document.getElementById("catalog").scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    // Search
    el.searchInput.addEventListener("input", () => {
      state.search = el.searchInput.value;
      render();
    });

    // Sort
    el.sortSelect.addEventListener("change", () => {
      state.sort = el.sortSelect.value;
      render();
    });

    // View toggle
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.view = btn.dataset.view;
        syncFilterUI();
        render();
      });
    });

    // Co-op modes (multi-toggle)
    document.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.mode;
        if (state.modes.has(m)) state.modes.delete(m);
        else state.modes.add(m);
        syncFilterUI();
        render();
      });
    });

    // Squad size
    document.querySelectorAll("[data-squad]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.squad = btn.dataset.squad;
        syncFilterUI();
        render();
      });
    });

    // Status
    document.querySelectorAll("[data-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.status = btn.dataset.status;
        syncFilterUI();
        render();
      });
    });

    // Genres
    document.querySelectorAll("[data-genre]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.genre = btn.dataset.genre;
        syncFilterUI();
        render();
      });
    });

    // Reset buttons
    el.clearFiltersBtn.addEventListener("click", resetAllFilters);
    el.emptyResetBtn.addEventListener("click", () => {
      state.tab = "all";
      resetAllFilters();
    });

    // Hero buttons
    el.heroDetailsBtn.addEventListener("click", () => {
      const g = featuredGames[state.heroIndex];
      if (g) openModal(g.appid);
    });
    el.heroSaveBtn.addEventListener("click", () => {
      const g = featuredGames[state.heroIndex];
      if (g) toggleSave(g.appid);
    });
    el.heroSwitcher.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-hero-idx]");
      if (!btn) return;
      state.heroIndex = Number(btn.dataset.heroIdx);
      renderHero();
      startHeroRotation();
    });

    // Spin for tonight
    el.spinBtn.addEventListener("click", () => {
      const pool = currentFiltered.length > 0 ? currentFiltered : games;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (pick) {
        openModal(pick.appid);
        showToast(`Tonight's pick: ${pick.name}`);
      }
    });

    // Card & section jump clicks (delegation)
    el.gamesContainer.addEventListener("click", (e) => {
      const jumpBtn = e.target.closest("[data-jump-tab]");
      if (jumpBtn) {
        state.tab = jumpBtn.dataset.jumpTab;
        syncFilterUI();
        render();
        document.getElementById("catalog").scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const saveBtn = e.target.closest("[data-save-appid]");
      if (saveBtn) {
        e.stopPropagation();
        toggleSave(Number(saveBtn.dataset.saveAppid));
        return;
      }
      const card = e.target.closest("[data-appid]");
      if (card) openModal(Number(card.dataset.appid));
    });

    el.gamesContainer.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const card = e.target.closest("[data-appid]");
        if (card && !e.target.closest("[data-save-appid]")) {
          e.preventDefault();
          openModal(Number(card.dataset.appid));
        }
      }
    });

    // Saved list utility buttons
    el.importSharedBtn.addEventListener("click", () => {
      if (!state.sharedIds) return;
      state.sharedIds.forEach((id) => state.saved.add(id));
      state.sharedIds = null;
      history.replaceState(null, "", window.location.pathname);
      persistSaved();
      updateHeroSaveButton();
      render();
      showToast("Saved shared games to your Squad List!");
    });

    el.shareListBtn.addEventListener("click", async () => {
      const ids = [...activeSquadSet()];
      if (ids.length === 0) return;
      const base =
        window.location.origin && window.location.origin !== "null"
          ? `${window.location.origin}${window.location.pathname}`
          : window.location.href.split("?")[0];
      const url = `${base}?squad=${ids.join(",")}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Share link copied — send it to your brother!");
      } catch {
        showToast(`Share URL: ${url}`);
      }
    });

    el.copyListBtn.addEventListener("click", async () => {
      const squadSet = activeSquadSet();
      const list = games.filter((g) => squadSet.has(g.appid));
      const shareBase =
        window.location.origin && window.location.origin !== "null"
          ? `${window.location.origin}${window.location.pathname}?squad=${list.map((g) => g.appid).join(",")}`
          : "";
      const lines = [
        "**PC Co-op Squad List (via CO-OP RADAR)**",
        ...list.map((g) => `• ${g.name} (${g.playersLabel} · ${g.price}) — ${steamUrl(g.appid)}`),
        ...(shareBase ? ["", `Open list: ${shareBase}`] : [])
      ];
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        showToast("Copied Squad List for Discord!");
      } catch {
        showToast("Select & copy from your browser");
      }
    });

    el.clearSavedBtn.addEventListener("click", () => {
      if (state.sharedIds) {
        state.sharedIds = null;
        history.replaceState(null, "", window.location.pathname);
        render();
        showToast("Returned to your Squad List");
        return;
      }
      state.saved.clear();
      persistSaved();
      updateHeroSaveButton();
      render();
      showToast("Squad List cleared");
    });

    function applyActionShortcut(action) {
      if (state.sharedIds) {
        state.sharedIds = null;
        history.replaceState(null, "", window.location.pathname);
      }
      const [kind, val] = action.split(":");
      if (kind === "tab") {
        state.tab = val;
        resetAllFilters();
      } else if (kind === "mode") {
        state.tab = "all";
        resetAllFilters();
        state.modes.add(val);
        syncFilterUI();
        render();
      }
      document.getElementById("catalog").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    // Clickable stats strip quick filters
    document.querySelectorAll("[data-stat-action]").forEach((btn) => {
      btn.addEventListener("click", () => applyActionShortcut(btn.dataset.statAction));
    });

    // Footer quick filters
    document.querySelectorAll("[data-quick]").forEach((btn) => {
      btn.addEventListener("click", () => applyActionShortcut(btn.dataset.quick));
    });

    // Modal controls
    el.modalCloseBtn.addEventListener("click", closeModal);
    el.modal.addEventListener("click", (e) => {
      if (e.target === el.modal) closeModal();
    });
    el.modalThumbs.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-thumb-src]");
      if (!btn) return;
      const src = btn.dataset.thumbSrc;
      el.modalMainImg.src = src.replace(".600x338.jpg", ".1920x1080.jpg");
      el.modalThumbs.querySelectorAll(".modal-thumb-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
    el.modalSaveBtn.addEventListener("click", () => {
      if (state.modalAppId !== null) toggleSave(state.modalAppId);
    });
    el.modalCopyBtn.addEventListener("click", async () => {
      if (state.modalAppId === null) return;
      try {
        await navigator.clipboard.writeText(steamUrl(state.modalAppId));
        showToast("Steam link copied!");
      } catch {
        showToast("Link: " + steamUrl(state.modalAppId));
      }
    });
    el.modalPrevBtn.addEventListener("click", () => stepModal(-1));
    el.modalNextBtn.addEventListener("click", () => stepModal(1));

    // Global keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === "Escape" && state.modalAppId !== null) {
        closeModal();
        return;
      }
      if (state.modalAppId !== null) {
        if (e.key === "ArrowLeft") stepModal(-1);
        if (e.key === "ArrowRight") stepModal(1);
        return;
      }
      if ((e.key === "/" || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) && tag !== "INPUT" && tag !== "TEXTAREA") {
        e.preventDefault();
        el.searchInput.focus();
      }
    });
  }

  // Initialize
  applyMetaStamps();
  loadSharedFromUrl();
  persistSaved();
  syncFilterUI();
  renderStats();
  renderHero();
  render();
  bindEvents();
  startHeroRotation();
  if (state.sharedIds && state.sharedIds.size > 0) {
    setTimeout(() => {
      document.getElementById("catalog").scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
  }
})();
