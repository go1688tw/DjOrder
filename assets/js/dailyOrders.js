$(function () {
  const UI = window.TFoodUI || {};
  const today = getLocalDateString();
  let orders = [];
  let restaurants = [];
  let menus = [];
  let historyLoadTimer = null;

  $("#dailyOrderDate").val(today);
  initHistoryRange();
  renderDailySkeleton();
  loadOrders();

  $("#dailyOrderDate").on("change", fetchOrders);
  $("#dailyOrderStatus, #dailyOrderSearch").on("input change", render);
  $("#dailyHistoryStart, #dailyHistoryEnd").on("input change", function () {
    $("#dailyHistoryRange").val("custom");
    render();
  });
  $("#dailyHistoryRange").on("change", function () {
    updateHistoryRangeDates();
    render();
  });
  $("#todayOrdersButton").on("click", function () {
    $("#dailyOrderDate").val(today);
    fetchOrders();
  });
  $("#refreshOrdersButton").on("click", loadOrders);

  $("#dailyOrderList").on("click", ".daily-status-button", function () {
    const orderId = String($(this).data("order-id") || "");
    const status = String($(this).data("status") || "");
    updateOrderStatus(orderId, status);
  });

  $("#dailyOrderList").on("click", ".daily-delete-button", function () {
    const orderId = String($(this).data("order-id") || "");
    deleteOrder(orderId);
  });

  function loadOrders() {
    showStatus("正在讀取 Google Sheets 最新訂單。");
    TFoodDataStore.flushPendingQueue()
      .done((result) => {
        if (Number(result?.synced || 0) > 0) {
          showStatus(`已補同步 ${result.synced} 筆待處理資料，正在讀取最新訂單。`, "is-ok");
        } else if (Number(result?.failed || 0) > 0) {
          showStatus(`仍有 ${result.failed} 筆待同步資料，先讀取 Google Sheets 最新訂單。`, "is-error");
        }
      })
      .fail(() => {
        showStatus("待同步資料尚未送出，先讀取 Google Sheets 最新訂單。", "is-error");
      })
      .always(fetchOrders);
  }

  function fetchOrders() {
    const loadFreshOrders = TFoodDataStore.getOrdersFresh || TFoodDataStore.getOrders;
    const loadFreshRestaurants = TFoodDataStore.getRestaurantsFresh || TFoodDataStore.getRestaurants;
    const loadFreshMenus = TFoodDataStore.getMenusFresh || TFoodDataStore.getMenus;
    const selectedDate = $("#dailyOrderDate").val() || today;

    renderDailySkeleton();
    $.when(
      loadFreshOrders({ date: selectedDate, limit: 500, offset: 0 }),
      loadFreshRestaurants({ limit: 100, offset: 0 }),
      loadFreshMenus({ limit: 240, offset: 0 })
    )
      .done((orderData, restaurantData, menuData) => {
        orders = normalizeResponse(orderData).map(normalizeOrder);
        restaurants = normalizeResponse(restaurantData);
        menus = normalizeResponse(menuData);
        render();
        loadHistoryOrdersDeferred();
      })
      .fail(() => {
        orders = [];
        restaurants = [];
        menus = [];
        showStatus("訂單讀取失敗，請確認 Google Sheets Web App 是否可用。", "is-error");
        renderEmptyOrders("訂單讀取失敗", "此頁不顯示本機快取，避免把舊資料誤認為最新訂單。");
        renderHistory([]);
      });
  }

  function loadHistoryOrdersDeferred() {
    window.clearTimeout(historyLoadTimer);
    historyLoadTimer = window.setTimeout(() => {
      const loadFreshOrders = TFoodDataStore.getOrdersFresh || TFoodDataStore.getOrders;
      showStatus("正在補載歷史分析資料...", "is-ok");
      loadFreshOrders({ limit: 500, offset: 0 })
        .done((orderData) => {
          mergeOrders(normalizeResponse(orderData).map(normalizeOrder));
          render();
        })
        .fail(() => {
          showStatus("當日訂單已載入，歷史分析資料可稍後重試。", "is-error");
        });
    }, 120);
  }

  function mergeOrders(extraOrders) {
    const map = new Map();
    orders.forEach((order) => {
      if (order?.id) map.set(String(order.id), order);
    });
    (Array.isArray(extraOrders) ? extraOrders : []).forEach((order) => {
      if (order?.id) map.set(String(order.id), order);
    });
    orders = Array.from(map.values());
  }

  function render() {
    const selectedDate = $("#dailyOrderDate").val() || today;
    const selectedStatus = $("#dailyOrderStatus").val() || "all";
    const keyword = normalizeText($("#dailyOrderSearch").val());

    const filteredOrders = orders
      .filter((order) => order.date === selectedDate)
      .filter((order) => selectedStatus === "all" || normalizeOrderStatus(order.status) === selectedStatus)
      .filter((order) => !keyword || orderMatches(order, keyword))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

    renderSummary(filteredOrders);
    renderOrderList(filteredOrders);
    renderItemBreakdown(filteredOrders);
    const historyOrders = orders
      .filter((order) => isInHistoryRange(order.date))
      .filter((order) => selectedStatus === "all" || normalizeOrderStatus(order.status) === selectedStatus)
      .filter((order) => !keyword || orderMatches(order, keyword));

    renderHistory(historyOrders);
    const sourceText = TFoodDataStore.describeCache ? ` ${TFoodDataStore.describeCache(["orders", "restaurants", "menus"])}` : "";
    showStatus(`${selectedDate} 顯示 ${filteredOrders.length} 筆訂單；歷史區間彙整 ${historyOrders.length} 筆。${sourceText}`, filteredOrders.length || historyOrders.length ? "is-ok" : "");
  }

  function renderSummary(list) {
    const activeOrders = list.filter((order) => normalizeOrderStatus(order.status) !== "cancelled");
    const totalAmount = activeOrders.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    const totalQuantity = activeOrders.reduce((sum, order) => sum + getOrderQuantity(order), 0);
    const paidAmount = list
      .filter((order) => normalizeOrderStatus(order.status) === "paid")
      .reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);

    $("#dailyOrderCount").text(list.length);
    $("#dailyOrderAmount").text(`$${totalAmount}`);
    $("#dailyOrderQuantity").text(totalQuantity);
    $("#dailyPaidAmount").text(`$${paidAmount}`);
  }

  function renderOrderList(list) {
    if (!list.length) {
      renderEmptyOrders("沒有符合條件的訂單", "請確認日期、狀態或搜尋條件。");
      return;
    }

    $("#dailyOrderList").html(list.map((order) => {
      const restaurant = restaurants.find((item) => item.id === order.restaurantId);
      const items = Array.isArray(order.items) ? order.items : [];
      return `
        <article class="daily-order-card ${normalizeOrderStatus(order.status) === "cancelled" ? "is-cancelled" : ""}">
          <div class="daily-order-main">
            <div>
              <p class="eyebrow">${escapeHtml(statusLabel(order.status))}</p>
              <h3>${escapeHtml(getSeatLabel(order))}</h3>
              <p class="meta">${escapeHtml(restaurant?.name || order.restaurantId || "未指定店家")} | ${escapeHtml(formatDateTime(order.createdAt))} ${renderSyncBadge(order.syncStatus)}</p>
              ${order.note ? `<p class="meta">備註：${escapeHtml(order.note)}</p>` : ""}
            </div>
            <div class="daily-order-total">
              <strong>$${Number(order.totalAmount || 0)}</strong>
              <span>${getOrderQuantity(order)} 份</span>
            </div>
          </div>
          <div class="daily-order-items">
            ${items.map((item) => `
              <span>${escapeHtml(item.name || "未命名餐點")} x${Number(item.quantity || 0)}${item.note ? ` | ${escapeHtml(item.note)}` : ""}</span>
            `).join("") || "<span>沒有餐點明細</span>"}
          </div>
          <div class="daily-status-actions">
            ${renderStatusButton(order, "ordered")}
            ${renderStatusButton(order, "paid")}
            ${renderStatusButton(order, "cancelled")}
            <button class="status-pill daily-delete-button" type="button" data-order-id="${escapeHtml(order.id)}">移除</button>
          </div>
        </article>
      `;
    }).join(""));
  }

  function renderItemBreakdown(list) {
    const map = new Map();
    list
      .filter((order) => normalizeOrderStatus(order.status) !== "cancelled")
      .forEach((order) => {
        (Array.isArray(order.items) ? order.items : []).forEach((item) => {
          const name = item.name || "未命名餐點";
          const current = map.get(name) || { name, quantity: 0, amount: 0 };
          current.quantity += Number(item.quantity || 0);
          current.amount += Number(item.price || 0) * Number(item.quantity || 0);
          map.set(name, current);
        });
      });

    const breakdown = Array.from(map.values()).sort((a, b) => b.quantity - a.quantity || b.amount - a.amount);
    if (!breakdown.length) {
      $("#dailyItemBreakdown").html(`<article class="daily-breakdown-row empty-state"><strong>沒有餐點統計</strong><p class="meta">下單後會在這裡彙整餐點數量。</p></article>`);
      return;
    }

    $("#dailyItemBreakdown").html(breakdown.map((item) => `
      <article class="daily-breakdown-row">
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          <p class="meta">${item.quantity} 份</p>
        </div>
        <b>$${item.amount}</b>
      </article>
    `).join(""));
  }

  function renderHistory(list) {
    const activeOrders = list.filter((order) => normalizeOrderStatus(order.status) !== "cancelled");
    const activeDates = new Set(list.map((order) => order.date).filter(Boolean));
    const totalAmount = activeOrders.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    const activeDays = activeDates.size;

    $("#historyActiveDays").text(activeDays);
    $("#historyOrderCount").text(list.length);
    $("#historyOrderAmount").text(`$${totalAmount}`);
    $("#historyAverageAmount").text(`$${activeDays ? Math.round(totalAmount / activeDays) : 0}`);

    renderHistoryChart("#dailyTrendChart", buildDailyTrend(activeOrders), {
      emptyTitle: "尚無趨勢資料",
      emptyText: "選定區間內的有效訂單會依日期彙整。",
      metric: (item) => item.amount || item.quantity || item.count,
      valueLabel: (item) => `${item.quantity} 份｜$${item.amount}`
    });

    renderHistoryChart("#dailyStatusChart", buildStatusStats(list), {
      emptyTitle: "尚無狀態資料",
      emptyText: "訂單建立後會依已訂餐、已付款與取消彙整。",
      metric: (item) => item.count,
      valueLabel: (item) => `${item.count} 筆｜$${item.amount}`
    });

    renderHistoryChart("#dailyCategoryChart", buildCategoryStats(activeOrders), {
      emptyTitle: "尚無類型資料",
      emptyText: "餐點需要含有菜單關聯或類型資料才會彙整。",
      metric: (item) => item.quantity || item.amount,
      valueLabel: (item) => `${item.quantity} 份｜$${item.amount}`
    });
  }

  function buildDailyTrend(list) {
    const map = new Map();
    list.forEach((order) => {
      const date = order.date || "未記錄日期";
      const current = map.get(date) || { label: date, count: 0, quantity: 0, amount: 0 };
      current.count += 1;
      current.quantity += getOrderQuantity(order);
      current.amount += Number(order.totalAmount || 0);
      map.set(date, current);
    });

    return Array.from(map.values())
      .sort((a, b) => String(b.label).localeCompare(String(a.label)))
      .slice(0, 14);
  }

  function buildStatusStats(list) {
    const map = new Map([
      ["ordered", { label: "已訂餐", count: 0, amount: 0 }],
      ["paid", { label: "已付款", count: 0, amount: 0 }],
      ["cancelled", { label: "取消", count: 0, amount: 0 }]
    ]);

    list.forEach((order) => {
      const status = normalizeOrderStatus(order.status);
      const current = map.get(status) || { label: statusLabel(status), count: 0, amount: 0 };
      current.count += 1;
      current.amount += Number(order.totalAmount || 0);
      map.set(status, current);
    });

    return Array.from(map.values()).filter((item) => item.count);
  }

  function buildCategoryStats(list) {
    const map = new Map();
    list.forEach((order) => {
      (Array.isArray(order.items) ? order.items : []).forEach((item) => {
        const category = getItemCategory(item);
        const current = map.get(category) || { label: category, quantity: 0, amount: 0 };
        current.quantity += Number(item.quantity || 0);
        current.amount += Number(item.price || 0) * Number(item.quantity || 0);
        map.set(category, current);
      });
    });

    return Array.from(map.values())
      .sort((a, b) => b.quantity - a.quantity || b.amount - a.amount)
      .slice(0, 8);
  }

  function renderHistoryChart(selector, rows, options) {
    const $target = $(selector);
    if (!rows.length) {
      $target.html(`<article class="stat-row empty-state"><strong>${escapeHtml(options.emptyTitle)}</strong><p class="meta">${escapeHtml(options.emptyText)}</p></article>`);
      return;
    }

    const max = Math.max(...rows.map((item) => Number(options.metric(item) || 0)), 1);
    $target.html(rows.map((item) => {
      const metric = Number(options.metric(item) || 0);
      const width = Math.max(8, Math.round(metric / max * 100));
      return `
        <article class="stat-row daily-history-row">
          <div class="stat-row-head">
            <strong>${escapeHtml(item.label)}</strong>
            <span>${escapeHtml(options.valueLabel(item))}</span>
          </div>
          <div class="stat-bar" aria-hidden="true"><i style="width: ${width}%"></i></div>
        </article>
      `;
    }).join(""));
  }

  function renderStatusButton(order, status) {
    const active = normalizeOrderStatus(order.status) === status ? " is-active" : "";
    return `<button class="status-pill daily-status-button${active}" type="button" data-order-id="${escapeHtml(order.id)}" data-status="${escapeHtml(status)}">${escapeHtml(statusLabel(status))}</button>`;
  }

  function renderSyncBadge(status) {
    return UI.syncBadge ? UI.syncBadge(status || "synced") : "";
  }

  function updateOrderStatus(orderId, status) {
    const index = orders.findIndex((order) => order.id === orderId);
    if (index < 0) return;

    const nextOrder = {
      ...orders[index],
      status: normalizeOrderStatus(status),
      updatedAt: new Date().toISOString()
    };

    showStatus("正在同步訂單狀態到 Google Sheets。", "is-ok");
    TFoodDataStore.updateOrder(orderId, nextOrder)
      .done((result) => {
        if (result?.pending || result?.queued || result?.skipped) {
          showStatus("狀態同步仍在等待中，畫面未套用這次變更。", "is-error");
          return;
        }
        orders[index] = nextOrder;
        TFoodDataStore.saveOrders(orders);
        loadOrders();
      })
      .fail(() => {
        showStatus("狀態沒有同步到 Google Sheets，畫面未套用這次變更。", "is-error");
      });
  }

  function deleteOrder(orderId) {
    const order = orders.find((item) => item.id === orderId);
    if (!order) return;
    const label = getSeatLabel(order);
    if (!confirmAction(`確定要移除 ${label} 的訂單嗎？此動作會同步刪除 Google Sheets 資料。`)) return;

    showStatus("正在從 Google Sheets 移除訂單。", "is-ok");
    TFoodDataStore.deleteOrder(orderId)
      .done((result) => {
        if (result?.pending || result?.queued || result?.skipped) {
          showStatus("刪除同步仍在等待中，畫面未移除這筆訂單。", "is-error");
          return;
        }
        orders = orders.filter((item) => item.id !== orderId);
        TFoodDataStore.saveOrders(orders);
        loadOrders();
      })
      .fail(() => {
        showStatus("刪除沒有同步到 Google Sheets，畫面未移除這筆訂單。", "is-error");
      });
  }

  function renderEmptyOrders(title, message) {
    $("#dailyOrderList").html(`<article class="daily-order-card empty-state"><strong>${escapeHtml(title)}</strong><p class="meta">${escapeHtml(message)}</p></article>`);
    $("#dailyItemBreakdown").html(`<article class="daily-breakdown-row empty-state"><strong>沒有餐點統計</strong><p class="meta">下單後會在這裡彙整餐點數量。</p></article>`);
  }

  function renderDailySkeleton() {
    $("#dailyOrderList").html(Array.from({ length: 4 }, () => `
      <article class="daily-order-card skeleton-card" aria-hidden="true">
        <div class="daily-order-main">
          <div>
            <span class="skeleton-line short"></span>
            <span class="skeleton-line title"></span>
            <span class="skeleton-line medium"></span>
          </div>
          <span class="skeleton-line short"></span>
        </div>
        <div class="daily-order-items">
          <span class="skeleton-pill"></span>
          <span class="skeleton-pill"></span>
          <span class="skeleton-pill"></span>
        </div>
      </article>
    `).join(""));
    $("#dailyItemBreakdown").html(Array.from({ length: 4 }, () => `
      <article class="daily-breakdown-row skeleton-card" aria-hidden="true">
        <div>
          <span class="skeleton-line title"></span>
          <span class="skeleton-line short"></span>
        </div>
        <span class="skeleton-line short"></span>
      </article>
    `).join(""));
  }

  function orderMatches(order, keyword) {
    const itemText = (Array.isArray(order.items) ? order.items : [])
      .map((item) => `${item.name || ""} ${item.note || ""}`)
      .join(" ");
    return normalizeText(`${getSeatLabel(order)} ${order.customerName || ""} ${order.note || ""} ${itemText}`).includes(keyword);
  }

  function getOrderQuantity(order) {
    return (Array.isArray(order.items) ? order.items : [])
      .reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  }

  function getItemCategory(item) {
    const menuItem = menus.find((menu) => menu.id === item.menuItemId);
    return item.category || menuItem?.category || "未分類";
  }

  function getSeatLabel(order) {
    if (order?.seatNumber) return `${order.seatNumber} 號`;
    return order?.customerName || "未命名訂單";
  }

  function statusLabel(status) {
    const labels = {
      ordered: "已訂餐",
      paid: "已付款",
      cancelled: "取消"
    };
    return labels[normalizeOrderStatus(status)] || "已訂餐";
  }

  function normalizeOrder(order) {
    const nextOrder = { ...(order || {}) };
    nextOrder.date = normalizeDateValue(nextOrder.date);
    nextOrder.status = normalizeOrderStatus(nextOrder.status);
    if (!Array.isArray(nextOrder.items) && nextOrder.itemsJson) {
      nextOrder.items = safeJson(nextOrder.itemsJson, []);
    }
    if (!Array.isArray(nextOrder.items) && typeof nextOrder.items === "string") {
      nextOrder.items = safeJson(nextOrder.items, []);
    }
    if (!Array.isArray(nextOrder.items)) nextOrder.items = [];
    nextOrder.totalAmount = Number(nextOrder.totalAmount || 0);
    return nextOrder;
  }

  function normalizeOrderStatus(status) {
    const value = String(status || "ordered").trim().toLowerCase();
    const labels = {
      ordered: "ordered",
      "已訂餐": "ordered",
      "下單": "ordered",
      paid: "paid",
      "已付款": "paid",
      "付款": "paid",
      cancelled: "cancelled",
      canceled: "cancelled",
      "取消": "cancelled"
    };
    return labels[value] || "ordered";
  }

  function normalizeDateValue(value) {
    if (!value) return "";
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return text.slice(0, 10);
    return date.toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
  }

  function safeJson(raw, fallback) {
    try {
      return typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (error) {
      return fallback;
    }
  }

  function formatDateTime(value) {
    if (!value) return "時間未記錄";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleTimeString("zh-TW", {
      timeZone: "Asia/Taipei",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });
  }

  function initHistoryRange() {
    $("#dailyHistoryRange").val("7");
    updateHistoryRangeDates();
  }

  function updateHistoryRangeDates() {
    const range = $("#dailyHistoryRange").val() || "7";
    if (range === "custom") return;

    $("#dailyHistoryEnd").val(today);
    if (range === "all") {
      $("#dailyHistoryStart").val("");
      return;
    }

    $("#dailyHistoryStart").val(addDays(today, -Number(range) + 1));
  }

  function isInHistoryRange(dateValue) {
    const range = $("#dailyHistoryRange").val() || "7";
    if (range === "all") return true;
    const date = parseLocalDate(dateValue);
    if (!date) return false;
    const start = parseLocalDate($("#dailyHistoryStart").val());
    const end = parseLocalDate($("#dailyHistoryEnd").val());
    if (start && date < start) return false;
    if (end && date > end) return false;
    return true;
  }

  function addDays(dateValue, days) {
    const date = parseLocalDate(dateValue) || new Date();
    date.setDate(date.getDate() + days);
    return formatLocalDate(date);
  }

  function parseLocalDate(value) {
    if (!value) return null;
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  function formatLocalDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function showStatus(message, className = "") {
    if (UI.setStatus) {
      UI.setStatus("#dailyOrderStatusText", message, className);
      return;
    }
    $("#dailyOrderStatusText").removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function confirmAction(message) {
    return UI.confirmAction ? UI.confirmAction(message) : window.confirm(message);
  }

  function getLocalDateString() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function normalizeText(value) {
    return String(value || "").trim().toLowerCase();
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function escapeHtml(value) {
    if (UI.escapeHtml) return UI.escapeHtml(value);
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
});
