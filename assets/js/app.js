$(function () {
  const UI = window.TFoodUI || {};
  const $grid = $("#restaurantGrid");
  const $search = $("#restaurantSearch");
  const $chips = $("#categoryChips");
  const $serviceChips = $("#serviceChips");
  const $sortMode = $("#sortMode");
  const RESTAURANT_REFRESH_MS = 3 * 60 * 1000;
  let restaurants = [];
  let allRestaurants = [];
  let menus = [];
  let media = [];
  let reviews = [];
  let selectedRestaurant = null;
  let activeCategory = "全部";
  let activeService = "全部";
  let searchTimer = null;
  let restaurantRefreshTimer = null;
  let restaurantRemoteInFlight = false;

  renderRestaurantSkeleton();
  $("#restaurantCount").text("載入中...");
  $("#resultSummary").text("正在建立店家暫存資料...");
  bootstrapRestaurantCache();

  $search.on("input", function () {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(renderRestaurants, 120);
  });

  $sortMode.on("change", renderRestaurants);
  $sortMode.on("change", focusFirstFilteredRestaurant);

  $serviceChips.on("click", ".chip", function () {
    activeService = $(this).data("service");
    $serviceChips.find(".chip").removeClass("is-active");
    $(this).addClass("is-active");
    renderRestaurants();
    focusFirstFilteredRestaurant();
  });

  $("#clearSearch").on("click", function () {
    $search.val("");
    activeCategory = "全部";
    activeService = "全部";
    $sortMode.val("distance");
    $serviceChips.find(".chip").removeClass("is-active");
    $serviceChips.find('[data-service="全部"]').addClass("is-active");
    renderChips();
    renderRestaurants();
    focusFirstFilteredRestaurant();
    $search.trigger("focus");
  });

  $("#randomPick").on("click", function () {
    const currentList = getFilteredRestaurants();
    if (!currentList.length) return;
    const selected = currentList[Math.floor(Math.random() * currentList.length)];
    focusRestaurant(selected);
    const $card = $(`.restaurant-card[data-id="${selected.id}"]`);
    if ($card.length) {
      $("html, body").animate({ scrollTop: Math.max($card.offset().top - 120, 0) }, 360);
    }
  });

  $("#restaurantEditForm").on("submit", function (event) {
    event.preventDefault();
    if (!selectedRestaurant) {
      setEditStatus("請先選擇店家。", "is-error");
      return;
    }

    const index = restaurants.findIndex((item) => item.id === selectedRestaurant.id);
    if (index === -1) {
      setEditStatus("找不到目前店家資料。", "is-error");
      return;
    }

    const updatedRestaurant = {
      ...restaurants[index],
      name: String($("#editName").val() || "").trim(),
      category: String($("#editCategory").val() || "").trim(),
      address: String($("#editAddress").val() || "").trim(),
      phone: String($("#editPhone").val() || "").trim(),
      businessHours: String($("#editBusinessHours").val() || "").trim(),
      description: String($("#editDescription").val() || "").trim(),
      updatedAt: new Date().toISOString()
    };

    if (!updatedRestaurant.name || !updatedRestaurant.category) {
      setEditStatus("店名與類型為必填。", "is-error");
      return;
    }

    restaurants[index] = updatedRestaurant;
    const allIndex = allRestaurants.findIndex((item) => item.id === updatedRestaurant.id);
    if (allIndex >= 0) allRestaurants[allIndex] = updatedRestaurant;
    selectedRestaurant = updatedRestaurant;
    TFoodDataStore.saveLocal("restaurants", allRestaurants.length ? allRestaurants : restaurants);
    renderChips();
    renderRestaurants();
    focusRestaurant(updatedRestaurant);
    setEditStatus("店家基本資料已儲存到前端 JSON 資料庫暫存。", "is-ok");
  });

  $("#reviewForm").on("submit", function (event) {
    event.preventDefault();
    const restaurantId = String($("#reviewRestaurantId").val() || selectedRestaurant?.id || "").trim();
    const targetRestaurant = restaurants.find((item) => item.id === restaurantId) || allRestaurants.find((item) => item.id === restaurantId);

    if (!targetRestaurant) {
      setReviewStatus("請先選擇店家。", "is-error");
      return;
    }

    const content = String($("#reviewContent").val() || "").trim();
    const rating = Number($("#reviewRating").val());
    if (!content || !rating) {
      setReviewStatus("請填寫評論內容與評星。", "is-error");
      return;
    }

    const newReview = {
      id: `review_${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      restaurantId: targetRestaurant.id,
      menuItemId: "",
      dailySelectionId: "",
      targetType: "restaurant",
      rating,
      content,
      nickname: "匿名",
      isHidden: false,
      syncStatus: "pending",
      createdAt: new Date().toISOString()
    };

    const $submitButton = $("#reviewForm").find('button[type="submit"]');
    $submitButton.prop("disabled", true);
    setReviewStatus("已收到評論，正在背景同步。", "is-ok");
    TFoodDataStore.appendReview(newReview)
      .done((result) => {
        const savedReview = result?.row || newReview;
        reviews = [savedReview, ...reviews.filter((review) => review.id !== savedReview.id)];
        TFoodDataStore.saveReviews(reviews);
        $("#reviewContent").val("");
        selectedRestaurant = targetRestaurant;
        setReviewStatus(`評論已收到，並關聯到「${targetRestaurant.name}」。評論與評星新增後不可修改，正在同步。`, "is-ok");
        renderRestaurants();
        focusRestaurant(targetRestaurant);
        watchBackgroundSync(result?.syncPromise, {
          success: `評論已同步到 Google Sheets，並關聯到「${targetRestaurant.name}」。`,
          slow: "遠端同步較慢，評論已保留待同步。"
        });
      })
      .fail((error) => {
        reviews = [newReview, ...reviews.filter((review) => review.id !== newReview.id)];
        TFoodDataStore.saveReviews(reviews);
        setReviewStatus(`評論已保留在本機待同步。${error?.message ? ` ${error.message}` : ""}`, "is-error");
      })
      .always(() => {
        $submitButton.prop("disabled", false);
      });
  });

  function renderChips() {
    const categories = ["全部", ...new Set(restaurants.map((item) => item.category).filter(Boolean))];
    $chips.html(categories.map((category) => `<button type="button" class="chip ${category === activeCategory ? "is-active" : ""}" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join(""));
    $chips.find(".chip").on("click", function () {
      activeCategory = $(this).data("category");
      renderChips();
      renderRestaurants();
      focusFirstFilteredRestaurant();
    });
  }

  function renderRestaurantData() {
    $("#restaurantCount").text(`${restaurants.length} 家候選`);
    renderChips();
    renderRestaurants();
    focusRestaurant(restaurants[0]);
  }

  function bootstrapRestaurantCache() {
    const loadCache = TFoodDataStore.getRestaurantsClientCache || TFoodDataStore.getRestaurants;
    loadCache()
      .done((restaurantData) => {
        const applied = applyRestaurantRows(restaurantData, { allowEmpty: true, preserveSelection: false });
        if (!applied) {
          showRestaurantLoadFailure("資料載入失敗，請確認 data/restaurants.json 是否存在。");
          return;
        }
        loadSupplementalData();
        refreshRestaurantsFromRemote();
        startRestaurantRefreshTimer();
      })
      .fail(() => {
        showRestaurantLoadFailure("資料載入失敗，請確認 data/restaurants.json 是否存在。");
      });
  }

  function applyRestaurantRows(sourceRows, options = {}) {
    const nextRows = normalizeResponse(sourceRows);
    if (!nextRows.length && !options.allowEmpty) return false;

    const previousSelectedId = options.preserveSelection !== false ? selectedRestaurant?.id : "";
    allRestaurants = nextRows;
    restaurants = allRestaurants.filter((item) => item.isActive !== false);
    hydrateMediaDefaults();
    renderRestaurantData();

    if (previousSelectedId) {
      const nextSelected = restaurants.find((item) => item.id === previousSelectedId);
      if (nextSelected) focusRestaurant(nextSelected);
    }
    return true;
  }

  function startRestaurantRefreshTimer() {
    window.clearInterval(restaurantRefreshTimer);
    restaurantRefreshTimer = window.setInterval(refreshRestaurantsFromRemote, RESTAURANT_REFRESH_MS);
  }

  function refreshRestaurantsFromRemote() {
    if (restaurantRemoteInFlight || !TFoodDataStore.getRestaurantsFresh) return;
    restaurantRemoteInFlight = true;
    TFoodDataStore.getRestaurantsFresh({ limit: 80, offset: 0 })
      .done((restaurantData) => {
        const remoteRows = normalizeResponse(restaurantData);
        if (!remoteRows.length) {
          updateResultSummary(getFilteredRestaurants(), normalizeKeyword($search.val()));
          return;
        }
        if (getRestaurantRowsSignature(remoteRows) !== getRestaurantRowsSignature(allRestaurants)) {
          applyRestaurantRows(remoteRows, { preserveSelection: true });
        } else {
          updateResultSummary(getFilteredRestaurants(), normalizeKeyword($search.val()));
        }
      })
      .always(() => {
        restaurantRemoteInFlight = false;
      });
  }

  function getRestaurantRowsSignature(rows) {
    return JSON.stringify(normalizeResponse(rows)
      .map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        address: item.address,
        phone: item.phone,
        businessHours: item.businessHours,
        description: item.description,
        priceRange: item.priceRange,
        isActive: item.isActive,
        takeoutAvailable: item.takeoutAvailable,
        deliveryAvailable: item.deliveryAvailable,
        coverImageId: item.coverImageId,
        orderImageId: item.orderImageId,
        updatedAt: item.updatedAt
      }))
      .sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""))));
  }

  function showRestaurantLoadFailure(message) {
    $("#restaurantCount").text("資料載入失敗");
    $("#resultSummary").text(message);
    $grid.html(`<article class="restaurant-card"><h3>資料載入失敗</h3><p class="meta">${escapeHtml(message)}</p></article>`);
  }

  function loadSupplementalData() {
    loadOptionalData("getReviewsFresh", "getReviews", { limit: 80, offset: 0 }, (rows) => {
      reviews = rows;
      renderRestaurants();
      if (selectedRestaurant) renderReviews(selectedRestaurant.id);
    });
    loadOptionalData("getMediaFresh", "getMedia", { limit: 80, offset: 0 }, (rows) => {
      media = rows;
      hydrateMediaDefaults();
      renderRestaurants();
    });
    loadOptionalData("getMenusFresh", "getMenus", { limit: 160, offset: 0 }, (rows) => {
      menus = rows;
      renderRestaurants();
      if (selectedRestaurant) focusRestaurant(selectedRestaurant);
    });
  }

  function loadOptionalData(freshMethod, fallbackMethod, filters, onLoaded) {
    getFreshOrDefault(freshMethod, fallbackMethod, filters)
      .done((data) => {
        onLoaded(normalizeResponse(data));
      });
  }

  function renderRestaurants() {
    const filtered = getFilteredRestaurants();
    const keyword = normalizeKeyword($search.val());
    updateResultSummary(filtered, keyword);

    if (!filtered.length) {
      $grid.html(`<article class="restaurant-card empty-state"><h3>找不到結果</h3><p class="meta">換個關鍵字、切換類型或清除篩選再試一次。</p></article>`);
      return;
    }

    $grid.html(filtered.map((item) => {
      const stats = getReviewStats(item.id);
      return `
        <article class="restaurant-card" data-id="${escapeHtml(item.id)}">
          ${renderRestaurantMedia(item)}
          <div class="card-topline">
            <span class="category-pill">${escapeHtml(item.category || "餐飲")}</span>
            <span class="distance">${Number(item.distanceKm || 0).toFixed(2)} km</span>
          </div>
          <h3>${highlightKeyword(escapeHtml(item.name), keyword)}</h3>
          <p class="meta">${highlightKeyword(escapeHtml(item.address || "地址待補"), keyword)}</p>
          <div class="service-badges">
            ${item.takeoutAvailable ? `<span>外帶候選</span>` : ""}
            ${item.deliveryAvailable ? `<span>外送需確認</span>` : ""}
            <span>${escapeHtml(getPriceRange(item.id))}</span>
            <span>${stats.count ? `${stats.average.toFixed(1)} ★ / ${stats.count} 評` : "尚無評分"}</span>
          </div>
          <div class="tag-row">
            ${getTags(item).slice(0, 5).map((tag) => `<span class="tag">${highlightKeyword(escapeHtml(tag), keyword)}</span>`).join("")}
          </div>
          <p class="meta compact-meta">${escapeHtml(item.businessHours || item.serviceNotes || "營業與外送外帶狀態請訂餐前確認。")}</p>
          <div class="card-footer">
            <span>${escapeHtml(formatCoords(item))}</span>
            <a class="card-map-link" href="${escapeHtml(getMapsUrl(item))}" target="_blank" rel="noopener">地圖</a>
          </div>
        </article>
      `;
    }).join(""));

    $grid.find(".restaurant-card").on("click", function () {
      const selected = restaurants.find((item) => item.id === $(this).data("id"));
      if (!selected) return;
      focusRestaurant(selected);
    });
  }

  function getFilteredRestaurants() {
    const keyword = normalizeKeyword($search.val());
    const tokens = keyword.split(" ").filter(Boolean);
    const filtered = restaurants.filter((item) => {
      const haystack = normalizeKeyword([
        item.name,
        item.category,
        item.address,
        item.phone,
        item.description,
        item.serviceNotes,
        ...getTags(item)
      ].join(" "));
      const matchKeyword = !tokens.length || tokens.every((token) => haystack.includes(token));
      const matchCategory = activeCategory === "全部" || item.category === activeCategory;
      const matchService = activeService === "全部"
        || (activeService === "外帶" && item.takeoutAvailable)
        || (activeService === "外送" && item.deliveryAvailable);
      return matchKeyword && matchCategory && matchService;
    });

    return sortRestaurants(filtered);
  }

  function sortRestaurants(items) {
    const mode = $sortMode.val();
    return [...items].sort((a, b) => {
      if (mode === "name") return String(a.name).localeCompare(String(b.name), "zh-Hant");
      if (mode === "category") {
        const categoryCompare = String(a.category).localeCompare(String(b.category), "zh-Hant");
        return categoryCompare || Number(a.distanceKm || 0) - Number(b.distanceKm || 0);
      }
      return Number(a.distanceKm || 0) - Number(b.distanceKm || 0);
    });
  }

  function updateResultSummary(filtered, keyword) {
    const categoryText = activeCategory === "全部" ? "所有類型" : activeCategory;
    const serviceText = activeService === "全部" ? "外帶／外送候選" : `${activeService}候選`;
    const keywordText = keyword ? `，關鍵字「${keyword}」` : "";
    const sourceText = TFoodDataStore.describeCache
      ? `｜${TFoodDataStore.describeCache("restaurants")}`
      : "";
    $("#resultSummary").text(`找到 ${filtered.length} / ${restaurants.length} 家｜${categoryText}｜${serviceText}${keywordText}${sourceText}`);
  }

  function focusFirstFilteredRestaurant() {
    const filtered = getFilteredRestaurants();
    if (filtered.length) {
      focusRestaurant(filtered[0]);
    } else {
      selectedRestaurant = null;
      $("#mapTitle").text("找不到符合的店家");
      $("#mapMeta").text("換個關鍵字或切換分類後，地圖會自動聚焦第一筆結果。");
      $("#mapCoords").text("座標待補");
      $("#mapService").text("服務待確認");
      $("#reviewTargetTitle").text("請先選擇店家");
      $("#reviewSummary").text("沒有可顯示的評論。");
      $("#reviewRestaurantId").val("");
      $("#reviewList").html("");
    }
  }

  function focusRestaurant(selected) {
    if (!selected) return;
    selectedRestaurant = selected;
    $(".restaurant-card").removeClass("is-selected");
    $(`.restaurant-card[data-id="${selected.id}"]`).addClass("is-selected");
    $("#mapTitle").text(selected.name);
    $("#mapMeta").text(`${selected.address || "地址待補"}｜${Number(selected.distanceKm || 0).toFixed(2)} km｜${getPriceRange(selected.id)}｜${selected.serviceNotes || "外送／外帶狀態需確認"}`);
    $("#mapCoords").text(formatCoords(selected));
    $("#mapService").text(formatService(selected));
    $("#mapLink").attr("href", getMapsUrl(selected));
    $("#streetViewLink").attr("href", getNearbyUrl(selected));
    updateMiniMap(selected);
    fillRestaurantEditForm(selected);
    $("#reviewRestaurantId").val(selected.id);
    renderReviews(selected.id);
  }

  function fillRestaurantEditForm(restaurant) {
    $("#editName").val(restaurant.name || "");
    $("#editCategory").val(restaurant.category || "");
    $("#editAddress").val(restaurant.address || "");
    $("#editPhone").val(restaurant.phone || "");
    $("#editBusinessHours").val(restaurant.businessHours || "");
    $("#editDescription").val(restaurant.description || "");
    setEditStatus("可修改目前店家的基本資料；評論與評星不可修改。", "");
  }

  function renderReviews(restaurantId) {
    const restaurantReviews = reviews.filter((review) => review.restaurantId === restaurantId && !review.isHidden);
    const stats = getReviewStats(restaurantId);
    $("#reviewTargetTitle").text(`${selectedRestaurant.name} 的匿名評論`);
    $("#reviewSummary").text(stats.count ? `平均 ${stats.average.toFixed(1)} ★，共 ${stats.count} 則評論。` : "目前尚無評論，歡迎留下第一則匿名評論。");

    if (!restaurantReviews.length) {
      $("#reviewList").html(`<article class="review-item"><strong>尚無評論</strong><p>留下口味、份量、速度或外帶外送經驗。</p></article>`);
      return;
    }

    $("#reviewList").html(restaurantReviews.map((review) => `
      <article class="review-item">
        <div class="review-score">${Number(review.rating).toFixed(1)} ★</div>
        <p>${escapeHtml(review.content)}</p>
        <small>${escapeHtml(review.nickname || "匿名")} · ${escapeHtml(review.createdAt || review.date || "")}</small>
      </article>
    `).join(""));
  }

  function getReviewStats(restaurantId) {
    const restaurantReviews = reviews.filter((review) => review.restaurantId === restaurantId && !review.isHidden && Number(review.rating));
    const count = restaurantReviews.length;
    const average = count ? restaurantReviews.reduce((sum, review) => sum + Number(review.rating), 0) / count : 0;
    return { count, average };
  }

  function setReviewStatus(message, className) {
    if (UI.setStatus) {
      UI.setStatus("#reviewStatus", message, className);
      return;
    }
    $("#reviewStatus").removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function watchBackgroundSync(syncPromise, messages) {
    if (!syncPromise || !syncPromise.then) return;
    const slowTimer = window.setTimeout(() => {
      setReviewStatus(messages.slow, "is-ok");
    }, 4000);
    syncPromise
      .done((result) => {
        window.clearTimeout(slowTimer);
        if (result?.pending || result?.queued) {
          setReviewStatus(messages.slow, "is-ok");
          return;
        }
        setReviewStatus(messages.success, "is-ok");
      })
      .fail(() => {
        window.clearTimeout(slowTimer);
        setReviewStatus(messages.slow, "is-error");
      });
  }

  function setEditStatus(message, className) {
    if (UI.setStatus) {
      UI.setStatus("#editStatus", message, className);
      return;
    }
    $("#editStatus").removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function renderRestaurantMedia(item) {
    const image = getMediaById(item.coverImageId);
    if (!image?.src) {
      return `<div class="restaurant-card-media is-empty"><span>${escapeHtml(String(item.name || "店家").slice(0, 2))}</span></div>`;
    }
    return `
      <div class="restaurant-card-media">
        <img src="${escapeHtml(resolveMediaSrc(image.src))}" alt="${escapeHtml(image.alt || item.name || "店家圖片")}" loading="lazy">
      </div>
    `;
  }

  function getMediaById(mediaId) {
    if (!mediaId) return null;
    return media.find((item) => item.id === mediaId) || null;
  }

  function resolveMediaSrc(src) {
    if (window.TFoodGoogleSheetsAdapter?.resolveMediaSrc) {
      return window.TFoodGoogleSheetsAdapter.resolveMediaSrc(src);
    }
    return String(src || "");
  }

  function hydrateMediaDefaults() {
    const seedMedia = normalizeSeed("media");
    const seedRestaurants = normalizeSeed("restaurants");
    let mediaChanged = false;
    let restaurantChanged = false;

    seedMedia.forEach((seedItem) => {
      if (seedItem?.id && !media.some((item) => item.id === seedItem.id)) {
        media.push(seedItem);
        mediaChanged = true;
      }
    });

    allRestaurants = allRestaurants.map((restaurant) => {
      const seedRestaurant = seedRestaurants.find((item) => item.id === restaurant.id);
      if (!restaurant.coverImageId && seedRestaurant?.coverImageId) {
        restaurantChanged = true;
        return { ...restaurant, coverImageId: seedRestaurant.coverImageId };
      }
      return restaurant;
    });
    restaurants = allRestaurants.filter((item) => item.isActive !== false);

    if (mediaChanged) TFoodDataStore.saveLocal("media", media);
    if (restaurantChanged) TFoodDataStore.saveLocal("restaurants", allRestaurants);
  }

  function normalizeSeed(tableName) {
    const seed = window.TFoodSeedData?.[tableName];
    return Array.isArray(seed) ? JSON.parse(JSON.stringify(seed)) : [];
  }

  function getMapsUrl(item) {
    if (item.mapUrl) return item.mapUrl;
    const query = encodeURIComponent(item.address || item.name || "台南市中西區西門路二段40號");
    return `https://www.google.com/maps/search/?api=1&query=${query}`;
  }

  function getNearbyUrl(item) {
    if (item.lat && item.lng) {
      return `https://www.google.com/maps/@?api=1&map_action=map&center=${item.lat},${item.lng}&zoom=18`;
    }
    return getMapsUrl(item);
  }

  function formatCoords(item) {
    if (!item.lat || !item.lng) return "座標待補";
    return `${Number(item.lat).toFixed(4)}, ${Number(item.lng).toFixed(4)}`;
  }

  function formatService(item) {
    const services = [];
    if (item.takeoutAvailable) services.push("外帶候選");
    if (item.deliveryAvailable) services.push("外送需確認");
    return services.join(" / ") || "服務待確認";
  }

  function getPriceRange(restaurantId) {
    const restaurant = restaurants.find((item) => item.id === restaurantId) || allRestaurants.find((item) => item.id === restaurantId);
    if (restaurant?.priceRange) return restaurant.priceRange;
    const prices = menus
      .filter((item) => item.restaurantId === restaurantId && item.isAvailable !== false && Number(item.price) > 0)
      .map((item) => Number(item.price));
    if (!prices.length) return "價格待補";
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max ? `$${min}` : `$${min} - $${max}`;
  }

  function updateMiniMap(item) {
    if (!item.lat || !item.lng) return;
    const centerLat = 22.9952867;
    const centerLng = 120.19939;
    const latOffset = Math.max(-1, Math.min(1, (Number(item.lat) - centerLat) / 0.02));
    const lngOffset = Math.max(-1, Math.min(1, (Number(item.lng) - centerLng) / 0.02));
    const left = 50 + lngOffset * 38;
    const top = 50 - latOffset * 38;
    $("#miniMapPin").css({ left: `${left}%`, top: `${top}%` });
  }

  function normalizeKeyword(value) {
    return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function getTags(item) {
    return Array.isArray(item?.tags) ? item.tags : [];
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function renderRestaurantSkeleton() {
    $grid.html(Array.from({ length: 6 }, () => `
      <article class="restaurant-card skeleton-card" aria-hidden="true">
        <div class="restaurant-card-media skeleton-media"></div>
        <span class="skeleton-line short"></span>
        <span class="skeleton-line title"></span>
        <span class="skeleton-line"></span>
        <span class="skeleton-line medium"></span>
        <div class="tag-row">
          <span class="skeleton-pill"></span>
          <span class="skeleton-pill"></span>
          <span class="skeleton-pill"></span>
        </div>
      </article>
    `).join(""));
  }

  function getFreshOrDefault(freshMethod, fallbackMethod, filters = {}) {
    const method = TFoodDataStore[freshMethod] || TFoodDataStore[fallbackMethod];
    return method(filters);
  }

  function highlightKeyword(text, keyword) {
    if (!keyword) return escapeHtml(text);
    const firstToken = keyword.split(" ").filter(Boolean)[0];
    if (!firstToken) return escapeHtml(text);
    return text.replace(new RegExp(escapeRegExp(firstToken), "ig"), (match) => `<mark>${match}</mark>`);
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

  function escapeRegExp(value) {
    if (UI.escapeRegExp) return UI.escapeRegExp(value);
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
});
