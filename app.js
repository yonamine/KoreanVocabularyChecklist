(function () {
  "use strict";

  const STORAGE_KEY_V1 = "kiip_vocab_checked_v1";
  const STORAGE_KEY_V2 = "kiip_vocab_state_v2";
  const THEME_KEY = "kiip_vocab_theme_v1";
  const STUDY_MODE_KEY = "kiip_vocab_hide_meanings_v1";
  const GIST_CONFIG_KEY = "kiip_vocab_gist_sync_v1";

  const GITHUB_API_BASE = "https://api.github.com";
  const GIST_FILENAME = "korean-vocab-checklist-progress.json";
  const GIST_DESCRIPTION = "Korean Vocabulary Checklist — Progresso (사회통합프로그램)";
  const SYNC_DEBOUNCE_MS = 2200;

  const sections = Array.isArray(window.VOCAB_SECTIONS) ? window.VOCAB_SECTIONS : [];
  const allItems = sections.flatMap((section) => section.items);
  const validIds = new Set(allItems.map((item) => item.id));

  // Application state
  const state = {
    entries: loadProgressEntries(), // { [wordId]: { c: boolean, t: number } }
    checked: new Set(),
    collapsedSections: new Set(),
    filter: "all", // "all" | "unknown" | "known"
    query: "",
    hideMeanings: localStorage.getItem(STUDY_MODE_KEY) === "true",
    theme: loadTheme(),
    gist: loadGistConfig(), // { token, gistId, gistUrl, lastSyncedAt } | null
    syncStatus: "disconnected", // "disconnected" | "synced" | "syncing" | "error"
  };

  rebuildCheckedSet();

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
    // Backup modal
    backupBtn: document.getElementById("backup-btn"),
    backupModal: document.getElementById("backup-modal"),
    modalCloseBtn: document.getElementById("modal-close-btn"),
    exportBtn: document.getElementById("export-btn"),
    importBtn: document.getElementById("import-btn"),
    importFileInput: document.getElementById("import-file-input"),
    resetProgressBtn: document.getElementById("reset-progress-btn"),
    // Sync modal
    syncBtn: document.getElementById("sync-btn"),
    syncDot: document.getElementById("sync-dot"),
    syncBtnLabel: document.getElementById("sync-btn-label"),
    syncModal: document.getElementById("sync-modal"),
    syncModalCloseBtn: document.getElementById("sync-modal-close-btn"),
    syncAlert: document.getElementById("sync-alert"),
    syncSetupView: document.getElementById("sync-setup-view"),
    syncTokenInput: document.getElementById("sync-token-input"),
    toggleTokenVisibility: document.getElementById("toggle-token-visibility"),
    syncGistIdInput: document.getElementById("sync-gist-id-input"),
    syncConnectBtn: document.getElementById("sync-connect-btn"),
    syncConnectedView: document.getElementById("sync-connected-view"),
    syncConnectedBadge: document.getElementById("sync-connected-badge"),
    syncLastTime: document.getElementById("sync-last-time"),
    syncGistLink: document.getElementById("sync-gist-link"),
    syncNowBtn: document.getElementById("sync-now-btn"),
    syncDisconnectBtn: document.getElementById("sync-disconnect-btn"),
    toast: document.getElementById("toast"),
  };

  const hasSpeechSynthesis =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance !== "undefined";

  let toastTimer = null;
  let syncDebounceTimer = null;
  let syncInFlight = false;
  let pendingResync = false;

  // =========================================================================
  // Progress data model & local persistence (v2 with automatic v1 migration)
  // =========================================================================
  function sanitizeEntries(rawItems) {
    const result = {};
    if (!rawItems || typeof rawItems !== "object") return result;

    Object.keys(rawItems).forEach((id) => {
      if (!validIds.has(id)) return;
      const entry = rawItems[id];
      if (entry && typeof entry === "object") {
        const checked = Boolean(entry.c);
        const ts = Number(entry.t);
        result[id] = {
          c: checked,
          t: Number.isFinite(ts) && ts > 0 ? ts : 1,
        };
      }
    });
    return result;
  }

  function parseProgressPayload(parsed) {
    if (!parsed) return null;

    if (Array.isArray(parsed)) {
      const entries = {};
      parsed.forEach((id) => {
        if (validIds.has(id)) entries[id] = { c: true, t: 1 };
      });
      return entries;
    }

    if (typeof parsed !== "object") return null;

    if (parsed.items && typeof parsed.items === "object") {
      return sanitizeEntries(parsed.items);
    }

    if (Array.isArray(parsed.checkedIds)) {
      const fallbackTs = Date.parse(parsed.updatedAt || parsed.exportedAt || "") || 1;
      const entries = {};
      parsed.checkedIds.forEach((id) => {
        if (validIds.has(id)) entries[id] = { c: true, t: fallbackTs };
      });
      return entries;
    }

    return null;
  }

  function loadProgressEntries() {
    try {
      const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        const entries = parseProgressPayload(parsed);
        if (entries) return entries;
      }

      // Migrate from v1 checkedIds array if present
      const rawV1 = localStorage.getItem(STORAGE_KEY_V1);
      if (rawV1) {
        const parsedV1 = JSON.parse(rawV1);
        if (Array.isArray(parsedV1)) {
          const now = Date.now();
          const migrated = {};
          parsedV1.forEach((id) => {
            if (validIds.has(id)) migrated[id] = { c: true, t: now };
          });
          return migrated;
        }
      }
    } catch {
      // Ignore corrupt storage
    }
    return {};
  }

  function rebuildCheckedSet() {
    const next = new Set();
    Object.keys(state.entries).forEach((id) => {
      if (state.entries[id] && state.entries[id].c) {
        next.add(id);
      }
    });
    state.checked = next;
  }

  function buildProgressPayload() {
    const checkedIds = Array.from(state.checked).sort();
    return {
      version: 2,
      app: "KoreanVocabularyChecklist",
      updatedAt: new Date().toISOString(),
      knownCount: checkedIds.length,
      totalCount: allItems.length,
      checkedIds,
      items: state.entries,
    };
  }

  function saveProgressLocal() {
    try {
      localStorage.setItem(STORAGE_KEY_V2, JSON.stringify({ version: 2, items: state.entries }));
      localStorage.setItem(STORAGE_KEY_V1, JSON.stringify(Array.from(state.checked)));
    } catch {
      showToast("Não foi possível salvar no navegador.");
    }
  }

  function setWordsChecked(ids, checked) {
    const now = Date.now();
    ids.forEach((id) => {
      if (!validIds.has(id)) return;
      state.entries[id] = { c: Boolean(checked), t: now };
      if (checked) {
        state.checked.add(id);
      } else {
        state.checked.delete(id);
      }
    });
    saveProgressLocal();
    scheduleGistSync();
  }

  function mergeEntries(localEntries, remoteEntries) {
    const merged = {};
    const allKeys = new Set([...Object.keys(localEntries), ...Object.keys(remoteEntries)]);
    let changedLocal = false;
    let changedRemote = false;

    allKeys.forEach((id) => {
      if (!validIds.has(id)) return;
      const loc = localEntries[id];
      const rem = remoteEntries[id];

      if (loc && !rem) {
        merged[id] = { c: loc.c, t: loc.t };
        changedRemote = true;
      } else if (!loc && rem) {
        merged[id] = { c: rem.c, t: rem.t };
        changedLocal = true;
      } else if (loc && rem) {
        if (loc.t > rem.t) {
          merged[id] = { c: loc.c, t: loc.t };
          if (loc.c !== rem.c || loc.t !== rem.t) changedRemote = true;
        } else if (rem.t > loc.t) {
          merged[id] = { c: rem.c, t: rem.t };
          if (loc.c !== rem.c || loc.t !== rem.t) changedLocal = true;
        } else {
          // Tie-breaker: prefer checked
          const chosen = loc.c || rem.c;
          merged[id] = { c: chosen, t: loc.t };
          if (chosen !== loc.c) changedLocal = true;
          if (chosen !== rem.c) changedRemote = true;
        }
      }
    });

    return { merged, changedLocal, changedRemote };
  }

  // =========================================================================
  // Theme & Study Mode
  // =========================================================================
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
  // GitHub Gist Sync Engine
  // =========================================================================
  function loadGistConfig() {
    try {
      const raw = localStorage.getItem(GIST_CONFIG_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.token === "string" && parsed.token.trim()) {
        return {
          token: parsed.token.trim(),
          gistId: typeof parsed.gistId === "string" ? parsed.gistId.trim() : "",
          gistUrl: typeof parsed.gistUrl === "string" ? parsed.gistUrl : "",
          lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : "",
        };
      }
    } catch {
      // Ignore corrupt config
    }
    return null;
  }

  function saveGistConfig(config) {
    state.gist = config;
    try {
      if (config) {
        localStorage.setItem(GIST_CONFIG_KEY, JSON.stringify(config));
      } else {
        localStorage.removeItem(GIST_CONFIG_KEY);
      }
    } catch {
      showToast("Não foi possível salvar a configuração de sincronização.");
    }
  }

  function formatSyncTime(isoString) {
    if (!isoString) return "Ainda não sincronizado";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "Sincronizado";
    return (
      "Última sincronização: " +
      date.toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    );
  }

  function setSyncStatus(status, customLabel) {
    state.syncStatus = status;
    els.syncDot.setAttribute("data-status", status);

    if (customLabel) {
      els.syncBtnLabel.textContent = customLabel;
    } else if (status === "synced") {
      els.syncBtnLabel.textContent = "Sincronizado";
    } else if (status === "syncing") {
      els.syncBtnLabel.textContent = "Sincronizando...";
    } else if (status === "error") {
      els.syncBtnLabel.textContent = "Erro de sync";
    } else {
      els.syncBtnLabel.textContent = "Sincronizar";
    }

    updateSyncModalView();
  }

  function showSyncAlert(message, type) {
    if (!message) {
      els.syncAlert.hidden = true;
      els.syncAlert.textContent = "";
      els.syncAlert.className = "sync-alert";
      return;
    }
    els.syncAlert.textContent = message;
    els.syncAlert.className = `sync-alert sync-alert--${type || "error"}`;
    els.syncAlert.hidden = false;
  }

  function updateSyncModalView() {
    const isConnected = Boolean(state.gist && state.gist.token && state.gist.gistId);
    els.syncSetupView.hidden = isConnected;
    els.syncConnectedView.hidden = !isConnected;

    if (isConnected) {
      els.syncLastTime.textContent = formatSyncTime(state.gist.lastSyncedAt);
      const url = state.gist.gistUrl || `https://gist.github.com/${state.gist.gistId}`;
      els.syncGistLink.href = url;
      els.syncGistLink.textContent = state.gist.gistId.slice(0, 12) + "... ↗";
      els.syncConnectedBadge.textContent =
        state.syncStatus === "syncing"
          ? "Sincronizando..."
          : state.syncStatus === "error"
          ? "Atenção"
          : "Conectado";
    }
  }

  async function githubRequest(path, token, options = {}) {
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (options.body) {
      headers["Content-Type"] = "application/json";
    }

    let response;
    try {
      response = await fetch(`${GITHUB_API_BASE}${path}`, {
        method: options.method || "GET",
        headers,
        body: options.body,
        cache: "no-store",
        keepalive: Boolean(options.keepalive),
      });
    } catch {
      const err = new Error("Sem conexão com o GitHub. Suas alterações continuam salvas localmente.");
      err.code = "NETWORK";
      throw err;
    }

    if (!response.ok) {
      let apiMsg = "";
      try {
        const errBody = await response.json();
        apiMsg = errBody && errBody.message ? errBody.message : "";
      } catch {
        // Ignore parse error
      }

      const err = new Error(friendlyGitHubError(response.status, apiMsg));
      err.status = response.status;
      throw err;
    }

    return response.json();
  }

  function friendlyGitHubError(status, apiMsg) {
    if (status === 401) {
      return "Token inválido ou expirado. Verifique o token no GitHub e tente novamente.";
    }
    if (status === 403) {
      return "Sem permissão para acessar Gists (ou limite da API atingido). Confirme se marcou o escopo 'gist' ao criar o token.";
    }
    if (status === 404) {
      return "Gist não encontrado. Verifique o ID informado ou desconecte para criar um novo Gist secreto.";
    }
    if (status === 422) {
      return "O GitHub recusou os dados enviados. Tente novamente.";
    }
    return apiMsg ? `Erro do GitHub (${status}): ${apiMsg}` : `Erro ao falar com o GitHub (HTTP ${status}).`;
  }

  async function findExistingGist(token) {
    const gists = await githubRequest("/gists?per_page=100", token);
    if (!Array.isArray(gists)) return null;
    return gists.find((g) => g && g.files && Object.prototype.hasOwnProperty.call(g.files, GIST_FILENAME)) || null;
  }

  async function readGistEntries(gist, token) {
    const file = gist && gist.files ? gist.files[GIST_FILENAME] : null;
    if (!file) return {};

    let content = file.content;
    if ((file.truncated || typeof content !== "string") && file.raw_url) {
      const rawRes = await fetch(file.raw_url, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (rawRes.ok) {
        content = await rawRes.text();
      }
    }

    if (!content) return {};
    try {
      const parsed = JSON.parse(content);
      return parseProgressPayload(parsed) || {};
    } catch {
      return {};
    }
  }

  async function createSecretGist(token) {
    const payload = buildProgressPayload();
    return githubRequest("/gists", token, {
      method: "POST",
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        public: false,
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payload, null, 2),
          },
        },
      }),
    });
  }

  async function patchSecretGist(token, gistId, keepalive = false) {
    const payload = buildProgressPayload();
    return githubRequest(`/gists/${encodeURIComponent(gistId)}`, token, {
      method: "PATCH",
      keepalive,
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payload, null, 2),
          },
        },
      }),
    });
  }

  async function connectAndSync(token, manualGistId) {
    const cleanToken = token.trim();
    const cleanGistId = (manualGistId || "").trim();
    if (!cleanToken) {
      showSyncAlert("Cole o seu Personal Access Token do GitHub para continuar.", "error");
      els.syncTokenInput.focus();
      return;
    }

    showSyncAlert("");
    setSyncStatus("syncing");
    els.syncConnectBtn.disabled = true;
    els.syncConnectBtn.textContent = "Conectando...";

    try {
      let gist = null;

      if (cleanGistId) {
        gist = await githubRequest(`/gists/${encodeURIComponent(cleanGistId)}`, cleanToken);
      } else {
        const summary = await findExistingGist(cleanToken);
        if (summary && summary.id) {
          gist = await githubRequest(`/gists/${encodeURIComponent(summary.id)}`, cleanToken);
        }
      }

      let createdNew = false;

      if (gist && gist.id) {
        const remoteEntries = await readGistEntries(gist, cleanToken);
        const { merged, changedLocal, changedRemote } = mergeEntries(state.entries, remoteEntries);

        if (changedLocal) {
          state.entries = merged;
          rebuildCheckedSet();
          saveProgressLocal();
          renderAll();
        }

        if (changedRemote || !gist.files || !gist.files[GIST_FILENAME]) {
          gist = await patchSecretGist(cleanToken, gist.id);
        }
      } else {
        gist = await createSecretGist(cleanToken);
        createdNew = true;
      }

      saveGistConfig({
        token: cleanToken,
        gistId: gist.id,
        gistUrl: gist.html_url || `https://gist.github.com/${gist.id}`,
        lastSyncedAt: new Date().toISOString(),
      });

      els.syncTokenInput.value = "";
      els.syncGistIdInput.value = "";
      setSyncStatus("synced");
      showSyncAlert(
        createdNew
          ? "Gist secreto criado e progresso salvo com sucesso!"
          : `Conectado ao seu Gist secreto! (${state.checked.size} palavras marcadas)`,
        "success"
      );
      showToast(createdNew ? "Gist secreto criado e sincronizado!" : "Sincronizado com seu Gist!");
    } catch (err) {
      setSyncStatus("disconnected");
      showSyncAlert(err.message || "Não foi possível conectar ao GitHub.", "error");
    } finally {
      els.syncConnectBtn.disabled = false;
      els.syncConnectBtn.textContent = "Conectar e sincronizar";
    }
  }

  async function syncWithGist({ quiet = false } = {}) {
    if (!state.gist || !state.gist.token || !state.gist.gistId) return;

    if (syncInFlight) {
      pendingResync = true;
      return;
    }

    syncInFlight = true;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
    setSyncStatus("syncing");
    els.syncNowBtn.disabled = true;

    try {
      const gist = await githubRequest(`/gists/${encodeURIComponent(state.gist.gistId)}`, state.gist.token);
      const remoteEntries = await readGistEntries(gist, state.gist.token);
      const { merged, changedLocal, changedRemote } = mergeEntries(state.entries, remoteEntries);

      if (changedLocal) {
        state.entries = merged;
        rebuildCheckedSet();
        saveProgressLocal();
        renderAll();
      }

      if (changedRemote || !gist.files || !gist.files[GIST_FILENAME]) {
        await patchSecretGist(state.gist.token, state.gist.gistId);
      }

      saveGistConfig({
        ...state.gist,
        gistUrl: gist.html_url || state.gist.gistUrl,
        lastSyncedAt: new Date().toISOString(),
      });

      setSyncStatus("synced");
      showSyncAlert("");
      if (!quiet) {
        showToast("Progresso sincronizado com o Gist!");
      }
    } catch (err) {
      setSyncStatus("error");
      if (!quiet) {
        showSyncAlert(err.message || "Falha ao sincronizar com o Gist.", "error");
        showToast("Erro ao sincronizar com o GitHub Gist.");
      }
    } finally {
      syncInFlight = false;
      els.syncNowBtn.disabled = false;
      if (pendingResync) {
        pendingResync = false;
        syncWithGist({ quiet: true });
      }
    }
  }

  function scheduleGistSync() {
    if (!state.gist || !state.gist.token || !state.gist.gistId) return;
    setSyncStatus("syncing", "Salvando...");
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncDebounceTimer = null;
      syncWithGist({ quiet: true });
    }, SYNC_DEBOUNCE_MS);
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
        const ids = section.items.map((item) => item.id);
        setWordsChecked(ids, !allKnownInSection);
        showToast(
          allKnownInSection
            ? `Seção "${section.shortTitle}" desmarcada.`
            : `Seção "${section.shortTitle}" marcada como conhecida!`
        );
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
          setWordsChecked([item.id], checkbox.checked);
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
        els.emptyDesc.textContent = 'Volte para "Todas" e marque as palavras que você já conhece.';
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
    }, 2800);
  }

  function openBackupModal() {
    els.backupModal.hidden = false;
    els.modalCloseBtn.focus();
  }

  function closeBackupModal() {
    els.backupModal.hidden = true;
    els.backupBtn.focus();
  }

  function openSyncModal() {
    showSyncAlert("");
    updateSyncModalView();
    els.syncModal.hidden = false;
    if (!els.syncSetupView.hidden) {
      els.syncTokenInput.focus();
    } else {
      els.syncModalCloseBtn.focus();
    }
  }

  function closeSyncModal() {
    els.syncModal.hidden = true;
    els.syncBtn.focus();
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

  // Sync modal events
  els.syncBtn.addEventListener("click", openSyncModal);
  els.syncModalCloseBtn.addEventListener("click", closeSyncModal);
  els.syncModal.addEventListener("click", (e) => {
    if (e.target === els.syncModal) closeSyncModal();
  });

  els.toggleTokenVisibility.addEventListener("click", () => {
    const isPassword = els.syncTokenInput.type === "password";
    els.syncTokenInput.type = isPassword ? "text" : "password";
  });

  els.syncSetupView.addEventListener("submit", (e) => {
    e.preventDefault();
    connectAndSync(els.syncTokenInput.value, els.syncGistIdInput.value);
  });

  els.syncNowBtn.addEventListener("click", () => {
    syncWithGist({ quiet: false });
  });

  els.syncDisconnectBtn.addEventListener("click", () => {
    const confirmed = window.confirm(
      "Desconectar a sincronização com o GitHub Gist neste navegador? Suas marcações locais e o seu Gist secreto não serão apagados."
    );
    if (!confirmed) return;

    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
    saveGistConfig(null);
    setSyncStatus("disconnected");
    showSyncAlert("");
    showToast("Sincronização desconectada deste navegador.");
  });

  // Backup modal events
  els.backupBtn.addEventListener("click", openBackupModal);
  els.modalCloseBtn.addEventListener("click", closeBackupModal);
  els.backupModal.addEventListener("click", (e) => {
    if (e.target === els.backupModal) closeBackupModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.syncModal.hidden) closeSyncModal();
      if (!els.backupModal.hidden) closeBackupModal();
    }
  });

  els.exportBtn.addEventListener("click", () => {
    const payload = buildProgressPayload();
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
        const importedEntries = parseProgressPayload(parsed);
        if (!importedEntries) throw new Error("Formato inválido");

        const now = Date.now();
        const nextEntries = {};
        // Mark imported checked words with current timestamp and explicitly uncheck others
        allItems.forEach((item) => {
          const entry = importedEntries[item.id];
          if (entry && entry.c) {
            nextEntries[item.id] = { c: true, t: now };
          } else if (state.entries[item.id] && state.entries[item.id].c) {
            nextEntries[item.id] = { c: false, t: now };
          }
        });

        state.entries = nextEntries;
        rebuildCheckedSet();
        saveProgressLocal();
        scheduleGistSync();
        renderAll();
        closeBackupModal();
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

    const checkedIds = Array.from(state.checked);
    setWordsChecked(checkedIds, false);
    renderAll();
    closeBackupModal();
    showToast("Todas as marcações foram zeradas.");
  });

  // Flush pending debounced sync when user switches tabs or closes mobile browser
  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "hidden" &&
      syncDebounceTimer &&
      state.gist &&
      state.gist.token &&
      state.gist.gistId
    ) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
      patchSecretGist(state.gist.token, state.gist.gistId, true).catch(() => {});
    }
  });

  // Ensure voices are preloaded on browsers that populate them asynchronously
  if (hasSpeechSynthesis && typeof window.speechSynthesis.onvoiceschanged !== "undefined") {
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  // Initialize
  applyTheme(state.theme);
  applyStudyMode(state.hideMeanings);
  renderAll();

  if (state.gist && state.gist.token && state.gist.gistId) {
    setSyncStatus("synced");
    syncWithGist({ quiet: true });
  } else {
    setSyncStatus("disconnected");
  }
})();
