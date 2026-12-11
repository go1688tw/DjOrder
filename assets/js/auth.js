window.TFoodAuth = (function () {
  const sessionKey = "TFoodOrder:authPayload";
  const legacySessionKey = sessionKey;
  const clientSessionTtlMs = 24 * 60 * 60 * 1000;

  function savePayload(payload) {
    const normalizedPayload = normalizeSessionPayload(payload);
    const raw = JSON.stringify(normalizedPayload);
    sessionStorage.setItem(legacySessionKey, raw);
    localStorage.removeItem(sessionKey);
  }

  async function confirmPassword(password, username = "admin") {
    // 管理者登入只信任 Google Apps Script 後端驗證；
    // 已移除前端 admin.ini／settings.json 密碼雜湊備援，避免公開雜湊被離線破解或繞過。
    const remotePayload = await tryRemoteLogin(username, password);
    if (remotePayload?.token) return remotePayload;
    throw new Error(remotePayload?.message || "Google 管理登入失敗，請稍後再試或確認帳號密碼。");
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
