(function () {
  "use strict";

  const STORAGE_KEY = "kiip_vocab_checked_v1";
  const THEME_KEY = "kiip_vocab_theme_v1";
  const STUDY_MODE_KEY = "kiip_vocab_hide_meanings_v1";

  const sections = Array.isArray(window.VOCAB_SECTIONS) ? window.VOCAB_SECTIONS : [];
  const allItems = sections.flatMap((section) => section.items);
  const validIds = new Set(allItems.map((item) => item.id));

  // Application state
  const state = {
    checked: loadCheckedSet(),
    collapsedSections: new Set(),
    filter: "all", // "all" | "unknown" | "known"
    query: "",
    hideMeanings: localStorage.getItem(STUDY_MODE_KEY) === "true",
    theme: loadTheme(),
  };

  // Cached DOM references
  const els = {
    knownCount: document.getElementById("known-count"),
    totalCount: document.getElementById("total-count"),
    progressPct: document.getElementById("progress-pct"),
    progressBar: document.getElementById("progress-bar"),
    progressFill: document.getElementById("progress-fill"),
    countAll: document.getElementById("count-all"),
    countUnknown: document.getElementById("count-unknown"),
    countKnown: document.getElementById("count-known"),
    searchInput: document.getElementById("search-input"),
    searchClear: document.getElementById("search-clear"),
    filterButtons: Array.from(document.querySelectorAll(".filter-btn")),
    studyModeBtn: document.getElementById("study-mode-btn"),
    studyModeLabel: document.getElementById("study-mode-label"),
    sectionNav: document.getElementById("section-nav"),
    sectionsList: document.getElementById("sections-list"),
    resultsBanner: document.getElementById("results-banner"),
    resultsText: document.getElementById("results-text"),
    clearFiltersBtn: document.getElementById("clear-filters-btn"),
    emptyState: document.getElementById("empty-state"),
    emptyTitle: document.getElementById("empty-title"),
    emptyDesc: document.getElementById("empty-desc"),
    emptyResetBtn: document.getElementById("empty-reset-btn"),
    themeBtn: document.getElementById("theme-btn"),
    themeIconSun: document.getElementById("theme-icon-sun"),
    themeIconMoon: document.getElementById("theme-icon-moon"),
    backupBtn: document.getElementById("backup-btn"),
    backupModal: document.getElementById("backup-modal"),
    modalCloseBtn: document.getElementById("modal-close-btn"),
    exportBtn: document.getElementById("export-btn"),
    importBtn: document.getElementById("import-btn"),
    importFileInput: document.getElementById("import-file-input"),
    resetProgressBtn: document.getElementById("reset-progress-btn"),
    toast: document.getElementById("toast"),
  };

  const hasSpeechSynthesis =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance !== "undefined";

  let toastTimer = null;

  // =========================================================================
  // Persistence helpers
  // =========================================================================
  function loadCheckedSet() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((id) => validIds.has(id)));
    } catch {
      return new Set();
    }
  }

  function saveCheckedSet() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(state.checked)));
    } catch {
      showToast("Não foi possível salvar no navegador.");
    }
  }

  function loadTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
    return "light";
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const isDark = theme === "dark";
    els.themeIconSun.hidden = !isDark;
    els.themeIconMoon.hidden = isDark;
    els.themeBtn.setAttribute("aria-label", isDark ? "Mudar para tema claro" : "Mudar para tema escuro");
  }

  function applyStudyMode(enabled) {
    state.hideMeanings = enabled;
    document.body.classList.toggle("hide-meanings", enabled);
    localStorage.setItem(STUDY_MODE_KEY, String(enabled));
    els.studyModeBtn.setAttribute("aria-pressed", String(enabled));
    els.studyModeLabel.textContent = enabled ? "Mostrar traduções" : "Ocultar traduções";
  }

  // =========================================================================
  // Text normalization for accent-insensitive Portuguese search
  // =========================================================================
  function normalizeText(value) {
    return String(value)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function matchesFilters(item) {
    const isKnown = state.checked.has(item.id);
    if (state.filter === "known" && !isKnown) return false;
    if (state.filter === "unknown" && isKnown) return false;

    if (state.query) {
      const q = normalizeText(state.query);
      const koNorm = normalizeText(item.ko);
      const ptNorm = normalizeText(item.pt);
      return koNorm.includes(q) || ptNorm.includes(q);
    }
    return true;
  }

  // =========================================================================
  // Audio pronunciation (Korean TTS via browser Web Speech API)
  // =========================================================================
  function speakKorean(text, btn) {
    if (!hasSpeechSynthesis) return;
    window.speechSynthesis.cancel();
    document.querySelectorAll(".word-mini-btn.is-speaking").forEach((el) => {
      el.classList.remove("is-speaking");
    });

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ko-KR";
    utterance.rate = 0.92;

    const voices = window.speechSynthesis.getVoices();
    const koVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("ko"));
    if (koVoice) utterance.voice = koVoice;

    btn.classList.add("is-speaking");
    utterance.onend = () => btn.classList.remove("is-speaking");
    utterance.onerror = () => btn.classList.remove("is-speaking");

    window.speechSynthesis.speak(utterance);
  }

  // =========================================================================
  // UI Rendering
  // =========================================================================
  function updateProgressUI() {
    const total = allItems.length;
    const known = state.checked.size;
    const unknown = total - known;
    const pct = total > 0 ? Math.round((known / total) * 100) : 0;

    els.knownCount.textContent = String(known);
    els.totalCount.textContent = String(total);
    els.progressPct.textContent = `${pct}%`;
    els.progressBar.setAttribute("aria-valuenow", String(pct));
    els.progressFill.style.width = `${pct}%`;

    els.countAll.textContent = String(total);
    els.countUnknown.textContent = String(unknown);
    els.countKnown.textContent = String(known);
  }

  function renderSectionNav() {
    const frag = document.createDocumentFragment();

    sections.forEach((section) => {
      const total = section.items.length;
      const known = section.items.reduce((acc, item) => acc + (state.checked.has(item.id) ? 1 : 0), 0);
      const isDone = total > 0 && known === total;

      const link = document.createElement("a");
      link.href = `#${section.id}`;
      link.className = "section-pill" + (isDone ? " section-pill--done" : "");
      link.dataset.sectionId = section.id;

      const titleSpan = document.createElement("span");
      titleSpan.textContent = section.shortTitle || section.title;

      const countSpan = document.createElement("span");
      countSpan.className = "section-pill-count";
      countSpan.textContent = `${known}/${total}`;

      link.append(titleSpan, countSpan);
      frag.appendChild(link);
    });

    els.sectionNav.innerHTML = "";
    els.sectionNav.appendChild(frag);
  }

  function createCheckSvg() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
  }

  function createChevronSvg() {
    return `<svg class="section-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;
  }

  function createSpeakerSvg() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  }

  function createEyeSvg() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
  }

  function renderSections() {
    const frag = document.createDocumentFragment();
    let visibleCount = 0;

    sections.forEach((section) => {
      const visibleItems = section.items.filter(matchesFilters);
      if (visibleItems.length === 0) return;

      visibleCount += visibleItems.length;

      const totalInSection = section.items.length;
      const knownInSection = section.items.reduce(
        (acc, item) => acc + (state.checked.has(item.id) ? 1 : 0),
        0
      );
      const allKnownInSection = totalInSection > 0 && knownInSection === totalInSection;
      const isCollapsed = state.collapsedSections.has(section.id) && !state.query;

      const sectionEl = document.createElement("section");
      sectionEl.className = "vocab-section" + (isCollapsed ? " is-collapsed" : "");
      sectionEl.id = section.id;

      // Section Header
      const header = document.createElement("div");
      header.className = "section-header";

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "section-toggle";
      toggleBtn.setAttribute("aria-expanded", String(!isCollapsed));
      toggleBtn.innerHTML = createChevronSvg();

      const h2 = document.createElement("h2");
      h2.className = "section-title";
      h2.textContent = section.title;
      toggleBtn.appendChild(h2);

      toggleBtn.addEventListener("click", () => {
        if (state.collapsedSections.has(section.id)) {
          state.collapsedSections.delete(section.id);
        } else {
          state.collapsedSections.add(section.id);
        }
        renderSections();
      });

      const meta = document.createElement("div");
      meta.className = "section-meta";

      const badge = document.createElement("span");
      badge.className = "section-badge" + (allKnownInSection ? " section-badge--done" : "");
      badge.textContent = `${knownInSection} / ${totalInSection}`;

      const bulkBtn = document.createElement("button");
      bulkBtn.type = "button";
      bulkBtn.className = "section-action-btn";
      bulkBtn.textContent = allKnownInSection ? "Desmarcar seção" : "Marcar seção";
      bulkBtn.addEventListener("click", () => {
        if (allKnownInSection) {
          section.items.forEach((item) => state.checked.delete(item.id));
          showToast(`Seção "${section.shortTitle}" desmarcada.`);
        } else {
          section.items.forEach((item) => state.checked.add(item.id));
          showToast(`Seção "${section.shortTitle}" marcada como conhecida!`);
        }
        saveCheckedSet();
        renderAll();
      });

      meta.append(badge, bulkBtn);
      header.append(toggleBtn, meta);

      // Word Grid
      const ul = document.createElement("ul");
      ul.className = "word-grid";

      visibleItems.forEach((item) => {
        const isChecked = state.checked.has(item.id);

        const li = document.createElement("li");
        li.className = "word-item" + (isChecked ? " is-checked" : "");
        li.dataset.wordId = item.id;

        const label = document.createElement("label");
        label.className = "word-label";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "word-checkbox";
        checkbox.id = `chk-${item.id}`;
        checkbox.checked = isChecked;

        checkbox.addEventListener("change", () => {
          if (checkbox.checked) {
            state.checked.add(item.id);
          } else {
            state.checked.delete(item.id);
          }
          saveCheckedSet();
          updateProgressUI();
          renderSectionNav();

          // If filtering by known/unknown, re-render smoothly so item leaves the filtered view
          if (state.filter !== "all") {
            renderSections();
          } else {
            li.classList.toggle("is-checked", checkbox.checked);
            const updatedKnown = section.items.reduce(
              (acc, w) => acc + (state.checked.has(w.id) ? 1 : 0),
              0
            );
            const updatedAll = updatedKnown === totalInSection;
            badge.textContent = `${updatedKnown} / ${totalInSection}`;
            badge.classList.toggle("section-badge--done", updatedAll);
            bulkBtn.textContent = updatedAll ? "Desmarcar seção" : "Marcar seção";
          }
        });

        const box = document.createElement("span");
        box.className = "checkbox-box";
        box.innerHTML = createCheckSvg();

        const textWrap = document.createElement("span");
        textWrap.className = "word-text";

        const koSpan = document.createElement("span");
        koSpan.className = "word-ko";
        koSpan.lang = "ko";
        koSpan.textContent = item.ko;

        const ptSpan = document.createElement("span");
        ptSpan.className = "word-pt";
        ptSpan.textContent = item.pt;

        textWrap.append(koSpan, ptSpan);
        label.append(checkbox, box, textWrap);

        const actions = document.createElement("div");
        actions.className = "word-actions";

        // Peek button for touch devices in "Ocultar traduções" mode
        const peekBtn = document.createElement("button");
        peekBtn.type = "button";
        peekBtn.className = "word-mini-btn peek-btn";
        peekBtn.setAttribute("aria-label", `Revelar tradução de ${item.ko}`);
        peekBtn.title = "Revelar tradução";
        peekBtn.innerHTML = createEyeSvg();
        peekBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          li.classList.toggle("is-peeked");
        });
        actions.appendChild(peekBtn);

        if (hasSpeechSynthesis) {
          const audioBtn = document.createElement("button");
          audioBtn.type = "button";
          audioBtn.className = "word-mini-btn";
          audioBtn.setAttribute("aria-label", `Ouvir pronúncia de ${item.ko}`);
          audioBtn.title = "Ouvir pronúncia";
          audioBtn.innerHTML = createSpeakerSvg();
          audioBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            speakKorean(item.ko, audioBtn);
          });
          actions.appendChild(audioBtn);
        }

        li.append(label, actions);
        ul.appendChild(li);
      });

      sectionEl.append(header, ul);
      frag.appendChild(sectionEl);
    });

    els.sectionsList.innerHTML = "";
    els.sectionsList.appendChild(frag);

    const isFiltered = state.filter !== "all" || Boolean(state.query);
    els.resultsBanner.hidden = !isFiltered || visibleCount === 0;
    if (!els.resultsBanner.hidden) {
      const plural = visibleCount === 1 ? "palavra encontrada" : "palavras encontradas";
      els.resultsText.textContent = `Mostrando ${visibleCount} ${plural}.`;
    }

    els.emptyState.hidden = visibleCount > 0;
    if (visibleCount === 0) {
      if (state.filter === "unknown" && !state.query && state.checked.size === allItems.length) {
        els.emptyTitle.textContent = "Parabéns! Você marcou todas as palavras!";
        els.emptyDesc.textContent = "Todas as 374 palavras desta lista já estão marcadas como conhecidas.";
      } else if (state.filter === "known" && !state.query && state.checked.size === 0) {
        els.emptyTitle.textContent = "Nenhuma palavra marcada ainda";
        els.emptyDesc.textContent = "Volte para \"Todas\" e marque as palavras que você já conhece.";
      } else {
        els.emptyTitle.textContent = "Nenhuma palavra encontrada";
        els.emptyDesc.textContent = "Tente outro termo de busca ou limpe os filtros.";
      }
    }
  }

  function renderAll() {
    updateProgressUI();
    renderSectionNav();
    renderSections();
  }

  // =========================================================================
  // Toast & Modal helpers
  // =========================================================================
  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove("is-visible");
    }, 2600);
  }

  function openModal() {
    els.backupModal.hidden = false;
    els.modalCloseBtn.focus();
  }

  function closeModal() {
    els.backupModal.hidden = true;
    els.backupBtn.focus();
  }

  function resetFilters() {
    state.query = "";
    state.filter = "all";
    els.searchInput.value = "";
    els.searchClear.hidden = true;
    els.filterButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === "all"));
    });
    renderSections();
  }

  // =========================================================================
  // Event Listeners
  // =========================================================================
  els.searchInput.addEventListener("input", () => {
    state.query = els.searchInput.value;
    els.searchClear.hidden = state.query.length === 0;
    renderSections();
  });

  els.searchClear.addEventListener("click", () => {
    state.query = "";
    els.searchInput.value = "";
    els.searchClear.hidden = true;
    els.searchInput.focus();
    renderSections();
  });

  els.filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter;
      els.filterButtons.forEach((other) => {
        other.setAttribute("aria-pressed", String(other === btn));
      });
      renderSections();
    });
  });

  els.studyModeBtn.addEventListener("click", () => {
    applyStudyMode(!state.hideMeanings);
  });

  els.themeBtn.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  els.clearFiltersBtn.addEventListener("click", resetFilters);
  els.emptyResetBtn.addEventListener("click", resetFilters);

  // Backup modal events
  els.backupBtn.addEventListener("click", openModal);
  els.modalCloseBtn.addEventListener("click", closeModal);
  els.backupModal.addEventListener("click", (e) => {
    if (e.target === els.backupModal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !els.backupModal.hidden) closeModal();
  });

  els.exportBtn.addEventListener("click", () => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      knownCount: state.checked.size,
      totalCount: allItems.length,
      checkedIds: Array.from(state.checked),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `vocabulario-coreano-progresso-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Backup exportado com sucesso!");
  });

  els.importBtn.addEventListener("click", () => {
    els.importFileInput.value = "";
    els.importFileInput.click();
  });

  els.importFileInput.addEventListener("change", () => {
    const file = els.importFileInput.files && els.importFileInput.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const ids = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed.checkedIds)
          ? parsed.checkedIds
          : null;
        if (!ids) throw new Error("Formato inválido");

        state.checked = new Set(ids.filter((id) => validIds.has(id)));
        saveCheckedSet();
        renderAll();
        closeModal();
        showToast(`Progresso restaurado (${state.checked.size} palavras).`);
      } catch {
        showToast("Arquivo de backup inválido.");
      }
    };
    reader.readAsText(file);
  });

  els.resetProgressBtn.addEventListener("click", () => {
    if (state.checked.size === 0) {
      showToast("Nenhuma palavra marcada para zerar.");
      return;
    }
    const confirmed = window.confirm(
      `Deseja desmarcar todas as ${state.checked.size} palavras conhecidas? Esta ação não pode ser desfeita.`
    );
    if (!confirmed) return;

    state.checked.clear();
    saveCheckedSet();
    renderAll();
    closeModal();
    showToast("Todas as marcações foram zeradas.");
  });

  // Ensure voices are preloaded on browsers that populate them asynchronously
  if (hasSpeechSynthesis && typeof window.speechSynthesis.onvoiceschanged !== "undefined") {
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  // Initialize
  applyTheme(state.theme);
  applyStudyMode(state.hideMeanings);
  renderAll();
})();
