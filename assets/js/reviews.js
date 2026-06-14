$(function () {
  const today = getLocalDateString();
  let restaurants = [];
  let menus = [];
  let reviews = [];
  let dailySelections = [];
  let currentDecision = null;

  $("#reviewDateLabel").text(today);
  $("#reviewMenuLabel").hide();

  $.when(
    TFoodDataStore.getRestaurants(),
    TFoodDataStore.getMenus(),
    getFreshOrDefault("getReviewsFresh", "getReviews"),
    TFoodDataStore.getDailySelections()
  )
    .done((restaurantData, menuData, reviewData, dailyData) => {
      restaurants = normalizeResponse(restaurantData).filter((item) => item.isActive !== false);
      menus = normalizeResponse(menuData);
      reviews = normalizeResponse(reviewData);
      dailySelections = normalizeResponse(dailyData);
      currentDecision = dailySelections.find((item) => item.date === today && item.isConfirmed);
      renderRestaurantOptions();
      renderTodayContext();
      syncMenuSelect();
      renderReviews();
    })
    .fail(() => {
      showStatus("評價資料讀取失敗，請重新整理或改用 Live Server 開啟。", "is-error");
      $("#reviewsList").html(`<article class="review-item"><strong>資料載入失敗</strong><p>請確認 JSON 資料或 seedData 是否可讀取。</p></article>`);
    });

  $("#reviewRestaurantSelect, #reviewTargetType").on("change", function () {
    syncMenuSelect();
    renderReviews();
  });

  $("#foodReviewForm").on("submit", function (event) {
    event.preventDefault();

    const restaurantId = String($("#reviewRestaurantSelect").val() || "").trim();
    const restaurant = restaurants.find((item) => item.id === restaurantId);
    const targetType = String($("#reviewTargetType").val() || "restaurant");
    const menuItemId = targetType === "menuItem" ? String($("#reviewMenuSelect").val() || "").trim() : "";
    const rating = Number($("#foodReviewRating").val());
    const content = String($("#foodReviewContent").val() || "").trim();
    const nickname = String($("#foodReviewNickname").val() || "").trim() || "匿名";

    if (!restaurant) {
      showStatus("請先選擇評價店家。", "is-error");
      $("#reviewRestaurantSelect").trigger("focus");
      return;
    }

    if (targetType === "menuItem" && !menuItemId) {
      showStatus("請選擇要評價的餐點。", "is-error");
      $("#reviewMenuSelect").trigger("focus");
      return;
    }

    if (!rating || rating < 1 || rating > 5) {
      showStatus("請選擇 1-5 星評分。", "is-error");
      $("#foodReviewRating").trigger("focus");
      return;
    }

    if (!content) {
      showStatus("請填寫評價內容。", "is-error");
      $("#foodReviewContent").trigger("focus");
      return;
    }

    const now = new Date().toISOString();
    const newReview = {
      id: `review_${Date.now()}`,
      date: today,
      restaurantId: restaurant.id,
      menuItemId,
      dailySelectionId: currentDecision?.id || "",
      targetType,
      rating,
      content,
      nickname,
      isHidden: false,
      syncStatus: "pending",
      createdAt: now
    };

    const $submitButton = $("#foodReviewForm").find('button[type="submit"]');
    $submitButton.prop("disabled", true);
    showStatus("已收到評價，正在背景同步。", "is-ok");
    TFoodDataStore.appendReview(newReview)
      .done((result) => {
        const savedReview = result?.row || newReview;
        reviews = [savedReview, ...reviews.filter((review) => review.id !== savedReview.id)];
        TFoodDataStore.saveReviews(reviews);
        $("#foodReviewContent").val("");
        $("#foodReviewNickname").val("");
        $("#foodReviewRating").val("");
        showStatus(`已收到「${restaurant.name}」評價，正在同步到 Google Sheets。`, "is-ok");
        renderReviews();
        watchBackgroundSync(result?.syncPromise, {
          success: `已同步到 Google Sheets：「${restaurant.name}」評價會同步到首頁評論與數據統計。`,
          slow: "遠端同步較慢，評價已保留待同步。"
        });
      })
      .fail((error) => {
        reviews = [newReview, ...reviews.filter((review) => review.id !== newReview.id)];
        TFoodDataStore.saveReviews(reviews);
        renderReviews();
        showStatus(`評價已保留在本機待同步。${error?.message ? ` ${error.message}` : ""}`, "is-error");
      })
      .always(() => {
        $submitButton.prop("disabled", false);
      });
  });

  function renderRestaurantOptions() {
    const todayRestaurantId = currentDecision?.restaurantId || "";
    const sorted = restaurants.slice().sort((a, b) => {
      if (a.id === todayRestaurantId) return -1;
      if (b.id === todayRestaurantId) return 1;
      return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
    });

    if (!sorted.length) {
      $("#reviewRestaurantSelect").html(`<option value="">尚無可評價店家</option>`);
      return;
    }

    $("#reviewRestaurantSelect").html(sorted.map((item) => `
      <option value="${escapeHtml(item.id)}">${escapeHtml(item.name || item.id)}${item.id === todayRestaurantId ? "（今日）" : ""}</option>
    `).join(""));
  }

  function renderTodayContext() {
    const todayRestaurant = restaurants.find((item) => item.id === currentDecision?.restaurantId);
    if (!todayRestaurant) {
      $("#reviewsTodayRestaurant").text("尚未確認今日店家");
      $("#reviewsTodayMeta").text("仍可選擇任一店家送出餐飲評價。");
      $("#reviewsMenuPreview").html(`<article class="order-menu-card empty-state"><strong>沒有今日菜單</strong><p class="meta">本日餐飲確認後會顯示該店餐點。</p></article>`);
      return;
    }

    $("#reviewsTodayRestaurant").text(todayRestaurant.name);
    $("#reviewsTodayMeta").text(`${todayRestaurant.category || "餐飲"}｜${todayRestaurant.address || "地址待補"}｜${todayRestaurant.priceRange || "價格待補"}`);
    renderMenuPreview(todayRestaurant.id);
  }

  function renderMenuPreview(restaurantId) {
    const list = getMenusForRestaurant(restaurantId).slice(0, 6);
    if (!list.length) {
      $("#reviewsMenuPreview").html(`<article class="order-menu-card empty-state"><strong>此店尚無菜單</strong><p class="meta">可先評價餐飲店整體。</p></article>`);
      return;
    }

    $("#reviewsMenuPreview").html(list.map((item) => `
      <article class="order-menu-card">
        <div>
          <strong>${escapeHtml(item.name || "未命名餐點")}</strong>
          <p class="meta">${escapeHtml(item.size || "正常")}｜${escapeHtml(item.category || "未分類")}</p>
        </div>
        <span>$${Number(item.price || 0)}</span>
      </article>
    `).join(""));
  }

  function syncMenuSelect() {
    const restaurantId = String($("#reviewRestaurantSelect").val() || "");
    const targetType = String($("#reviewTargetType").val() || "restaurant");
    const menuItems = getMenusForRestaurant(restaurantId);
    $("#reviewMenuLabel").toggle(targetType === "menuItem");

    if (targetType !== "menuItem") {
      $("#reviewMenuSelect").html("");
      return;
    }

    if (!menuItems.length) {
      $("#reviewMenuSelect").html(`<option value="">此店尚無餐點</option>`);
      return;
    }

    $("#reviewMenuSelect").html(menuItems.map((item) => `
      <option value="${escapeHtml(item.id)}">${escapeHtml(item.name || item.id)}｜${escapeHtml(item.size || "正常")}｜$${Number(item.price || 0)}</option>
    `).join(""));
  }

  function renderReviews() {
    const restaurantId = String($("#reviewRestaurantSelect").val() || "");
    const visibleReviews = reviews
      .filter((review) => !review.isHidden)
      .filter((review) => !restaurantId || review.restaurantId === restaurantId)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

    const rated = visibleReviews.filter((review) => Number(review.rating));
    const average = rated.length ? rated.reduce((sum, review) => sum + Number(review.rating), 0) / rated.length : 0;
    const sourceText = TFoodDataStore.describeCache
      ? `｜${TFoodDataStore.describeCache(["restaurants", "menus", "reviews", "dailySelections"])}`
      : "";
    $("#reviewsSummary").text(visibleReviews.length ? `目前顯示 ${visibleReviews.length} 則，平均 ${average.toFixed(1)} 星。${sourceText}` : `目前尚無評價。${sourceText}`);

    if (!visibleReviews.length) {
      $("#reviewsList").html(`<article class="review-item"><strong>尚無評價</strong><p>送出第一則評價後，這裡、首頁評論與數據統計會同步更新。</p></article>`);
      return;
    }

    $("#reviewsList").html(visibleReviews.slice(0, 12).map((review) => {
      const restaurant = restaurants.find((item) => item.id === review.restaurantId);
      const menuItem = menus.find((item) => item.id === review.menuItemId);
      return `
        <article class="review-item">
          <div class="review-score">${Number(review.rating || 0).toFixed(1)} ★</div>
          <strong>${escapeHtml(restaurant?.name || review.restaurantId || "未指定店家")}${menuItem ? `｜${escapeHtml(menuItem.name)}` : ""}</strong>
          <p>${escapeHtml(review.content || "")}</p>
          <small>${escapeHtml(review.nickname || "匿名")} · ${escapeHtml(formatDateTime(review.createdAt || review.date || ""))}</small>
        </article>
      `;
    }).join(""));
  }

  function getMenusForRestaurant(restaurantId) {
    return menus
      .filter((item) => item.restaurantId === restaurantId && item.isAvailable !== false)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant"));
  }

  function showStatus(message, className = "") {
    $("#foodReviewStatus").removeClass("is-ok is-error");
    if (className) $("#foodReviewStatus").addClass(className);
    $("#foodReviewStatus").text(message);
  }

  function watchBackgroundSync(syncPromise, messages) {
    if (!syncPromise || !syncPromise.then) return;
    const slowTimer = window.setTimeout(() => {
      showStatus(messages.slow, "is-ok");
    }, 4000);
    syncPromise
      .done((result) => {
        window.clearTimeout(slowTimer);
        if (result?.pending || result?.queued) {
          showStatus(messages.slow, "is-ok");
          return;
        }
        showStatus(messages.success, "is-ok");
      })
      .fail(() => {
        window.clearTimeout(slowTimer);
        showStatus(messages.slow, "is-error");
      });
  }

  function formatDateTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function getLocalDateString() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function getFreshOrDefault(freshMethod, fallbackMethod) {
    const method = TFoodDataStore[freshMethod] || TFoodDataStore[fallbackMethod];
    return method();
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
