window.TFoodGoogleSheetsAdapter = (function () {
  const tableMap = {
    restaurants: "Restaurants",
    menus: "Menus",
    reviews: "Reviews",
    votes: "Votes",
    orders: "Orders",
    dailySelections: "DailySelections",
    media: "Media",
    settings: "Settings"
  };

  let settingsPromise = null;

  function resolvePath(path) {
    const isPageFolder = location.pathname.includes("/pages/");
    return isPageFolder ? `../${path}` : path;
  }

  function getSettings() {
    if (settingsPromise) return settingsPromise;
    settingsPromise = $.getJSON(resolvePath("data/settings.json")).then(
      (settings) => settings || {},
      () => {
        if (window.TFoodSeedData?.settings) {
          return window.TFoodSeedData.settings;
        }
        return {};
      }
    );
    return settingsPromise;
  }

  function getConfig() {
    return getSettings().then((settings) => settings.googleSheets || {});
  }

  function isEnabledConfig(config) {
    return !!(config && config.enabled && config.scriptUrl);
  }

  function tableName(tableKey) {
    return tableMap[tableKey] || tableKey;
  }

  function normalizeRows(response) {
    const rows = Array.isArray(response?.rows)
      ? response.rows
      : Array.isArray(response?.data)
        ? response.data
        : Array.isArray(response)
          ? response
          : [];
    return rows.map(normalizeRow);
  }

  function normalizeListResponse(response) {
    const rows = normalizeRows(response);
    return {
      rows,
      table: response?.table || "",
      total: Number(response?.total ?? rows.length),
      offset: Number(response?.offset || 0),
      limit: response?.limit === null || response?.limit === undefined || response?.limit === "" ? null : Number(response.limit),
      cached: !!response?.cached,
      cacheTtl: Number(response?.cacheTtl || 0)
    };
  }

  function normalizeRow(row) {
    if (!row || typeof row !== "object") return row;
    const output = { ...row };
    const jsonFields = {
      tagsJson: ["tags", []],
      itemsJson: ["items", []],
      usageJson: ["usage", []],
      voteSummaryJson: ["voteSummary", {}],
      valueJson: ["value", {}]
    };

    Object.keys(jsonFields).forEach((jsonKey) => {
      const [targetKey, fallback] = jsonFields[jsonKey];
      if (output[targetKey] === undefined && output[jsonKey] !== undefined && output[jsonKey] !== "") {
        output[targetKey] = parseDeepJson(output[jsonKey], fallback);
      }
    });

    ["price", "sortOrder", "sizeKb", "width", "height", "rating", "distanceKm", "lat", "lng", "totalAmount", "iterations"].forEach((key) => {
      if (output[key] !== undefined && output[key] !== "") output[key] = Number(output[key] || 0);
    });

    ["deliveryAvailable", "takeoutAvailable", "isAvailable", "isConfirmed", "isHidden", "isActive", "isVoteCandidate", "isDeleted"].forEach((key) => {
      if (output[key] !== undefined && output[key] !== "") output[key] = parseBoolean(output[key]);
    });

    if (output.date !== undefined && output.date !== "") output.date = normalizeSheetDate(output.date);
    output.tags = normalizeArrayField(output.tags);
    output.items = normalizeArrayField(output.items);
    output.usage = normalizeArrayField(output.usage);
    if (output.value !== undefined && (typeof output.value !== "object" || Array.isArray(output.value))) {
      output.value = parseDeepJson(output.value, {});
      if (!output.value || typeof output.value !== "object" || Array.isArray(output.value)) output.value = {};
    }
    if (output.status !== undefined) output.status = normalizeOrderStatus(output.status);
    if (output.src !== undefined || output.driveFileId || output.driveViewUrl) {
      output.src = resolveMediaSrc(output.src, output);
    }
    return output;
  }

  function normalizeSheetDate(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return String(value);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value || "");
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const map = parts.reduce((result, part) => {
      result[part.type] = part.value;
      return result;
    }, {});
    return `${map.year}-${map.month}-${map.day}`;
  }

  function parseDeepJson(value, fallback, depth = 0) {
    if (Array.isArray(value) || (value && typeof value === "object")) return value;
    if (depth >= 8) return fallback;

    const text = String(value ?? "").trim();
    if (!text) return fallback;

    try {
      const parsed = JSON.parse(text);
      if (parsed === text) return parsed;
      return parseDeepJson(parsed, fallback, depth + 1);
    } catch (error) {
      return fallback;
    }
  }

  function normalizeArrayField(value) {
    if (value === undefined || value === null || value === "") return [];
    const parsed = Array.isArray(value) ? value : parseDeepJson(value, []);
    return Array.isArray(parsed) ? parsed : [];
  }

  function parseBoolean(value) {
    if (value === true || value === false) return value;
    const normalized = String(value || "").trim().toLowerCase();
    return ["true", "1", "yes", "y", "是", "顯示", "可用"].includes(normalized);
  }

  function normalizeOrderStatus(status) {
    const value = String(status || "ordered").trim().toLowerCase();
    if (["paid", "已付款", "付款"].includes(value)) return "paid";
    if (["cancelled", "canceled", "取消", "已取消"].includes(value)) return "cancelled";
    return "ordered";
  }

  function resolveMediaSrc(src, row = {}) {
    let value = String(src || "").trim();
    if (!isUsableMediaSrc(value)) value = String(row.driveViewUrl || "").trim();
    if (!isUsableMediaSrc(value) && row.driveFileId) value = driveThumbnailUrl(row.driveFileId);
    if (!isUsableMediaSrc(value)) return "";
    return toDirectImageUrl(value);
  }

  function isUsableMediaSrc(value) {
    const src = String(value || "").trim();
    return /^(https?:|data:|blob:)/i.test(src)
      || /^(\.\.?\/|\/|assets\/)/i.test(src)
      || /\.(png|jpe?g|webp|gif|avif|svg)([?#].*)?$/i.test(src);
  }

  function toDirectImageUrl(value) {
    const src = String(value || "").trim();
    const driveId = extractDriveFileId(src);
    if (driveId && /drive\.google\.com/i.test(src) && !/\/thumbnail\?/i.test(src)) {
      return driveThumbnailUrl(driveId);
    }
    return src;
  }

  function extractDriveFileId(value) {
    const src = String(value || "");
    const fileMatch = src.match(/drive\.google\.com\/file\/d\/([^/]+)/i);
    if (fileMatch) return fileMatch[1];
    const idMatch = src.match(/[?&]id=([^&]+)/i);
    if (idMatch) return idMatch[1];
    return "";
  }

  function driveThumbnailUrl(fileId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`;
  }

  function isReadOnlyGet(action, method) {
    return method === "GET" && ["list", "health", "image"].includes(action);
  }

  function isPublicJsonpAction(action) {
    return ["list", "health", "image"].includes(action);
  }

  function isAdminListTable(table) {
    return ["Orders", "Votes", "Users", "Settings", "SyncLog"].includes(String(table || ""));
  }

  function isAdminUpsertTable(table) {
    return ["Restaurants", "Menus", "DailySelections", "Media"].includes(String(table || ""));
  }

  function shouldAttachAdminToken(action, params = {}) {
    const table = tableName(params.table || "");
    if (action === "login" || action === "health") return false;
    if (action === "diagnostics" || action === "repairMediaPublicReferences" || action === "applyMediaUsage") return true;
    if (action === "list" && params.adminView) return true;
    if (action === "list") return isAdminListTable(table);
    if (action === "update" || action === "delete" || action === "sync" || action === "uploadMedia" || action === "createUser") return true;
    if (action === "upsert") return true;
    return false;
  }

  function getAuthPayload() {
    if (window.TFoodAuth?.getDecodedPayload) return window.TFoodAuth.getDecodedPayload();
    localStorage.removeItem("TFoodOrder:authPayload");
    const raw = sessionStorage.getItem("TFoodOrder:authPayload");
    if (!raw) return null;
    try {
      const payload = JSON.parse(raw);
      const expiresAt = Date.parse(payload.expiresAt || payload.tokenExpiresAt || payload.clientSessionExpiresAt || "");
      if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
        sessionStorage.removeItem("TFoodOrder:authPayload");
        return null;
      }
      return payload;
    } catch (error) {
      sessionStorage.removeItem("TFoodOrder:authPayload");
      return null;
    }
  }

  function getAdminToken() {
    const payload = getAuthPayload();
    return payload?.token || "";
  }

  function requiresAdminToken(action, params = {}) {
    return shouldAttachAdminToken(action, params);
  }

  function isLikelyCorsOrParseFailure(jqXHR, textStatus) {
    const status = Number(jqXHR?.status || 0);
    return status === 0 || status === 302 || status === 405 || textStatus === "parsererror";
  }

  function requestJson(config, requestData, method) {
    return $.ajax({
      url: config.scriptUrl,
      method,
      data: requestData,
      dataType: "json",
      timeout: Number(config.timeoutMs || 15000)
    }).then((response) => {
      if (response && response.ok === false) {
        return $.Deferred().reject(new Error(response.message || "Google Sheets 同步失敗。")).promise();
      }
      return response;
    });
  }

  function requestJsonpOrJson(config, requestData, method, action) {
    if (method !== "GET" && isAppsScriptUrl(config.scriptUrl)) {
      return requestIframePost(config, requestData);
    }

    if (requestData.token) {
      return requestJson(config, requestData, method)
        .then(null, (jqXHR) => {
          if (method !== "GET") return requestIframePost(config, requestData);
          return $.Deferred().reject(jqXHR instanceof Error ? jqXHR : new Error("Google Sheets 讀取失敗。")).promise();
        });
    }

    if (isReadOnlyGet(action, method)) {
      return requestJsonp(config, requestData)
        .then(null, () => requestJson(config, requestData, method));
    }

    return requestJson(config, requestData, method)
      .then(null, (jqXHR, textStatus) => {
        if (method === "GET" && isPublicJsonpAction(action) && isLikelyCorsOrParseFailure(jqXHR, textStatus)) {
          return requestJsonp(config, requestData);
        }
        if (method !== "GET") return requestIframePost(config, requestData);
        return $.Deferred().reject(jqXHR instanceof Error ? jqXHR : new Error("Google Sheets 讀取失敗。")).promise();
      });
  }

  function normalizeResponse(response) {
    if (response && response.ok === false) {
      return $.Deferred().reject(new Error(response.message || "Google Sheets 同步失敗。")).promise();
    }
    if (response && Array.isArray(response.rows)) response.rows = normalizeRows(response);
    if (response && Array.isArray(response.data)) response.data = normalizeRows(response);
    if (response && response.row && typeof response.row === "object") response.row = normalizeRow(response.row);
    if (response && response.media && typeof response.media === "object") response.media = normalizeRow(response.media);
    if (response && response.targetRow && typeof response.targetRow === "object") response.targetRow = normalizeRow(response.targetRow);
    if (Array.isArray(response)) return normalizeRows(response);
    return response;
  }

  function request(action, params = {}, payload = null, method = "GET") {
    return getConfig().then((config) => {
      if (!isEnabledConfig(config)) {
        return $.Deferred().reject(new Error("Google Sheets adapter 未啟用。")).promise();
      }

      const requestData = {
        action,
        ...params,
        _ts: Date.now()
      };

      if (payload !== null && payload !== undefined) {
        requestData.payload = JSON.stringify(payload);
      }

      if (shouldAttachAdminToken(action, requestData)) {
        const token = getAdminToken();
        if (!token) {
          return $.Deferred().reject(new Error("此資料需管理登入後讀取，未使用本機快取替代。")).promise();
        }
        if (token) requestData.token = token;
      }

      if (requestData.transportMode === "iframeOnly") {
        delete requestData.transportMode;
        return requestIframePost(config, requestData);
      }

      return requestJsonpOrJson(config, requestData, method, action).then(normalizeResponse);
    });
  }

  function isTrustedAppsScriptOrigin(origin) {
    // 只接受 Google Apps Script 回傳的 postMessage，避免其他視窗偽造同步結果。
    try {
      const { protocol, hostname } = new URL(String(origin || ""));
      if (protocol !== "https:") return false;
      return hostname === "script.google.com"
        || hostname === "script.googleusercontent.com"
        || hostname.endsWith(".googleusercontent.com");
    } catch (error) {
      return false;
    }
  }

  function isAppsScriptUrl(url) {
    return /https:\/\/script\.google\.com\/macros\//i.test(String(url || ""));
  }

  function requestJsonp(config, requestData) {
    return $.ajax({
      url: config.scriptUrl,
      method: "GET",
      data: requestData,
      dataType: "jsonp",
      jsonp: "callback",
      timeout: Number(config.timeoutMs || 15000)
    }).then((response) => {
      if (response && response.ok === false) {
        return $.Deferred().reject(new Error(response.message || "Google Sheets 讀取失敗。")).promise();
      }
      return response;
    });
  }

  function requestIframePost(config, requestData) {
    const deferred = $.Deferred();
    const requestId = `iframe_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const iframeName = `tf_iframe_${requestId}`;
    let submitted = false;
    let settled = false;
    const $iframe = $("<iframe>")
      .attr("name", iframeName)
      .attr("title", "google-sheets-transport")
      .css({ position: "fixed", width: 0, height: 0, border: 0, left: "-9999px", top: "-9999px" });
    const $form = $("<form>")
      .attr("method", "POST")
      .attr("action", config.scriptUrl)
      .attr("target", iframeName)
      .css({ position: "fixed", left: "-9999px", top: "-9999px" });

    const data = {
      ...requestData,
      transport: "iframe",
      requestId
    };

    Object.keys(data).forEach((key) => {
      $("<input>").attr("type", "hidden").attr("name", key).val(data[key]).appendTo($form);
    });

    const timeout = window.setTimeout(() => {
      cleanup();
      deferred.reject(new Error("Google Apps Script 回應逾時。"));
    }, Number(config.timeoutMs || 15000) + 10000);

    $iframe.on("load", () => {
      if (!submitted || settled) return;
      window.setTimeout(() => {
        if (settled) return;
        cleanup();
        const message = "Google Apps Script iframe transport loaded without postMessage; write was not confirmed.";
        if (requestData.action === "login" || requestData.action === "uploadMedia" || requestData.action === "applyMediaUsage" || requestData.token) {
          deferred.reject(new Error(`${message} 請確認 Apps Script 已部署支援 iframe postMessage 的新版，且 Web App 執行權限為可寫入 Drive。`));
          return;
        }
        deferred.resolve({
          ok: true,
          pending: true,
          requestId,
          transport: "iframe",
          message
        });
      }, 2500);
    });

    function onMessage(event) {
      if (!isTrustedAppsScriptOrigin(event.originalEvent?.origin)) return;
      const response = event.originalEvent?.data;
      if (!response || response.requestId !== requestId) return;
      cleanup();
      if (response.ok === false) {
        deferred.reject(new Error(response.message || "Google Sheets 同步失敗。"));
        return;
      }
      deferred.resolve({ ...response, pending: false, transport: response.transport || "iframe" });
    }

    function cleanup() {
      settled = true;
      window.clearTimeout(timeout);
      $(window).off("message", onMessage);
      $form.remove();
      $iframe.remove();
    }

    $(window).on("message", onMessage);
    $("body").append($iframe, $form);
    submitted = true;
    $form[0].submit();
    return deferred.promise();
  }

  function fetchSheet(tableKey, filters = {}) {
    return fetchSheetPage(tableKey, filters).then((response) => response.rows);
  }

  function fetchSheetPage(tableKey, filters = {}) {
    const table = tableName(tableKey);
    const method = isAdminListTable(table) || filters.adminView ? "POST" : "GET";
    return request("list", { table, ...filters }, null, method)
      .then((response) => normalizeListResponse(response));
  }

  function appendSheetRow(tableKey, row) {
    return request("append", { table: tableName(tableKey) }, row, "POST");
  }

  function updateSheetRow(tableKey, id, row) {
    return request("update", { table: tableName(tableKey), id }, row, "POST");
  }

  function upsertSheetRow(tableKey, id, row) {
    return request("upsert", { table: tableName(tableKey), id }, row, "POST");
  }

  function deleteSheetRow(tableKey, id) {
    return request("delete", { table: tableName(tableKey), id }, null, "POST");
  }

  function syncToSheets(tableKey, rows) {
    return request("sync", { table: tableName(tableKey) }, rows, "POST");
  }

  function login(username, password) {
    return getLoginChallenge(username)
      .then((challenge) => buildLoginPayload(username, password, challenge))
      .then((payload) => request("login", {}, payload, "POST"))
      .then((response) => response.user || response)
      .then(null, () => request("login", {}, { username, password }, "POST").then((response) => response.user || response));
  }

  function getLoginChallenge(username) {
    return request("loginChallenge", { username }, null, "GET")
      .then((response) => response.challenge || response);
  }

  async function buildLoginPayload(username, password, challenge) {
    if (!challenge?.salt || !window.TFoodCrypto?.hashPassword) return { username, password };
    const passwordHash = await window.TFoodCrypto.hashPassword(password, challenge.salt, Number(challenge.iterations || 120000));
    return {
      username,
      passwordHash,
      algorithm: challenge.algorithm || "PBKDF2-SHA256",
      iterations: Number(challenge.iterations || 120000)
    };
  }

  function getDiagnostics() {
    return request("diagnostics", {}, null, "POST")
      .then((response) => response.diagnostics || response);
  }

  function uploadMedia(payload) {
    return request("uploadMedia", { transportMode: "iframeOnly" }, payload, "POST")
      .then((response) => {
        if (response.media || response.row) return normalizeRow(response.media || response.row);
        if (response.pending) {
          return $.Deferred().reject(new Error(response.message || "圖片上傳未取得 Google Drive / Media 表遠端確認。")).promise();
        }
        return $.Deferred().reject(new Error("圖片上傳未回傳 Media row，未視為成功。")).promise();
      });
  }

  function createUser(payload) {
    return request("createUser", {}, payload, "POST")
      .then((response) => response.user || response);
  }

  function repairMediaPublicReferences() {
    return request("repairMediaPublicReferences", {}, {}, "POST");
  }

  function applyMediaUsage(payload) {
    return request("applyMediaUsage", {}, payload, "POST");
  }

  return {
    getSettings,
    getConfig,
    fetchSheet,
    fetchSheetPage,
    appendSheetRow,
    updateSheetRow,
    upsertSheetRow,
    deleteSheetRow,
    syncToSheets,
    login,
    getDiagnostics,
    uploadMedia,
    createUser,
    repairMediaPublicReferences,
    applyMediaUsage,
    request,
    tableName,
    resolveMediaSrc,
    requiresAdminToken
  };
})();
