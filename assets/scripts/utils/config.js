 // editable config stuff 

if (window.mainColor == null) {
  window.mainColor = parseInt(localStorage.getItem("iconMainColor") || "04FF00", 16);
}
if (window.secondaryColor == null) {
  window.secondaryColor = parseInt(localStorage.getItem("iconSecondaryColor") || "00FBFF", 16);
}
window.iconGlowColor = parseInt(localStorage.getItem("iconGlowColor") || "7DFF00", 16);
window.iconGlowEnabled = localStorage.getItem("iconGlowEnabled") === "true";
window.currentPlayer = localStorage.getItem("iconCurrentPlayer") || "player_01";
window.currentShip   = localStorage.getItem("iconCurrentShip")   || "ship_01";
window.currentBall   = localStorage.getItem("iconCurrentBall")   || "player_ball_01";
window.currentWave   = localStorage.getItem("iconCurrentWave")   || "dart_01";
window.currentSpider = localStorage.getItem("iconCurrentSpider") || "spider_01";
window.currentBird   = localStorage.getItem("iconCurrentBird")   || "bird_01";
window.currentSwing = localStorage.getItem("iconCurrentSwing") || "swing_01";
const readIconEffectID = (key, max) => {
  const value = Number(localStorage.getItem(key));
  return Number.isInteger(value) && value >= 1 && value <= max ? value : 1;
};
window.currentTrail = readIconEffectID("iconCurrentTrail", 7);
window.currentShipFire = readIconEffectID("iconCurrentShipFire", 6);
window.currentDeathEffect = readIconEffectID("iconCurrentDeathEffect", 20);
window.iconExplode = localStorage.getItem("iconExplode") !== "false";
window.iconSlowRobotRun = localStorage.getItem("iconSlowRobotRun") === "true";
window.iconFastRobotRun = localStorage.getItem("iconFastRobotRun") === "true";
window.iconFastSpiderRun = localStorage.getItem("iconFastSpiderRun") === "true";
const iconFireFrameCounts = [0, 0, 9, 10, 6, 16, 5];
window.iconEffectTextureNames = (kind, id) => {
  const two = String(id).padStart(2, "0");
  if (kind === "trail") return id >= 1 && id <= 7 ? [`streak_${two}_001.png`] : [];
  if (kind !== "fire") return [];
  return Array.from({ length: iconFireFrameCounts[id] || 0 }, (_, i) =>
    `shipfire${two}_${String(i + 1).padStart(3, "0")}.png`);
};
const iconEffectTextureAttempts = new WeakMap();
window.loadIconEffectTextures = (scene, kind, id) => {
  const manager = scene.textures;
  let attempts = iconEffectTextureAttempts.get(manager);
  if (!attempts) iconEffectTextureAttempts.set(manager, attempts = new Set());
  for (const name of window.iconEffectTextureNames(kind, id)) {
    if (manager.exists(name) || attempts.has(name)) continue;
    attempts.add(name);
    const image = new Image();
    image.onload = () => {
      if (manager.list && !manager.exists(name)) manager.addImage(name, image);
    };
    image.onerror = () => {};
    image.src = `assets/game-sprites/icon-effects/${name}`;
  }
};

