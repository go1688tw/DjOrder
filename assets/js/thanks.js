$(function () {
  const today = getLocalDateString();
  $("#thanksDateLabel").text(today);

  const sessionOrder = readSessionOrder();
  if (sessionOrder) {
    renderOrder(sessionOrder);
    flushPendingSync(sessionOrder.id);
    return;
  }

  TFoodDataStore.getOrders()
    .done((orderData) => {
      const orders = normalizeResponse(orderData);
      const latestOrder = orders
        .slice()
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0];

      if (latestOrder) {
        renderOrder(latestOrder);
        flushPendingSync(latestOrder.id);
        return;
      }

      renderEmptyState();
    })
    .fail(renderEmptyState);

  function renderOrder(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const totalAmount = Number(order.totalAmount || items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0));
    const totalQuantity = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

    $("#thanksTitle").text(`${getSeatLabel(order)}，訂單已送出`);
    $("#thanksMeta").text(`${formatDate(order.date)}｜狀態：${statusLabel(order.status)}｜訂單編號 ${order.id || "暫無"}`);
    renderSyncStatus(order);
    $("#thanksTotalAmount").text(`$${totalAmount}`);
    $("#thanksTotalQuantity").text(totalQuantity);
    $("#thanksItemCount").text(items.length);

    $("#thanksOrderInfo").html(`
      <div>
        <span>座號</span>
        <strong>${escapeHtml(getSeatLabel(order))}</strong>
      </div>
      <div>
        <span>送出時間</span>
        <strong>${escapeHtml(formatDateTime(order.createdAt))}</strong>
      </div>
      <div>
        <span>備註</span>
        <strong>${escapeHtml(order.note || "無")}</strong>
      </div>
      <div>
        <span>同步</span>
        <strong>${escapeHtml(syncLabel(order.syncStatus))}</strong>
      </div>
    `);

    if (!items.length) {
      $("#thanksItemList").html(`<article class="thanks-item empty-state"><strong>沒有餐點明細</strong><p class="meta">可返回今日訂餐重新確認。</p></article>`);
      return;
    }

    $("#thanksItemList").html(items.map((item) => {
      const quantity = Number(item.quantity || 0);
      const price = Number(item.price || 0);
      return `
        <article class="thanks-item">
          <div>
            <strong>${escapeHtml(item.name || "未命名餐點")}</strong>
            <p class="meta">${escapeHtml(item.note || "無單品備註")}</p>
          </div>
          <span>${quantity} 份</span>
          <b>$${price * quantity}</b>
        </article>
      `;
    }).join(""));
  }

  function renderEmptyState() {
    $("#thanksTitle").text("目前沒有訂單摘要");
    $("#thanksMeta").text("可返回今日訂餐頁重新送出訂單。");
    $("#thanksSyncStatus").removeClass("is-ok is-error").text("尚無同步資料。");
    $("#thanksTotalAmount").text("$0");
    $("#thanksTotalQuantity").text("0");
    $("#thanksItemCount").text("0");
    $("#thanksOrderInfo").html(`
      <div>
        <span>狀態</span>
        <strong>尚無資料</strong>
      </div>
    `);
    $("#thanksItemList").html(`<article class="thanks-item empty-state"><strong>沒有可顯示的訂單</strong><p class="meta">送出訂單後會在這裡看到摘要。</p></article>`);
  }

  function renderSyncStatus(order) {
    const status = String(order?.syncStatus || "").toLowerCase();
    $("#thanksSyncStatus").removeClass("is-ok is-error");
    if (status === "synced") {
      $("#thanksSyncStatus").addClass("is-ok").text("已同步到 Google Sheets。");
      return;
    }
    $("#thanksSyncStatus").addClass("is-ok").text("已收到訂單，正在背景同步。若遠端較慢，會保留待同步。");
  }

  function flushPendingSync(orderId) {
    if (!TFoodDataStore.flushPendingQueue) return;
    const slowTimer = window.setTimeout(() => {
      $("#thanksSyncStatus").removeClass("is-error").addClass("is-ok").text("遠端同步較慢，訂單已保留待同步。");
    }, 4000);

    TFoodDataStore.flushPendingQueue()
      .done((result) => {
        window.clearTimeout(slowTimer);
        if (Number(result?.failed || 0) > 0) {
          $("#thanksSyncStatus").removeClass("is-ok").addClass("is-error").text("遠端同步較慢，訂單已保留待同步。");
          return;
        }
        markSessionOrderSynced(orderId);
        $("#thanksSyncStatus").removeClass("is-error").addClass("is-ok").text("已同步到 Google Sheets。");
      })
      .fail(() => {
        window.clearTimeout(slowTimer);
        $("#thanksSyncStatus").removeClass("is-ok").addClass("is-error").text("遠端同步較慢，訂單已保留待同步。");
      });
  }

  function markSessionOrderSynced(orderId) {
    const order = readSessionOrder();
    if (!order || String(order.id || "") !== String(orderId || "")) return;
    sessionStorage.setItem("TFoodOrder:lastOrder", JSON.stringify({
      ...order,
      syncStatus: "synced",
      syncedAt: new Date().toISOString()
    }));
  }

  function syncLabel(status) {
    return String(status || "").toLowerCase() === "synced" ? "已同步" : "背景同步中";
  }

  function readSessionOrder() {
    try {
      const raw = sessionStorage.getItem("TFoodOrder:lastOrder");
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function statusLabel(status) {
    const labels = {
      ordered: "已訂餐",
      paid: "已付款",
      cancelled: "取消"
    };
    return labels[status] || "已送出";
  }

  function formatDate(dateValue) {
    return dateValue || today;
  }

  function formatDateTime(value) {
    if (!value) return "剛剛";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function getSeatLabel(order) {
    if (order?.seatNumber) return `${order.seatNumber} 號`;
    return order?.customerName || "未填寫";
  }

  function getLocalDateString() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
});
