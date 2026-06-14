(function (global, $) {
  const statusClasses = "is-ok is-error is-warning";
  const syncLabels = {
    synced: "已同步",
    pending: "待同步",
    queued: "待同步",
    skipped: "未同步",
    error: "同步失敗"
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlight(value, keyword) {
    const escapedValue = escapeHtml(value);
    const firstToken = String(keyword || "").split(" ").filter(Boolean)[0];
    if (!firstToken) return escapedValue;
    return escapedValue.replace(new RegExp(escapeRegExp(escapeHtml(firstToken)), "ig"), (match) => `<mark>${match}</mark>`);
  }

  function setStatus(target, message, state = "") {
    const $target = $(target);
    $target.removeClass(statusClasses);
    if (state) $target.addClass(state);
    $target.text(message);
  }

  function emptyState({ className = "empty-state", title = "沒有資料", message = "資料建立後會顯示在這裡。" } = {}) {
    return `<article class="${escapeHtml(className)}"><strong>${escapeHtml(title)}</strong><p class="meta">${escapeHtml(message)}</p></article>`;
  }

  function renderEmpty(target, options) {
    $(target).html(emptyState(options));
  }

  function syncBadge(status) {
    const key = String(status || "synced").toLowerCase();
    const tone = key === "synced" ? "is-ok" : (key === "pending" || key === "queued" ? "is-warning" : "is-error");
    return `<span class="sync-badge ${tone}">${escapeHtml(syncLabels[key] || status || "已同步")}</span>`;
  }

  function confirmAction(message, options = {}) {
    if (typeof options.confirm === "function") {
      return options.confirm(message);
    }
    return global.confirm(message);
  }

  function toast(message, state = "is-ok") {
    let $host = $("#tfoodToastHost");
    if (!$host.length) {
      $host = $('<div id="tfoodToastHost" class="toast-host" aria-live="polite" aria-atomic="true"></div>');
      $("body").append($host);
    }
    const $toast = $(`<div class="toast ${escapeHtml(state)}">${escapeHtml(message)}</div>`);
    $host.append($toast);
    window.setTimeout(() => $toast.addClass("is-visible"), 20);
    window.setTimeout(() => {
      $toast.removeClass("is-visible");
      window.setTimeout(() => $toast.remove(), 260);
    }, 3200);
  }

  global.TFoodUI = {
    escapeHtml,
    escapeRegExp,
    highlight,
    setStatus,
    emptyState,
    renderEmpty,
    syncBadge,
    confirmAction,
    toast
  };
})(window, window.jQuery);