// Web-Dashers single-file mode: use the public Hugging Face Dataset Viewer API with normalized difficulty filters.
// This virtual legacy endpoint keeps the existing game UI/player API unchanged.
(function installHuggingFaceArchiveBridge() {
  const HF_API_ROOT = "https://datasets-server.huggingface.co";
  const DATASET = "yusp48/geometry-dash-levels";
  const CONFIG = "default";
  const SPLIT = "train";
  const GDDL_API_ROOT = "https://gdladder.com/api";
  const GDDL_TIMEOUT_MS = 10000;
  const gddlCache = new Map();
  const gddlInflight = new Map();
  const gddlMetadataById = new Map();
  const LEGACY_ORIGIN = "https://webdashers-hf.invalid";
  const API_ROOT = LEGACY_ORIGIN + "/api";
  const nativeFetch = window.fetch.bind(window);

  const responseText = (text, status = 200) => new Response(String(text), {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
  const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });

  const apiCache = new Map();
  const inflight = new Map();
  const songInfo = new Map();
  const rowIndexById = new Map();
  const metadataById = new Map();
  const textSearchStates = new Map();
  const requestTimes = [];
  let nextRequestAt = 0;
  const MIN_REQUEST_GAP_MS = 350;
  const MAX_REQUESTS_PER_MINUTE = 50;
  let lastPartialFlag = false;
  let lastReportedTotal = null;

  window._wdBackendOrigin = LEGACY_ORIGIN;
  window._gdProxyUrl = API_ROOT;
  window._gdProxyHosts = [API_ROOT];
  window.useDirectInternet = false;
  window._wdHuggingFaceDataset = DATASET;
  try { localStorage.setItem("gd_useDirectInternet", "false"); } catch (_e) {}

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  async function waitForRequestSlot() {
    const now = Date.now();
    while (requestTimes.length && requestTimes[0] <= now - 60000) requestTimes.shift();
    if (requestTimes.length >= MAX_REQUESTS_PER_MINUTE) {
      const error = new Error("Web Dashers reached its local Hugging Face request limit. Wait a minute and try again.");
      error.status = 429;
      throw error;
    }
    const wait = Math.max(0, nextRequestAt - now);
    const scheduledAt = Math.max(now, nextRequestAt);
    nextRequestAt = scheduledAt + MIN_REQUEST_GAP_MS;
    requestTimes.push(scheduledAt);
    if (wait) await sleep(wait);
  }

  async function hfJSON(endpoint, params = {}, ttl = 0) {
    const url = new URL(HF_API_ROOT + endpoint);
    url.searchParams.set("dataset", DATASET);
    if (endpoint !== "/splits" && endpoint !== "/is-valid") {
      url.searchParams.set("config", CONFIG);
      url.searchParams.set("split", SPLIT);
    }
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    const key = url.href;
    const cached = apiCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.data;
    if (inflight.has(key)) return inflight.get(key);

    const task = (async () => {
      await waitForRequestSlot();
      const response = await nativeFetch(key, { method: "GET", mode: "cors", credentials: "omit" });
      if (!response.ok) {
        let detail = "";
        try { detail = (await response.text()).slice(0, 240); } catch (_e) {}
        const error = new Error(`Hugging Face returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
        error.status = response.status;
        throw error;
      }
      const data = await response.json();
      if (data && data.error) throw new Error(String(data.error));
      if (ttl > 0) {
        apiCache.set(key, { data, expires: Date.now() + ttl });
        while (apiCache.size > 16) apiCache.delete(apiCache.keys().next().value);
      }
      return data;
    })();
    inflight.set(key, task);
    try { return await task; }
    finally { inflight.delete(key); }
  }


  async function gddlJSON(path, ttl = 15 * 60 * 1000) {
    const url = GDDL_API_ROOT + path;
    const cached = gddlCache.get(url);
    if (cached && cached.expires > Date.now()) return cached.data;
    if (gddlInflight.has(url)) return gddlInflight.get(url);
    const task = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GDDL_TIMEOUT_MS);
      try {
        const response = await nativeFetch(url, { method:"GET", mode:"cors", credentials:"omit", headers:{Accept:"application/json"}, signal:controller.signal });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`GD Ladder returned HTTP ${response.status}`);
        const data = await response.json();
        if (ttl > 0) {
          gddlCache.set(url, {data, expires:Date.now()+ttl});
          while (gddlCache.size > 3000) gddlCache.delete(gddlCache.keys().next().value);
        }
        return data;
      } catch (error) {
        if (error && error.name === "AbortError") throw new Error("GD Ladder lookup timed out after 10 seconds.");
        throw error;
      } finally { clearTimeout(timer); }
    })();
    gddlInflight.set(url, task);
    try { return await task; } finally { gddlInflight.delete(url); }
  }

  function unwrapGDDLLevel(data) {
    if (!data || typeof data !== "object") return null;
    if (data.level && typeof data.level === "object") return data.level;
    if (data.data && typeof data.data === "object") return data.data;
    return data;
  }

  function gddlTierFromObject(level) {
    const keys = ["tier", "gddlTier", "difficultyTier", "ratingTier", "tierNumber", "tier_number"];
    for (const key of keys) {
      const value = Number(level && level[key]);
      if (Number.isFinite(value) && value >= 1 && value <= 39) return Math.round(value);
    }
    return null;
  }

  function gddlTierToDemonCode(tier) {
    if (!Number.isFinite(tier) || tier < 1 || tier > 39) return null;
    if (tier <= 5) return 3;   // Easy Demon tiers 1-5
    if (tier <= 10) return 4;  // Medium Demon tiers 6-10
    if (tier <= 15) return 0;  // Hard Demon tiers 11-15
    if (tier <= 20) return 5;  // Insane Demon tiers 16-20
    return 6;                  // Extreme Demon tiers 21-39
  }

  // Hugging Face's raw Geometry Dash server fields are the primary source of
  // Demon classification. `demon` is unreliable in this archive (it is false
  // on many known Demons), while `demon_difficulty` can be stale on ordinary
  // levels. Requiring a 10-star rating AND a valid GD demon difficulty code
  // avoids both problems. GD Ladder is used only when a 10-star row is missing
  // a valid code; it never overwrites a valid Hugging Face classification.
  const HF_DEMON_CODES = new Set([0, 3, 4, 5, 6]);

  function hfDemonCode(row) {
    if (!row || numeric(row.stars, 0) !== 10) return null;
    const code = numeric(row.demon_difficulty, -1);
    return HF_DEMON_CODES.has(code) ? code : null;
  }

  async function enrichDemonFromGDDL(row) {
    if (!row || typeof row !== "object") return row;
    // A valid Hugging Face rating is authoritative and requires no network call.
    if (hfDemonCode(row) !== null) {
      row.__difficultySource = "huggingface";
      return row;
    }

    const id = String(row.level_id ?? row.levelID ?? "");
    if (!/^\d+$/.test(id) || numeric(row.stars, 0) !== 10) return row;

    // Optional fallback for incomplete 10-star archive rows only. Do not use
    // GD Ladder to promote levels with fewer than 10 stars.
    let info = gddlMetadataById.get(id);
    if (info === undefined) {
      try {
        const raw = await gddlJSON(`/level/${encodeURIComponent(id)}`);
        const level = unwrapGDDLLevel(raw);
        if (!level) {
          info = { isDemon: false, tier: null, demonCode: null };
        } else {
          const tier = gddlTierFromObject(level);
          const isDemon = tier !== null || bool(level.demon) || bool(level.isDemon) || bool(level.is_demon);
          info = isDemon
            ? { isDemon: true, tier, demonCode: gddlTierToDemonCode(tier) }
            : { isDemon: false, tier: null, demonCode: null };
        }
      } catch (error) {
        console.warn(`[Web Dashers] GD Ladder fallback unavailable for ${id}:`, error && error.message || error);
        return row;
      }
      gddlMetadataById.set(id, info);
    }

    if (info && info.isDemon) {
      row.__gddlDemon = true;
      row.__gddlTier = info.tier;
      row.__difficultySource = "gdladder-fallback";
    } else if (info) {
      row.__gddlDemon = false;
      row.__difficultySource = "huggingface-unrated-fallback";
    }
    return row;
  }

  async function enrichRowsFromGDDL(rows, concurrency = 6) {
    let cursor = 0;
    const workers = Array.from({length:Math.min(concurrency, rows.length)}, async () => {
      while (cursor < rows.length) {
        const index = cursor++;
        await enrichDemonFromGDDL(rows[index]);
      }
    });
    await Promise.all(workers);
    return rows;
  }

  function safeField(value) {
    return String(value == null ? "" : value).replace(/[:#|]/g, " ");
  }
  function utf8Base64(value) {
    const bytes = new TextEncoder().encode(String(value == null ? "" : value));
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }
  function numeric(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function bool(value) {
    return value === true || value === 1 || value === "1" || value === "true";
  }

  function isDemonLevel(row) {
    if (!row || typeof row !== "object") return false;
    // First choice: Hugging Face server rating fields.
    if (hfDemonCode(row) !== null) return true;
    // Optional GD Ladder fallback is consulted only for incomplete 10-star rows.
    return row.__gddlDemon === true;
  }

  function resolvedDemonDifficulty(row) {
    if (!isDemonLevel(row)) return -1;
    const hfCode = hfDemonCode(row);
    if (hfCode !== null) return hfCode;
    const tierCode = gddlTierToDemonCode(numeric(row && row.__gddlTier, -1));
    return tierCode !== null ? tierCode : 0;
  }

  function normalizedDifficultyCategory(row) {
    if (isDemonLevel(row)) return -2;
    if (bool(row && row.auto)) return -3;
    const numerator = numeric(row && row.difficulty_numerator, -10);
    if (numerator <= 0) return -1;
    const denominator = numeric(row && row.difficulty_denominator, 10);
    const value = denominator > 0 ? numerator / denominator : numerator / 10;
    const rounded = Math.round(value);
    return Math.abs(value - rounded) < 0.000001 && rounded >= 1 && rounded <= 5 ? rounded : -1;
  }

  function demonTierCode(value) {
    const key = String(value == null ? "" : value).toLowerCase();
    const map = {
      "1": 3, easy: 3,
      "2": 4, medium: 4, normal: 4,
      "3": 0, hard: 0,
      "4": 5, insane: 5,
      "5": 6, extreme: 6
    };
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
  }

  function demonCandidatePredicate(tier = null) {
    const target = demonTierCode(tier);
    if (target === null) return '"stars"=10';
    return `("stars"=10 AND "demon_difficulty"=${target})`;
  }

  function difficultyPredicateForCode(code) {
    if (code === -1) {
      return '("stars"<10 AND "auto"=false AND ("difficulty_numerator"=-10 OR "difficulty_numerator"=0))';
    }
    if (code >= 1 && code <= 5) {
      return `("stars"<10 AND "auto"=false AND ("difficulty_numerator"=${code * 10} OR ("difficulty_numerator"=${code} AND "difficulty_denominator"=1)))`;
    }
    if (code === -2) return demonCandidatePredicate();
    if (code === -3) return '"auto"=true';
    return null;
  }

  function songDownloadUrl(songId, suppliedUrl = null) {
    const id = String(songId == null ? "" : songId).trim();
    if (!/^\d+$/.test(id) || id === "0") return null;
    const numericId = Number(id);
    // Geometry Dash Music Library IDs use the +10,000,000 range and OGG files.
    if (numericId >= 10000000) {
      return `https://geometrydashfiles.b-cdn.net/music/${encodeURIComponent(id)}.ogg`;
    }

    // Newgrounds songs do NOT have a predictable /songs/{id}.mp3 URL.
    // Their real MP3 URL is returned by GD's song-info service (field 10),
    // and is also exposed as songLink by GDBrowser's level API.
    if (suppliedUrl) {
      let candidate = String(suppliedUrl).trim();
      try {
        if (/^https?%3A%2F%2F/i.test(candidate)) candidate = decodeURIComponent(candidate);
      } catch (_e) {}
      if (/^https?:\/\//i.test(candidate) && /\.mp3(?:[?#]|$)/i.test(candidate)) {
        return candidate.replace(/^http:\/\//i, "https://");
      }
    }
    return null;
  }

  const gdbSongInflight = new Map();
  const GDBROWSER_API_ROOT = "https://gdbrowser.com/api";

  function songMetadataFromGDBrowser(data, id) {
    if (!data || typeof data !== "object") return null;
    const expected = String(id);
    const reportedIds = [data.customSong, data.custom_song_id, data.customSongID, data.songID]
      .filter(value => value !== undefined && value !== null)
      .map(value => String(value).trim());
    if (!reportedIds.includes(expected)) return null;
    const url = songDownloadUrl(expected, data.songLink || data.songUrl || data.song_url || null);
    if (!url || !/\.mp3(?:[?#]|$)/i.test(url)) return null;
    return {
      url,
      name: String(data.songName || data.song_name || `Song #${expected}`),
      artist: String(data.songAuthor || data.song_author || "Unknown")
    };
  }

  async function resolveGDBrowserSong(id, options = {}) {
    const expected = String(id);
    const cached = songInfo.get(expected);
    const direct = songDownloadUrl(expected, cached && cached.url);
    if (direct) return { url: direct, name: cached && cached.name, artist: cached && cached.artist };
    if (Number(expected) >= 10000000) {
      return { url: songDownloadUrl(expected), name: cached && cached.name, artist: cached && cached.artist };
    }
    if (gdbSongInflight.has(expected)) return gdbSongInflight.get(expected);

    const task = (async () => {
      const candidates = cached && Array.isArray(cached.levelIds) ? cached.levelIds.slice(0, 6) : [];
      const activeLevelId = String(window.currentlevel && window.currentlevel[2] || "").replace(/^online_/, "");
      if (/^\d+$/.test(activeLevelId) && !candidates.includes(activeLevelId)) candidates.unshift(activeLevelId);
      const fetchJSON = async url => {
        const request = {
          method: "GET", mode: "cors", credentials: "omit",
          headers: { Accept: "application/json" },
          signal: options.signal
        };
        let response;
        try {
          response = await nativeFetch(url, request);
        } catch (directError) {
          if (options.signal && options.signal.aborted) throw directError;
          const relay = "https://api.allorigins.win/raw?url=" + encodeURIComponent(url);
          response = await nativeFetch(relay, request);
        }
        if (!response.ok) throw new Error(`GDBrowser song lookup returned HTTP ${response.status}`);
        return response.json();
      };

      // Prefer level IDs from the selected Hugging Face rows so the song is
      // confirmed against the exact Geometry Dash level that references it.
      for (const levelId of candidates) {
        try {
          const data = await fetchJSON(`${GDBROWSER_API_ROOT}/level/${encodeURIComponent(levelId)}`);
          const resolved = songMetadataFromGDBrowser(data, expected);
          if (resolved) return resolved;
          // Some GDBrowser deployments only include songLink on a full level
          // download response. Try it once before moving on to another level.
          const full = await fetchJSON(`${GDBROWSER_API_ROOT}/level/${encodeURIComponent(levelId)}?download`);
          const fullResolved = songMetadataFromGDBrowser(full, expected);
          if (fullResolved) return fullResolved;
        } catch (error) {
          if (options.signal && options.signal.aborted) throw error;
        }
      }

      // Fallback: ask GDBrowser for levels using this custom song ID. This is
      // useful when a song is selected from the editor rather than a level card.
      try {
        const searchUrl = `${GDBROWSER_API_ROOT}/search/*?songID=${encodeURIComponent(expected)}&customSong`;
        const results = await fetchJSON(searchUrl);
        const levels = Array.isArray(results) ? results : (Array.isArray(results && results.levels) ? results.levels : []);
        for (const level of levels.slice(0, 10)) {
          const resolved = songMetadataFromGDBrowser(level, expected);
          if (resolved) return resolved;
        }
      } catch (error) {
        if (options.signal && options.signal.aborted) throw error;
      }

      throw new Error(`No direct Newgrounds MP3 URL was returned for song ${expected}. The song may be removed, unavailable for Geometry Dash, or not present in GDBrowser's level data.`);
    })();

    gdbSongInflight.set(expected, task);
    try { return await task; }
    finally { gdbSongInflight.delete(expected); }
  }

  function rememberSong(level) {
    const id = String(level.custom_song_id ?? level.customSong ?? level.customSongID ?? "").trim();
    if (!id || id === "0") return;
    const previous = songInfo.get(id) || {};
    const levelId = String(level.level_id ?? level.id ?? "").trim();
    const levelIds = Array.from(new Set([...(previous.levelIds || []), ...(levelId ? [levelId] : [])]));
    const suppliedUrl = level.song_url || level.song_link || level.songLink || previous.url || null;
    songInfo.set(id, {
      id,
      name: String(level.songName || level.song_name || previous.name || `Song #${id}`),
      artist: String(level.songAuthor || level.song_author || previous.artist || "Unknown"),
      url: songDownloadUrl(id, suppliedUrl),
      levelIds
    });
  }
  function compactRow(row, rowIndex) {
    if (!row || typeof row !== "object") return null;
    const copy = { ...row };
    delete copy.level_string;
    copy.__row_idx = Number.isInteger(rowIndex) ? rowIndex : (Number.isInteger(copy.row_idx) ? copy.row_idx : null);
    delete copy.row_idx;
    return copy;
  }
  function rememberRow(row, rowIndex) {
    const id = String(row && row.level_id != null ? row.level_id : "");
    if (!id) return null;
    if (Number.isInteger(rowIndex)) rowIndexById.set(id, rowIndex);
    const compact = compactRow(row, rowIndex);
    if (compact) metadataById.set(id, compact);
    rememberSong(row);
    if (rowIndexById.size > 4000) {
      const first = rowIndexById.keys().next().value;
      rowIndexById.delete(first);
      metadataById.delete(first);
    }
    return compact;
  }

  function matchesLegacyFilters(row, form) {
    if (numeric(row.game_version, -1) !== 21) return false;
    const truthy = key => form.has(key) && !["0", "false", ""].includes(String(form.get(key)).toLowerCase());
    if (truthy("featured") && numeric(row.feature_score) <= 0) return false;
    if (truthy("coins") && numeric(row.coins) <= 0) return false;
    if (truthy("epic") && numeric(row.epic) <= 0) return false;
    if (truthy("twoPlayer") && !bool(row.two_player)) return false;
    if (truthy("starred") && numeric(row.stars) <= 0) return false;
    if (truthy("noStar") && numeric(row.stars) > 0) return false;
    if (truthy("original") && numeric(row.copied_id) !== 0) return false;
    if (truthy("customSong") && numeric(row.custom_song_id) <= 0) return false;
    if (form.has("length") && numeric(row.length, -1) !== numeric(form.get("length"), -2)) return false;
    if (form.has("songID") && numeric(row.custom_song_id, -1) !== numeric(form.get("songID"), -2)) return false;
    if (form.has("user") && /^\d+$/.test(String(form.get("user"))) && numeric(row.player_id, -1) !== numeric(form.get("user"), -2)) return false;
    if (truthy("gauntlet") && !bool(row.is_gauntlet)) return false;

    const diffParam = String(form.get("diff") || "").trim();
    if (diffParam) {
      const codes = diffParam.split(",").map(x => Number(x.trim())).filter(Number.isFinite);
      if (codes.length && !codes.includes(normalizedDifficultyCategory(row))) return false;
    }

    const demonFilter = String(form.get("demonFilter") || "").toLowerCase();
    if (demonFilter) {
      const target = demonTierCode(demonFilter);
      if (target !== null && (!isDemonLevel(row) || resolvedDemonDifficulty(row) !== target)) return false;
    }
    return true;
  }

  function whereFromForm(_form, _forceFeatured = false, _skipDemonFilter = false, _skipDifficultyFilter = false) {
    // Keep the Dataset Viewer predicate to one simple equality. Demon
    // membership is verified against GD Ladder after candidate rows arrive.
    return '\"game_version\"=21';
  }

  function toLegacyLevel(level, includeData = false) {
    const customSong = String(level.custom_song_id ?? "0");
    const values = {
      1: safeField(level.level_id),
      2: safeField(level.level_name || "Unknown"),
      3: utf8Base64(level.description || ""),
      4: includeData ? String(level.level_string || "") : "",
      5: safeField(level.version || 1),
      6: safeField(level.player_id || 0),
      9: numeric(level.difficulty_numerator),
      10: numeric(level.downloads),
      12: Math.max(0, numeric(level.official_song)),
      14: numeric(level.likes),
      15: numeric(level.length),
      16: 0,
      17: isDemonLevel(level) ? 1 : 0,
      18: numeric(level.stars),
      19: numeric(level.feature_score),
      25: bool(level.auto) ? 1 : 0,
      27: safeField(level.password || 0),
      28: 0,
      29: 0,
      30: numeric(level.copied_id),
      31: bool(level.two_player) ? 1 : 0,
      35: safeField(customSong || "0"),
      37: numeric(level.coins),
      38: bool(level.verified_coins) ? 1 : 0,
      39: numeric(level.stars_requested),
      40: bool(level.low_detail_mode) ? 1 : 0,
      42: numeric(level.epic),
      43: isDemonLevel(level) ? resolvedDemonDifficulty(level) : 0,
      45: numeric(level.objects),
      46: numeric(level.editor_time),
      47: numeric(level.editor_time_copies),
      48: safeField(level.extra_string || ""),
      52: "",
      53: "",
      54: 0,
      57: 0
    };
    return Object.entries(values).map(([key, value]) => `${key}:${value}`).join(":");
  }

  function legacyResponse(rows, total, offset) {
    if (!rows.length) return "-1";
    const authors = new Map();
    const songs = new Map();
    const levelStrings = rows.map(row => {
      const authorId = String(row.player_id || "0");
      if (!authors.has(authorId)) authors.set(authorId, `${authorId}:${safeField(row.creator_name || `Player ${authorId}`)}:0`);
      const songId = String(row.custom_song_id || "");
      if (songId && songId !== "0" && !songs.has(songId)) {
        songs.set(songId, `1~|~${songId}~|~2~|~Song #${songId}`);
      }
      const id = String(row.level_id || "");
      if (id) {
        if (Number.isInteger(row.__row_idx)) rowIndexById.set(id, row.__row_idx);
        metadataById.set(id, row);
      }
      rememberSong(row);
      return toLegacyLevel(row, false);
    });
    const pageInfo = `${Math.max(0, numeric(total))}:${Math.max(0, numeric(offset))}:10`;
    return [levelStrings.join("|"), [...authors.values()].join("|"), [...songs.values()].join("~:~"), pageInfo].join("#");
  }

  async function parseBody(init) {
    if (init && init.body instanceof URLSearchParams) return init.body;
    if (init && typeof init.body === "string") return new URLSearchParams(init.body);
    if (init && init.body instanceof FormData) {
      const params = new URLSearchParams();
      for (const [key, value] of init.body.entries()) params.set(key, String(value));
      return params;
    }
    return new URLSearchParams("");
  }
  function unwrapRows(data) {
    return Array.isArray(data && data.rows) ? data.rows : [];
  }
  function compactEntries(data) {
    return unwrapRows(data).map(entry => rememberRow(entry.row || {}, entry.row_idx)).filter(Boolean);
  }

  async function searchByText(text, page, form) {
    const cleanText = String(text || "").trim();
    const canonical = value => String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    const normalizedQuery = canonical(cleanText);
    const tokens = normalizedQuery.split(" ").filter(Boolean);
    if (!tokens.length) return responseText("-1");

    const filterKey = [...form.entries()]
      .filter(([key]) => !["page", "str", "type", "secret"].includes(key))
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}=${v}`).join("&");
    const key = `${normalizedQuery}|${filterKey}`;
    let state = textSearchStates.get(key);
    if (!state) {
      state = {
        rows: [], ids: new Set(), offset: 0, sourceTotal: null,
        exhausted: false, partial: false, scans: 0, mode: "init",
        exactTried: false, exactWhere: null
      };
      textSearchStates.set(key, state);
      if (textSearchStates.size > 40) textSearchStates.delete(textSearchStates.keys().next().value);
    }

    const needed = (page + 1) * 10;
    const diffCodes = String(form.get("diff") || "").split(",").map(v => Number(v.trim())).filter(Number.isFinite);
    const needsDemonResolution = diffCodes.includes(-2) || form.has("demonFilter");

    const addEntries = async (entries) => {
      const matchingRows = [];
      for (const entry of entries) {
        const row = entry && entry.row || {};
        if (numeric(row.game_version, -1) !== 21) continue;
        const title = canonical(row.level_name || "");
        if (!tokens.every(token => title.includes(token))) continue;
        matchingRows.push({ row, rowIndex: entry.row_idx });
      }

      // Demon metadata is only awaited when the user explicitly filters for
      // Demons. Ordinary title searches must not wait on another API.
      if (needsDemonResolution) {
        await enrichRowsFromGDDL(
          matchingRows.map(item => item.row).filter(row => numeric(row.stars, 0) === 10 && hfDemonCode(row) === null),
          6
        );
      }

      for (const item of matchingRows) {
        if (!matchesLegacyFilters(item.row, form)) continue;
        const compact = rememberRow(item.row, item.rowIndex);
        const id = compact && String(compact.level_id);
        if (compact && id && !state.ids.has(id)) {
          state.ids.add(id);
          state.rows.push(compact);
        }
      }
      return matchingRows.length;
    };

    // Fast path: the Hugging Face /filter endpoint compares an exact title and
    // returns only ten rows. This avoids the expensive full-text index, which
    // searches every string column including the very large level_string field.
    // Try the user's capitalization, then a simple title-case variant.
    if (!state.exactTried && state.rows.length < needed) {
      state.exactTried = true;
      const titleCase = cleanText.replace(/(^|\s)(\p{L})/gu, (_m, prefix, letter) => prefix + letter.toLocaleUpperCase());
      const variants = [...new Set([cleanText, titleCase])];
      for (const variant of variants) {
        const escapedTitle = variant.replace(/'/g, "''");
        const where = `"game_version"=21 AND "level_name"='${escapedTitle}'`;
        try {
          const exactData = await hfJSON("/filter", {
            where,
            orderby: '"likes" DESC',
            offset: 0,
            length: 10
          }, 60_000);
          const exactEntries = unwrapRows(exactData);
          const exactMatches = exactEntries.filter(entry => {
            const row = entry && entry.row || {};
            return numeric(row.game_version, -1) === 21 && canonical(row.level_name || "") === normalizedQuery;
          });
          state.sourceTotal = numeric(exactData && exactData.num_rows_total, exactMatches.length);
          if (exactMatches.length) {
            state.mode = "exact";
            state.exactWhere = where;
            state.offset = exactEntries.length;
            state.partial = exactData.partial === true;
            await addEntries(exactMatches);
            state.exhausted = exactEntries.length < 10 || (state.sourceTotal > 0 && state.offset >= state.sourceTotal);
            break;
          }
        } catch (error) {
          // A missing exact filter match is normal for partial-name searches.
          console.debug("[Web Dashers] Exact HF title lookup did not match; using one-page text search.", error);
        }
      }
      if (state.mode === "init") state.mode = "text";
    }

    // Exact-title pagination uses /filter in ten-row slices. Partial searches
    // use a strict two-page /search budget (10 rows per page), never ten large
    // serial searches. The UI can request another slice when the player asks.
    let batchesThisCall = 0;
    const maxBatches = state.mode === "exact" ? 2 : 2;
    while (state.rows.length < needed && !state.exhausted && batchesThisCall < maxBatches) {
      let data;
      let entries;
      if (state.mode === "exact") {
        data = await hfJSON("/filter", {
          where: state.exactWhere,
          orderby: '"likes" DESC',
          offset: state.offset,
          length: 10
        }, 60_000);
      } else {
        data = await hfJSON("/search", {
          query: cleanText,
          offset: state.offset,
          length: 10
        }, 60_000);
      }
      entries = unwrapRows(data);
      state.scans++;
      batchesThisCall++;
      const totalValue = Number(data && data.num_rows_total);
      if (Number.isFinite(totalValue) && totalValue >= 0) state.sourceTotal = totalValue;
      state.partial = state.partial || data.partial === true;

      if (state.mode === "exact") {
        const exactMatches = entries.filter(entry => {
          const row = entry && entry.row || {};
          return numeric(row.game_version, -1) === 21 && canonical(row.level_name || "") === normalizedQuery;
        });
        await addEntries(exactMatches);
      } else {
        await addEntries(entries);
      }

      state.offset += entries.length;
      if (!entries.length || entries.length < 10 ||
          (state.sourceTotal !== null && state.sourceTotal > 0 && state.offset >= state.sourceTotal)) {
        state.exhausted = true;
      }
    }

    lastPartialFlag = state.partial;
    const selected = state.rows.slice(page * 10, page * 10 + 10);
    if (!selected.length) {
      lastReportedTotal = state.exhausted ? 0 : Math.max(10, state.rows.length + 10);
      return responseText("-1");
    }
    const estimatedTotal = state.exhausted ? state.rows.length : Math.max(state.rows.length + 10, needed + 10);
    lastReportedTotal = state.exhausted ? state.rows.length : state.sourceTotal || estimatedTotal;
    return responseText(legacyResponse(selected, estimatedTotal, page * 10));
  }

  // Demon browser: ask the Hugging Face filter index for the complete matching
  // Demon set, already ordered by likes. The API returns ten rows per page, so
  // page 0 is the ten most-liked matches, page 1 is the next ten, and so on.
  // This avoids the old 400-row client-side scan, which could miss less-popular
  // Demons and produce incomplete or misleading page totals.
  async function demonListCompat(form, page) {
    const target = demonTierCode(form.get("demonFilter"));
    const clauses = [
      '"game_version"=21',
      '"stars"=10'
    ];

    if (target !== null) {
      clauses.push(`"demon_difficulty"=${target}`);
    } else {
      clauses.push('("demon_difficulty"=3 OR "demon_difficulty"=4 OR "demon_difficulty"=0 OR "demon_difficulty"=5 OR "demon_difficulty"=6)');
    }

    const truthy = key => form.has(key) && !["0", "false", ""].includes(String(form.get(key)).toLowerCase());
    // Preserve the other common search toggles as server-side predicates so
    // page offsets and the reported total still refer to the filtered result.
    if (truthy("noStar")) return responseText("-1"); // impossible alongside stars=10
    if (truthy("featured")) clauses.push('"feature_score">0');
    if (truthy("coins")) clauses.push('"coins">0');
    if (truthy("epic")) clauses.push('"epic">0');
    if (truthy("twoPlayer")) clauses.push('"two_player"=true');
    if (truthy("original")) clauses.push('"copied_id"=0');
    if (truthy("customSong")) clauses.push('"custom_song_id">0');
    if (truthy("gauntlet")) clauses.push('"is_gauntlet"=true');

    const addNumericClause = (formKey, column) => {
      if (!form.has(formKey)) return;
      const raw = String(form.get(formKey) || "").trim();
      if (/^\d+$/.test(raw)) clauses.push(`"${column}"=${Number(raw)}`);
    };
    addNumericClause("length", "length");
    addNumericClause("songID", "custom_song_id");
    addNumericClause("user", "player_id");

    const where = clauses.join(" AND ");
    const data = await hfJSON("/filter", {
      where,
      orderby: '"likes" DESC',
      offset: page * 10,
      length: 10
    }, 30000);

    const entries = unwrapRows(data);
    const rows = entries
      .map(entry => ({ row: entry && entry.row || {}, rowIndex: entry && entry.row_idx }))
      .filter(item => {
        const row = item.row;
        if (numeric(row.game_version, -1) !== 21 || hfDemonCode(row) === null) return false;
        if (target !== null && hfDemonCode(row) !== target) return false;
        return matchesLegacyFilters(row, form);
      });

    // The API sorts globally before slicing. Sorting this returned page again
    // also protects against any unexpected row ordering within the response.
    rows.sort((a, b) => numeric(b.row.likes) - numeric(a.row.likes));
    const selected = rows.map(item => rememberRow(item.row, item.rowIndex)).filter(Boolean);
    const total = numeric(data && data.num_rows_total, selected.length);
    lastPartialFlag = data && data.partial === true;
    lastReportedTotal = total;

    return selected.length
      ? responseText(legacyResponse(selected, total, page * 10))
      : responseText("-1");
  }

  async function searchCompat(init, forceFeatured = false) {
    const form = await parseBody(init);
    const text = String(form.get("str") || "").trim();
    const page = Math.max(0, Number.parseInt(form.get("page") || "0", 10) || 0);
    if (text && text !== "*") return await searchByText(text, page, form);

    const diffCodes = String(form.get("diff") || "").split(",").map(value => Number(value.trim())).filter(Number.isFinite);
    const hasSelectedDemonTier = String(form.get("demonFilter") || "").trim() !== "";
    const isOnlyDemonFilter = diffCodes.length === 1 && diffCodes[0] === -2;
    if (hasSelectedDemonTier || isOnlyDemonFilter) {
      return await demonListCompat(form, page);
    }

    // Keep the original Hugging Face archive request shape intact:
    // /filter?dataset=...&config=default&split=train
    //   &where=%22game_version%22%3D21&orderby=%22likes%22+DESC
    //   &offset=0&length=10
    // GD Ladder is queried separately, only for Demon metadata.
    const candidates = [];
    const needed = (page + 1) * 10;
    let offset = 0;
    let total = 0;
    let partial = false;
    const maxBatches = 40; // up to 400 archive rows for selective client-side filters

    for (let batch = 0; batch < maxBatches && candidates.length < needed; batch++) {
      const data = await hfJSON("/filter", {
        where: '"game_version"=21',
        orderby: '"likes" DESC',
        offset,
        length: 10
      }, 30000);
      const entries = unwrapRows(data);
      total = numeric(data.num_rows_total, total);
      partial = partial || data.partial === true;
      if (!entries.length) break;

      const rows = entries.map(entry => entry && entry.row || {})
        .filter(row => numeric(row.game_version, -1) === 21);

      // Keep Hugging Face's records and ordering as the source of the level
      // browser. GD Ladder only enriches potential Demon records by ID.
      await enrichRowsFromGDDL(
        rows.filter(row => numeric(row.stars, 0) === 10 && hfDemonCode(row) === null),
        6
      );
      for (const row of rows) {
        if (!matchesLegacyFilters(row, form)) continue;
        candidates.push(row);
      }

      offset += entries.length;
      if (entries.length < 10 || (total > 0 && offset >= total)) break;
    }

    lastPartialFlag = partial;
    lastReportedTotal = total;
    const selected = candidates.slice(page * 10, page * 10 + 10)
      .map(row => rememberRow(row, null)).filter(Boolean);
    return selected.length
      ? responseText(legacyResponse(selected, Math.max(selected.length, total), page * 10))
      : responseText("-1");
  }

  async function getLevelRowById(id) {
    const cleanId = String(id || "").trim();
    if (!/^\d+$/.test(cleanId)) return null;
    let data;
    const knownOffset = rowIndexById.get(cleanId);
    if (Number.isInteger(knownOffset)) {
      data = await hfJSON("/rows", { offset: knownOffset, length: 1 });
    } else {
      data = await hfJSON("/filter", {
        where: `"level_id"=${Number(cleanId)}`,
        offset: 0,
        length: 1
      });
    }
    const entries = unwrapRows(data);
    if (!entries.length) return null;
    const entry = entries[0];
    const row = entry.row || {};
    if (String(row.level_id) !== cleanId) return null;
    const truncated = Array.isArray(entry.truncated_cells) && entry.truncated_cells.some(cell => {
      return String(typeof cell === "string" ? cell : (cell && (cell.column || cell.name) || "")).includes("level_string");
    });
    if (truncated) {
      const error = new Error("Hugging Face truncated this level's level_string in the Dataset Viewer response. This level cannot be downloaded through the current viewer API.");
      error.status = 413;
      throw error;
    }
    if (!row.level_string) return null;
    await enrichDemonFromGDDL(row);
    rememberRow(row, entry.row_idx);
    return row;
  }

  async function downloadCompat(init) {
    const form = await parseBody(init);
    const id = String(form.get("levelID") || "").trim();
    if (id === "-1" || id === "-2") return responseText("-1");
    const row = await getLevelRowById(id);
    if (!row || !row.level_string) return responseText(`Level ${id} is not available in the Hugging Face archive. GD Ladder is used only for demon metadata, not level downloads.`, 404);
    await enrichDemonFromGDDL(row);
    rememberSong(row);
    return responseText(toLegacyLevel(row, true));
  }

  async function songCompat(init) {
    const form = await parseBody(init);
    const id = String(form.get("songID") || "").trim();
    if (!/^\d+$/.test(id) || id === "0") return responseText("-1");
    const song = songInfo.get(id) || { id, name: `Song #${id}`, artist: "Unknown", url: null, levelIds: [] };
    let resolved;
    try {
      resolved = await resolveGDBrowserSong(id);
    } catch (error) {
      console.warn("Unable to resolve direct song URL", id, error);
      return responseText("-1");
    }
    song.url = resolved.url;
    if (resolved.name && (!song.name || song.name === `Song #${id}`)) song.name = resolved.name;
    if (resolved.artist && song.artist === "Unknown") song.artist = resolved.artist;
    songInfo.set(id, song);
    const body = ["1", id, "2", safeField(song.name), "4", safeField(song.artist), "10", encodeURIComponent(song.url)].join("~|~");
    return responseText(body);
  }

  async function levelInfoCompat(id) {
    const row = await getLevelRowById(id);
    if (!row) return jsonResponse({ error: "This level ID was not found in the Hugging Face archive." }, 404);
    await enrichDemonFromGDDL(row);
    const officialSong = Math.max(0, numeric(row.official_song));
    const customSongId = String(row.custom_song_id || "0");
    const songName = customSongId !== "0" ? `Song #${customSongId}` : ((window.allLevels && window.allLevels[officialSong] && window.allLevels[officialSong][1]) || "Unknown");
    return jsonResponse({
      id: String(row.level_id),
      name: String(row.level_name || "Unknown"),
      author: `Player ${numeric(row.player_id)}`,
      authorID: numeric(row.player_id),
      songName,
      customSong: customSongId,
      gameVersion: numeric(row.game_version),
      difficulty: isDemonLevel(row) ? ({3:"Easy Demon",4:"Medium Demon",0:"Hard Demon",5:"Insane Demon",6:"Extreme Demon"}[resolvedDemonDifficulty(row)] || "Demon") : "",
      data: row.level_string
    });
  }

  window.fetch = async function(input, init = {}) {
    let requestUrl;
    try { requestUrl = new URL(input instanceof Request ? input.url : String(input), window.location.href); }
    catch (_e) { return nativeFetch(input, init); }
    const method = String((init && init.method) || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (requestUrl.origin === LEGACY_ORIGIN && requestUrl.pathname === "/api/getGJLevels21.php") {
      try { return await searchCompat(init, false); }
      catch (error) { return responseText(error.message || "Hugging Face level search failed", error.status || 502); }
    }
    if (requestUrl.origin === LEGACY_ORIGIN && requestUrl.pathname === "/api/downloadGJLevel22.php") {
      try { return await downloadCompat(init); }
      catch (error) { return responseText(error.message || "Hugging Face level download failed", error.status || 502); }
    }
    if (requestUrl.origin === LEGACY_ORIGIN && requestUrl.pathname === "/api/getGJSongInfo.php") {
      return songCompat(init);
    }
    if (requestUrl.origin === LEGACY_ORIGIN && requestUrl.pathname === "/api/getGJDailyLevel.php") {
      return responseText("0|0");
    }
    if (requestUrl.origin === LEGACY_ORIGIN && requestUrl.pathname.startsWith("/api/level/") && method === "GET") {
      const id = requestUrl.pathname.split("/").pop();
      try { return await levelInfoCompat(id); }
      catch (error) { return jsonResponse({ error: error.message || "Hugging Face level lookup failed" }, error.status || 502); }
    }
    return nativeFetch(input, init);
  };

  window.getGdApiBase = () => API_ROOT;
  window.getGdApiUrl = path => `${API_ROOT}${String(path).startsWith("/") ? "" : "/"}${path}`;
  window.fetchGdApi = (path, options = {}) => window.fetch(window.getGdApiUrl(path), options);
  window.getGdAudioUrl = songUrl => songUrl;
  window.fetchGdAudio = async (songUrl, options = {}) => {
    try {
      return await nativeFetch(songUrl, { ...options, mode: "cors", credentials: "omit" });
    } catch (directError) {
      if (options.signal && options.signal.aborted) throw directError;
      let host = "";
      try { host = new URL(songUrl).hostname.toLowerCase(); } catch (_e) {}
      const trustedAudioHost = host === "audio.ngfiles.com" || host.endsWith(".ngfiles.com") ||
        host === "geometrydashfiles.b-cdn.net" || host === "geometrydashcontent.b-cdn.net";
      if (!trustedAudioHost) throw directError;
      const relay = "https://api.allorigins.win/raw?url=" + encodeURIComponent(String(songUrl));
      const response = await nativeFetch(relay, {
        ...options, method: "GET", mode: "cors", credentials: "omit"
      });
      if (!response.ok) throw new Error(`Audio host and CORS relay both failed (HTTP ${response.status}).`);
      return response;
    }
  };
  window.fetchSongById = async function(songId, options = {}, suppliedSongUrl = null) {
    const id = String(songId == null ? "" : songId).trim();
    if (!/^\d+$/.test(id) || id === "0") throw new Error(`Invalid Geometry Dash song ID: ${songId}`);
    const cachedSong = songInfo.get(id);
    let songUrl = songDownloadUrl(id, suppliedSongUrl || (cachedSong && cachedSong.url));
    let resolvedInfo = null;
    if (!songUrl) {
      resolvedInfo = await resolveGDBrowserSong(id, options);
      songUrl = resolvedInfo && resolvedInfo.url;
      if (songUrl) {
        const previous = songInfo.get(id) || { id, levelIds: [] };
        previous.url = songUrl;
        if (resolvedInfo.name) previous.name = resolvedInfo.name;
        if (resolvedInfo.artist) previous.artist = resolvedInfo.artist;
        songInfo.set(id, previous);
      }
    }
    if (!songUrl) throw new Error(`No downloadable audio URL was found for song ${id}.`);

    const response = await window.fetchGdAudio(songUrl, options);
    if (!response || !response.ok) {
      throw new Error(`Song download failed${response ? ` (HTTP ${response.status})` : ""}: ${songUrl}`);
    }
    const contentType = String(response.headers && response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html") || contentType.includes("application/json")) {
      throw new Error(`The song host returned ${contentType}, not an audio file. The song may be unavailable for Geometry Dash.`);
    }
    return response;
  };
  window._wdHuggingFaceStatus = () => ({
    dataset: DATASET,
    api: HF_API_ROOT,
    difficultySource: "Hugging Face stars + demon_difficulty + difficulty_numerator + auto; GD Ladder fallback only for incomplete 10-star rows",
    partial: lastPartialFlag,
    reportedRows: lastReportedTotal,
    cachedLevelIds: rowIndexById.size,
    cachedApiRequests: apiCache.size,
    inFlight: inflight.size
  });
  // Kept for compatibility with any older Web-Dashers diagnostic buttons.
  window._gddlCacheInfo = () => ({ entries: gddlCache.size, inFlight: gddlInflight.size, source: "GD Ladder" });
})();
window.currentlevel = [
	"stereo_madness", // internal level name
	"Stereo Madness", // proper level name
	"level_1",        // level id in assets/levels
	["RobTop", "Forever Bound"]   // person who made the song
];
window.iconPreloadAll = false;
window.orbClickScale = 2.0;
window.orbClickShrinkTime = 250;
window.orbParticleSize = 3.5;

const urlParams = new URLSearchParams(window.location.search);
if (urlParams.has('id')) {
  window.levelID = urlParams.get('id');
}

function hexToHexadecimal(str) {
  return parseInt(str, 16);
}

function hexadecimalToHex(num) {
  return num.toString(16).padStart(6, '0');
}

let screenWidth = 1138;
const screenHeight = 640;
const a = 60;
const o = 180;
let centerX = screenWidth / 2 - 150;
function l(newWidth) {
  screenWidth = newWidth;
  centerX = screenWidth / 2 - 150;
}
function getDynamicScreenWidth() {
  const w = window.innerWidth || 1138;
  const h = window.innerHeight || 640;
  return Math.round(Math.min(1494, Math.max(1024, screenHeight * (w / h))));
}
const u = 1 / 240;
const SpeedPortal = {
  HALF: 9.30222544655,
  ONE_TIMES: 11.540004,
  TWO_TIMES: 14.3488938625,
  THREE_TIMES: 17.3333393414,
  FOUR_TIMES: 21.3333407279
}
let playerSpeed = SpeedPortal.ONE_TIMES;
const d = 0.9;
const p = 1.916398;
const f = 600;
const g = a;
const jumpPadType = "jump_pad";
const jumpRingType = "jump_ring";
const T = 460;
function b(y) {
  return T - y;
}
let S = Phaser.BlendModes.ADD;
let E = Phaser.BlendModes.NORMAL;

const fs = 1000;
const gs = 1001;


window.ICON_COUNTS = { icon: 485, ship: 169, ball: 119, wave: 96, ufo: 149, robot: 68, spider: 69, swing: 43 };

const ICON_BASE_RE = /^((?:player_ball|player|ship|dart|bird|spider|robot|swing)_\d{2,3})(?:_.*)?_001\.png$/;
window._iconAtlasFailed  = window._iconAtlasFailed  || new Set();
window._iconAtlasPending = window._iconAtlasPending || new Set();

function iconBaseOf(frameName) {
  const m = ICON_BASE_RE.exec(String(frameName || ""));
  return m ? m[1] : null;
}
function iconAtlasKey(frameName) {
  const b = iconBaseOf(frameName);
  return b ? "icon_" + b : null;
}
function iconAtlasPath(base) {
  return "assets/icons/" + base + "-hd";
}
function getEquippedIconBases() {
  const robot = window.currentRobot || localStorage.getItem("iconCurrentRobot") || "robot_01";
  const list = [window.currentPlayer, window.currentShip, window.currentBall,
                window.currentWave, window.currentBird, window.currentSpider, robot, window.currentSwing];
  const out = ["player_02"];
  for (const v of list) {
    const b = iconBaseOf(String(v || "") + "_001.png");
    if (b && !out.includes(b)) out.push(b);
  }
  return out;
}
function _plistNode(el) {
  switch (el.tagName) {
    case "dict": {
      const o = {};
      const kids = Array.from(el.children);
      for (let i = 0; i + 1 < kids.length; i += 2) o[kids[i].textContent] = _plistNode(kids[i + 1]);
      return o;
    }
    case "array":   return Array.from(el.children).map(_plistNode);
    case "integer": return parseInt(el.textContent, 10);
    case "real":    return parseFloat(el.textContent);
    case "true":    return true;
    case "false":   return false;
    default:        return el.textContent;
  }
}
function _plistNums(s) {
  return (String(s).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
}
function _plistFrames(plist) {
  const fmt = (plist.metadata && plist.metadata.format) || 3;
  const out = [];
  for (const name of Object.keys(plist.frames || {})) {
    const d = plist.frames[name];
    let x, y, w, h, rotated, ox, oy, srcW, srcH;
    if (fmt >= 3) {
      [x, y] = _plistNums(d.textureRect);
      [w, h] = _plistNums(d.spriteSize);
      rotated = !!d.textureRotated;
      [ox, oy] = _plistNums(d.spriteOffset);
      [srcW, srcH] = _plistNums(d.spriteSourceSize);
    } else {
      [x, y, w, h] = _plistNums(d.frame);
      rotated = !!d.rotated;
      [ox, oy] = _plistNums(d.offset);
      [srcW, srcH] = _plistNums(d.sourceSize);
    }
    out.push({
      name, x, y, w, h, rotated, srcW, srcH,
      sx: Math.round((srcW - w) / 2 + ox),
      sy: Math.round((srcH - h) / 2 - oy),
    });
  }
  return out;
}
function _packIconFrames(frames, minW) {
  const pad = 2;
  const maxW = Math.max(minW || 0, ...frames.map(f => f.w + pad * 2));
  frames.sort((a, b) => b.h - a.h || (a.name < b.name ? -1 : 1));
  let x = pad, y = pad, rowH = 0;
  for (const f of frames) {
    if (x + f.w + pad > maxW) { x = pad; y += rowH + pad; rowH = 0; }
    f.dx = x; f.dy = y;
    x += f.w + pad;
    rowH = Math.max(rowH, f.h);
  }
  return { w: maxW, h: y + rowH + pad };
}
function _buildIconAtlasFromPlist(scene, base) {
  const xml = scene.cache.xml.get("iconplist_" + base);
  const img = scene.textures.get("iconimg_" + base).getSourceImage();
  const plist = _plistNode(xml.documentElement.firstElementChild);
  const frames = _plistFrames(plist);
  if (!frames.length) throw new Error("no frames in plist");
  const size = _packIconFrames(frames, img.width);
  const canvas = document.createElement("canvas");
  canvas.width = size.w; canvas.height = size.h;
  const ctx = canvas.getContext("2d");
  for (const f of frames) {
    if (f.rotated) {
      ctx.save();
      ctx.translate(f.dx, f.dy + f.h);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(img, f.x, f.y, f.h, f.w, 0, 0, f.h, f.w);
      ctx.restore();
    } else {
      ctx.drawImage(img, f.x, f.y, f.w, f.h, f.dx, f.dy, f.w, f.h);
    }
  }
  const tex = scene.textures.addCanvas("icon_" + base, canvas);
  if (!tex) throw new Error("texture key already exists");
  for (const f of frames) {
    const fr = tex.add(f.name, 0, f.dx, f.dy, f.w, f.h);
    if (fr && (f.w !== f.srcW || f.h !== f.srcH || f.sx || f.sy)) {
      fr.setTrim(f.srcW, f.srcH, f.sx, f.sy, f.w, f.h);
    }
  }
}
const deathEffectLoads = new WeakMap();
const deathEffectAtlases = new WeakMap();
window.loadIconDeathEffect = (scene, id) => {
  if (!Number.isInteger(id) || id < 2 || id > 20) return Promise.resolve(null);
  const manager = scene.textures;
  let loads = deathEffectLoads.get(manager);
  if (!loads) deathEffectLoads.set(manager, loads = new Map());
  if (loads.has(id)) return loads.get(id);
  const key = `iconDeathEffect_${id}`;
  const base = `assets/game-sprites/icon-effects/PlayerExplosion_${String(id - 1).padStart(2, "0")}`;
  const task = (async () => {
    for (const [suffix, resolution] of [["-hd", 2], ["", 1], ["-uhd", 4]]) {
      try {
        const response = await fetch(base + suffix + ".plist");
        if (!response.ok) continue;
        const xml = new DOMParser().parseFromString(await response.text(), "application/xml");
        if (xml.documentElement.tagName !== "plist" || xml.querySelector("parsererror")) continue;
        const plist = _plistNode(xml.documentElement.firstElementChild);
        const frames = _plistFrames(plist).filter(f => /\.png$/i.test(f.name));
        if (!frames.length || frames.some(f => ![f.x, f.y, f.w, f.h, f.srcW, f.srcH, f.sx, f.sy].every(Number.isFinite) || f.w <= 0 || f.h <= 0 || f.srcW <= 0 || f.srcH <= 0)) continue;
        const names = frames.map(f => f.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const img = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = base + suffix + ".png";
        });
        if (!manager.list) return null;
        const size = _packIconFrames(frames, img.width);
        const canvas = document.createElement("canvas");
        canvas.width = size.w; canvas.height = size.h;
        const ctx = canvas.getContext("2d");
        for (const f of frames) {
          if (f.rotated) {
            ctx.save();
            ctx.translate(f.dx, f.dy + f.h);
            ctx.rotate(-Math.PI / 2);
            ctx.drawImage(img, f.x, f.y, f.h, f.w, 0, 0, f.h, f.w);
            ctx.restore();
          } else {
            ctx.drawImage(img, f.x, f.y, f.w, f.h, f.dx, f.dy, f.w, f.h);
          }
        }
        const tex = manager.addCanvas(key, canvas);
        if (!tex) continue;
        for (const f of frames) {
          const frame = tex.add(f.name, 0, f.dx, f.dy, f.w, f.h);
          if (frame && (f.w !== f.srcW || f.h !== f.srcH || f.sx || f.sy)) {
            frame.setTrim(f.srcW, f.srcH, f.sx, f.sy, f.w, f.h);
          }
        }
        const data = { key, names, resolution };
        let atlases = deathEffectAtlases.get(manager);
        if (!atlases) deathEffectAtlases.set(manager, atlases = new Map());
        atlases.set(id, data);
        return data;
      } catch (err) {
        if (manager.list && manager.exists(key)) manager.remove(key);
      }
    }
    return null;
  })();
  loads.set(id, task);
  return task;
};
window.playIconDeathEffect = (scene, id, x, y, depth, size = 1) => {
  const data = deathEffectAtlases.get(scene.textures)?.get(id);
  if (!data || !scene.textures.exists(data.key)) return null;
  const sprite = scene.add.image(x, y, data.key, data.names[0]).setOrigin(0.5).setScrollFactor(0).setDepth(depth).setScale(size * (40 / 30) / data.resolution * 1.5);
  const state = { frame: 0 };
  const playback = { sprite, tween: null, active: true };
  sprite.once("destroy", () => {
    playback.active = false;
    scene.tweens.killTweensOf(state);
  });
  playback.tween = scene.tweens.add({
    targets: state, frame: data.names.length, duration: data.names.length * (1000 / 20), ease: "Linear",
    onUpdate: () => {
      if (playback.active) sprite.setFrame(data.names[Math.min(data.names.length - 1, Math.floor(state.frame))]);
    },
    onComplete: () => { if (playback.active) sprite.destroy(); }
  });
  return playback;
};
function _cleanupIconTemps(scene, base) {
  const pk = "iconplist_" + base, ik = "iconimg_" + base;
  if (scene.cache.xml.exists(pk)) scene.cache.xml.remove(pk);
  if (scene.textures.exists(ik)) scene.textures.remove(ik);
}
function _tryBuildIconAtlas(scene, base) {
  if (scene.textures.exists("icon_" + base)) return;
  if (window._iconAtlasFailed.has(base)) { _cleanupIconTemps(scene, base); return; }
  if (!scene.cache.xml.exists("iconplist_" + base) || !scene.textures.exists("iconimg_" + base)) return;
  try {
    _buildIconAtlasFromPlist(scene, base);
  } catch (e) {
    console.warn("icon atlas failed:", base, e);
    window._iconAtlasFailed.add(base);
  }
  window._iconAtlasPending.delete(base);
  _cleanupIconTemps(scene, base);
}
function _ensureIconLoaderHooks(scene) {
  const loader = scene.load;
  if (loader._iconHooks) return;
  loader._iconHooks = true;

  scene.sys.events.once("shutdown", () => {
    loader._iconHooks = false;
  });
  loader.on("loaderror", (file) => {
    const m = /^icon(?:plist|img)_(.+)$/.exec(file && file.key);
    if (!m) return;
    window._iconAtlasFailed.add(m[1]);
    window._iconAtlasPending.delete(m[1]);
    _cleanupIconTemps(scene, m[1]);
  });
  loader.on("filecomplete", (key) => {
    const m = /^icon(?:plist|img)_(.+)$/.exec(key);
    if (m) _tryBuildIconAtlas(scene, m[1]);
  });
}
function getAllIconBases() {
  const c = Object.assign({ icon: 485, ship: 169, ball: 119, wave: 96, ufo: 149, robot: 68, spider: 69, swing: 43 }, window.ICON_COUNTS || {});
  const prefixes = { icon: "player", ship: "ship", ball: "player_ball", wave: "dart", ufo: "bird", robot: "robot", spider: "spider", swing: "swing" };
  const seen = new Set(getEquippedIconBases());
  const out = Array.from(seen);
  for (const k of Object.keys(prefixes)) {
    for (let i = 1; i <= (c[k] || 0); i++) {
      const b = prefixes[k] + "_" + String(i).padStart(2, "0");
      if (!seen.has(b)) { seen.add(b); out.push(b); }
    }
  }
  return out;
}
function queueIconAtlases(scene, bases) {
  _ensureIconLoaderHooks(scene);
  for (const base of bases) {
    const key = "icon_" + base;
    if (scene.textures.exists(key) || window._iconAtlasFailed.has(base) || window._iconAtlasPending.has(base)) continue;
    window._iconAtlasPending.add(base);
    scene.load.xml("iconplist_" + base, iconAtlasPath(base) + ".plist");
    scene.load.image("iconimg_" + base, iconAtlasPath(base) + ".png");
  }
}
function loadIconAtlases(scene, bases, onDone) {
  const need = bases.filter(b => !scene.textures.exists("icon_" + b) && !window._iconAtlasFailed.has(b));
  const loader = scene.load;
  loader.maxParallelDownloads = Math.max(loader.maxParallelDownloads || 0, 64);
  const onFileError = (file) => {
    const m = /^icon(?:plist|img)_(.+)$/.exec(file && file.key);
    if (m) { window._iconAtlasFailed.add(m[1]); window._iconAtlasPending.delete(m[1]); }
  };
  loader.on("loaderror", onFileError);
  const finish = () => {
    loader.off("loaderror", onFileError);
    for (const b of need) {
      if (!scene.textures.exists("icon_" + b)) window._iconAtlasFailed.add(b);
      window._iconAtlasPending.delete(b);
      _cleanupIconTemps(scene, b);
    }
    if (onDone) onDone();
  };
  queueIconAtlases(scene, need);
  const waiting = need.some(b => !scene.textures.exists("icon_" + b) && window._iconAtlasPending.has(b));
  if (!waiting) { finish(); return; }
  loader.once("complete", finish);
  if (!loader.isLoading()) loader.start();
}
function iconAtlasReady(scene, base) {
  return scene.textures.exists("icon_" + base);
}

const atlasList = [
  "GJ_WebSheet",
  "GJ_GameSheet",
  "GJ_GameSheet02",
  "GJ_GameSheet03",
  "GJ_GameSheet04",
  "GJ_GameSheetEditor",
  "GJ_GameSheetGlow",
  "GJ_GameSheetIcons",
  "GJ_LaunchSheet",
  "player_ball_00",
  "player_dart_00",
  "GJ_ParticleSheet-uhd",
  "GJ_ParticleSheet",
  "PixelSheet_01-hd",
  "FireSheet_01-hd",
  "Wavesheet",
];
const _staticAtlasFrameCache = new WeakMap();
const _staticAtlasNames = new Set(atlasList);
const _playerAtlasPriority = ["GJ_GameSheet03", "GJ_GameSheet", "GJ_GameSheet02", "GJ_GameSheet04", "GJ_GameSheetEditor", "GJ_GameSheetGlow", "GJ_GameSheetIcons", "GJ_WebSheet", "GJ_LaunchSheet", "player_ball_00", "player_dart_00"];
function getAtlasFrame(scene, frameName) {
  const textures = scene.textures;
  let cache = _staticAtlasFrameCache.get(textures);
  if (!cache) {
    cache = new Map();
    _staticAtlasFrameCache.set(textures, cache);
    const invalidate = key => { if (_staticAtlasNames.has(key)) cache.clear(); };
    textures.on('addtexture', invalidate);
    textures.on('removetexture', invalidate);
  }
  const iconKey = iconAtlasKey(frameName);
  if (iconKey && textures.exists(iconKey)) {
    return textures.get(iconKey).has(frameName) ? { atlas: iconKey, frame: frameName } : null;
  }
  if (cache.has(frameName)) return cache.get(frameName);
  let result = null;
  if (frameName.startsWith('player_')) {
    for (const name of _playerAtlasPriority) {
      if (textures.exists(name) && textures.get(name).has(frameName)) {
        result = { atlas: name, frame: frameName }; break;
      }
    }
  }
  if (!result) for (const name of atlasList) {
    if (textures.exists(name) && textures.get(name).has(frameName)) {
      result = { atlas: name, frame: frameName }; break;
    }
  }
  cache.set(frameName, result);
  return result;
}
function addImageToScene(scene, x, y, textureName) {
  let textureInfo = getAtlasFrame(scene, textureName);
  if (textureInfo) {
    return scene.add.image(x, y, textureInfo.atlas, textureInfo.frame);
  } else if (scene.textures.exists(textureName)) {
    return scene.add.image(x, y, textureName);
  } else {
    return null;
  }
}

const CUSTOM_CUBE_KEY      = "custom_cube_icon";
const CUSTOM_CUBE_HD_KEY   = "custom_cube_icon_hd";
const CUSTOM_CUBE_GAME_PX  = 60;

window.customCubeIconSrc = localStorage.getItem("customCubeIconSrc") || null;

function _customCubeToCanvas(img, size) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const side = Math.min(w, h);
  let cur = document.createElement("canvas");
  cur.width = cur.height = side;
  let ctx = cur.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, side, side);
  while (cur.width / 2 >= size) {
    const next = document.createElement("canvas");
    next.width = next.height = Math.floor(cur.width / 2);
    const nctx = next.getContext("2d");
    nctx.imageSmoothingEnabled = true;
    nctx.imageSmoothingQuality = "high";
    nctx.drawImage(cur, 0, 0, next.width, next.height);
    cur = next;
  }
  const out = document.createElement("canvas");
  out.width = out.height = size;
  const octx = out.getContext("2d");
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(cur, 0, 0, size, size);
  return out;
}

window.setCustomCubeIcon = function(src) {
  return new Promise((resolve, reject) => {
    if (!src) { return reject(new Error("No source provided")); }
    const scene = window._gameScene;
    if (!scene) { return reject(new Error("No game scene")); }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        if (scene.textures.exists(CUSTOM_CUBE_KEY))    scene.textures.remove(CUSTOM_CUBE_KEY);
        if (scene.textures.exists(CUSTOM_CUBE_HD_KEY)) scene.textures.remove(CUSTOM_CUBE_HD_KEY);
        scene.textures.addImage(CUSTOM_CUBE_HD_KEY, img);
        scene.textures.addCanvas(CUSTOM_CUBE_KEY, _customCubeToCanvas(img, CUSTOM_CUBE_GAME_PX));
      } catch (err) {
        return reject(err);
      }
      window.customCubeIconSrc = src;
      try { localStorage.setItem("customCubeIconSrc", src); } catch (e) {}
      _applyCustomCubeIcon(scene);
      resolve();
    };
    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = src;
  });
};

window.clearCustomCubeIcon = function() {
  window.customCubeIconSrc = null;
  localStorage.removeItem("customCubeIconSrc");
  const scene = window._gameScene;
  if (scene) {
    _removeCustomCubeIcon(scene);
  }
};

function _applyCustomCubeIcon(scene) {
  const player = scene._player;
  if (!player || !scene.textures.exists(CUSTOM_CUBE_KEY)) return;
  const sprite = player._playerSpriteLayer && player._playerSpriteLayer.sprite;
  if (!sprite || !sprite.setTexture) return;
  sprite.setTexture(CUSTOM_CUBE_KEY);
  sprite.setTint(0xffffff);
  sprite._customCubeIcon = true;
  sprite._defaultMiniIconFrame = null;
  for (const l of [player._playerOverlayLayer, player._playerExtraLayer]) {
      if (l && l.sprite) l.sprite.setVisible(false);
  }
  const glow = getAtlasFrame(scene, "player_02_glow_001.png");
  if (glow && player._playerGlowLayer?.sprite) {
      const glowSprite = player._playerGlowLayer.sprite;
      glowSprite.setTexture(glow.atlas, glow.frame);
      glowSprite.setTint(window.iconGlowColor);
      glowSprite._glowEnabled = !!window.iconGlowEnabled;
      glowSprite.setVisible(sprite.visible && glowSprite._glowEnabled);
      glowSprite._defaultMiniIconFrame = null;
  }
}

function _removeCustomCubeIcon(scene) {
  const player = scene._player;
  const sprite = player && player._playerSpriteLayer && player._playerSpriteLayer.sprite;
  if (!sprite || !sprite._customCubeIcon) return;
  const cubeVisible = sprite.visible;
  const found = getAtlasFrame(scene, `${window.currentPlayer}_001.png`);
  if (found) {
    sprite.setTexture(found.atlas, found.frame);
    sprite.setTint(window.mainColor);
  }
  sprite._customCubeIcon = false;
  sprite._defaultMiniIconFrame = null;
  const glow = getAtlasFrame(scene, `${window.currentPlayer}_glow_001.png`);
  if (glow && player._playerGlowLayer?.sprite) {
      player._playerGlowLayer.sprite.setTexture(glow.atlas, glow.frame);
      player._playerGlowLayer.sprite._defaultMiniIconFrame = null;
  }
  if (player._playerOverlayLayer && player._playerOverlayLayer.sprite) {
    player._playerOverlayLayer.sprite.setTint(window.secondaryColor);
  }
  if (typeof player.setCubeVisible === "function") player.setCubeVisible(cubeVisible);
}
