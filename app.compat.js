(async function () {
  "use strict";

  var cfg = window.PSX_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var status = function (text) {
    var el = $("runtimeStatus");
    if (el) el.textContent = text;
  };
  var setLibraryStatus = function (text, error) {
    var el = $("libraryStatus");
    if (!el) return;
    el.textContent = text;
    if (error) el.classList.add("error");
    else el.classList.remove("error");
  };

  function clearEl(el) {
    while (el && el.firstChild) el.removeChild(el.firstChild);
  }

  function safeText(value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function formatSize(bytes) {
    if (!bytes || bytes <= 0) return "—";
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(0) + " MB";
    if (bytes >= 1024) return (bytes / 1024).toFixed(0) + " KB";
    return bytes + " B";
  }

  function hashGameId(name) {
    // Deterministic positive ID fallback matching server isolation range
    var h = 5381;
    var s = String(name || "psx");
    for (var i = 0; i < s.length; i++) {
      h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    }
    return (h % 1999999900) + 100;
  }

  function detectRegion(name) {
    var low = String(name || "").toLowerCase();
    if (low.indexOf("(europe)") !== -1 || low.indexOf("(eu)") !== -1 || low.indexOf("(pal)") !== -1 || low.indexOf("europe") !== -1) return "Europe";
    if (low.indexOf("(usa)") !== -1 || low.indexOf("(us)") !== -1 || low.indexOf("ntsc-u") !== -1) return "USA";
    if (low.indexOf("(japan)") !== -1 || low.indexOf("(jp)") !== -1 || low.indexOf("ntsc-j") !== -1) return "Japan";
    return "Unknown";
  }

  function isLikelySmartTv() {
    var ua = navigator.userAgent || "";
    return /SmartTV|SMART-TV|Tizen|Web0S|webOS|BRAVIA|Android TV|AFT[A-Z]|HbbTV|NetCast|Viera|Xbox|CrKey|Hisense|Philips|Panasonic|LG Browser|VIDAA|GoogleTV/i.test(ua);
  }

  function readStorage(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function writeStorage(key, val) {
    try { localStorage.setItem(key, val); } catch (_) {}
  }

  var params = new URLSearchParams(location.search);
  var detectedTv = isLikelySmartTv();
  var deviceMemory = typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : null;

  // TV Mode state (?tv=1 / ?tv=0 overrides saved preference)
  var tvMode = detectedTv;
  var savedTv = readStorage("psx-tv-mode");
  if (savedTv === "1") tvMode = true;
  else if (savedTv === "0") tvMode = false;
  if (params.get("tv") === "1") tvMode = true;
  else if (params.get("tv") === "0") tvMode = false;

  // Low-memory mode (auto on Smart TV or low deviceMemory <= 4 GB)
  var lowMemMode = Boolean(cfg.tvLowMemoryAuto && (tvMode || detectedTv || (deviceMemory !== null && deviceMemory <= 4)));
  var savedLowMem = readStorage("psx-low-mem");
  if (savedLowMem === "1") lowMemMode = true;
  else if (savedLowMem === "0") lowMemMode = false;
  if (params.get("lowmem") === "1") lowMemMode = true;
  else if (params.get("lowmem") === "0") lowMemMode = false;

  function applyTvModeClass() {
    if (tvMode) document.body.classList.add("tv-mode");
    else document.body.classList.remove("tv-mode");
    var tvBtn = $("tvModeBtn");
    if (tvBtn) {
      tvBtn.textContent = tvMode ? "📺 TV režim: ZAP" : "📺 TV režim";
      tvBtn.setAttribute("aria-pressed", tvMode ? "true" : "false");
    }
    var tvToggle = $("tvModeToggle");
    if (tvToggle) tvToggle.checked = tvMode;
  }

  applyTvModeClass();

  var lowMemToggle = $("lowMemToggle");
  if (lowMemToggle) {
    lowMemToggle.checked = lowMemMode;
    lowMemToggle.addEventListener("change", function () {
      lowMemMode = lowMemToggle.checked;
      writeStorage("psx-low-mem", lowMemMode ? "1" : "0");
      var u = new URL(location.href);
      u.searchParams.set("lowmem", lowMemMode ? "1" : "0");
      location.href = u.toString();
    });
  }

  function toggleTvMode(nextVal) {
    tvMode = typeof nextVal === "boolean" ? nextVal : !tvMode;
    writeStorage("psx-tv-mode", tvMode ? "1" : "0");
    if (tvMode && readStorage("psx-low-mem") === null) {
      lowMemMode = true;
      if (lowMemToggle) lowMemToggle.checked = true;
    }
    applyTvModeClass();
  }

  var tvModeBtn = $("tvModeBtn");
  if (tvModeBtn) tvModeBtn.addEventListener("click", function () { toggleTvMode(); });
  var tvModeToggle = $("tvModeToggle");
  if (tvModeToggle) tvModeToggle.addEventListener("change", function () { toggleTvMode(tvModeToggle.checked); });

  // Performance profiles for EmulatorJS + PCSX-ReARMed (values verified against libretro_core_options.h)
  var PERF_PROFILES = {
    balanced: {
      label: "PC / Standardní",
      desc: "Plné snímky (VSync ZAP), původní zvuk, I-cache i dithering. Vhodné pro PC.",
      options: {
        "shader": "disabled",
        "vsync": "enabled",
        "rewindEnabled": "disabled",
        "save-state-location": "browser",
        "pcsx_rearmed_drc": "enabled",
        "pcsx_rearmed_frameskip_type": "disabled",
        "pcsx_rearmed_dithering": "enabled",
        "pcsx_rearmed_rgb32_output": "disabled",
        "pcsx_rearmed_scale_hires": "disabled",
        "pcsx_rearmed_spu_reverb": "enabled",
        "pcsx_rearmed_spu_interpolation": "gaussian",
        "pcsx_rearmed_neon_enhancement_enable": "disabled",
        "pcsx_rearmed_neon_interlace_enable_v2": "disabled",
        "pcsx_rearmed_icache_emulation": "enabled",
        "pcsx_rearmed_exception_emulation": "disabled",
        "pcsx_rearmed_psxclock": "auto",
        "pcsx_rearmed_gteregsunneeded": "disabled",
        "pcsx_rearmed_nostalls": "disabled",
        "pcsx_rearmed_display_fps_v2": "disabled"
      }
    },
    "tv-smooth": {
      label: "TV Plynulý",
      desc: "16-bit textury (RGB565), downscale 480i→240p, bez VSync/ditheringu/reverbu/I-cache + auto frameskip.",
      options: {
        "shader": "disabled",
        "vsync": "disabled",
        "rewindEnabled": "disabled",
        "save-state-location": "browser",
        "pcsx_rearmed_drc": "enabled",
        "pcsx_rearmed_frameskip_type": "auto_threshold",
        "pcsx_rearmed_frameskip_threshold": "50",
        "pcsx_rearmed_dithering": "disabled",
        "pcsx_rearmed_rgb32_output": "disabled",
        "pcsx_rearmed_scale_hires": "enabled",
        "pcsx_rearmed_spu_reverb": "disabled",
        "pcsx_rearmed_spu_interpolation": "simple",
        "pcsx_rearmed_neon_enhancement_enable": "disabled",
        "pcsx_rearmed_neon_interlace_enable_v2": "disabled",
        "pcsx_rearmed_icache_emulation": "disabled",
        "pcsx_rearmed_exception_emulation": "disabled",
        "pcsx_rearmed_psxclock": "auto",
        "pcsx_rearmed_cd_readahead": "4",
        "pcsx_rearmed_show_bios_bootlogo": "disabled",
        "pcsx_rearmed_vibration": "disabled",
        "pcsx_rearmed_gteregsunneeded": "disabled",
        "pcsx_rearmed_nostalls": "disabled",
        "pcsx_rearmed_gpu_unai_fast_lighting": "enabled",
        "pcsx_rearmed_gpu_unai_blending": "disabled",
        "pcsx_rearmed_display_fps_v2": "enabled"
      }
    },
    "tv-turbo": {
      label: "TV Turbo (cíl 25 FPS)",
      desc: "Výchozí pro TV: 16-bit textury, downscale 240p, pevný frameskip (každý 2. snímek), rychlý UNAI renderer, PSX CPU 45 %.",
      options: {
        "shader": "disabled",
        "vsync": "disabled",
        "rewindEnabled": "disabled",
        "save-state-location": "browser",
        "pcsx_rearmed_drc": "enabled",
        "pcsx_rearmed_frameskip_type": "fixed_interval",
        "pcsx_rearmed_frameskip_interval": "1",
        "pcsx_rearmed_dithering": "disabled",
        "pcsx_rearmed_rgb32_output": "disabled",
        "pcsx_rearmed_scale_hires": "enabled",
        "pcsx_rearmed_spu_reverb": "disabled",
        "pcsx_rearmed_spu_interpolation": "off",
        "pcsx_rearmed_neon_enhancement_enable": "disabled",
        "pcsx_rearmed_neon_interlace_enable_v2": "disabled",
        "pcsx_rearmed_icache_emulation": "disabled",
        "pcsx_rearmed_exception_emulation": "disabled",
        "pcsx_rearmed_psxclock": "45",
        "pcsx_rearmed_cd_readahead": "4",
        "pcsx_rearmed_show_bios_bootlogo": "disabled",
        "pcsx_rearmed_vibration": "disabled",
        "pcsx_rearmed_gteregsunneeded": "enabled",
        "pcsx_rearmed_nostalls": "disabled",
        "pcsx_rearmed_gpu_unai_old_renderer": "enabled",
        "pcsx_rearmed_gpu_unai_fast_lighting": "enabled",
        "pcsx_rearmed_gpu_unai_blending": "disabled",
        "pcsx_rearmed_gpu_unai_skipline": "enabled",
        "pcsx_rearmed_display_fps_v2": "enabled"
      }
    },
    "tv-36": {
      label: "TV 35–50 FPS (Auto)",
      desc: "Bez pevného stropu 25 FPS: auto_threshold (33%) odemkne 30–50 FPS na PAL hrách podle výkonu TV, PSX CPU 48 %.",
      options: {
        "shader": "disabled",
        "vsync": "disabled",
        "rewindEnabled": "disabled",
        "save-state-location": "browser",
        "pcsx_rearmed_drc": "enabled",
        "pcsx_rearmed_frameskip_type": "auto_threshold",
        "pcsx_rearmed_frameskip_threshold": "33",
        "pcsx_rearmed_dithering": "disabled",
        "pcsx_rearmed_rgb32_output": "disabled",
        "pcsx_rearmed_scale_hires": "enabled",
        "pcsx_rearmed_spu_reverb": "disabled",
        "pcsx_rearmed_spu_interpolation": "off",
        "pcsx_rearmed_neon_enhancement_enable": "disabled",
        "pcsx_rearmed_neon_interlace_enable_v2": "disabled",
        "pcsx_rearmed_icache_emulation": "disabled",
        "pcsx_rearmed_exception_emulation": "disabled",
        "pcsx_rearmed_psxclock": "48",
        "pcsx_rearmed_cd_readahead": "4",
        "pcsx_rearmed_show_bios_bootlogo": "disabled",
        "pcsx_rearmed_vibration": "disabled",
        "pcsx_rearmed_gteregsunneeded": "enabled",
        "pcsx_rearmed_nostalls": "disabled",
        "pcsx_rearmed_gpu_unai_old_renderer": "enabled",
        "pcsx_rearmed_gpu_unai_fast_lighting": "enabled",
        "pcsx_rearmed_gpu_unai_blending": "disabled",
        "pcsx_rearmed_gpu_unai_skipline": "enabled",
        "pcsx_rearmed_display_fps_v2": "enabled"
      }
    },
    "tv-ultra": {
      label: "TV Ultra (max. rychlost)",
      desc: "Každý 3. snímek, PSX CPU 38 %, bez CPU/GTE stalls, vypnuté světla i blending v GPU, 16-bit textury a 240p.",
      options: {
        "shader": "disabled",
        "vsync": "disabled",
        "rewindEnabled": "disabled",
        "save-state-location": "browser",
        "pcsx_rearmed_drc": "enabled",
        "pcsx_rearmed_frameskip_type": "fixed_interval",
        "pcsx_rearmed_frameskip_interval": "2",
        "pcsx_rearmed_dithering": "disabled",
        "pcsx_rearmed_rgb32_output": "disabled",
        "pcsx_rearmed_scale_hires": "enabled",
        "pcsx_rearmed_spu_reverb": "disabled",
        "pcsx_rearmed_spu_interpolation": "off",
        "pcsx_rearmed_neon_enhancement_enable": "disabled",
        "pcsx_rearmed_neon_interlace_enable_v2": "disabled",
        "pcsx_rearmed_icache_emulation": "disabled",
        "pcsx_rearmed_exception_emulation": "disabled",
        "pcsx_rearmed_psxclock": "38",
        "pcsx_rearmed_cd_readahead": "4",
        "pcsx_rearmed_show_bios_bootlogo": "disabled",
        "pcsx_rearmed_vibration": "disabled",
        "pcsx_rearmed_gteregsunneeded": "enabled",
        "pcsx_rearmed_nostalls": "enabled",
        "pcsx_rearmed_gpu_unai_old_renderer": "enabled",
        "pcsx_rearmed_gpu_unai_fast_lighting": "enabled",
        "pcsx_rearmed_gpu_unai_lighting": "disabled",
        "pcsx_rearmed_gpu_unai_blending": "disabled",
        "pcsx_rearmed_gpu_unai_skipline": "enabled",
        "pcsx_rearmed_display_fps_v2": "enabled"
      }
    }
  };

  function cloneObj(src) {
    var out = {};
    if (!src) return out;
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
    }
    return out;
  }

  function stripStaleEjsPerfSettings() {
    // EmulatorJS ignores EJS_defaultOptions for keys already stored in localStorage.
    // Remove ONLY performance/core option keys so saves & Memory Cards stay untouched.
    try {
      var perfKeys = [
        "shader", "vsync", "rewindEnabled",
        "pcsx_rearmed_drc",
        "pcsx_rearmed_frameskip_type", "pcsx_rearmed_frameskip_interval",
        "pcsx_rearmed_frameskip_threshold", "pcsx_rearmed_frameskip",
        "pcsx_rearmed_dithering", "pcsx_rearmed_rgb32_output",
        "pcsx_rearmed_scale_hires", "pcsx_rearmed_spu_reverb",
        "pcsx_rearmed_spu_interpolation", "pcsx_rearmed_neon_enhancement_enable",
        "pcsx_rearmed_neon_interlace_enable_v2",
        "pcsx_rearmed_icache_emulation", "pcsx_rearmed_exception_emulation",
        "pcsx_rearmed_psxclock", "pcsx_rearmed_cd_readahead",
        "pcsx_rearmed_show_bios_bootlogo", "pcsx_rearmed_vibration",
        "pcsx_rearmed_gteregsunneeded", "pcsx_rearmed_nostalls",
        "pcsx_rearmed_gpu_unai_old_renderer",
        "pcsx_rearmed_gpu_unai_fast_lighting", "pcsx_rearmed_gpu_unai_lighting",
        "pcsx_rearmed_gpu_unai_blending", "pcsx_rearmed_gpu_unai_skipline",
        "pcsx_rearmed_noxadecoding", "pcsx_rearmed_nocdaudio",
        "pcsx_rearmed_display_fps_v2"
      ];
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!key) continue;
        if (key === "ejs-settings" || key.indexOf("-psx-") !== -1 || key.indexOf("-pcsx_rearmed-") !== -1) {
          var raw = localStorage.getItem(key);
          if (!raw) continue;
          var parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object") continue;
          var changed = false;
          if (parsed.settings && typeof parsed.settings === "object") {
            perfKeys.forEach(function (pk) {
              if (pk in parsed.settings) { delete parsed.settings[pk]; changed = true; }
            });
          } else {
            perfKeys.forEach(function (pk) {
              if (pk in parsed) { delete parsed[pk]; changed = true; }
            });
          }
          if (changed) localStorage.setItem(key, JSON.stringify(parsed));
        }
      }
    } catch (_) {}
  }

  var fastAudioOff = readStorage("psx-fast-audio") === "1";
  var fastAudioToggle = $("fastAudioToggle");
  if (fastAudioToggle) {
    fastAudioToggle.checked = fastAudioOff;
    fastAudioToggle.addEventListener("change", function () {
      fastAudioOff = fastAudioToggle.checked;
      writeStorage("psx-fast-audio", fastAudioOff ? "1" : "0");
      stripStaleEjsPerfSettings();
      if (params.has("game")) location.href = location.href;
    });
  }

  // TV canvas viewport scale (helps weak 4K Smart TV compositors push fewer pixels)
  var tvScale = readStorage("psx-tv-scale") || (tvMode ? "360p" : "full");
  if (params.get("scale")) tvScale = params.get("scale");
  function applyTvScale(val) {
    var allowed = { full: true, "720p": true, "480p": true, "360p": true, "240p": true, "144p": true };
    tvScale = allowed[val] ? val : "full";
    document.body.classList.remove("tv-scale-720p", "tv-scale-480p", "tv-scale-360p", "tv-scale-240p", "tv-scale-144p");
    if (tvScale !== "full") document.body.classList.add("tv-scale-" + tvScale);
    writeStorage("psx-tv-scale", tvScale);
  }
  applyTvScale(tvScale);
  var tvScaleSelect = $("tvScaleSelect");
  if (tvScaleSelect) {
    tvScaleSelect.value = tvScale;
    tvScaleSelect.addEventListener("change", function () {
      applyTvScale(tvScaleSelect.value);
    });
  }

  var perfProfile = (tvMode || lowMemMode) ? "tv-turbo" : "balanced";
  var savedPerf = readStorage("psx-perf-profile");
  if (savedPerf && PERF_PROFILES[savedPerf]) perfProfile = savedPerf;
  var urlPerf = params.get("perf");
  if (urlPerf && PERF_PROFILES[urlPerf]) perfProfile = urlPerf;

  var PERF_SIG = "v5:" + perfProfile + ":" + (fastAudioOff ? "noxa" : "xa");
  if (readStorage("psx-perf-applied") !== PERF_SIG) {
    stripStaleEjsPerfSettings();
    writeStorage("psx-perf-applied", PERF_SIG);
  }

  function applyPerfProfile(nextProfile) {
    if (!PERF_PROFILES[nextProfile]) return;
    perfProfile = nextProfile;
    writeStorage("psx-perf-profile", nextProfile);
    writeStorage("psx-perf-applied", "v5:" + nextProfile + ":" + (fastAudioOff ? "noxa" : "xa"));
    stripStaleEjsPerfSettings();
    var u = new URL(location.href);
    u.searchParams.set("perf", nextProfile);
    location.href = u.toString();
  }

  var perfSelect = $("perfProfileSelect");
  var perfDesc = $("perfProfileDesc");
  if (perfSelect) {
    perfSelect.value = perfProfile;
    if (perfDesc) perfDesc.textContent = PERF_PROFILES[perfProfile].desc;
    perfSelect.addEventListener("change", function () {
      applyPerfProfile(perfSelect.value);
    });
  }
  var applyPerfBtn = $("applyPerfBtn");
  if (applyPerfBtn) {
    applyPerfBtn.addEventListener("click", function () {
      applyPerfProfile(perfSelect ? perfSelect.value : perfProfile);
    });
  }
  var perfButtons = document.querySelectorAll("[data-perf]");
  for (var pb = 0; pb < perfButtons.length; pb++) {
    (function (btn) {
      var val = btn.getAttribute("data-perf");
      if (val === perfProfile) btn.classList.add("active");
      btn.addEventListener("click", function () { applyPerfProfile(val); });
    })(perfButtons[pb]);
  }

  // Feature detection
  var webgl = "Nedostupné";
  try {
    var canvas = document.createElement("canvas");
    if (canvas.getContext("webgl2")) webgl = "WebGL 2";
    else if (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")) webgl = "WebGL 1";
  } catch (_) {}
  if ($("webglStatus")) $("webglStatus").textContent = webgl;

  var isSecure = window.isSecureContext === true;
  var isolated = window.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
  if ($("threadStatus")) {
    $("threadStatus").textContent = isolated
      ? "SharedArrayBuffer dostupný"
      : (isSecure ? "Jedno vlákno (bez COOP/COEP)" : "Jedno vlákno (LAN HTTP)");
  }
  if ($("memoryStatus")) {
    $("memoryStatus").textContent = lowMemMode
      ? ("Nízká paměť / TV" + (deviceMemory ? " (~" + deviceMemory + " GB)" : ""))
      : ("Standardní" + (deviceMemory ? " (~" + deviceMemory + " GB)" : ""));
  }

  var systemInfo = { bios: [], lanUrls: [], port: 8000, chdmanAvailable: false };
  var libraryGames = [];

  // Favorites & last played tracking
  function getFavorites() {
    try {
      var parsed = JSON.parse(readStorage("psx-favorites") || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  function saveFavorites(list) {
    try { writeStorage("psx-favorites", JSON.stringify(list)); } catch (_) {}
  }
  function toggleFavorite(file) {
    var favs = getFavorites();
    var idx = favs.indexOf(file);
    if (idx === -1) favs.push(file);
    else favs.splice(idx, 1);
    saveFavorites(favs);
    renderGameCards(libraryGames, params.get("game") || "");
  }
  function getLastPlayed() {
    try {
      var parsed = JSON.parse(readStorage("psx-last-played") || "null");
      return (parsed && parsed.file) ? parsed : null;
    } catch (_) {
      return null;
    }
  }
  function markLastPlayed(file) {
    try {
      writeStorage("psx-last-played", JSON.stringify({ file: file, ts: Date.now() }));
    } catch (_) {}
  }

  function startGame(file) {
    if (!file) {
      setLibraryStatus("Nejdřív vyber hru ze seznamu.", true);
      return;
    }
    markLastPlayed(file);
    var url = new URL(location.href);
    url.searchParams.set("game", file);
    if (tvMode) url.searchParams.set("tv", "1");
    location.href = url.toString();
  }

  function renderGameCards(games, selectedFile) {
    var grid = $("gameCards");
    if (!grid) return;
    clearEl(grid);
    if (!games.length) {
      var empty = document.createElement("div");
      empty.className = "empty-library";
      empty.textContent = "Zatím nejsou ve složce games/ žádné hry.";
      grid.appendChild(empty);
      return;
    }
    var favs = getFavorites();
    var last = getLastPlayed();
    var sorted = games.slice().sort(function (a, b) {
      var af = favs.indexOf(a.file) !== -1 ? 1 : 0;
      var bf = favs.indexOf(b.file) !== -1 ? 1 : 0;
      if (af !== bf) return bf - af;
      var al = last && last.file === a.file ? 1 : 0;
      var bl = last && last.file === b.file ? 1 : 0;
      if (al !== bl) return bl - al;
      return a.name.localeCompare(b.name);
    });

    sorted.forEach(function (game) {
      var isFav = favs.indexOf(game.file) !== -1;
      var isLast = Boolean(last && last.file === game.file);

      var wrap = document.createElement("div");
      wrap.className = "game-card-wrap";

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-card" + (selectedFile === game.file ? " active" : "");
      btn.setAttribute("data-file", game.file);

      var badges = '<span class="badge badge-type">' + safeText(game.type.toUpperCase()) + "</span>";
      if (game.region && game.region !== "Unknown") {
        badges += '<span class="badge badge-region">' + safeText(game.region) + "</span>";
      }
      badges += '<span class="badge badge-size">' + safeText(formatSize(game.size)) + "</span>";
      if (game.compressed) {
        badges += '<span class="badge badge-ok">TV ready</span>';
      } else if (game.size > 300 * 1024 * 1024) {
        badges += '<span class="badge badge-warn">Velký soubor</span>';
      }
      if (isLast) {
        badges += '<span class="badge badge-last">Naposledy</span>';
      }

      var warnHtml = game.tvWarning
        ? '<div class="game-card-warn">' + safeText(game.tvWarning) + "</div>"
        : "";

      var coverHtml = game.cover
        ? '<img class="game-card-cover" src="games/' + encodeURIComponent(game.cover) + '" alt="" loading="lazy">'
        : '<div class="game-card-cover game-card-cover-placeholder">PS1</div>';

      btn.innerHTML =
        coverHtml +
        '<div class="game-card-body">' +
        '<div class="game-card-title">' + safeText(game.name) + "</div>" +
        '<div class="game-card-badges">' + badges + "</div>" +
        warnHtml +
        '<div class="game-card-action">' + (selectedFile === game.file ? "▶ Spuštěno / znovu" : (isLast ? "▶ Pokračovat" : "▶ Spustit hru")) + "</div>" +
        "</div>";

      btn.addEventListener("click", function () { startGame(game.file); });

      var favBtn = document.createElement("button");
      favBtn.type = "button";
      favBtn.className = "fav-btn" + (isFav ? " is-fav" : "");
      favBtn.setAttribute("aria-label", isFav ? "Odebrat z oblíbených" : "Přidat do oblíbených");
      favBtn.title = favBtn.getAttribute("aria-label");
      favBtn.textContent = isFav ? "★" : "☆";
      favBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        toggleFavorite(game.file);
      });

      wrap.appendChild(btn);
      wrap.appendChild(favBtn);
      grid.appendChild(wrap);
    });
  }

  // TV remote / keyboard D-pad navigation inside game cards
  document.addEventListener("keydown", function (ev) {
    if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT" || ev.target.tagName === "TEXTAREA")) return;
    var cards = Array.prototype.slice.call(document.querySelectorAll(".game-card"));
    if (!cards.length) return;
    var activeIdx = cards.indexOf(document.activeElement);
    if (ev.key === "ArrowRight" || ev.key === "ArrowDown") {
      if (activeIdx === -1) {
        cards[0].focus();
        ev.preventDefault();
      } else if (activeIdx < cards.length - 1) {
        cards[activeIdx + 1].focus();
        ev.preventDefault();
      }
    } else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
      if (activeIdx > 0) {
        cards[activeIdx - 1].focus();
        ev.preventDefault();
      }
    } else if (ev.key === "Escape" && document.fullscreenElement) {
      try { document.exitFullscreen(); } catch (_) {}
    }
  });

  async function getGames() {
    var response = await fetch("api/games", { cache: "no-store" });
    if (!response.ok) throw new Error("Server nevrátil seznam her.");
    return response.json();
  }

  async function refreshLibrary() {
    var select = $("gameSelect");
    var previous = params.get("game") || (select ? select.value : "");
    try {
      var games = await getGames();
      libraryGames = games;
      if (select) clearEl(select);
      if (!games.length) {
        if (select) select.add(new Option("Knihovna je zatím prázdná", ""));
        renderGameCards([], "");
        setLibraryStatus("Přidej vlastní hru pomocí tlačítka níže.");
        return games;
      }
      if (select) select.add(new Option("— Vyber hru —", ""));
      var coverSelect = $("coverGameSelect");
      if (coverSelect) {
        clearEl(coverSelect);
        coverSelect.add(new Option("— Vyber hru pro obal —", ""));
      }
      games.forEach(function (game) {
        if (select) {
          var label = game.name + "  ·  " + game.type.toUpperCase() + "  (" + formatSize(game.size) + ")";
          select.add(new Option(label, game.file));
        }
        if (coverSelect) {
          coverSelect.add(new Option(game.name, game.file));
        }
      });
      if (previous && games.some(function (g) { return g.file === previous; })) {
        if (select) select.value = previous;
        if (coverSelect) coverSelect.value = previous;
      }
      renderGameCards(games, previous);
      var countWord = games.length === 1 ? "hra" : (games.length >= 2 && games.length <= 4 ? "hry" : "her");
      setLibraryStatus("V knihovně " + games.length + " " + countWord + ".");
      return games;
    } catch (error) {
      if (select) {
        clearEl(select);
        select.add(new Option("Nelze načíst knihovnu", ""));
      }
      setLibraryStatus(error.message + " Spusť START.bat / START.sh.", true);
      return [];
    }
  }

  if ($("playSelectedBtn")) $("playSelectedBtn").addEventListener("click", function () { startGame($("gameSelect").value); });
  if ($("gameSelect")) $("gameSelect").addEventListener("change", function () {
    if ($("gameSelect").value) startGame($("gameSelect").value);
  });
  if ($("refreshGamesBtn")) $("refreshGamesBtn").addEventListener("click", function () {
    refreshLibrary();
    inspectStorage();
  });


  // Storage backup cleanup (removes redundant .bin/.cue only when .chd exists)
  async function inspectStorage() {
    var box = $("storageBox");
    var btn = $("deleteBackupsBtn");
    if (!box) return;
    try {
      var res = await fetch("api/storage", { cache: "no-store" });
      if (!res.ok) throw new Error("Server neodpověděl.");
      var data = await res.json();
      if (!data.backups || !data.backups.length) {
        box.textContent = "Žádné zbytečné zálohy .BIN/.CUE k uvolnění.";
        if (btn) btn.hidden = true;
        return;
      }
      box.innerHTML = "Nalezeno <b>" + data.backups.length + "</b> zálohových souborů (.BIN/.CUE), které už mají .CHD verzi: <b>" + safeText(formatSize(data.reclaimableBytes)) + "</b>.";
      if (btn) {
        btn.hidden = false;
        btn.textContent = "🗑 Smazat zálohy .BIN/.CUE (" + formatSize(data.reclaimableBytes) + ")";
      }
    } catch (e) {
      box.textContent = "Kontrola místa selhala: " + e.message;
      if (btn) btn.hidden = true;
    }
  }
  if ($("deleteBackupsBtn")) {
    $("deleteBackupsBtn").addEventListener("click", async function () {
      if (!window.confirm("Opravdu smazat zálohové soubory .BIN/.CUE, pro které už existuje .CHD verze? Tato akce je nevratná.")) return;
      var btn = $("deleteBackupsBtn");
      btn.disabled = true;
      try {
        var res = await fetch("api/storage/delete-backups", { method: "POST" });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Mazání selhalo.");
        setLibraryStatus("Uvolněno " + formatSize(data.freedBytes) + " (smazáno " + data.deleted.length + " souborů).");
        await inspectStorage();
        await refreshLibrary();
      } catch (e) {
        setLibraryStatus(e.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  }
  inspectStorage();

  // Cover upload handler
  if ($("uploadCoverBtn")) {
    $("uploadCoverBtn").addEventListener("click", async function () {
      var gameFile = $("coverGameSelect") ? $("coverGameSelect").value : "";
      var input = $("coverFileInput");
      var st = $("coverStatus");
      if (!gameFile) {
        if (st) st.textContent = "Vyber nejdřív hru.";
        return;
      }
      if (!input || !input.files || !input.files.length) {
        if (st) st.textContent = "Vyber obrázek (.jpg, .png, .webp).";
        return;
      }
      var file = input.files[0];
      var m = /\.([a-z0-9]+)$/i.exec(file.name);
      var ext = m ? ("." + m[1].toLowerCase()) : ".png";
      if ([".png", ".jpg", ".jpeg", ".webp"].indexOf(ext) === -1) {
        if (st) st.textContent = "Podporované formáty: .png, .jpg, .webp.";
        return;
      }
      $("uploadCoverBtn").disabled = true;
      if (st) st.textContent = "Nahrávám obal…";
      try {
        var res = await fetch("api/cover?game=" + encodeURIComponent(gameFile) + "&ext=" + encodeURIComponent(ext), {
          method: "POST",
          body: file
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || "Nahrání obalu selhalo.");
        input.value = "";
        if (st) st.textContent = "Obal uložen: " + data.cover;
        await refreshLibrary();
      } catch (e) {
        if (st) st.textContent = "Chyba: " + e.message;
      } finally {
        $("uploadCoverBtn").disabled = false;
      }
    });
  }

  // Export & Import settings + Emscripten IDBFS /data/saves backup
  function bytesToBase64(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function base64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function readIdbfsSaves() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) return resolve([]);
      try {
        var req = indexedDB.open("/data/saves");
        req.onerror = function () { resolve([]); };
        req.onsuccess = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains("FILE_DATA")) {
            db.close();
            return resolve([]);
          }
          var tx = db.transaction("FILE_DATA", "readonly");
          var store = tx.objectStore("FILE_DATA");
          var records = [];
          var cursorReq = store.openCursor();
          cursorReq.onsuccess = function (ev) {
            var cursor = ev.target.result;
            if (!cursor) {
              db.close();
              return resolve(records);
            }
            var val = cursor.value || {};
            var entry = {
              key: String(cursor.key),
              timestamp: val.timestamp ? new Date(val.timestamp).getTime() : Date.now(),
              mode: typeof val.mode === "number" ? val.mode : 33206
            };
            if (val.contents) {
              var u8 = val.contents instanceof Uint8Array ? val.contents : new Uint8Array(val.contents);
              entry.contentsBase64 = bytesToBase64(u8);
            }
            records.push(entry);
            cursor.continue();
          };
          cursorReq.onerror = function () { db.close(); resolve([]); };
        };
      } catch (_) {
        resolve([]);
      }
    });
  }
  function writeIdbfsSaves(records) {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB || !records || !records.length) return resolve(0);
      var req = indexedDB.open("/data/saves", 21);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("FILE_DATA")) {
          var store = db.createObjectStore("FILE_DATA");
          store.createIndex("timestamp", "timestamp", { unique: false });
        }
      };
      req.onerror = function () { reject(new Error("Nelze otevřít databázi savů.")); };
      req.onsuccess = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("FILE_DATA")) {
          db.close();
          return resolve(0);
        }
        var tx = db.transaction("FILE_DATA", "readwrite");
        var store = tx.objectStore("FILE_DATA");
        var count = 0;
        records.forEach(function (rec) {
          var obj = { timestamp: new Date(rec.timestamp || Date.now()), mode: rec.mode || 33206 };
          if (typeof rec.contentsBase64 === "string") obj.contents = base64ToBytes(rec.contentsBase64);
          store.put(obj, rec.key);
          count++;
        });
        tx.oncomplete = function () { db.close(); resolve(count); };
        tx.onerror = function () { db.close(); reject(new Error("Zápis savů selhal.")); };
      };
    });
  }
  if ($("exportSavesBtn")) {
    $("exportSavesBtn").addEventListener("click", async function () {
      var st = $("backupStatus");
      if (st) st.textContent = "Exportuji savy a nastavení…";
      try {
        var ls = {};
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && (k.indexOf("psx-") === 0 || k === "ejs-settings")) {
            ls[k] = localStorage.getItem(k);
          }
        }
        var idbfs = await readIdbfsSaves();
        var payload = {
          app: "psx-local-station",
          version: 1,
          exportedAt: new Date().toISOString(),
          localStorage: ls,
          idbfsSaves: idbfs
        };
        var blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "psx-zaloha-" + new Date().toISOString().slice(0, 10) + ".json";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
        if (st) st.textContent = "Export hotov (" + idbfs.length + " záznamů savů).";
      } catch (e) {
        if (st) st.textContent = "Chyba exportu: " + e.message;
      }
    });
  }
  if ($("importSavesInput")) {
    $("importSavesInput").addEventListener("change", async function () {
      var st = $("backupStatus");
      var files = $("importSavesInput").files;
      if (!files || !files.length) return;
      try {
        var text = await files[0].text();
        var data = JSON.parse(text);
        if (!data || data.app !== "psx-local-station") throw new Error("Neplatný soubor zálohy.");
        if (data.localStorage && typeof data.localStorage === "object") {
          for (var k in data.localStorage) {
            if (Object.prototype.hasOwnProperty.call(data.localStorage, k)) {
              writeStorage(k, data.localStorage[k]);
            }
          }
        }
        var restored = await writeIdbfsSaves(data.idbfsSaves || []);
        if (st) st.textContent = "Obnoveno " + restored + " záznamů savů a nastavení. Obnovuji stránku…";
        setTimeout(function () { location.reload(); }, 900);
      } catch (e) {
        if (st) st.textContent = "Chyba importu: " + e.message;
      } finally {
        $("importSavesInput").value = "";
      }
    });
  }

  // EmulatorJS supported languages
  var languageSelect = $("languageSelect");
  var supportedLanguages = new Set([
    "en-US","pt-BR","es-419","el-GR","ja-JP","zh-CN","hi-IN","ar-SA",
    "jv-ID","bn-BD","ru-RU","de-DE","ko-KR","fr-FR","it-IT","tr-TR",
    "fa-AF","ro-RO","km-KH","vi-VN","uk-UA","ur-PK"
  ]);
  var chosenLanguage = cfg.language && supportedLanguages.has(cfg.language) ? cfg.language : "en-US";
  var savedLanguage = readStorage("psx-language");
  if (savedLanguage && supportedLanguages.has(savedLanguage)) chosenLanguage = savedLanguage;
  if (languageSelect) {
    languageSelect.value = chosenLanguage;
    languageSelect.addEventListener("change", function () {
      var nextLanguage = supportedLanguages.has(languageSelect.value) ? languageSelect.value : "en-US";
      writeStorage("psx-language", nextLanguage);
      var url = new URL(location.href);
      url.searchParams.set("lang", nextLanguage);
      location.href = url.toString();
    });
  }

  // Core selection
  var coreSelect = $("coreSelect");
  var selectedCore = cfg.preferredCore === "mednafen_psx_hw" ? "mednafen_psx_hw" : "psx";
  var savedCore = readStorage("psx-core");
  if (savedCore === "psx" || savedCore === "mednafen_psx_hw") selectedCore = savedCore;
  if (coreSelect) {
    coreSelect.value = selectedCore;
    coreSelect.addEventListener("change", function () {
      var next = coreSelect.value === "mednafen_psx_hw" ? "mednafen_psx_hw" : "psx";
      writeStorage("psx-core", next);
      if (params.has("game")) location.href = location.href;
    });
  }

  // BIOS selection ("auto" or exact path like "bios/scph5502.bin")
  var biosSelect = $("biosSelect");
  var biosChoice = readStorage("psx-bios-choice") || "auto";
  if (biosSelect) {
    biosSelect.addEventListener("change", function () {
      biosChoice = biosSelect.value || "auto";
      writeStorage("psx-bios-choice", biosChoice);
      if (params.has("game")) location.href = location.href;
    });
  }

  function pickBiosPath(gameRegion, biosList) {
    var list = Array.isArray(biosList) ? biosList : [];
    // Manual override
    if (biosChoice && biosChoice !== "auto") {
      var foundManual = list.find(function (b) { return b.path === biosChoice; });
      if (foundManual) return foundManual.path;
      return biosChoice;
    }
    // Auto-select exact matching region from detected files (uses exact disk casing!)
    if (cfg.autoSelectBios !== false && list.length) {
      if (gameRegion && gameRegion !== "Unknown") {
        // Prefer SCPH550x over SCPH1001 if both match the region
        var regionMatches = list.filter(function (b) { return b.recognized && b.region === gameRegion; });
        if (regionMatches.length) {
          var preferred = regionMatches.find(function (b) { return /550[012]/i.test(b.bios); });
          return (preferred || regionMatches[0]).path;
        }
      }
      // Configured fallback if present
      if (cfg.biosByRegion && cfg.biosByRegion[gameRegion]) {
        var mapped = cfg.biosByRegion[gameRegion].toLowerCase();
        var matchCfg = list.find(function (b) { return b.path.toLowerCase() === mapped; });
        if (matchCfg) return matchCfg.path;
      }
      // Prefer European SCPH5502 or first recognized BIOS
      var eu = list.find(function (b) { return b.recognized && b.region === "Europe"; });
      if (eu) return eu.path;
      var anyRec = list.find(function (b) { return b.recognized; });
      if (anyRec) return anyRec.path;
      return list[0].path;
    }
    return cfg.biosUrl || "";
  }

  async function inspectSystem(gameRegion) {
    var panel = $("biosReport");
    var tvUrlBox = $("tvUrlBox");
    try {
      var response = await fetch("api/system", { cache: "no-store" });
      if (!response.ok) throw new Error("Server nevrátil informace o systému.");
      systemInfo = await response.json();

      if (tvUrlBox) {
        if (systemInfo.lanUrls && systemInfo.lanUrls.length) {
          var tvUrl = systemInfo.lanUrls[0] + "?tv=1";
          var convHtml = "";
          if (systemInfo.chdmanAvailable && systemInfo.pendingCues && systemInfo.pendingCues.length) {
            convHtml = '<button type="button" id="convertChdBtn" class="secondary-btn">⚙ Převést nové .CUE → .CHD (' + systemInfo.pendingCues.length + ")</button>" +
              '<div id="convertStatusText" class="library-status"></div>';
          }
          tvUrlBox.innerHTML =
            'Otevři v prohlížeči na TV:<br><code>' + safeText(tvUrl) + "</code>" +
            '<button type="button" id="copyTvUrlBtn" class="secondary-btn">📋 Zkopírovat odkaz pro TV</button>' +
            convHtml;

          var copyBtn = $("copyTvUrlBtn");
          if (copyBtn) {
            copyBtn.addEventListener("click", function () {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(tvUrl).then(function () {
                  copyBtn.textContent = "✓ Zkopírováno!";
                  setTimeout(function () { copyBtn.textContent = "📋 Zkopírovat odkaz pro TV"; }, 2000);
                }).catch(function () {
                  copyBtn.textContent = tvUrl;
                });
              } else {
                window.prompt("Zkopíruj adresu pro TV:", tvUrl);
              }
            });
          }

          var convBtn = $("convertChdBtn");
          if (convBtn) {
            convBtn.addEventListener("click", async function () {
              convBtn.disabled = true;
              var cst = $("convertStatusText");
              if (cst) cst.textContent = "Spouštím převod do .CHD na pozadí…";
              try {
                var cr = await fetch("api/convert", { method: "POST" });
                var cres = await cr.json();
                if (!cr.ok) throw new Error(cres.error || "Chyba převodu");
                if (cst) cst.textContent = cres.message || "Převod běží…";
                var poll = setInterval(async function () {
                  try {
                    var sr = await fetch("api/convert/status", { cache: "no-store" });
                    var sdata = await sr.json();
                    if (cst) cst.textContent = sdata.message || "";
                    if (!sdata.running) {
                      clearInterval(poll);
                      convBtn.disabled = false;
                      await refreshLibrary();
                      if (sdata.converted && sdata.converted.length) {
                        convBtn.textContent = "✓ Hotovo (" + sdata.converted.length + ")";
                      }
                    }
                  } catch (_) {
                    clearInterval(poll);
                    convBtn.disabled = false;
                  }
                }, 2500);
              } catch (err) {
                if (cst) cst.textContent = "Chyba: " + err.message;
                convBtn.disabled = false;
              }
            });
          }
        } else {
          tvUrlBox.textContent = "Nepodařilo se určit LAN IP adresu PC.";
        }
      }

      if (biosSelect) {
        clearEl(biosSelect);
        biosSelect.add(new Option("Automaticky podle regionu hry (doporučeno)", "auto"));
        (systemInfo.bios || []).forEach(function (item) {
          var lbl = item.file + " · " + item.region + (item.recognized ? " (" + item.bios + ")" : "");
          biosSelect.add(new Option(lbl, item.path));
        });
        biosSelect.value = biosChoice;
      }

      if (panel) {
        if (!systemInfo.bios || !systemInfo.bios.length) {
          panel.innerHTML = '<span class="bad">BIOS nenalezen.</span> Vlož vlastní BIOS do složky bios/.';
          return systemInfo;
        }
        var activeBios = pickBiosPath(gameRegion, systemInfo.bios);
        panel.innerHTML = systemInfo.bios.map(function (item) {
          var isActive = item.path === activeBios;
          var color = item.recognized ? "ok" : "warn";
          return '<div class="bios-item' + (isActive ? " bios-active" : "") + '">' +
            "<b>" + safeText(item.file) + "</b>" + (isActive ? ' <span class="badge badge-ok">AKTIVNÍ</span>' : "") +
            " · " + safeText(item.region) + " · " + (item.size / 1024).toFixed(0) + " KB" +
            '<br><span class="' + color + '">' +
            (item.recognized ? "Rozpoznaný " + safeText(item.bios) : "Neznámý kontrolní součet") +
            "</span></div>";
        }).join("");
      }
    } catch (error) {
      if (panel) panel.textContent = "Kontrola BIOSu se nezdařila: " + error.message;
    }
    return systemInfo;
  }

  // Upload handler
  if ($("uploadBtn")) {
    $("uploadBtn").addEventListener("click", async function () {
      var files = $("gameFiles").files;
      if (!files.length) {
        setLibraryStatus("Vyber nejprve soubor hry. U CUE vyber i související BIN soubory.", true);
        return;
      }
      var data = new FormData();
      for (var i = 0; i < files.length; i++) data.append("files", files[i], files[i].name);
      $("uploadBtn").disabled = true;
      setLibraryStatus("Nahrávám soubory do složky games/ (streamovaně na disk)…");
      try {
        var response = await fetch("api/upload", { method: "POST", body: data });
        var result = await response.json();
        if (!response.ok) throw new Error(result.error || "Nahrání se nezdařilo.");
        $("gameFiles").value = "";
        await refreshLibrary();
        if (result.launch && $("gameSelect")) $("gameSelect").value = result.launch;
        setLibraryStatus("Přidáno " + result.saved.length + " souborů. Nyní vyber hru a spusť ji.");
      } catch (error) {
        setLibraryStatus(error.message, true);
      } finally {
        $("uploadBtn").disabled = false;
      }
    });
  }

  // Fullscreen toggle
  async function enterFullscreen() {
    var target = $("gameFrame");
    if (!target) return;
    try {
      var fullscreenElement = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
      var cssFullscreen = document.body.classList.contains("mobile-css-fullscreen");
      if (fullscreenElement || cssFullscreen) {
        if (cssFullscreen) {
          document.body.classList.remove("mobile-css-fullscreen");
          return;
        }
        var exit = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen;
        if (exit) await exit.call(document);
      } else {
        var request = target.requestFullscreen || target.webkitRequestFullscreen || target.mozRequestFullScreen;
        if (request) {
          await request.call(target);
          return;
        }
        var root = document.documentElement;
        request = root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen;
        if (request) {
          await request.call(root);
          return;
        }
        document.body.classList.add("mobile-css-fullscreen");
      }
    } catch (e) {
      console.warn("Fullscreen není dostupný:", e);
      document.body.classList.add("mobile-css-fullscreen");
    }
  }
  if ($("fullscreenBtn")) $("fullscreenBtn").addEventListener("click", enterFullscreen);
  if ($("reloadBtn")) $("reloadBtn").addEventListener("click", function () { location.reload(); });
  if ($("backToLibraryBtn")) {
    $("backToLibraryBtn").addEventListener("click", function () {
      var u = new URL(location.href);
      u.searchParams.delete("game");
      location.href = u.toString();
    });
  }

  if (location.protocol === "file:") {
    status("Spusť START.bat / START.sh");
    if ($("diagnostics")) {
      $("diagnostics").insertAdjacentHTML("afterbegin",
        '<p class="error">Stránka byla otevřena přes file://. Spusť startovací skript.</p>');
    }
    return;
  }

  // Determine requested game first so BIOS selection can match its region
  var requested = params.get("game");
  var validName = Boolean(requested && requested.split("/").pop() === requested && requested.indexOf("..") === -1);
  var requestedGameRegion = validName ? detectRegion(requested) : detectRegion(cfg.gameName || "");

  // Fetch system info & library in parallel
  var parallel = await Promise.all([inspectSystem(requestedGameRegion), refreshLibrary()]);
  var loadedGames = parallel[1] || [];
  var gameMeta = validName
    ? loadedGames.find(function (g) { return g.file === requested; })
    : null;

  if (gameMeta && gameMeta.region && gameMeta.region !== "Unknown") {
    requestedGameRegion = gameMeta.region;
  }

  var activeBiosRel = pickBiosPath(requestedGameRegion, systemInfo.bios);
  var selectedGameRel = validName ? ("games/" + encodeURIComponent(requested)) : (cfg.gameUrl || "");
  var gameSizeBytes = gameMeta ? gameMeta.size : 0;

  if (validName && requested.toLowerCase().endsWith(".bin")) {
    var cueCandidate = requested.replace(/\.bin$/i, ".cue");
    try {
      var cueCheck = await fetch("games/" + encodeURIComponent(cueCandidate), { method: "HEAD", cache: "no-store" });
      if (cueCheck.ok) {
        selectedGameRel = "games/" + encodeURIComponent(cueCandidate);
      }
    } catch (_) {}
  }

  var gameName = validName
    ? requested.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
    : (cfg.gameName || "");
  var gameId = (gameMeta && gameMeta.id) ? gameMeta.id : hashGameId(requested || cfg.gameUrl || "default");

  // Verify CUE tracks (if launching a CUE)
  var cueProblem = "";
  if (selectedGameRel && decodeURIComponent(selectedGameRel).toLowerCase().endsWith(".cue")) {
    try {
      var cueResponse = await fetch(selectedGameRel, { cache: "no-store" });
      if (!cueResponse.ok) throw new Error("Soubor CUE nelze načíst.");
      var cueText = await cueResponse.text();
      var cueFileRegex = /^\s*FILE\s+(?:"([^"]+)"|([^\s]+))/gim;
      var cueTrackRegex = /^\s*TRACK\s+\d+/gim;
      var cueTrackFiles = [];
      var m;
      while ((m = cueFileRegex.exec(cueText)) !== null) {
        var rawRef = (m[1] || m[2]).replace(/\\/g, "/").split("/").pop();
        cueTrackFiles.push(rawRef);
      }
      var cueTrackCount = (cueText.match(cueTrackRegex) || []).length;
      var missingTracks = [];
      var totalCueBytes = 0;
      for (var t = 0; t < cueTrackFiles.length; t++) {
        var track = cueTrackFiles[t];
        var trackResponse = await fetch("games/" + encodeURIComponent(track), { method: "HEAD", cache: "no-store" });
        if (!trackResponse.ok) {
          missingTracks.push(track);
        } else {
          var len = Number(trackResponse.headers.get("Content-Length") || 0);
          totalCueBytes += len;
        }
      }
      if (totalCueBytes > 0) gameSizeBytes = totalCueBytes;
      if (!cueTrackFiles.length) {
        cueProblem = "CUE neobsahuje žádný platný řádek FILE.";
      } else if (missingTracks.length) {
        cueProblem = "V CUE chybí navázaný soubor: " + missingTracks.join(", ") + ". Nahraj CUE i všechny BIN soubory.";
      } else if (cueTrackFiles.length === 1 && cueTrackCount === 1) {
        // Single-track disc: pass the verified BIN directly (cleaner & avoids CUE parsing issues in EmulatorJS)
        selectedGameRel = "games/" + encodeURIComponent(cueTrackFiles[0]);
        console.info("[PSX] Jeden datový track: předávám přímo BIN", selectedGameRel);
      } else {
        console.info("[PSX] Více stop: zachovávám CUE", cueTrackFiles.length, "souborů /", cueTrackCount, "stop");
      }
    } catch (error) {
      cueProblem = "Kontrola CUE selhala: " + error.message;
    }
  }

  // Show pre-launch TV warning banner for large uncompressed BIN games
  var tvBanner = $("tvWarningBanner");
  if (tvBanner) {
    var isLargeUncompressed = gameSizeBytes > 200 * 1024 * 1024 && !/\.(chd|pbp)$/i.test(decodeURIComponent(selectedGameRel));
    if (selectedGameRel && isLargeUncompressed) {
      tvBanner.hidden = false;
      tvBanner.innerHTML =
        "<b>⚠ Upozornění pro TV (" + safeText(formatSize(gameSizeBytes)) + "):</b> " +
        "Tento obraz je nekomprimovaný (.BIN/.CUE). Na PC běží bez problému, ale prohlížeč v chytré TV má omezenou RAM a při kroku <i>„Extracting files“</i> může zamrznout. " +
        (lowMemMode
          ? "Režim <b>nízké paměti</b> je nyní <b>ZAPNUTÝ</b> (vypnuto cachování do IndexedDB)."
          : 'Doporučujeme zapnout <b>Režim nízké paměti</b> nebo převést hru do formátu <b>.CHD</b> (viz <code>convert_to_chd.bat</code>).');
    } else {
      tvBanner.hidden = true;
    }
  }

  var checks = [
    ["HTTP server", true],
    ["WebAssembly", typeof WebAssembly !== "undefined"],
    ["WebGL", webgl !== "Nedostupné"],
    ["Herní soubor", Boolean(selectedGameRel)],
    ["BIOS (" + (activeBiosRel ? activeBiosRel.split("/").pop() : "chybí") + ")", Boolean(activeBiosRel)],
    ["Unikátní ID hry", Boolean(selectedGameRel) ? ("#" + gameId) : true]
  ];
  if ($("diagnostics")) {
    $("diagnostics").innerHTML = checks.map(function (c) {
      var label = c[0];
      var ok = Boolean(c[1]);
      var detail = typeof c[1] === "string" ? c[1] : (ok ? "OK" : "Zkontroluj");
      return '<div class="check"><span class="' + (ok ? "ok" : "warn") + '">' + (ok ? "✓" : "!") +
        "</span>" + safeText(label) + "<small>" + safeText(detail) + "</small></div>";
    }).join("");
  }

  if ($("gameLabel")) $("gameLabel").textContent = selectedGameRel ? (gameName + (gameSizeBytes ? " · " + formatSize(gameSizeBytes) : "")) : "Žádná hra není spuštěna";
  if ($("gameIdLabel")) $("gameIdLabel").textContent = selectedGameRel ? ("ID: " + gameId + " · BIOS: " + (activeBiosRel ? activeBiosRel.split("/").pop() : "—") + " · Profil: " + (PERF_PROFILES[perfProfile] ? PERF_PROFILES[perfProfile].label : perfProfile)) : "";

  if (cueProblem) {
    if ($("diagnostics")) $("diagnostics").insertAdjacentHTML("afterbegin", '<p class="error">' + safeText(cueProblem) + "</p>");
    setLibraryStatus(cueProblem, true);
  }

  if (!selectedGameRel) {
    status("Přidej nebo vyber hru");
    return;
  }

  // Mark body as playing so TV mode puts focus on the game screen
  document.body.classList.add("has-game");

  // Fast HEAD checks (do NOT download 512 KB BIOS twice or whole 426 MB game before EmulatorJS!)
  try {
    if (!activeBiosRel) throw new Error("Nebyl nalezen žádný BIOS ve složce bios/.");
    var biosHead = await fetch(new URL(activeBiosRel, location.href), { method: "HEAD", cache: "no-store" });
    if (!biosHead.ok) throw new Error("BIOS není dostupný (" + activeBiosRel + ", HTTP " + biosHead.status + ").");
    var biosLen = Number(biosHead.headers.get("Content-Length") || 0);
    if (biosLen && biosLen < 131072) throw new Error("BIOS je příliš malý nebo poškozený (" + biosLen + " B).");

    var gameHead = await fetch(new URL(selectedGameRel, location.href), { method: "HEAD", cache: "no-store" });
    if (!gameHead.ok) throw new Error("Hra vrátila HTTP " + gameHead.status + ".");
    var headSize = Number(gameHead.headers.get("Content-Length") || 0);
    if (headSize && headSize < 1024 * 1024) throw new Error("Herní soubor má jen " + headSize + " B. Obraz vypadá neúplně.");
    if (headSize && !gameSizeBytes) gameSizeBytes = headSize;
    console.info("[PSX] Ověřeno přes HEAD | BIOS:", activeBiosRel, "| Hra:", selectedGameRel, "| Velikost:", gameSizeBytes);
  } catch (error) {
    status("Herní soubor se nepodařilo načíst");
    if ($("diagnostics")) {
      $("diagnostics").insertAdjacentHTML("afterbegin",
        '<p class="error">Hra není dostupná na lokálním serveru: ' + safeText(error.message) + "</p>");
    }
    return;
  }

  // Configure EmulatorJS
  var absoluteGameUrl = new URL(selectedGameRel, window.location.href).href;
  var absoluteBiosUrl = activeBiosRel ? new URL(activeBiosRel, window.location.href).href : "";

  window.EJS_player = "#game";
  window.EJS_core = selectedCore;
  window.EJS_gameUrl = absoluteGameUrl;
  window.EJS_biosUrl = absoluteBiosUrl;
  window.EJS_gameName = gameName || "PS1 Game";
  window.EJS_gameID = gameId;
  window.EJS_controlScheme = "psx";
  window.EJS_VirtualGamepadSettings = [
    { "type": "dpad", "id": "dpad", "location": "left", "left": "50%", "top": "50%", "joystickInput": false, "inputValues": [4, 5, 6, 7] },
    { "type": "button", "text": "△", "id": "triangle", "location": "right", "left": 40, "top": 0, "bold": true, "input_value": 9 },
    { "type": "button", "text": "○", "id": "circle", "location": "right", "left": 81, "top": 40, "bold": true, "input_value": 8 },
    { "type": "button", "text": "×", "id": "cross", "location": "right", "left": 40, "top": 80, "bold": true, "input_value": 0 },
    { "type": "button", "text": "□", "id": "square", "location": "right", "left": -1, "top": 40, "bold": true, "input_value": 1 },
    { "type": "button", "text": "L1", "id": "l1", "location": "left", "left": 3, "top": -90, "bold": true, "block": true, "input_value": 10 },
    { "type": "button", "text": "L2", "id": "l2", "location": "left", "left": 3, "top": -140, "bold": true, "block": true, "input_value": 12 },
    { "type": "button", "text": "R1", "id": "r1", "location": "right", "right": 3, "top": -90, "bold": true, "block": true, "input_value": 11 },
    { "type": "button", "text": "R2", "id": "r2", "location": "right", "right": 3, "top": -140, "bold": true, "block": true, "input_value": 13 },
    { "type": "button", "text": "Start", "id": "start", "location": "center", "left": 60, "fontSize": 15, "block": true, "input_value": 3 },
    { "type": "button", "text": "Select", "id": "select", "location": "center", "left": -5, "fontSize": 15, "block": true, "input_value": 2 },
    { "type": "button", "text": "Fast", "id": "speed_fast", "location": "center", "left": -35, "top": 50, "fontSize": 15, "block": true, "input_value": 27 },
    { "type": "button", "text": "Slow", "id": "speed_slow", "location": "center", "left": 95, "top": 50, "fontSize": 15, "block": true, "input_value": 29 },
    { "type": "button", "text": "Rewind", "id": "speed_rewind", "location": "center", "left": 30, "top": 50, "fontSize": 15, "block": true, "input_value": 28 }
  ];

  var requestedLanguage = params.get("lang");
  var activeLanguage = supportedLanguages.has(requestedLanguage) ? requestedLanguage : chosenLanguage;
  window.EJS_language = activeLanguage || "en-US";
  window.EJS_pathtodata = "https://cdn.emulatorjs.org/stable/data/";
  window.EJS_startOnLoaded = true;
  window.EJS_threads = Boolean(cfg.threads) && isolated && !lowMemMode;
  window.EJS_forceLegacyCores = Boolean(cfg.forceLegacyCores);
  window.EJS_disableCue = false;
  window.EJS_color = "#8b78ff";
  window.EJS_backgroundColor = "#080a11";
  window.EJS_volume = typeof cfg.volume === "number" ? cfg.volume : 0.85;

  // CRITICAL FOR SMART TV:
  // Disable IndexedDB caching in low-memory / TV mode or for very large uncompressed ROMs (>200 MB).
  // Writing 425 MB into IndexedDB right after download freezes/OOMs Smart TV browsers at "Extracting files".
  var shouldDisableRomCache = lowMemMode || gameSizeBytes > 200 * 1024 * 1024;
  if (shouldDisableRomCache) {
    window.EJS_cacheConfig = {
      enabled: false,
      cacheMaxSizeMB: 0,
      cacheMaxAgeMins: 0
    };
    // Legacy option fallback for EmulatorJS <= 4.2.3
    window.EJS_CacheLimit = 0;
    console.info("[PSX] IndexedDB cache VYPNUTA (TV / velký soubor):", formatSize(gameSizeBytes));
  } else {
    window.EJS_cacheConfig = {
      enabled: true,
      cacheMaxSizeMB: 512,
      cacheMaxAgeMins: 7200
    };
  }

  // Safe default options from selected performance profile
  window.EJS_defaultOptions = cloneObj(PERF_PROFILES[perfProfile].options);
  if (fastAudioOff) {
    window.EJS_defaultOptions["pcsx_rearmed_noxadecoding"] = "disabled";
    window.EJS_defaultOptions["pcsx_rearmed_nocdaudio"] = "disabled";
  }

  console.info("[PSX] Startuji hru:", {
    name: gameName,
    id: gameId,
    core: selectedCore,
    region: requestedGameRegion,
    bios: absoluteBiosUrl,
    url: absoluteGameUrl,
    size: formatSize(gameSizeBytes),
    lowMemMode: lowMemMode,
    cacheDisabled: shouldDisableRomCache,
    tvMode: tvMode,
    perfProfile: perfProfile,
    defaultOptions: window.EJS_defaultOptions
  });

  // Watchdog: detect if TV browser stalls on "Extracting files" / decompression
  var gameStarted = false;
  var watchdogSec = Number(cfg.loadWatchdogSeconds || 90);
  var watchdogTimer = setTimeout(function () {
    if (gameStarted) return;
    status("Načítání trvá neobvykle dlouho…");
    var box = $("watchdogWarning");
    if (box) {
      box.hidden = false;
      box.innerHTML =
        "<b>⚠ Hra se po " + watchdogSec + " s ještě nespustila.</b><br>" +
        "Pokud se obrazovka zasekla na <i>„Extracting files“</i> / <i>„Decompress“</i>, prohlížeč v TV pravděpodobně narazil na limit operační paměti RAM u velkého souboru (" +
        safeText(formatSize(gameSizeBytes)) + ")." +
        "<div class=\"watchdog-actions\">" +
        '<button type="button" class="primary-btn" id="wdLowMemBtn">Zkusit režim nízké paměti</button>' +
        '<button type="button" class="secondary-btn" id="wdBackBtn">Zpět do knihovny</button>' +
        "</div>";
      var b1 = $("wdLowMemBtn");
      if (b1) b1.addEventListener("click", function () {
        writeStorage("psx-low-mem", "1");
        var u = new URL(location.href);
        u.searchParams.set("lowmem", "1");
        location.href = u.toString();
      });
      var b2 = $("wdBackBtn");
      if (b2) b2.addEventListener("click", function () {
        var u = new URL(location.href);
        u.searchParams.delete("game");
        location.href = u.toString();
      });
    }
  }, watchdogSec * 1000);

  // Lightweight live FPS indicator (measures browser compositor frames while playing)
  var fpsMonitorStarted = false;
  function startFpsMonitor() {
    if (fpsMonitorStarted) return;
    var badge = $("fpsBadge");
    if (!badge || !window.requestAnimationFrame) return;
    fpsMonitorStarted = true;
    badge.hidden = false;
    var frames = 0;
    var lastTs = performance.now ? performance.now() : Date.now();
    function tick(ts) {
      frames++;
      var now = ts || (performance.now ? performance.now() : Date.now());
      var elapsed = now - lastTs;
      if (elapsed >= 1000) {
        var fps = Math.round((frames * 1000) / elapsed);
        badge.textContent = fps + " FPS";
        badge.className = "chip fps-badge " + (fps >= 24 ? "fps-ok" : (fps >= 15 ? "fps-mid" : "fps-low"));
        frames = 0;
        lastTs = now;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // Gamepad status indicator (helpful on Smart TV)
  function updateGamepadStatus() {
    var el = $("gamepadStatus");
    if (!el || !navigator.getGamepads) return;
    var pads = navigator.getGamepads() || [];
    var active = [];
    for (var i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) active.push(pads[i].id.split("(")[0].trim());
    }
    el.textContent = active.length ? ("Připojeno (" + active.length + "): " + active[0]) : "Žádný ovladač";
  }
  window.addEventListener("gamepadconnected", updateGamepadStatus);
  window.addEventListener("gamepaddisconnected", updateGamepadStatus);
  updateGamepadStatus();

  // Screen Wake Lock so Smart TV does not dim or sleep during play
  var wakeLockRef = null;
  async function requestWakeLock() {
    if (!navigator.wakeLock || !navigator.wakeLock.request) return;
    try {
      wakeLockRef = await navigator.wakeLock.request("screen");
    } catch (_) {}
  }

  var MOBILE_LAYOUT_KEY = "psx-mobile-control-layout-v1";
  var MOBILE_CONTROL_IDS = [
    "dpad", "triangle", "circle", "cross", "square",
    "l1", "l2", "r1", "r2", "start", "select",
    "speed_fast", "speed_slow", "speed_rewind"
  ];
  var mobileEditorReady = false;

  function getVirtualGamepadParent() {
    return document.querySelector(".ejs_virtualGamepad_parent");
  }

  function getControlElement(parent, id) {
    return parent ? parent.querySelector(".b_" + id) : null;
  }

  function readMobileControlLayout() {
    try {
      var parsed = JSON.parse(localStorage.getItem(MOBILE_LAYOUT_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function parseTranslate(transform) {
    var match = String(transform || "").match(/translate\(\s*(-?[0-9.]+)px\s*,\s*(-?[0-9.]+)px\s*\)/);
    return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
  }

  function applySavedMobileControlLayout() {
    var parent = getVirtualGamepadParent();
    if (!parent) return;
    var layout = readMobileControlLayout();
    for (var i = 0; i < MOBILE_CONTROL_IDS.length; i++) {
      var id = MOBILE_CONTROL_IDS[i];
      var control = getControlElement(parent, id);
      var pos = layout[id];
      if (control && pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        control.style.transform = "translate(" + pos.x + "px," + pos.y + "px)";
      }
    }
  }

  function saveMobileControlLayout() {
    var parent = getVirtualGamepadParent();
    if (!parent) return;
    var layout = {};
    for (var i = 0; i < MOBILE_CONTROL_IDS.length; i++) {
      var id = MOBILE_CONTROL_IDS[i];
      var control = getControlElement(parent, id);
      if (!control) continue;
      var pos = parseTranslate(control.style.transform);
      layout[id] = pos;
    }
    try {
      localStorage.setItem(MOBILE_LAYOUT_KEY, JSON.stringify(layout));
    } catch (_) {}
  }

  function resetMobileControlLayout() {
    var parent = getVirtualGamepadParent();
    if (parent) {
      for (var i = 0; i < MOBILE_CONTROL_IDS.length; i++) {
        var control = getControlElement(parent, MOBILE_CONTROL_IDS[i]);
        if (control) control.style.transform = "";
      }
    }
    try {
      localStorage.removeItem(MOBILE_LAYOUT_KEY);
    } catch (_) {}
  }

  function exitMobileControlEditor() {
    document.body.classList.remove("mobile-control-edit-mode");
    var parent = getVirtualGamepadParent();
    if (parent) parent.classList.remove("mobile-control-edit-mode");
    var editor = $("mobileControlsEditor");
    if (editor) editor.hidden = true;
  }

  function enterMobileControlEditor() {
    var parent = getVirtualGamepadParent();
    if (!parent) return;
    parent.style.display = "";
    parent.style.opacity = "";
    parent.classList.add("mobile-control-edit-mode");
    document.body.classList.add("mobile-control-edit-mode");
    var editor = $("mobileControlsEditor");
    if (editor) editor.hidden = false;
  }

  function setupMobileControlsEditor() {
    var parent = getVirtualGamepadParent();
    if (!parent) return false;
    applySavedMobileControlLayout();
    if (mobileEditorReady) return true;
    mobileEditorReady = true;

    function blockEditorTouch(e) {
      if (!document.body.classList.contains("mobile-control-edit-mode")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    document.addEventListener("touchstart", blockEditorTouch, true);
    document.addEventListener("touchmove", blockEditorTouch, true);
    document.addEventListener("touchend", blockEditorTouch, true);
    document.addEventListener("touchcancel", blockEditorTouch, true);

    for (var i = 0; i < MOBILE_CONTROL_IDS.length; i++) {
      (function (id) {
        var control = getControlElement(parent, id);
        if (!control) return;
        control.addEventListener("pointerdown", function (e) {
          if (!document.body.classList.contains("mobile-control-edit-mode")) return;
          e.preventDefault();
          e.stopPropagation();
          var startX = e.clientX;
          var startY = e.clientY;
          var pos = parseTranslate(control.style.transform);
          function move(ev) {
            var x = pos.x + ev.clientX - startX;
            var y = pos.y + ev.clientY - startY;
            control.style.transform = "translate(" + x + "px," + y + "px)";
          }
          function up() {
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", up);
            document.removeEventListener("pointercancel", up);
          }
          document.addEventListener("pointermove", move);
          document.addEventListener("pointerup", up);
          document.addEventListener("pointercancel", up);
        });
      })(MOBILE_CONTROL_IDS[i]);
    }

    var resetBtn = $("mobileControlsResetBtn");
    if (resetBtn) resetBtn.addEventListener("click", resetMobileControlLayout);
    var doneBtn = $("mobileControlsDoneBtn");
    if (doneBtn) doneBtn.addEventListener("click", function () {
      saveMobileControlLayout();
      exitMobileControlEditor();
    });
    return true;
  }

  var mobileControlsBtn = $("mobileControlsBtn");
  if (mobileControlsBtn) {
    mobileControlsBtn.addEventListener("click", function () {
      if (!setupMobileControlsEditor()) {
        status("Mobilní ovládání se načte až po spuštění hry.");
        return;
      }
      enterMobileControlEditor();
    });
  }

  window.EJS_onGameStart = function () {
    gameStarted = true;
    clearTimeout(watchdogTimer);
    var box = $("watchdogWarning");
    if (box) box.hidden = true;
    startFpsMonitor();
    updateGamepadStatus();
    if (tvMode) requestWakeLock();
    status("Hra spuštěna: " + (gameName || "PS1"));
    console.info("[PSX] EmulatorJS oznámil spuštění hry.");
    setTimeout(function () {
      applySavedMobileControlLayout();
    }, 50);
  };

  status("Načítám EmulatorJS Stable…");
  var script = document.createElement("script");
  script.src = window.EJS_pathtodata + "loader.js";
  script.async = true;
  script.onload = function () {
    status("EmulatorJS načten – připravuji " + gameName + (shouldDisableRomCache ? " (bez RAM cache)" : "") + "…");
  };
  script.onerror = function () {
    clearTimeout(watchdogTimer);
    status("Chyba načítání EmulatorJS");
    if ($("diagnostics")) {
      $("diagnostics").insertAdjacentHTML("afterbegin",
        '<p class="error">Nepodařilo se stáhnout EmulatorJS z CDN. Zkontroluj internet nebo blokování CDN.</p>');
    }
  };
  document.body.appendChild(script);
})();
