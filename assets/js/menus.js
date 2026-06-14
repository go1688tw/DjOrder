$(function () {
  const UI = window.TFoodUI || {};
  const $restaurantList = $("#adminRestaurantList");
  const $menuList = $("#menuList");
  const $search = $("#adminRestaurantSearch");
  let restaurants = [];
  let menus = [];
  let media = [];
  let selectedRestaurant = null;
  let selectedMenuItem = null;
  let searchTimer = null;
  const deliveryCenter = { lat: 22.9952867, lng: 120.19939 };
  const menuSizeOptions = ["正常", "大", "小", "加大", "半份"];
  const menuCategoryOptions = ["飯食", "麵食", "湯品", "小菜", "便當", "咖哩", "火鍋", "台南小吃", "飲品", "其他"];

  $.when(TFoodDataStore.getRestaurants(), TFoodDataStore.getMenus(), getFreshOrDefault("getMediaFresh", "getMedia"))
    .done((restaurantData, menuData, mediaData) => {
      restaurants = normalizeResponse(restaurantData);
      menus = normalizeResponse(menuData);
      media = normalizeResponse(mediaData);
      hydrateMediaDefaults();
      syncLocalNewerRestaurants();
      renderMediaOptions();
      renderMenuSelectOptions();
      renderRestaurants();
      selectRestaurant(restaurants[0] || null);
    })
    .fail(() => {
      setRestaurantStatus("資料載入失敗，請確認 data/*.json 是否存在。", "is-error");
    });

  $search.on("input", function () {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(renderRestaurants, 120);
  });

  $("#clearAdminSearch").on("click", function () {
    $search.val("");
    renderRestaurants();
    $search.trigger("focus");
  });

  $("#restaurantCoverImageId").on("change", function () {
    renderCoverPreview($(this).val());
  });

  $("#addRestaurantMedia").on("click", addRestaurantMedia);

  $("#geocodeAddress").on("click", function () {
    geocodeAddress();
  });

  $("#restaurantAddress").on("change", function () {
    geocodeAddress();
  });

  $("#newRestaurant").on("click", function () {
    selectedRestaurant = null;
    selectedMenuItem = null;
    clearRestaurantForm();
    clearMenuForm();
    renderMenus();
    $("#restaurantEditorTitle").text("新增店家");
    $("#menuEditorTitle").text("先儲存店家");
    setRestaurantStatus("填寫資料後儲存，即可出現在首頁候選清單。", "");
  });

  $("#adminRestaurantForm").on("submit", function (event) {
    event.preventDefault();
    const name = String($("#restaurantName").val() || "").trim();
    const category = String($("#restaurantCategory").val() || "").trim();
    if (!name || !category) {
      setRestaurantStatus("店名與餐飲類型為必填。", "is-error");
      return;
    }

    const now = new Date().toISOString();
    const restaurantId = $("#restaurantId").val() || `rest_${Date.now()}`;
    const existingIndex = restaurants.findIndex((item) => item.id === restaurantId);
    const previousRestaurant = existingIndex >= 0 ? restaurants[existingIndex] : {};
    const restaurantPayload = {
      ...previousRestaurant,
      id: restaurantId,
      name,
      category,
      tags: splitTags($("#restaurantTags").val()),
      address: String($("#restaurantAddress").val() || "").trim(),
      phone: String($("#restaurantPhone").val() || "").trim(),
      distanceKm: numberOrDefault($("#restaurantDistance").val(), 0),
      lat: numberOrEmpty($("#restaurantLat").val()),
      lng: numberOrEmpty($("#restaurantLng").val()),
      deliveryAvailable: $("#restaurantDelivery").is(":checked"),
      takeoutAvailable: $("#restaurantTakeout").is(":checked"),
      mapUrl: String($("#restaurantMapUrl").val() || "").trim(),
      description: String($("#restaurantDescription").val() || "").trim(),
      businessHours: String($("#restaurantBusinessHours").val() || "").trim(),
      coverImageId: String($("#restaurantCoverImageId").val() || "").trim(),
      isActive: $("#restaurantIsActive").is(":checked"),
      isVoteCandidate: !$("#restaurantExcludeVote").is(":checked"),
      priceRange: previousRestaurant.priceRange || getPriceRange(restaurantId),
      createdAt: existingIndex >= 0 ? previousRestaurant.createdAt : now,
      updatedAt: now
    };

    if (existingIndex >= 0) {
      restaurants[existingIndex] = restaurantPayload;
    } else {
      restaurants = [restaurantPayload, ...restaurants];
    }

    saveRestaurants();
    selectedRestaurant = restaurantPayload;
    renderRestaurants();
    selectRestaurant(restaurantPayload);
    syncRestaurantRemote(restaurantPayload, "店家資料已儲存，首頁會依顯示狀態同步更新");
  });

  $("#deleteRestaurant").on("click", function () {
    if (!selectedRestaurant) {
      setRestaurantStatus("請先選擇店家。", "is-error");
      return;
    }
    if (!confirmAction(`確定刪除「${selectedRestaurant.name}」與其菜單資料？`)) return;
    restaurants = restaurants.filter((item) => item.id !== selectedRestaurant.id);
    menus = menus.filter((item) => item.restaurantId !== selectedRestaurant.id);
    TFoodDataStore.saveLocal("restaurants", restaurants);
    TFoodDataStore.saveLocal("menus", menus);
    deleteRestaurantRemote(selectedRestaurant.id);
    selectedRestaurant = restaurants[0] || null;
    renderRestaurants();
    selectRestaurant(selectedRestaurant);
    setRestaurantStatus("店家與相關菜單已刪除。", "is-ok");
  });

  $("#newMenuItem").on("click", function () {
    if (!selectedRestaurant) {
      setMenuStatus("請先選擇或儲存店家。", "is-error");
      return;
    }
    selectedMenuItem = null;
    clearMenuForm();
    setMenuStatus(`正在為「${selectedRestaurant.name}」新增餐點。`, "");
  });

  $("#menuItemForm").on("submit", function (event) {
    event.preventDefault();
    if (!selectedRestaurant) {
      setMenuStatus("請先選擇店家。", "is-error");
      return;
    }
    const name = String($("#menuItemName").val() || "").trim();
    const price = Number($("#menuItemPrice").val());
    if (!name || Number.isNaN(price)) {
      setMenuStatus("餐點名稱與價格為必填。", "is-error");
      return;
    }

    const now = new Date().toISOString();
    const menuItemId = $("#menuItemId").val() || `menu_${Date.now()}`;
    const existingIndex = menus.findIndex((item) => item.id === menuItemId);
    const menuPayload = {
      ...(existingIndex >= 0 ? menus[existingIndex] : {}),
      id: menuItemId,
      restaurantId: selectedRestaurant.id,
      name,
      size: String($("#menuItemSize").val() || "").trim(),
      category: String($("#menuItemCategory").val() || selectedRestaurant.category || "").trim(),
      price,
      description: String($("#menuItemDescription").val() || "").trim(),
      imageId: existingIndex >= 0 ? menus[existingIndex].imageId || "" : "",
      isAvailable: true,
      sortOrder: numberOrDefault($("#menuItemSortOrder").val(), getNextSortOrder()),
      createdAt: existingIndex >= 0 ? menus[existingIndex].createdAt : now,
      updatedAt: now
    };

    if (existingIndex >= 0) {
      menus[existingIndex] = menuPayload;
    } else {
      menus = [menuPayload, ...menus];
    }

    updateRestaurantPriceRange(selectedRestaurant.id);
    saveMenus();
    saveRestaurants();
    selectedMenuItem = menuPayload;
    renderMenus();
    fillMenuForm(menuPayload);
    setMenuStatus("餐點資料已儲存。首頁價格區間會同步更新。", "is-ok");
  });

  $("#deleteMenuItem").on("click", function () {
    if (!selectedMenuItem) {
      setMenuStatus("請先選擇餐點。", "is-error");
      return;
    }
    if (!confirmAction(`確定刪除「${selectedMenuItem.name}」？`)) return;
    menus = menus.filter((item) => item.id !== selectedMenuItem.id);
    updateRestaurantPriceRange(selectedRestaurant.id);
    saveMenus();
    saveRestaurants();
    selectedMenuItem = null;
    clearMenuForm();
    renderMenus();
    setMenuStatus("餐點已刪除。", "is-ok");
  });

  function renderRestaurants() {
    const keyword = normalizeKeyword($search.val());
    const filtered = restaurants.filter((item) => {
      const haystack = normalizeKeyword([item.name, item.category, item.address, item.phone, ...(item.tags || [])].join(" "));
      return !keyword || keyword.split(" ").filter(Boolean).every((token) => haystack.includes(token));
    });
    const activeCount = restaurants.filter((item) => item.isActive !== false).length;
    $("#adminSummary").text(`${activeCount} 顯示 / ${restaurants.length} 店家`);

    if (!filtered.length) {
      $restaurantList.html(`<article class="admin-restaurant-card empty-state"><strong>沒有符合的店家</strong><p class="meta">清除搜尋或新增店家。</p></article>`);
      return;
    }

    $restaurantList.html(filtered.map((item) => {
      const range = getPriceRange(item.id);
      const voteStatus = item.isVoteCandidate === false ? "不參加投票" : "可投票";
      return `
        <article class="admin-restaurant-card ${selectedRestaurant?.id === item.id ? "is-selected" : ""}" data-id="${escapeHtml(item.id)}">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <p class="meta">${escapeHtml(item.category || "餐飲")}｜${range}｜${voteStatus}</p>
          </div>
          <button class="status-pill status-toggle ${item.isActive === false ? "is-muted" : ""}" type="button" data-toggle-id="${escapeHtml(item.id)}">${item.isActive === false ? "\u96b1\u85cf" : "\u986f\u793a"}</button>
        </article>
      `;
    }).join(""));

    $restaurantList.find(".status-toggle").on("click", function (event) {
      event.stopPropagation();
      toggleRestaurantStatus($(this).data("toggle-id"));
    });

    $restaurantList.find(".admin-restaurant-card").on("click", function () {
      const restaurant = restaurants.find((item) => item.id === $(this).data("id"));
      selectRestaurant(restaurant || null);
    });
  }

  function selectRestaurant(restaurant) {
    selectedRestaurant = restaurant;
    selectedMenuItem = null;
    renderRestaurants();
    if (!restaurant) {
      clearRestaurantForm();
      clearMenuForm();
      renderMenus();
      $("#restaurantEditorTitle").text("選擇店家");
      $("#menuEditorTitle").text("先選擇店家");
      return;
    }

    $("#restaurantEditorTitle").text(restaurant.name);
    $("#restaurantId").val(restaurant.id);
    $("#restaurantName").val(restaurant.name || "");
    $("#restaurantCategory").val(restaurant.category || "");
    $("#restaurantAddress").val(restaurant.address || "");
    $("#restaurantPhone").val(restaurant.phone || "");
    $("#restaurantBusinessHours").val(restaurant.businessHours || "");
    $("#restaurantDistance").val(restaurant.distanceKm ?? "");
    $("#restaurantLat").val(restaurant.lat ?? "");
    $("#restaurantLng").val(restaurant.lng ?? "");
    $("#restaurantMapUrl").val(restaurant.mapUrl || "");
    renderMediaOptions(restaurant.coverImageId || "");
    renderCoverPreview(restaurant.coverImageId || "");
    $("#restaurantTags").val((restaurant.tags || []).join(", "));
    $("#restaurantDescription").val(restaurant.description || "");
    $("#restaurantTakeout").prop("checked", Boolean(restaurant.takeoutAvailable));
    $("#restaurantDelivery").prop("checked", Boolean(restaurant.deliveryAvailable));
    $("#restaurantIsActive").prop("checked", restaurant.isActive !== false);
    $("#restaurantExcludeVote").prop("checked", restaurant.isVoteCandidate === false);
    setRestaurantStatus("可修改店家資料，也可切換是否顯示在首頁。", "");
    renderMenuSelectOptions("", restaurant.category || "");
    renderMenus();
    clearMenuForm();
  }

  function renderMenus() {
    if (!selectedRestaurant) {
      $menuList.html(`<article class="menu-row empty-state"><strong>尚未選擇店家</strong><p class="meta">先從左側選擇或新增店家。</p></article>`);
      return;
    }
    $("#menuEditorTitle").text(`${selectedRestaurant.name} MENU`);
    const restaurantMenus = getRestaurantMenus(selectedRestaurant.id);
    if (!restaurantMenus.length) {
      $menuList.html(`<article class="menu-row empty-state"><strong>尚無餐點</strong><p class="meta">新增餐點後，首頁會顯示價格區間。</p></article>`);
      return;
    }
    $menuList.html(restaurantMenus.map((item) => `
      <article class="menu-row ${selectedMenuItem?.id === item.id ? "is-selected" : ""}" data-id="${escapeHtml(item.id)}">
        <div>
          <strong>${escapeHtml(formatMenuTitle(item))}</strong>
          <p class="meta">${escapeHtml(item.category || "未分類")}｜${escapeHtml(item.description || "無描述")}</p>
        </div>
        <div class="menu-price-stack">
          <span>$${Number(item.price || 0)}</span>
          <small>${escapeHtml(item.size || "正常")}</small>
        </div>
      </article>
    `).join(""));

    $menuList.find(".menu-row").on("click", function () {
      const menuItem = menus.find((item) => item.id === $(this).data("id"));
      if (!menuItem) return;
      selectedMenuItem = menuItem;
      renderMenus();
      fillMenuForm(menuItem);
    });
  }

  function fillMenuForm(menuItem) {
    renderMenuSelectOptions(menuItem.size || "", menuItem.category || "");
    $("#menuItemId").val(menuItem.id);
    $("#menuItemName").val(menuItem.name || "");
    $("#menuItemSize").val(menuItem.size || "");
    $("#menuItemCategory").val(menuItem.category || "");
    $("#menuItemPrice").val(menuItem.price ?? "");
    $("#menuItemDescription").val(menuItem.description || "");
    $("#menuItemSortOrder").val(menuItem.sortOrder ?? "");
    setMenuStatus("正在編輯既有餐點。", "");
  }

  function clearRestaurantForm() {
    $("#adminRestaurantForm")[0].reset();
    $("#restaurantId").val("");
    $("#restaurantIsActive").prop("checked", true);
    $("#restaurantTakeout").prop("checked", true);
    $("#restaurantDelivery").prop("checked", true);
    $("#restaurantExcludeVote").prop("checked", false);
    renderMediaOptions("");
    renderCoverPreview("");
    $("#newMediaUrl").val("");
    $("#newMediaAlt").val("");
    $("#geoStatus").removeClass("is-ok is-error").text("輸入路街名與門號即可，系統會自動補上台南市中西區。");
  }

  function clearMenuForm() {
    $("#menuItemForm")[0].reset();
    $("#menuItemId").val("");
    renderMenuSelectOptions("正常", selectedRestaurant?.category || "");
  }

  function saveRestaurants() {
    TFoodDataStore.saveLocal("restaurants", restaurants);
  }

  function syncRestaurantRemote(restaurant, successMessage) {
    if (!restaurant?.id || !window.TFoodGoogleSheetsAdapter?.upsertSheetRow) {
      setRestaurantStatus(`${successMessage}（已暫存在本機）`, "is-ok");
      return;
    }
    setRestaurantStatus(`${successMessage}，正在同步到 Google Sheets…`, "");
    window.TFoodGoogleSheetsAdapter.upsertSheetRow("restaurants", restaurant.id, restaurant)
      .done((result) => {
        if (result?.pending || result?.queued) {
          setRestaurantStatus(`${successMessage}，遠端同步較慢；已保留待確認。`, "is-ok");
          return;
        }
        setRestaurantStatus(`${successMessage}，Google Sheets 已同步。`, "is-ok");
      })
      .fail(() => {
        setRestaurantStatus(`${successMessage}，但 Google Sheets 暫時同步失敗；已保留在本機暫存。`, "is-error");
      });
  }

  function deleteRestaurantRemote(restaurantId) {
    if (!restaurantId || !window.TFoodGoogleSheetsAdapter?.deleteSheetRow) return;
    window.TFoodGoogleSheetsAdapter.deleteSheetRow("restaurants", restaurantId);
  }

  function syncLocalNewerRestaurants() {
    if (!window.TFoodGoogleSheetsAdapter?.fetchSheet || !window.TFoodGoogleSheetsAdapter?.upsertSheetRow) return;
    window.TFoodGoogleSheetsAdapter.fetchSheet("restaurants")
      .done((remoteRestaurants) => {
        const remoteMap = new Map((Array.isArray(remoteRestaurants) ? remoteRestaurants : []).map((item) => [String(item.id || ""), item]));
        restaurants.forEach((restaurant) => {
          const remoteRestaurant = remoteMap.get(String(restaurant.id || ""));
          if (!remoteRestaurant || isNewerRestaurant(restaurant, remoteRestaurant)) {
            window.TFoodGoogleSheetsAdapter.upsertSheetRow("restaurants", restaurant.id, restaurant);
          }
        });
      });
  }

  function isNewerRestaurant(localRestaurant, remoteRestaurant) {
    const localTime = Date.parse(localRestaurant?.updatedAt || localRestaurant?.createdAt || "");
    const remoteTime = Date.parse(remoteRestaurant?.updatedAt || remoteRestaurant?.createdAt || "");
    return Number.isFinite(localTime) && (!Number.isFinite(remoteTime) || localTime > remoteTime);
  }

  function saveMenus() {
    TFoodDataStore.saveLocal("menus", menus);
    renderRestaurants();
  }

  function saveMedia() {
    TFoodDataStore.saveLocal("media", media);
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

    restaurants = restaurants.map((restaurant) => {
      const seedRestaurant = seedRestaurants.find((item) => item.id === restaurant.id);
      if (!restaurant.coverImageId && seedRestaurant?.coverImageId) {
        restaurantChanged = true;
        return { ...restaurant, coverImageId: seedRestaurant.coverImageId };
      }
      return restaurant;
    });

    if (mediaChanged) saveMedia();
    if (restaurantChanged) saveRestaurants();
  }

  function renderMediaOptions(selectedId = $("#restaurantCoverImageId").val() || "") {
    const options = ['<option value="">不指定圖片</option>']
      .concat(media.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.alt || item.fileName || item.id)}</option>`));
    $("#restaurantCoverImageId").html(options.join("")).val(selectedId || "");
  }

  function renderMenuSelectOptions(selectedSize = $("#menuItemSize").val() || "正常", selectedCategory = $("#menuItemCategory").val() || selectedRestaurant?.category || "") {
    const sizes = uniqueOptions([...menuSizeOptions, ...menus.map((item) => item.size).filter(Boolean), selectedSize]);
    const categories = uniqueOptions([
      ...menuCategoryOptions,
      ...restaurants.map((item) => item.category).filter(Boolean),
      ...menus.map((item) => item.category).filter(Boolean),
      selectedCategory
    ]);
    $("#menuItemSize").html(sizes.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")).val(selectedSize || "正常");
    $("#menuItemCategory").html(categories.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")).val(selectedCategory || categories[0] || "");
  }

  function renderCoverPreview(mediaId) {
    const image = media.find((item) => item.id === mediaId);
    if (!image?.src) {
      $("#restaurantCoverPreview").html("<span>未選圖片</span>");
      return;
    }
    $("#restaurantCoverPreview").html(`<img src="${escapeHtml(resolveMediaSrc(image.src))}" alt="${escapeHtml(image.alt || "店家圖片")}">`);
  }

  function addRestaurantMedia() {
    const src = String($("#newMediaUrl").val() || "").trim();
    if (!src) {
      setRestaurantStatus("請先輸入圖片 URL。", "is-error");
      return;
    }

    const now = new Date().toISOString();
    const newMedia = {
      id: `media_${Date.now()}`,
      fileName: src.split("/").pop().split("?")[0] || "restaurant-cover",
      mimeType: "image/*",
      sizeKb: 0,
      width: 0,
      height: 0,
      src,
      alt: String($("#newMediaAlt").val() || selectedRestaurant?.name || "店家圖片").trim(),
      uploadedAt: now,
      usage: selectedRestaurant ? [{ type: "restaurantCover", restaurantId: selectedRestaurant.id }] : []
    };

    media = [newMedia, ...media];
    saveMedia();
    renderMediaOptions(newMedia.id);
    renderCoverPreview(newMedia.id);

    if (selectedRestaurant) {
      const index = restaurants.findIndex((item) => item.id === selectedRestaurant.id);
      if (index >= 0) {
        restaurants[index] = { ...restaurants[index], coverImageId: newMedia.id, updatedAt: now };
        selectedRestaurant = restaurants[index];
        saveRestaurants();
        renderRestaurants();
      }
    }

    $("#newMediaUrl").val("");
    $("#newMediaAlt").val("");
    setRestaurantStatus("圖片已加入媒體庫並套用到首頁卡片。", "is-ok");
  }

  function toggleRestaurantStatus(restaurantId) {
    const index = restaurants.findIndex((item) => item.id === restaurantId);
    if (index === -1) return;
    restaurants[index] = {
      ...restaurants[index],
      isActive: restaurants[index].isActive === false,
      updatedAt: new Date().toISOString()
    };
    if (selectedRestaurant?.id === restaurantId) {
      selectedRestaurant = restaurants[index];
      $("#restaurantIsActive").prop("checked", selectedRestaurant.isActive !== false);
    }
    saveRestaurants();
    renderRestaurants();
    syncRestaurantRemote(restaurants[index], restaurants[index].isActive === false ? "店家已設為隱藏" : "店家已設為顯示");
  }

  function geocodeAddress() {
    const address = String($("#restaurantAddress").val() || "").trim();
    if (!address) {
      $("#geoStatus").removeClass("is-ok").addClass("is-error").text("請先輸入地址。");
      return;
    }

    const fullAddress = normalizeTainanAddress(address);
    $("#restaurantAddress").val(fullAddress);
    $("#geoStatus").removeClass("is-ok is-error").text(`正在轉換：${fullAddress}`);

    geocodeCandidates(fullAddress)
      .done((result) => {
        const match = Array.isArray(result) ? result[0] : null;
        if (!match) {
          $("#geoStatus").removeClass("is-ok").addClass("is-error").text("找不到此地址，請確認路街名與門號是否正確。");
          return;
        }

        const lat = Number(match.lat);
        const lng = Number(match.lon);
        const distance = calculateDistanceKm(deliveryCenter.lat, deliveryCenter.lng, lat, lng);
        $("#restaurantLat").val(lat.toFixed(6));
        $("#restaurantLng").val(lng.toFixed(6));
        $("#restaurantDistance").val(distance.toFixed(2));
        $("#restaurantMapUrl").val(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`);
        $("#geoStatus").removeClass("is-error").addClass("is-ok").text(`已轉換：${distance.toFixed(2)} km，${lat.toFixed(6)}, ${lng.toFixed(6)}。`);
      })
      .fail(() => {
        $("#geoStatus").removeClass("is-ok").addClass("is-error").text("地址轉換暫時失敗，請稍後再試或手動輸入經緯度。");
      });
  }

  function geocodeCandidates(fullAddress) {
    const candidates = uniqueOptions([
      fullAddress,
      fullAddress.replace("台南市", "臺南市"),
      stripHouseNumber(fullAddress),
      stripHouseNumber(fullAddress).replace("台南市", "臺南市")
    ]);
    const request = $.Deferred();

    tryNextGeocode(candidates, 0, request);
    return request.promise();
  }

  function tryNextGeocode(candidates, index, request) {
    if (index >= candidates.length) {
      request.resolve([]);
      return;
    }

    const query = encodeURIComponent(candidates[index]);
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=tw&accept-language=zh-TW&q=${query}`;
    $.getJSON(url)
      .done((result) => {
        if (Array.isArray(result) && result.length) {
          request.resolve(result);
          return;
        }
        tryNextGeocode(candidates, index + 1, request);
      })
      .fail(() => {
        if (index >= candidates.length - 1) {
          request.reject();
          return;
        }
        tryNextGeocode(candidates, index + 1, request);
      });
  }

  function normalizeTainanAddress(value) {
    const address = String(value || "").trim();
    if (!address) return "";
    if (/台南市|臺南市/.test(address)) {
      return /中西區/.test(address) ? address : address.replace(/(台南市|臺南市)/, "$1中西區");
    }
    if (address.startsWith("中西區")) return `台南市${address}`;
    return `台南市中西區${address}`;
  }

  function stripHouseNumber(value) {
    return String(value || "").replace(/\d+\s*號.*$/, "").trim();
  }

  function calculateDistanceKm(lat1, lng1, lat2, lng2) {
    const earthRadiusKm = 6371;
    const dLat = toRadians(lat2 - lat1);
    const dLng = toRadians(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
    return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function toRadians(value) {
    return Number(value) * Math.PI / 180;
  }

  function resolveMediaSrc(src) {
    const value = String(src || "");
    if (window.TFoodGoogleSheetsAdapter?.resolveMediaSrc) {
      const resolved = window.TFoodGoogleSheetsAdapter.resolveMediaSrc(value);
      if (resolved) return resolved;
    }
    if (!value || /^(https?:|data:|blob:)/i.test(value) || value.startsWith("../")) return value;
    return `../${value}`;
  }

  function getRestaurantMenus(restaurantId) {
    return menus
      .filter((item) => item.restaurantId === restaurantId)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.name).localeCompare(String(b.name), "zh-Hant"));
  }

  function formatMenuSpec(item) {
    return [item.size, `$${Number(item.price || 0)}`].filter(Boolean).join("｜");
  }

  function formatMenuTitle(item) {
    return [item.name, item.size, `$${Number(item.price || 0)}`].filter(Boolean).join(" / ");
  }

  function getPriceRange(restaurantId) {
    const prices = getRestaurantMenus(restaurantId)
      .filter((item) => item.isAvailable !== false && Number(item.price) > 0)
      .map((item) => Number(item.price));
    if (!prices.length) return "價格待補";
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max ? `$${min}` : `$${min} - $${max}`;
  }

  function updateRestaurantPriceRange(restaurantId) {
    const index = restaurants.findIndex((item) => item.id === restaurantId);
    if (index === -1) return;
    restaurants[index] = {
      ...restaurants[index],
      priceRange: getPriceRange(restaurantId),
      updatedAt: new Date().toISOString()
    };
    if (selectedRestaurant?.id === restaurantId) {
      selectedRestaurant = restaurants[index];
    }
  }

  function getNextSortOrder() {
    if (!selectedRestaurant) return 1;
    const sortOrders = getRestaurantMenus(selectedRestaurant.id).map((item) => Number(item.sortOrder || 0));
    return sortOrders.length ? Math.max(...sortOrders) + 1 : 1;
  }

  function setRestaurantStatus(message, className) {
    if (UI.setStatus) {
      UI.setStatus("#restaurantStatus", message, className);
      return;
    }
    $("#restaurantStatus").removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function setMenuStatus(message, className) {
    if (UI.setStatus) {
      UI.setStatus("#menuStatus", message, className);
      return;
    }
    $("#menuStatus").removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function confirmAction(message) {
    return UI.confirmAction ? UI.confirmAction(message) : window.confirm(message);
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function getFreshOrDefault(freshMethod, fallbackMethod) {
    const method = TFoodDataStore[freshMethod] || TFoodDataStore[fallbackMethod];
    return method();
  }

  function normalizeSeed(tableName) {
    const seed = window.TFoodSeedData?.[tableName];
    return Array.isArray(seed) ? JSON.parse(JSON.stringify(seed)) : [];
  }

  function splitTags(value) {
    return String(value || "")
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function uniqueOptions(values) {
    return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
  }

  function numberOrDefault(value, fallback) {
    const number = Number(value);
    return Number.isNaN(number) ? fallback : number;
  }

  function numberOrEmpty(value) {
    if (String(value || "").trim() === "") return "";
    const number = Number(value);
    return Number.isNaN(number) ? "" : number;
  }

  function normalizeKeyword(value) {
    return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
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
