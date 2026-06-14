window.TFoodAuth = (function () {
  const sessionKey = "TFoodOrder:authPayload";
  const legacySessionKey = sessionKey;
  const adminIniPath = "data/admin.ini";
  const clientSessionTtlMs = 24 * 60 * 60 * 1000;

  function savePayload(payload) {
    const normalizedPayload = normalizeSessionPayload(payload);
    const raw = JSON.stringify(normalizedPayload);
    sessionStorage.setItem(legacySessionKey, raw);
    localStorage.removeItem(sessionKey);
  }

  async function confirmPassword(password, username = "admin") {
    const remotePayload = await tryRemoteLogin(username, password);
    if (remotePayload?.token) return remotePayload;

    const settings = await TFoodDataStore.getSettings();
    const allowIniFallback = shouldAllowIniFallback(settings, remotePayload);
    if (shouldRequireRemoteLogin(settings, remotePayload, allowIniFallback)) {
      throw new Error(remotePayload?.message || "Google 管理登入失敗；正式站需使用 Google Sheets Users 帳號登入，不能改用本機密碼。");
    }

    let iniConfig = null;
    try {
      iniConfig = await loadAdminIni();
    } catch (error) {
      console.warn("admin.ini 無法載入，改用備援驗證流程。", error);
    }

    if (iniConfig && iniConfig.username) {
      const iniPayload = await verifyIniPassword(iniConfig, password, username);
      if (remotePayload?.remoteLoginFailed) {
        iniPayload.remoteFallback = true;
        iniPayload.remoteFallbackReason = remotePayload.message || "Google login unavailable.";
      }
      savePayload(iniPayload);
      return iniPayload;
    }

    if (remotePayload?.remoteLoginFailed && !isLocalRuntime()) {
      throw new Error(remotePayload?.message || "Google login unavailable; admin.ini fallback is not configured.");
    }

    const isValid = await TFoodCrypto.verifyPassword(password, settings.passwordSecurity);
    if (!isValid) {
      throw new Error("密碼錯誤，無法解碼管理資料。");
    }

    const decodedPayload = await TFoodCrypto.decryptJson(settings.encryptedAdminChallenge, password);
    const payload = {
      ...decodedPayload,
      username,
      source: "localSettings",
      loggedInAt: new Date().toISOString()
    };
    savePayload(payload);
    return payload;
  }

  async function tryRemoteLogin(username, password) {
    if (!window.TFoodGoogleSheetsAdapter?.login) return null;
    try {
      const user = await window.TFoodGoogleSheetsAdapter.login(username, password);
      if (!user?.token) return null;
      const payload = {
        ...user,
        username: user.username || username,
        source: "googleSheets",
        loggedInAt: new Date().toISOString()
      };
      savePayload(payload);
      return payload;
    } catch (error) {
      const message = getRemoteErrorMessage(error);
      return {
        remoteLoginFailed: true,
        recoverableRemoteFailure: isRecoverableRemoteError(error, message),
        message
      };
    }
  }

  function shouldRequireRemoteLogin(settings, remotePayload, allowIniFallback = false) {
    if (!settings?.googleSheets?.enabled || !settings.googleSheets.scriptUrl) return false;
    if (isLocalRuntime()) return false;
    return !!remotePayload?.remoteLoginFailed && !allowIniFallback;
  }

  function shouldAllowIniFallback(settings, remotePayload) {
    if (!remotePayload?.remoteLoginFailed) return true;
    if (isLocalRuntime()) return true;
    return !!settings?.googleSheets?.allowAdminIniFallbackOnRemoteTimeout
      && !!remotePayload.recoverableRemoteFailure;
  }

  function getRemoteErrorMessage(error) {
    const candidates = [
      error?.message,
      error?.statusText,
      error?.responseJSON?.message,
      error?.responseText
    ].filter(Boolean);
    return String(candidates[0] || "Google login unavailable.");
  }

  function isRecoverableRemoteError(error, message) {
    const text = [
      message,
      error?.statusText,
      error?.textStatus,
      error?.responseText
    ].filter(Boolean).join(" ").toLowerCase();
    return /timeout|timed\s*out|network|failed to fetch|postmessage|without postmessage|google apps script/.test(text);
  }

  function isLocalRuntime() {
    const host = String(location.hostname || "").toLowerCase();
    return location.protocol === "file:"
      || host === "localhost"
      || host === "127.0.0.1"
      || host === "::1";
  }

  async function verifyIniPassword(config, password, username = "admin") {
    if (String(config.username).toLowerCase() !== String(username || "").toLowerCase()) {
      throw new Error("帳號錯誤，請確認管理者帳號。");
    }
    const passwordSecurity = {
      algorithm: config["passwordSecurity.algorithm"] || "PBKDF2-SHA256",
      iterations: Number(config["passwordSecurity.iterations"] || 120000),
      salt: config["passwordSecurity.salt"] || "",
      hash: config["passwordSecurity.hash"] || ""
    };
    const isValid = await TFoodCrypto.verifyPassword(password, passwordSecurity);
    if (!isValid) throw new Error("密碼錯誤，請確認管理者密碼。");
    return {
      userId: config.username,
      username: config.username,
      displayName: config.displayName || config.username,
      role: config.role || "admin",
      source: "adminIni",
      loggedInAt: new Date().toISOString()
    };
  }

  async function loadAdminIni() {
    const response = await fetch(resolvePath(adminIniPath), { cache: "no-store" });
    if (!response.ok) throw new Error("admin.ini not found.");
    return parseIni(await response.text()).admin || {};
  }

  function parseIni(text) {
    const output = {};
    let section = "";
    String(text || "").split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#")) return;
      const sectionMatch = trimmed.match(/^\[([^\]]+)\]$/);
      if (sectionMatch) {
        section = sectionMatch[1].trim();
        output[section] = output[section] || {};
        return;
      }
      const separator = trimmed.indexOf("=");
      if (separator < 0) return;
      const key = trimmed.slice(0, separator).trim();
      const value = trimmed.slice(separator + 1).trim();
      if (section) output[section][key] = value;
      else output[key] = value;
    });
    return output;
  }

  function resolvePath(path) {
    const isPageFolder = location.pathname.includes("/pages/");
    return isPageFolder ? `../${path}` : path;
  }

  function normalizeSessionPayload(payload) {
    const now = Date.now();
    const loggedInAt = payload?.loggedInAt || new Date(now).toISOString();
    const expiresAt = getEffectiveExpiresAt(payload, now);
    return {
      ...(payload || {}),
      loggedInAt,
      expiresAt,
      clientSessionExpiresAt: expiresAt
    };
  }

  function getEffectiveExpiresAt(payload, now = Date.now()) {
    const candidates = [payload?.expiresAt, payload?.tokenExpiresAt, payload?.clientSessionExpiresAt]
      .map((value) => Date.parse(value || ""))
      .filter((value) => Number.isFinite(value));
    const fallback = now + clientSessionTtlMs;
    if (!candidates.length) return new Date(fallback).toISOString();
    return new Date(Math.min(...candidates, fallback)).toISOString();
  }

  function isPayloadExpired(payload) {
    const expiresAt = Date.parse(payload?.expiresAt || payload?.tokenExpiresAt || payload?.clientSessionExpiresAt || "");
    return Number.isFinite(expiresAt) && expiresAt <= Date.now();
  }

  function clearStoredPayload() {
    sessionStorage.removeItem(legacySessionKey);
    localStorage.removeItem(sessionKey);
  }

  function getDecodedPayload() {
    localStorage.removeItem(sessionKey);
    const raw = sessionStorage.getItem(legacySessionKey);
    if (!raw) return null;
    try {
      const payload = JSON.parse(raw);
      if (isPayloadExpired(payload)) {
        clearStoredPayload();
        return null;
      }
      return payload;
    } catch (error) {
      clearStoredPayload();
      return null;
    }
  }

  function isLoggedIn() {
    return Boolean(getDecodedPayload());
  }

  function hasRemoteToken() {
    const payload = getDecodedPayload();
    if (!payload?.token) return false;
    const expiresAt = Date.parse(payload.expiresAt || payload.tokenExpiresAt || "");
    return !Number.isFinite(expiresAt) || expiresAt > Date.now() + 60000;
  }

  function logout() {
    clearStoredPayload();
  }

  function requireLogin() {
    if (!isLoggedIn()) {
      throw new Error("此功能需要登入，且必須先解碼管理資料。");
    }
    return getDecodedPayload();
  }

  return {
    confirmPassword,
    getDecodedPayload,
    hasRemoteToken,
    isLoggedIn,
    logout,
    requireLogin
  };
})();
