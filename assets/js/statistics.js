$(function () {
  let restaurants = [];
  let menus = [];
  let orders = [];
  let reviews = [];
  let dailySelections = [];
  let restaurantLookup = new Map();

  $.when(
    TFoodDataStore.getRestaurants(),
    TFoodDataStore.getMenus(),
    TFoodDataStore.getOrders(),
    TFoodDataStore.getReviews(),
    TFoodDataStore.getDailySelections(),
    TFoodDataStore.loadJson("restaurants").catch(() => [])
  )
    .done((restaurantData, menuData, orderData, reviewData, dailyData, localRestaurantData) => {
      restaurants = normalizeResponse(restaurantData);
      menus = normalizeResponse(menuData);
      orders = normalizeResponse(orderData);
      reviews = normalizeResponse(reviewData);
      dailySelections = normalizeResponse(dailyData);
      restaurantLookup = buildRestaurantLookup(normalizeResponse(localRestaurantData), restaurants);
      renderStatistics();
    })
    .fail(() => {
      showStatus("統計資料讀取失敗，請重新整理或改用 Live Server 開啟。", "is-error");
      renderEmptyAll();
    });

  $("#statisticsRange, #statisticsSort").on("change", renderStatistics);

  function renderStatistics() {
    const filteredOrders = filterByRange(orders);
    const filteredReviews = filterByRange(reviews);
    const filteredDailySelections = filterByRange(dailySelections);
    const activeOrders = filteredOrders.filter((order) => order.status !== "cancelled");
    const totalAmount = activeOrders.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    const visibleReviews = filteredReviews.filter((review) => !review.isHidden);
    const ratedReviews = visibleReviews.filter((review) => Number(review.rating));
    const averageRating = ratedReviews.length
      ? ratedReviews.reduce((sum, review) => sum + Number(review.rating), 0) / ratedReviews.length
      : 0;

    $("#statOrderCount").text(filteredOrders.length);
    $("#statTotalAmount").text(`$${totalAmount}`);
    $("#statReviewCount").text(visibleReviews.length);
    $("#statAverageRating").text(averageRating ? averageRating.toFixed(1) : "0.0");

    const restaurantStats = buildRestaurantStats(activeOrders, visibleReviews, filteredDailySelections);
    const menuStats = buildMenuStats(activeOrders);
    const categoryStats = buildCategoryStats(activeOrders);
    const reviewStats = buildReviewStats(visibleReviews);

    renderChart("#restaurantStats", restaurantStats, {
      emptyTitle: "尚無餐飲店統計",
      emptyText: "訂餐、今日餐飲確認或評論新增後會出現在這裡。",
      valueLabel: (item) => `${item.count} 次｜$${item.amount || 0}`
    });
    renderChart("#menuStats", menuStats, {
      emptyTitle: "尚無餐點統計",
      emptyText: "送出訂單後會依餐點彙總數量。",
      valueLabel: (item) => `${item.count} 份｜$${item.amount || 0}`
    });
    renderChart("#categoryStats", categoryStats, {
      emptyTitle: "尚無類型統計",
      emptyText: "送出訂單後會依餐點類型彙總。",
      valueLabel: (item) => `${item.count} 份｜$${item.amount || 0}`
    });
    renderChart("#reviewStats", reviewStats, {
      emptyTitle: "尚無評論統計",
      emptyText: "首頁送出評論後會依店家彙總平均星數。",
      valueLabel: (item) => `${item.count} 評｜${item.rating ? item.rating.toFixed(1) : "0.0"} ★`
    });

    const dataCount = filteredOrders.length + visibleReviews.length + filteredDailySelections.length;
    const sourceText = TFoodDataStore.describeCache
      ? ` ${TFoodDataStore.describeCache(["restaurants", "menus", "orders", "reviews", "dailySelections"])}`
      : "";
    showStatus(dataCount ? `已彙總 ${dataCount} 筆互動資料。${sourceText}` : `目前尚無訂單、評論或本日餐飲資料；已顯示空狀態。${sourceText}`, dataCount ? "is-ok" : "");
  }

  function buildRestaurantStats(orderList, reviewList, dailyList) {
    const map = new Map();
    restaurants.forEach((restaurant) => {
      map.set(restaurant.id, {
        id: restaurant.id,
        label: getRestaurantName(restaurant.id),
        count: 0,
        amount: 0,
        rating: 0,
        ratingCount: 0
      });
    });

    orderList.forEach((order) => {
      const row = ensureRestaurantStat(map, order.restaurantId);
      row.count += 1;
      row.amount += Number(order.totalAmount || 0);
    });

    dailyList
      .filter((item) => item.isConfirmed && item.restaurantId)
      .forEach((item) => {
        ensureRestaurantStat(map, item.restaurantId).count += 1;
      });

    reviewList.forEach((review) => {
      const row = ensureRestaurantStat(map, review.restaurantId);
      row.count += 1;
      if (Number(review.rating)) {
        row.rating += Number(review.rating);
        row.ratingCount += 1;
      }
    });

    return sortRows(Array.from(map.values())
      .filter((item) => item.count || item.amount || item.ratingCount)
      .map((item) => ({
        ...item,
        rating: item.ratingCount ? item.rating / item.ratingCount : 0
      })));
  }

  function buildMenuStats(orderList) {
    const map = new Map();
    orderList.forEach((order) => {
      (Array.isArray(order.items) ? order.items : []).forEach((item) => {
        const menuItem = menus.find((menu) => menu.id === item.menuItemId);
        const key = item.menuItemId || item.name || "unknown";
        const row = map.get(key) || {
          id: key,
          label: item.name || menuItem?.name || "未命名餐點",
          count: 0,
          amount: 0,
          rating: 0
        };
        row.count += Number(item.quantity || 0);
        row.amount += Number(item.price || 0) * Number(item.quantity || 0);
        map.set(key, row);
      });
    });
    return sortRows(Array.from(map.values()));
  }

  function buildCategoryStats(orderList) {
    const map = new Map();
    orderList.forEach((order) => {
      (Array.isArray(order.items) ? order.items : []).forEach((item) => {
        const menuItem = menus.find((menu) => menu.id === item.menuItemId);
        const category = menuItem?.category || "未分類";
        const row = map.get(category) || { id: category, label: category, count: 0, amount: 0, rating: 0 };
        row.count += Number(item.quantity || 0);
        row.amount += Number(item.price || 0) * Number(item.quantity || 0);
        map.set(category, row);
      });
    });
    return sortRows(Array.from(map.values()));
  }

  function buildReviewStats(reviewList) {
    const map = new Map();
    reviewList.forEach((review) => {
      const key = review.restaurantId || "unknown";
      const row = map.get(key) || {
        id: key,
        label: getRestaurantName(review.restaurantId),
        count: 0,
        amount: 0,
        rating: 0
      };
      row.count += 1;
      row.rating += Number(review.rating || 0);
      map.set(key, row);
    });

    return sortRows(Array.from(map.values()).map((row) => ({
      ...row,
      rating: row.count ? row.rating / row.count : 0
    })));
  }

  function ensureRestaurantStat(map, restaurantId) {
    if (!map.has(restaurantId)) {
      map.set(restaurantId, {
        id: restaurantId,
        label: getRestaurantName(restaurantId),
        count: 0,
        amount: 0,
        rating: 0,
        ratingCount: 0
      });
    }
    return map.get(restaurantId);
  }

  function buildRestaurantLookup(localRows, remoteRows) {
    const map = new Map();
    [...localRows, ...getSeedRows("restaurants"), ...remoteRows].forEach((restaurant) => {
      if (!restaurant?.id) return;
      const existing = map.get(restaurant.id) || {};
      map.set(restaurant.id, {
        ...existing,
        ...restaurant,
        name: restaurant.name || existing.name || restaurant.id
      });
    });
    return map;
  }

  function getRestaurantName(restaurantId) {
    if (!restaurantId) return "未指定店家";
    const restaurant = restaurantLookup.get(restaurantId) || restaurants.find((item) => item.id === restaurantId);
    return restaurant?.name || restaurantId;
  }

  function getSeedRows(tableName) {
    const rows = window.TFoodSeedData?.[tableName];
    return Array.isArray(rows) ? rows : [];
  }

  function renderChart(selector, rows, options) {
    const $target = $(selector);
    if (!rows.length) {
      $target.html(`<article class="stat-row empty-state"><strong>${escapeHtml(options.emptyTitle)}</strong><p class="meta">${escapeHtml(options.emptyText)}</p></article>`);
      return;
    }

    const max = Math.max(...rows.map((item) => Number(item.count || item.amount || item.rating || 0)), 1);
    $target.html(rows.slice(0, 8).map((item) => {
      const metric = Number(item.count || item.amount || item.rating || 0);
      const width = Math.max(8, Math.round(metric / max * 100));
      return `
        <article class="stat-row">
          <div class="stat-row-head">
            <strong>${escapeHtml(item.label)}</strong>
            <span>${escapeHtml(options.valueLabel(item))}</span>
          </div>
          <div class="stat-bar" aria-hidden="true"><i style="width: ${width}%"></i></div>
        </article>
      `;
    }).join(""));
  }

  function sortRows(rows) {
    const sortMode = $("#statisticsSort").val() || "count";
    return rows.sort((a, b) => {
      if (sortMode === "amount") return Number(b.amount || 0) - Number(a.amount || 0) || Number(b.count || 0) - Number(a.count || 0);
      if (sortMode === "rating") return Number(b.rating || 0) - Number(a.rating || 0) || Number(b.count || 0) - Number(a.count || 0);
      return Number(b.count || 0) - Number(a.count || 0) || Number(b.amount || 0) - Number(a.amount || 0);
    });
  }

  function filterByRange(list) {
    const range = $("#statisticsRange").val() || "all";
    if (range === "all") return list;
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (range !== "today") start.setDate(start.getDate() - Number(range) + 1);
    return list.filter((item) => {
      const rawDate = item.date || item.createdAt || item.confirmedAt;
      if (!rawDate) return false;
      const date = new Date(rawDate);
      if (Number.isNaN(date.getTime())) return String(rawDate).slice(0, 10) === getLocalDateString();
      return date >= start;
    });
  }

  function renderEmptyAll() {
    ["#restaurantStats", "#menuStats", "#categoryStats", "#reviewStats"].forEach((selector) => {
      $(selector).html(`<article class="stat-row empty-state"><strong>沒有資料</strong><p class="meta">資料載入後會顯示統計。</p></article>`);
    });
  }

  function showStatus(message, className = "") {
    $("#statisticsStatus").removeClass("is-ok is-error");
    if (className) $("#statisticsStatus").addClass(className);
    $("#statisticsStatus").text(message);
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
