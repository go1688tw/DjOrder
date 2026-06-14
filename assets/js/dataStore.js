window.TFoodDataStore = (function () {
  const tablePaths = {
    restaurants: "data/restaurants.json",
    menus: "data/menus.json",
    reviews: "data/reviews.json",
    votes: "data/votes.json",
    orders: "data/orders.json",
    dailySelections: "data/dailySelections.json",
    media: "data/media.json",
    settings: "data/settings.json"
  };
  const remoteCache = {};
  const MAX_PENDING_QUEUE_ITEMS = 120;
  const MAX_PENDING_QUEUE_AGE_DAYS = 7;
  const MAX_PENDING_RETRY_COUNT = 12;
  const publicRemoteTables = ["restaurants", "menus", "reviews", "dailySelections", "media"];
  const sensitiveTables = ["orders", "votes"];
  const preserveLocalWhenRemoteEmptyTables = ["restaurants", "menus", "dailySelections", "media"];
  const remoteFailureMessages = {
    public: "遠端資料暫時無法讀取，已改用本機備援資料。",
    admin: "遠端資料讀取失敗；此頁不顯示本機快取，避免誤判正式資料。",
    local: "目前使用本機暫存資料。"
  };

  function resolvePath(path) {
    const isPageFolder = location.pathname.includes("/pages/");
    return isPageFolder ? `../${path}` : path;
  }

  function localKey(tableName) {
    return `TFoodOrder:${tableName}`;
  }

  function pendingKey() {
    return "TFoodOrder:pendingSync";
  }

  function cloneData(data) {
    return JSON.parse(JSON.stringify(data));
  }

  function loadSeed(tableName) {
    if (window.TFoodSeedData && Object.prototype.hasOwnProperty.call(window.TFoodSeedData, tableName)) {
      return cloneData(window.TFoodSeedData[tableName]);
    }
    return null;
  }

  function loadJson(tableName) {
    const path = tablePaths[tableName];
    if (!path) {
      return $.Deferred().reject(new Error(`未知資料表：${tableName}`)).promise();
    }

    return $.getJSON(resolvePath(path)).then(
      (data) => data,
      () => {
        const seedData = loadSeed(tableName);
        if (seedData !== null) {
          return seedData;
        }
        return $.Deferred().reject(new Error(`資料表載入失敗：${tableName}`)).promise();
      }
    );
  }

  function loadLocal(tableName) {
    const raw = localStorage.getItem(localKey(tableName));
    return raw ? JSON.parse(raw) : null;
  }

  function saveLocal(tableName, data) {
    localStorage.setItem(localKey(tableName), JSON.stringify(data));
    return data;
  }

  function saveRemoteCache(tableName, data, meta = {}) {
    const rows = Array.isArray(data) ? data : [];
    const preservedRows = getPreservedRowsForEmptyRemote(tableName, rows);
    if (preservedRows) {
      saveSourceMeta(tableName, {
        ...(meta || {}),
        source: "googleSheets",
        count: preservedRows.rows.length,
        total: 0,
        message: meta.message || `Google Sheets ${tableName} returned no rows; local/JSON fallback was kept.`,
        remoteEmpty: true,
        fallbackSource: preservedRows.source
      });
      return cloneData(preservedRows.rows);
    }
    const cachedRows = shouldMergeRemoteCache(meta)
      ? mergeRowsById(loadLocal(tableName), rows)
      : rows;
    remoteCache[tableName] = cloneData(rows);
    saveLocal(tableName, cachedRows);
    saveLocal(`${tableName}:remoteCacheMeta`, {
      source: "googleSheets",
      syncedAt: new Date().toISOString(),
      count: rows.length,
      total: Number(meta.total ?? rows.length),
      offset: Number(meta.offset || 0),
      limit: meta.limit === null || meta.limit === undefined ? null : Number(meta.limit),
      cached: !!meta.cached,
      cacheTtl: Number(meta.cacheTtl || 0),
      mode: meta.mode || "remote",
      message: meta.message || ""
    });
    return rows;
  }

  function getPreservedRowsForEmptyRemote(tableName, remoteRows) {
    if (Array.isArray(remoteRows) && remoteRows.length) return null;
    if (!preserveLocalWhenRemoteEmptyTables.includes(tableName)) return null;

    const localRows = loadLocal(tableName);
    if (Array.isArray(localRows) && localRows.length) {
      return { rows: localRows, source: "localStorage" };
    }

    const seedRows = loadSeed(tableName);
    if (Array.isArray(seedRows) && seedRows.length) {
      saveLocal(tableName, seedRows);
      return { rows: seedRows, source: "seedData" };
    }

    return null;
  }

  function shouldMergeRemoteCache(meta = {}) {
    const filters = meta.filters || {};
    const hasNarrowFilter = ["date", "restaurantId", "dailySelectionId", "status", "updatedSince"]
      .some((key) => filters[key] !== undefined && filters[key] !== null && filters[key] !== "");
    const total = Number(meta.total ?? 0);
    const limit = meta.limit === null || meta.limit === undefined ? null : Number(meta.limit);
    const offset = Number(meta.offset || 0);
    return hasNarrowFilter || offset > 0 || (Number.isFinite(limit) && limit > 0 && total > limit);
  }

  function mergeRowsById(existingRows, nextRows) {
    const map = new Map();
    (Array.isArray(existingRows) ? existingRows : []).forEach((item) => {
      if (item?.id) map.set(String(item.id), item);
    });
    (Array.isArray(nextRows) ? nextRows : []).forEach((item) => {
      if (item?.id) map.set(String(item.id), item);
    });
    return Array.from(map.values());
  }

  function saveSourceMeta(tableName, meta) {
    saveLocal(`${tableName}:remoteCacheMeta`, {
      syncedAt: new Date().toISOString(),
      count: Array.isArray(loadLocal(tableName)) ? loadLocal(tableName).length : 0,
      ...meta
    });
  }

  function getCacheMeta(tableName) {
    return loadLocal(`${tableName}:remoteCacheMeta`) || null;
  }

  function describeCache(tableNames) {
    const names = Array.isArray(tableNames) ? tableNames : [tableNames];
    const metas = names.map(getCacheMeta).filter(Boolean);
    if (!metas.length) return "";

    const hasRemote = metas.some((meta) => meta.source === "googleSheets" && !meta.remoteEmpty && !meta.remoteFailed);
    const hasCached = metas.some((meta) => meta.cached);
    const hasClientCache = metas.some((meta) => meta.source === "clientCache" || meta.remoteEmpty);
    const hasFallback = metas.some((meta) => meta.remoteEmpty || ["localStorage", "json", "seed", "localOnly", "clientCache"].includes(meta.source));
    const newest = metas
      .map((meta) => Date.parse(meta.syncedAt || ""))
      .filter(Number.isFinite)
      .sort((a, b) => b - a)[0];
    const timeText = newest ? `｜${formatLocalTime(newest)}` : "";
    const sourceText = hasRemote
      ? (hasCached ? "遠端快取" : "遠端最新")
      : hasClientCache
        ? "用戶端暫存"
      : hasFallback
        ? "本機備援"
        : "資料來源待確認";
    return `資料來源：${sourceText}${timeText}`;
  }

  function formatLocalTime(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("zh-TW", {
      timeZone: "Asia/Taipei",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });
  }

  function loadRemoteCache(tableName) {
    if (remoteCache[tableName]) return cloneData(remoteCache[tableName]);
    const localData = loadLocal(tableName);
    if (Array.isArray(localData)) {
      remoteCache[tableName] = cloneData(localData);
      return cloneData(localData);
    }
    return null;
  }

  function loadPendingQueue() {
    const raw = localStorage.getItem(pendingKey());
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      const queue = Array.isArray(parsed) ? parsed : [];
      return prunePendingQueue(queue);
    } catch (error) {
      return [];
    }
  }

  function savePendingQueue(queue) {
    const pruned = prunePendingQueue(Array.isArray(queue) ? queue : []);
    localStorage.setItem(pendingKey(), JSON.stringify(pruned));
    return pruned;
  }

  function prunePendingQueue(queue) {
    const cutoff = Date.now() - MAX_PENDING_QUEUE_AGE_DAYS * 24 * 60 * 60 * 1000;
    const deduped = new Map();
    queue.forEach((item) => {
      if (!item || !item.tableName || !item.action) return;
      if (Number(item.retryCount || 0) >= MAX_PENDING_RETRY_COUNT) return;
      const createdTime = Date.parse(item.createdAt || item.updatedAt || "");
      if (Number.isFinite(createdTime) && createdTime < cutoff) return;
      const rowId = String(item.rowId || item.payload?.id || "");
      const key = `${item.tableName}:${item.action}:${rowId}`;
      deduped.set(key, {
        ...item,
        rowId,
        createdAt: item.createdAt || new Date().toISOString(),
        updatedAt: item.updatedAt || item.createdAt || new Date().toISOString(),
        retryCount: Number(item.retryCount || 0)
      });
    });
    return Array.from(deduped.values())
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
      .slice(-MAX_PENDING_QUEUE_ITEMS);
  }

  function queueRemoteAction(tableName, action, id, payload) {
    const queue = loadPendingQueue();
    const rowId = id || payload?.id || "";
    const existingIndex = queue.findIndex((item) => item.tableName === tableName && item.action === action && String(item.rowId || "") === String(rowId || ""));
    const item = {
      id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      tableName,
      action,
      rowId,
      payload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      retryCount: 0
    };
    if (existingIndex >= 0) {
      queue[existingIndex] = {
        ...queue[existingIndex],
        ...item,
        id: queue[existingIndex].id,
        createdAt: queue[existingIndex].createdAt || item.createdAt,
        retryCount: Number(queue[existingIndex].retryCount || 0)
      };
    } else {
      queue.push(item);
    }
    savePendingQueue(queue);
    return item;
  }

  function removePendingAction(tableName, action, id) {
    const rowId = String(id || "");
    const remaining = loadPendingQueue().filter((item) => {
      return !(item.tableName === tableName && item.action === action && String(item.rowId || "") === rowId);
    });
    savePendingQueue(remaining);
    return remaining;
  }

  function updateLocalRow(tableName, id, patch) {
    if (!id) return null;
    const rows = loadLocal(tableName) || [];
    if (!Array.isArray(rows)) return null;
    const index = rows.findIndex((item) => String(item?.id || "") === String(id));
    if (index < 0) return null;
    rows[index] = { ...rows[index], ...patch };
    saveLocal(tableName, rows);
    return rows[index];
  }

  function upsertLocalRow(tableName, row) {
    if (!row?.id) return row;
    const rows = loadLocal(tableName) || [];
    const list = Array.isArray(rows) ? rows : [];
    const index = list.findIndex((item) => String(item?.id || "") === String(row.id));
    if (index >= 0) {
      list[index] = { ...list[index], ...row };
    } else {
      list.unshift(row);
    }
    saveLocal(tableName, list);
    return row;
  }

  function markLocalSyncState(tableName, id, syncStatus, extra = {}) {
    return updateLocalRow(tableName, id, {
      syncStatus,
      syncUpdatedAt: new Date().toISOString(),
      ...extra
    });
  }

  function applyRemoteWriteResult(tableName, fallbackRow, result, syncStatus = "synced") {
    const remoteRow = result?.row && typeof result.row === "object" ? result.row : fallbackRow;
    if (!remoteRow?.id && !fallbackRow?.id) return result || {};
    const mergedRow = {
      ...(fallbackRow || {}),
      ...(remoteRow || {}),
      syncStatus,
      syncedAt: syncStatus === "synced" ? new Date().toISOString() : (remoteRow?.syncedAt || fallbackRow?.syncedAt || ""),
      remoteRowNumber: result?.rowNumber || remoteRow?.rowNumber || fallbackRow?.remoteRowNumber || ""
    };
    upsertLocalRow(tableName, mergedRow);
    return {
      ...(result || {}),
      row: mergedRow,
      rowNumber: result?.rowNumber || mergedRow.remoteRowNumber || ""
    };
  }

  function isPendingRemoteResult(result) {
    return !!(result && (result.pending || result.queued || result.skipped));
  }

  function needsConfirmedAppend(tableName) {
    return ["orders", "votes"].includes(tableName);
  }

  function hasConfirmedAppendResult(result) {
    if (!result || result.ok === false || isPendingRemoteResult(result)) return false;
    return !!(result.row || result.rowNumber || result.id || result.remoteRowNumber);
  }

  function requireConfirmedAppendResult(tableName, payload, result) {
    if (!needsConfirmedAppend(tableName) || hasConfirmedAppendResult(result)) return result;
    return {
      ...(result || {}),
      pending: true,
      queued: true,
      message: `Google Sheets ${tableName} append has not returned a confirmed row.`,
      row: payload
    };
  }

  function applyPendingRemoteResult(tableName, action, rowId, payload, result) {
    queueRemoteAction(tableName, action, rowId, payload);
    markLocalSyncState(tableName, rowId || payload?.id, "pending", {
      syncError: result?.message || "遠端同步較慢，已保留待同步。"
    });
    return {
      ...(result || {}),
      queued: true,
      pending: true,
      row: payload
    };
  }

  function hasRemoteAdapter() {
    return !!window.TFoodGoogleSheetsAdapter;
  }

  function remoteEnabled() {
    if (!hasRemoteAdapter()) return $.Deferred().resolve(false).promise();
    return window.TFoodGoogleSheetsAdapter.getConfig().then((config) => !!(config.enabled && config.scriptUrl));
  }

  function loadWithLocal(tableName, filters = {}) {
    if (sensitiveTables.includes(tableName)) {
      return loadLocalOnly(tableName);
    }
    return loadByPolicy(tableName, "public", filters);
  }

  function loadRemoteFresh(tableName, filters = {}) {
    if (sensitiveTables.includes(tableName)) {
      return loadRemoteOnly(tableName, filters);
    }
    return loadByPolicy(tableName, "publicFresh", filters);
  }

  function loadRemoteOnly(tableName, filters = {}) {
    return remoteEnabled().then((enabled) => {
      if (!enabled || tableName === "settings" || !hasRemoteAdapter()) {
        return $.Deferred().reject(new Error(`Google Sheets remote is not enabled for ${tableName}.`)).promise();
      }
      return fetchRemoteTable(tableName, filters);
    });
  }

  function loadByPolicy(tableName, policy = "public", filters = {}) {
    if (tableName === "settings") return loadLocalOrJson(tableName);

    const canUsePublicRemote = publicRemoteTables.includes(tableName);
    if (!canUsePublicRemote) {
      return policy === "admin" ? loadRemoteOnly(tableName, filters) : loadLocalOnly(tableName);
    }

    return remoteEnabled().then((enabled) => {
      if (!enabled || !hasRemoteAdapter()) {
        return loadLocalOrJson(tableName, { fallbackMessage: remoteFailureMessages.public });
      }
      return fetchRemoteTable(tableName, filters)
        .catch((error) => {
          const fallbackToLocal = (failure) => loadLocalOrJson(tableName, {
            fallbackMessage: failure?.message || error?.message || remoteFailureMessages.public,
            remoteFailed: true
          });
          if (tableName === "media" && !filters?._publicMediaFallback && shouldUseAdminMediaView(filters)) {
            return fetchRemoteTable(tableName, { ...filters, _publicMediaFallback: true })
              .catch((publicError) => fallbackToLocal(publicError));
          }
          return fallbackToLocal(error);
        });
    });
  }

  function fetchRemoteTable(tableName, filters = {}) {
    if (!hasRemoteAdapter() || tableName === "settings") {
      return $.Deferred().reject(new Error(`Google Sheets remote is not available for ${tableName}.`)).promise();
    }
    const externalFilters = stripInternalFilters(filters);
    const requestFilters = {
      ...externalFilters,
      ...(tableName === "media" && shouldUseAdminMediaView(filters) ? { adminView: true } : {})
    };
    return window.TFoodGoogleSheetsAdapter.fetchSheetPage(tableName, requestFilters)
      .then((response) => saveRemoteCache(tableName, Array.isArray(response?.rows) ? response.rows : [], {
        ...(response || {}),
        filters: requestFilters
      }));
  }

  function stripInternalFilters(filters = {}) {
    const { _publicMediaFallback, ...externalFilters } = filters || {};
    return externalFilters;
  }

  function shouldUseAdminMediaView(filters = {}) {
    if (filters?._publicMediaFallback) return false;
    if (Object.prototype.hasOwnProperty.call(filters || {}, "adminView")) return filters.adminView === true;
    if (!hasUsableAdminToken()) return false;
    const path = String(location.pathname || "").toLowerCase();
    return path.includes("/pages/media.html")
      || path.includes("/pages/edit-restaurant-images.html")
      || path.includes("/pages/menus.html");
  }

  function hasUsableAdminToken() {
    if (window.TFoodAuth?.hasRemoteToken) return window.TFoodAuth.hasRemoteToken();
    const payload = getStoredAuthPayload();
    if (!payload?.token) return false;
    const expiresAt = Date.parse(payload.tokenExpiresAt || payload.expiresAt || payload.clientSessionExpiresAt || "");
    return !Number.isFinite(expiresAt) || expiresAt > Date.now() + 60000;
  }

  function getStoredAuthPayload() {
    localStorage.removeItem("TFoodOrder:authPayload");
    try {
      const raw = sessionStorage.getItem("TFoodOrder:authPayload");
      if (raw) {
        const payload = JSON.parse(raw);
        const expiresAt = Date.parse(payload.tokenExpiresAt || payload.expiresAt || payload.clientSessionExpiresAt || "");
        if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
          sessionStorage.removeItem("TFoodOrder:authPayload");
          return null;
        }
        return payload;
      }
    } catch (error) {
      sessionStorage.removeItem("TFoodOrder:authPayload");
    }
    return null;
  }

  function refreshRemoteTable(tableName, filters = {}) {
    return remoteEnabled().then((enabled) => {
      if (!enabled || tableName === "settings" || !hasRemoteAdapter()) {
        return $.Deferred().resolve(loadRemoteCache(tableName) || []).promise();
      }
      return fetchRemoteTable(tableName, filters);
    });
  }

  function loadLocalOnly(tableName) {
    const localData = loadLocal(tableName);
    const rows = Array.isArray(localData) ? localData : [];
    saveSourceMeta(tableName, {
      source: "localOnly",
      count: rows.length,
      message: sensitiveTables.includes(tableName)
        ? "敏感資料不匿名讀取遠端；只使用本機暫存與待同步資料。"
        : remoteFailureMessages.local
    });
    return $.Deferred().resolve(rows).promise();
  }

  function loadClientCache(tableName, options = {}) {
    const localData = loadLocal(tableName);
    if (localData) {
      saveSourceMeta(tableName, {
        source: "clientCache",
        count: Array.isArray(localData) ? localData.length : 0,
        message: options.message || "使用瀏覽器端暫存器資料。"
      });
      return $.Deferred().resolve(localData).promise();
    }

    return loadJson(tableName).then((data) => {
      saveLocal(tableName, data);
      saveSourceMeta(tableName, {
        source: "clientCache",
        count: Array.isArray(data) ? data.length : 0,
        message: options.message || "已由 JSON/seed 建立瀏覽器端暫存器。"
      });
      return data;
    });
  }

  function loadLocalOrJson(tableName, options = {}) {
    const localData = loadLocal(tableName);
    if (localData) {
      saveSourceMeta(tableName, {
        source: "localStorage",
        count: Array.isArray(localData) ? localData.length : 0,
        message: options.fallbackMessage || remoteFailureMessages.local,
        remoteFailed: !!options.remoteFailed
      });
      return $.Deferred().resolve(localData).promise();
    }

    return loadJson(tableName).then((data) => {
      saveLocal(tableName, data);
      saveSourceMeta(tableName, {
        source: window.TFoodSeedData?.[tableName] ? "json" : "json",
        count: Array.isArray(data) ? data.length : 0,
        message: options.fallbackMessage || remoteFailureMessages.public,
        remoteFailed: !!options.remoteFailed
      });
      return data;
    });
  }

  function delay(ms) {
    const deferred = $.Deferred();
    window.setTimeout(() => deferred.resolve(), ms);
    return deferred.promise();
  }

  function waitForRemoteRow(tableName, id, filters = {}, attempt = 1, isMatch = null) {
    const maxAttempts = 10;
    if (!id || !hasRemoteAdapter()) {
      return $.Deferred().resolve({ skipped: true }).promise();
    }

    return window.TFoodGoogleSheetsAdapter.fetchSheet(tableName, filters)
      .then((rows) => {
        const found = (Array.isArray(rows) ? rows : []).find((item) => String(item?.id || "") === String(id));
        if (found && (!isMatch || isMatch(found))) return found;
        if (attempt >= maxAttempts) {
          return $.Deferred().reject(new Error(`Google Sheets ${tableName} row ${id} was not found after write.`)).promise();
        }
        return delay(1500).then(() => waitForRemoteRow(tableName, id, filters, attempt + 1, isMatch));
      });
  }

  function waitForRemoteDelete(tableName, id, attempt = 1) {
    const maxAttempts = 10;
    if (!id || !hasRemoteAdapter()) {
      return $.Deferred().resolve({ skipped: true }).promise();
    }

    return window.TFoodGoogleSheetsAdapter.fetchSheet(tableName)
      .then((rows) => {
        const found = (Array.isArray(rows) ? rows : []).find((item) => String(item?.id || "") === String(id));
        if (!found) return { deleted: true, id };
        if (attempt >= maxAttempts) {
          return $.Deferred().reject(new Error(`Google Sheets ${tableName} row ${id} still exists after delete.`)).promise();
        }
        return delay(1500).then(() => waitForRemoteDelete(tableName, id, attempt + 1));
      });
  }

  function shouldVerifyWrite(tableName) {
    return false;
  }

  function getWriteFilters(tableName, row) {
    if (["orders", "reviews", "votes"].includes(tableName) && row?.date) {
      return { date: row.date };
    }
    return {};
  }

  function matchesWrittenRow(tableName, expected) {
    return function (found) {
      if (!found) return false;
      if (tableName === "orders" && expected?.status !== undefined) {
        return String(found.status || "") === String(expected.status || "");
      }
      if (tableName === "votes") {
        return String(found.restaurantId || "") === String(expected?.restaurantId || "")
          && String(found.voterKey || "") === String(expected?.voterKey || "")
          && String(found.date || "") === String(expected?.date || "");
      }
      if (tableName === "reviews") {
        return String(found.restaurantId || "") === String(expected?.restaurantId || "")
          && String(found.rating || "") === String(expected?.rating || "");
      }
      return true;
    };
  }

  function mergeRemoteWithPending(tableName, remote, local) {
    const primaryList = Array.isArray(remote) ? remote : [];
    const secondaryList = Array.isArray(local) ? local : [];
    const pending = loadPendingQueue().filter((item) => item.tableName === tableName);

    const map = new Map();
    primaryList.forEach((item) => {
      if (item?.id) map.set(String(item.id), item);
    });

    secondaryList.forEach((localItem) => {
      const key = String(localItem?.id || "");
      if (!key) return;
      const remoteItem = map.get(key);
      if (!remoteItem || isNewerLocalItem(localItem, remoteItem)) {
        map.set(key, localItem);
      }
    });

    pending.forEach((syncItem) => {
      const key = String(syncItem.rowId || syncItem.payload?.id || "");
      if (!key) return;
      if (syncItem.action === "delete") {
        map.delete(key);
        return;
      }
      const localItem = secondaryList.find((item) => String(item?.id || "") === key);
      if (localItem) map.set(key, localItem);
    });
    return Array.from(map.values());
  }

  function isNewerLocalItem(localItem, remoteItem) {
    const localTime = Date.parse(localItem?.updatedAt || localItem?.createdAt || "");
    const remoteTime = Date.parse(remoteItem?.updatedAt || remoteItem?.createdAt || "");
    return Number.isFinite(localTime) && (!Number.isFinite(remoteTime) || localTime > remoteTime);
  }

  function remoteAppend(tableName, row) {
    if (!hasRemoteAdapter()) {
      queueRemoteAction(tableName, "append", row?.id, row);
      return $.Deferred().resolve({ queued: true }).promise();
    }
    return remoteEnabled().then((enabled) => {
      if (!enabled) return { skipped: true };
      return window.TFoodGoogleSheetsAdapter.appendSheetRow(tableName, row)
        .then((result) => {
          const checkedResult = requireConfirmedAppendResult(tableName, row, result);
          if (isPendingRemoteResult(checkedResult)) return applyPendingRemoteResult(tableName, "append", row?.id, row, checkedResult);
          if (shouldVerifyWrite(tableName) && row?.id) {
            return waitForRemoteRow(tableName, row.id, getWriteFilters(tableName, row), 1, matchesWrittenRow(tableName, row));
          }
          return applyRemoteWriteResult(tableName, row, checkedResult);
        })
        .catch((error) => {
          queueRemoteAction(tableName, "append", row?.id, row);
          throw error;
        });
    });
  }

  function optimisticAppend(tableName, row) {
    const now = new Date().toISOString();
    const optimisticRow = {
      ...row,
      syncStatus: "pending",
      syncQueuedAt: now,
      updatedAt: row?.updatedAt || now,
      createdAt: row?.createdAt || now
    };
    upsertLocalRow(tableName, optimisticRow);
    queueRemoteAction(tableName, "append", optimisticRow.id, optimisticRow);

    const syncPromise = backgroundAppend(tableName, optimisticRow);
    return $.Deferred().resolve({
      optimistic: true,
      queued: true,
      row: optimisticRow,
      syncPromise
    }).promise();
  }

  function backgroundAppend(tableName, row) {
    const deferred = $.Deferred();
    if (!hasRemoteAdapter()) {
      deferred.reject(new Error("Google Sheets adapter 未啟用，已保留待同步。"));
      return deferred.promise();
    }

    remoteEnabled()
      .then((enabled) => {
        if (!enabled) {
          return $.Deferred().reject(new Error("Google Sheets 未啟用，已保留待同步。")).promise();
        }
        return window.TFoodGoogleSheetsAdapter.appendSheetRow(tableName, row);
      })
      .then((result) => {
        const checkedResult = requireConfirmedAppendResult(tableName, row, result);
        if (isPendingRemoteResult(checkedResult)) {
          deferred.resolve(applyPendingRemoteResult(tableName, "append", row?.id, row, checkedResult));
          return;
        }
        removePendingAction(tableName, "append", row?.id);
        deferred.resolve(applyRemoteWriteResult(tableName, row, checkedResult));
      })
      .catch((error) => {
        markLocalSyncState(tableName, row?.id, "pending", {
          syncError: error?.message || "遠端同步較慢，已保留待同步。"
        });
        deferred.reject(error instanceof Error ? error : new Error("遠端同步較慢，已保留待同步。"));
      });

    return deferred.promise();
  }

  function remoteUpdate(tableName, id, row) {
    if (!hasRemoteAdapter()) {
      queueRemoteAction(tableName, "update", id, row);
      return $.Deferred().resolve({ queued: true }).promise();
    }
    return remoteEnabled().then((enabled) => {
      if (!enabled) return { skipped: true };
      return window.TFoodGoogleSheetsAdapter.updateSheetRow(tableName, id, row)
        .then((result) => {
          if (isPendingRemoteResult(result)) return applyPendingRemoteResult(tableName, "update", id, row, result);
          if (shouldVerifyWrite(tableName) && id) {
            return waitForRemoteRow(tableName, id, getWriteFilters(tableName, row), 1, matchesWrittenRow(tableName, row));
          }
          return applyRemoteWriteResult(tableName, { ...row, id }, result);
        })
        .catch((error) => {
          queueRemoteAction(tableName, "update", id, row);
          throw error;
        });
    });
  }

  function remoteDelete(tableName, id) {
    if (!hasRemoteAdapter()) {
      queueRemoteAction(tableName, "delete", id, { id });
      return $.Deferred().resolve({ queued: true }).promise();
    }
    return remoteEnabled().then((enabled) => {
      if (!enabled) return { skipped: true };
      return window.TFoodGoogleSheetsAdapter.deleteSheetRow(tableName, id)
        .then((result) => {
          if (isPendingRemoteResult(result)) return applyPendingRemoteResult(tableName, "delete", id, { id }, result);
          if (tableName === "orders" && id) {
            return waitForRemoteDelete(tableName, id)
              .then((deleteResult) => refreshRemoteTable(tableName)
                .then((latestRows) => ({ ...(deleteResult || {}), latestRows })));
          }
          return refreshRemoteTable(tableName)
            .then((latestRows) => ({ ...(result || {}), latestRows }));
        })
        .catch((error) => {
          queueRemoteAction(tableName, "delete", id, { id });
          throw error;
        });
    });
  }

  function flushPendingQueue() {
    if (!hasRemoteAdapter()) return $.Deferred().resolve({ synced: 0, failed: loadPendingQueue().length }).promise();
    return remoteEnabled().then((enabled) => {
      const queue = loadPendingQueue();
      if (!enabled || !queue.length) return { synced: 0, failed: queue.length };

      const remaining = [];
      let chain = $.Deferred().resolve().promise();
      let synced = 0;
      queue.forEach((item) => {
        chain = chain.then(() => {
          const adapter = window.TFoodGoogleSheetsAdapter;
          const promise = item.action === "delete"
            ? adapter.deleteSheetRow(item.tableName, item.rowId)
            : item.action === "upsert"
              ? adapter.upsertSheetRow(item.tableName, item.rowId, item.payload)
            : item.action === "append"
              ? adapter.appendSheetRow(item.tableName, item.payload)
              : adapter.updateSheetRow(item.tableName, item.rowId, item.payload);
          return promise
            .then((result) => {
              const checkedResult = item.action === "append"
                ? requireConfirmedAppendResult(item.tableName, item.payload, result)
                : result;
              if (isPendingRemoteResult(checkedResult)) {
                remaining.push({
                  ...item,
                  retryCount: Number(item.retryCount || 0) + 1,
                  updatedAt: new Date().toISOString(),
                  lastMessage: result?.message || "遠端同步較慢，已保留待同步。"
                });
                if (item.action !== "delete") {
                  markLocalSyncState(item.tableName, item.rowId, "pending", {
                    syncError: result?.message || "遠端同步較慢，已保留待同步。"
                  });
                }
                return;
              }
              synced += 1;
              removePendingAction(item.tableName, item.action, item.rowId);
              if (item.action !== "delete") {
                applyRemoteWriteResult(item.tableName, item.payload, checkedResult);
              }
            })
            .catch((error) => {
              remaining.push({
                ...item,
                retryCount: Number(item.retryCount || 0) + 1,
                updatedAt: new Date().toISOString(),
                lastMessage: error?.message || "遠端同步失敗。"
              });
            });
        });
      });
      return chain.then(() => {
        savePendingQueue(remaining);
        return { synced, failed: remaining.length };
      });
    });
  }

  function remoteUpsert(tableName, id, row) {
    if (!hasRemoteAdapter()) {
      queueRemoteAction(tableName, "upsert", id, row);
      return $.Deferred().resolve({ queued: true }).promise();
    }
    return remoteEnabled().then((enabled) => {
      if (!enabled) return { skipped: true };
      return window.TFoodGoogleSheetsAdapter.upsertSheetRow(tableName, id, row)
        .then((result) => {
          if (isPendingRemoteResult(result)) return applyPendingRemoteResult(tableName, "upsert", id || row?.id, row, result);
          return applyRemoteWriteResult(tableName, { ...row, id: id || row?.id }, result);
        })
        .catch((error) => {
          queueRemoteAction(tableName, "upsert", id, row);
          throw error;
        });
    });
  }

  async function decryptEnvelope(envelope, password) {
    if (!envelope?.encrypted) {
      return envelope;
    }
    return TFoodCrypto.decryptJson(envelope, password);
  }

  async function encryptForLocal(tableName, data, password) {
    const encrypted = await TFoodCrypto.encryptJson(data, password);
    saveLocal(`${tableName}:encrypted`, encrypted);
    return encrypted;
  }

  async function decryptFromLocal(tableName, password) {
    const envelope = loadLocal(`${tableName}:encrypted`);
    if (!envelope) return null;
    return decryptEnvelope(envelope, password);
  }

  return {
    loadJson,
    loadLocal,
    saveLocal,
    loadWithLocal,
    loadClientCache,
    loadRemoteFresh,
    loadRemoteOnly,
    refreshRemoteTable,
    loadRemoteCache,
    getCacheMeta,
    describeCache,
    getRemoteFailureMessage: (mode = "public") => remoteFailureMessages[mode] || remoteFailureMessages.public,
    decryptEnvelope,
    encryptForLocal,
    decryptFromLocal,
    getRestaurants: (filters = {}) => loadWithLocal("restaurants", filters),
    getRestaurantsClientCache: () => loadClientCache("restaurants"),
    getRestaurantsFresh: (filters = {}) => loadRemoteFresh("restaurants", filters),
    saveRestaurants: (data) => saveLocal("restaurants", data),
    getMenus: (filters = {}) => loadWithLocal("menus", filters),
    getMenusFresh: (filters = {}) => loadRemoteFresh("menus", filters),
    saveMenus: (data) => saveLocal("menus", data),
    getReviews: (filters = {}) => loadWithLocal("reviews", filters),
    getReviewsFresh: (filters = {}) => loadRemoteFresh("reviews", filters),
    saveReviews: (data) => saveLocal("reviews", data),
    appendReview: (review) => optimisticAppend("reviews", review),
    getVotes: () => loadLocalOnly("votes"),
    getVotesFresh: () => loadLocalOnly("votes"),
    getVotesRemoteOnly: (filters = {}) => loadRemoteOnly("votes", filters),
    saveVotes: (data) => saveLocal("votes", data),
    appendVote: (vote) => optimisticAppend("votes", vote),
    upsertVote: (vote) => remoteUpdate("votes", vote?.id, vote),
    getOrders: () => loadLocalOnly("orders"),
    getOrdersFresh: (filters = {}) => loadRemoteFresh("orders", filters),
    saveOrders: (data) => saveLocal("orders", data),
    appendOrder: (order) => optimisticAppend("orders", order),
    updateOrder: (id, order) => remoteUpdate("orders", id, order),
    deleteOrder: (id) => remoteDelete("orders", id),
    upsertRestaurant: (restaurant) => remoteUpsert("restaurants", restaurant?.id, restaurant),
    deleteRestaurant: (id) => remoteDelete("restaurants", id),
    upsertMenu: (menuItem) => remoteUpsert("menus", menuItem?.id, menuItem),
    deleteMenu: (id) => remoteDelete("menus", id),
    upsertDailySelection: (selection) => remoteUpsert("dailySelections", selection?.id, selection),
    upsertMedia: (mediaItem) => remoteUpsert("media", mediaItem?.id, mediaItem),
    deleteMedia: (id) => remoteDelete("media", id),
    getDailySelections: (filters = {}) => loadWithLocal("dailySelections", filters),
    getDailySelectionsFresh: (filters = {}) => loadRemoteFresh("dailySelections", filters),
    saveDailySelections: (data) => saveLocal("dailySelections", data),
    getMedia: (filters = {}) => loadWithLocal("media", filters),
    getMediaFresh: (filters = {}) => loadRemoteFresh("media", filters),
    saveMedia: (data) => saveLocal("media", data),
    getSettings: () => loadJson("settings"),
    flushPendingQueue,
    loadPendingQueue
  };
})();
