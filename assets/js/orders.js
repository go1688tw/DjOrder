$(function () {
  const today = getLocalDateString();
  const DAILY_SELECTION_REFRESH_MS = 3 * 60 * 1000;
  let restaurants = [];
  let menus = [];
  let orders = [];
  let dailySelections = [];
  let currentDecision = null;
  let currentRestaurant = null;
  let currentMenus = [];
  let dailySelectionRefreshTimer = null;
  let dailySelectionRefreshInFlight = false;

  $("#orderDateLabel").text(today);
  renderSeatOptions();
  updateOrderSummary();
  renderOrderSkeleton("正在載入今日菜單...");

  hydrateFromClientCache();
  refreshRestaurantsFromRemote();
  refreshDailySelectionsFromRemote();
  startDailySelectionPolling();

  function hydrateFromClientCache() {
    $.when(
      loadClientTable("dailySelections"),
      loadClientTable("restaurants"),
      loadClientTable("menus")
    )
      .done((dailyData, restaurantData, menuData) => {
        dailySelections = mergeById(dailySelections, normalizeResponse(dailyData));
        restaurants = mergeById(restaurants, normalizeResponse(restaurantData));
        menus = mergeById(menus, normalizeResponse(menuData));
        renderTodayOrder();
      })
      .fail(() => {
        if (!currentDecision) {
          disableOrderForm(true);
          renderEmptyState("資料載入失敗", "請確認 data/*.json 是否存在。");
        }
      });
  }

  function refreshRestaurantsFromRemote() {
    getFreshOrDefault("getRestaurantsFresh", "getRestaurants", { limit: 80, offset: 0 })
      .done((restaurantData) => {
        restaurants = mergeById(restaurants, normalizeResponse(restaurantData));
        if (currentDecision) renderTodayOrder();
      })
      .fail(() => {
        if (!restaurants.length && !currentDecision) {
          disableOrderForm(true);
          renderEmptyState("店家資料載入失敗", "請確認 Google Sheets 或本地店家資料。");
        }
      });
  }

  function refreshDailySelectionsFromRemote() {
    if (dailySelectionRefreshInFlight) return $.Deferred().resolve().promise();
    dailySelectionRefreshInFlight = true;
    return getFreshOrDefault("getDailySelectionsFresh", "getDailySelections", { date: today, limit: 5, offset: 0 })
      .done((dailyData) => {
        const incomingRows = normalizeResponse(dailyData);
        if (incomingRows.length) {
          dailySelections = mergeById(dailySelections, incomingRows);
        }
        renderTodayOrder();
      })
      .fail(() => {
        if (!currentDecision) {
          disableOrderForm(true);
          renderEmptyState("今日店家同步失敗", "已保留用戶端暫存；請稍後再試。");
        }
      })
      .always(() => {
        dailySelectionRefreshInFlight = false;
      });
  }

  function startDailySelectionPolling() {
    if (dailySelectionRefreshTimer) window.clearInterval(dailySelectionRefreshTimer);
    dailySelectionRefreshTimer = window.setInterval(refreshDailySelectionsFromRemote, DAILY_SELECTION_REFRESH_MS);
  }

  function loadClientTable(tableName) {
    if (tableName === "dailySelections" && TFoodDataStore.loadJson) {
      const localRows = TFoodDataStore.loadLocal ? TFoodDataStore.loadLocal(tableName) : [];
      return TFoodDataStore.loadJson(tableName)
        .then((jsonRows) => {
          const mergedRows = mergeById(Array.isArray(localRows) ? localRows : [], Array.isArray(jsonRows) ? jsonRows : []);
          if (mergedRows.length && TFoodDataStore.saveDailySelections) TFoodDataStore.saveDailySelections(mergedRows);
          return mergedRows;
        }, () => {
          if (TFoodDataStore.loadClientCache) return TFoodDataStore.loadClientCache(tableName);
          return $.Deferred().resolve(Array.isArray(localRows) ? localRows : []).promise();
        });
    }
    if (TFoodDataStore.loadClientCache) return TFoodDataStore.loadClientCache(tableName);
    const localData = TFoodDataStore.loadLocal ? TFoodDataStore.loadLocal(tableName) : null;
    if (localData) return $.Deferred().resolve(localData).promise();
    return getFreshOrDefault(`get${capitalizeTable(tableName)}`, `get${capitalizeTable(tableName)}`);
  }

  function mergeById(existing, incoming) {
    const incomingRows = Array.isArray(incoming) ? incoming : [];
    if (!incomingRows.length) return Array.isArray(existing) ? existing : [];
    const map = new Map();
    (Array.isArray(existing) ? existing : []).forEach((row) => {
      if (row && row.id) map.set(row.id, row);
    });
    incomingRows.forEach((row) => {
      if (row && row.id) map.set(row.id, row);
    });
    return Array.from(map.values());
  }

  $("#todayMenuList").on("input", ".order-qty-input, .order-item-note", updateOrderSummary);

  $("#openCheckout").on("click", openCheckout);
  $("#closeCheckout, [data-checkout-close]").on("click", closeCheckout);
  $(document).on("keydown", function (event) {
    if (event.key === "Escape") closeCheckout();
  });

  $("#clearOrder").on("click", function () {
    $(".order-qty-input").val(0);
    $(".order-item-note").val("");
    updateOrderSummary();
  });

  $("#orderForm").on("submit", function (event) {
    event.preventDefault();

    if (!currentDecision || !currentRestaurant) {
      openCheckout();
      showStatus("尚未確認今日餐飲店，不能送出訂單。", "is-error");
      return;
    }

    const seatNumber = String($("#seatNumber").val() || "").trim();
    const items = getSelectedItems();

    if (!seatNumber) {
      openCheckout();
      showStatus("請選擇座號。", "is-error");
      $("#seatNumber").trigger("focus");
      return;
    }

    if (!items.length) {
      openCheckout();
      showStatus("至少選擇一份餐點。", "is-error");
      return;
    }

    const now = new Date().toISOString();
    const order = {
      id: `order_${Date.now()}`,
      date: today,
      dailySelectionId: currentDecision.id,
      restaurantId: currentRestaurant.id,
      customerName: `座號 ${seatNumber}`,
      seatNumber,
      items,
      totalAmount: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
      status: "ordered",
      note: String($("#orderNote").val() || "").trim(),
      createdAt: now,
      updatedAt: now
    };

    $("#submitOrder").prop("disabled", true);
    showStatus("已收到訂單，正在背景同步。", "is-ok");
    TFoodDataStore.appendOrder(order)
      .done((result) => {
        const savedOrder = result?.row || { ...order, syncStatus: "pending" };
        const existingOrders = normalizeResponse(TFoodDataStore.loadLocal("orders") || orders);
        orders = [savedOrder, ...existingOrders.filter((item) => item.id !== savedOrder.id)];
        TFoodDataStore.saveOrders(orders);
        sessionStorage.setItem("TFoodOrder:lastOrder", JSON.stringify(savedOrder));
        window.location.href = "thanks.html";
      })
      .fail((error) => {
        $("#submitOrder").prop("disabled", false);
        showStatus(`訂單已保留在本機待同步。${error?.message ? ` ${error.message}` : ""}`, "is-error");
      });
  });

  function renderTodayOrder() {
    currentDecision = dailySelections.find((item) => item.date === today && item.isConfirmed);
    if (!currentDecision) {
      currentRestaurant = null;
      currentMenus = [];
      disableOrderForm(true);
      $("#orderRestaurantName").text("尚未決定今日店家");
      $("#orderRestaurantMeta").text("請先到本日餐飲頁確認今天吃哪間。");
      $("#orderMapLink").attr("href", "today-restaurant.html").text("前往決定");
      renderEmptyState("尚無今日菜單", "本日餐飲確認後，這裡會自動顯示該店 MENU。");
      return;
    }

    currentRestaurant = restaurants.find((item) => item.id === currentDecision.restaurantId);
    if (!currentRestaurant) {
      currentMenus = [];
      disableOrderForm(true);
      renderEmptyState("找不到今日店家", `dailySelections 指向 ${currentDecision.restaurantId}，但店家資料不存在。`);
      return;
    }

    $("#orderRestaurantName").text(currentRestaurant.name);
    $("#orderRestaurantMeta").text(`${currentRestaurant.category || "餐飲"}｜${currentRestaurant.address || "地址待補"}｜${currentRestaurant.priceRange || "價格待補"}`);
    $("#orderMapLink").attr("href", getMapsUrl(currentRestaurant)).text("查看地圖");
    loadMenusForRestaurant(currentRestaurant.id);
  }

  function loadMenusForRestaurant(restaurantId) {
    const hasLocalMenus = Array.isArray(menus) && menus.some((item) => item.restaurantId === restaurantId);
    if (hasLocalMenus) {
      renderMenu(restaurantId);
    } else {
      renderOrderSkeleton("正在載入餐廳菜單...");
    }
    getFreshOrDefault("getMenusFresh", "getMenus", { restaurantId, limit: 120, offset: 0 })
      .done((menuData) => {
        menus = mergeById(menus, normalizeResponse(menuData));
        renderMenu(restaurantId);
        const sourceText = TFoodDataStore.describeCache ? TFoodDataStore.describeCache(["dailySelections", "restaurants", "menus"]) : "";
        if (sourceText) showStatus(sourceText, "is-ok");
      })
      .fail(() => {
        if (!hasLocalMenus) {
          disableOrderForm(true);
          renderEmptyState("菜單載入失敗", "請確認 Google Sheets 或本地菜單資料。");
        }
      });
  }

  function renderMenu(restaurantId) {
    currentMenus = menus
      .filter((item) => item.restaurantId === restaurantId && item.isAvailable !== false)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.name).localeCompare(String(b.name), "zh-Hant"));

    if (!currentMenus.length) {
      disableOrderForm(true);
      renderEmptyState("此店尚無菜單", "請到店家菜單頁新增餐點。");
      return;
    }

    disableOrderForm(false);
    $("#todayMenuList").html(currentMenus.map((item) => `
      <article class="order-menu-card order-menu-card-selectable" data-menu-id="${escapeHtml(item.id)}">
        <div class="order-menu-copy">
          <strong>${escapeHtml(item.name)}</strong>
          <p class="meta">${escapeHtml(item.size || "正常")}｜${escapeHtml(item.category || "未分類")}${item.description ? `｜${escapeHtml(item.description)}` : ""}</p>
          <label class="order-note-label">
            <span>餐點備註</span>
            <input class="form-input order-item-note" type="text" data-menu-id="${escapeHtml(item.id)}" placeholder="例如：飯少、不要辣">
          </label>
        </div>
        <div class="order-menu-control">
          <span class="order-price">$${Number(item.price || 0)}</span>
          <label>
            <span>數量</span>
            <input class="form-input order-qty-input" type="number" min="0" max="99" step="1" value="0" data-menu-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)} 數量">
          </label>
        </div>
      </article>
    `).join(""));
    updateOrderSummary();
  }

  function renderEmptyState(title, message) {
    $("#todayMenuList").html(`<article class="order-menu-card empty-state"><strong>${escapeHtml(title)}</strong><p class="meta">${escapeHtml(message)}</p></article>`);
    updateOrderSummary();
  }

  function renderOrderSkeleton(message) {
    disableOrderForm(true);
    $("#todayMenuList").html(Array.from({ length: 4 }, () => `
      <article class="order-menu-card skeleton-card" aria-hidden="true">
        <div class="order-menu-copy">
          <span class="skeleton-line title"></span>
          <span class="skeleton-line"></span>
          <span class="skeleton-line medium"></span>
        </div>
        <div class="order-menu-control">
          <span class="skeleton-line short"></span>
          <span class="skeleton-line short"></span>
        </div>
      </article>
    `).join(""));
    showStatus(message || "載入中...");
  }

  function getSelectedItems() {
    return $(".order-qty-input").toArray().map((input) => {
      const $input = $(input);
      const menuId = String($input.data("menu-id") || "");
      const menuItem = currentMenus.find((item) => item.id === menuId);
      const quantity = Math.max(0, Math.floor(Number($input.val() || 0)));
      if (!menuItem || quantity < 1) return null;

      return {
        menuItemId: menuItem.id,
        name: menuItem.name,
        price: Number(menuItem.price || 0),
        quantity,
        note: String($(`.order-item-note[data-menu-id="${escapeSelector(menuId)}"]`).val() || "").trim()
      };
    }).filter(Boolean);
  }

  function updateOrderSummary() {
    const items = getSelectedItems();
    const totalAmount = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);

    $("#orderTotalAmount").text(`$${totalAmount}`);
    $("#orderTotalQuantity").text(totalQuantity);
    $("#orderItemCount").text(items.length);
    $("#floatingCartAmount").text(`$${totalAmount}`);
    $("#floatingCartQuantity").text(totalQuantity);
    $("#openCheckout").toggleClass("has-items", !!items.length);
    $("#submitOrder").prop("disabled", !items.length || !currentRestaurant);

    if (!items.length) {
      showStatus("選擇餐點數量後，這裡會即時計算金額。");
      return;
    }

    const summary = items.map((item) => `${item.name} x${item.quantity}`).join("、");
    showStatus(`已選：${summary}。總金額 $${totalAmount}。`, "is-ok");
  }

  function disableOrderForm(disabled) {
    $("#seatNumber, #orderNote, #submitOrder, #clearOrder, #openCheckout").prop("disabled", disabled);
    $("#orderFormPanel").toggleClass("is-disabled", disabled);
  }

  function openCheckout() {
    if ($("#openCheckout").prop("disabled")) return;
    $("#checkoutOverlay").addClass("is-open").attr("aria-hidden", "false");
    $("body").addClass("checkout-open");
    window.setTimeout(() => $("#seatNumber").trigger("focus"), 80);
  }

  function closeCheckout() {
    $("#checkoutOverlay").removeClass("is-open").attr("aria-hidden", "true");
    $("body").removeClass("checkout-open");
  }

  function renderSeatOptions() {
    const options = Array.from({ length: 30 }, (_, index) => {
      const seat = String(index + 1);
      return `<option value="${seat}">${seat} 號</option>`;
    });
    $("#seatNumber").append(options.join(""));
  }

  function showStatus(message, className = "") {
    $("#orderSelectionSummary").removeClass("is-ok is-error");
    if (className) $("#orderSelectionSummary").addClass(className);
    $("#orderSelectionSummary").text(message);
  }

  function getMapsUrl(item) {
    if (item.mapUrl) return item.mapUrl;
    const query = encodeURIComponent(item.address || item.name || "台南市中西區西門路二段40號");
    return `https://www.google.com/maps/search/?api=1&query=${query}`;
  }

  function getLocalDateString() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function getFreshOrDefault(freshMethod, fallbackMethod, filters = {}) {
    const method = TFoodDataStore[freshMethod] || TFoodDataStore[fallbackMethod];
    return method(filters);
  }

  function capitalizeTable(tableName) {
    return String(tableName || "").charAt(0).toUpperCase() + String(tableName || "").slice(1);
  }

  function escapeSelector(value) {
    if ($.escapeSelector) return $.escapeSelector(value);
    return String(value).replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, "\\$1");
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
