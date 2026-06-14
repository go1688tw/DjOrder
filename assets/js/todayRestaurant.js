$(function () {
  const $date = $("#decisionDate");
  const $select = $("#decisionRestaurant");
  let restaurants = [];
  let menus = [];
  let votes = [];
  let dailySelections = [];
  let selectedRestaurant = null;
  let voteLoadError = "";
  let restaurantLookup = new Map();

  $date.val(getLocalDateString());

  $.when(TFoodDataStore.getRestaurants(), TFoodDataStore.getMenus(), TFoodDataStore.getDailySelections(), TFoodDataStore.loadJson("restaurants").catch(() => []))
    .done((restaurantData, menuData, dailyData, localRestaurantData) => {
      restaurants = normalizeResponse(restaurantData).filter((item) => item.isActive !== false);
      menus = normalizeResponse(menuData);
      dailySelections = normalizeResponse(dailyData);
      restaurantLookup = buildRestaurantLookup(normalizeResponse(localRestaurantData), restaurants);
      renderRestaurantOptions();
      selectRestaurant(restaurants[0] || null);
      loadVotesForSelectedDate();
    })
    .fail(() => {
      setDecisionStatus("本日餐飲資料讀取失敗，請重新整理或回到後台重新登入。", "is-error");
      renderVoteResults();
    });

  $date.on("change", loadVotesForSelectedDate);

  $("#voteReconnectForm").on("submit", async function (event) {
    event.preventDefault();
    const username = String($("#voteReconnectUsername").val() || "admin").trim();
    const password = String($("#voteReconnectPassword").val() || "");
    if (!username || !password) {
      setVoteReconnectStatus("請輸入帳號與密碼。", "is-error");
      return;
    }

    setVoteReconnectStatus("正在連接 Google Sheets。", "");
    const $button = $(this).find('button[type="submit"]');
    $button.prop("disabled", true);
    try {
      const payload = await TFoodAuth.confirmPassword(password, username);
      $("#voteReconnectPassword").val("");
      $(window).trigger("tfood:auth-changed");
      if (!payload?.token) {
        setVoteReconnectStatus("已完成本機登入，但尚未取得 Google Sheets 管理連線，無法讀取票數。", "is-error");
        loadVotesForSelectedDate();
        return;
      }
      setVoteReconnectStatus("已連接，正在重新讀取當日票數。", "is-ok");
      loadVotesForSelectedDate();
    } catch (error) {
      setVoteReconnectStatus(error?.message || "連接失敗，請確認帳號密碼。", "is-error");
    } finally {
      $button.prop("disabled", false);
    }
  });

  $select.on("change", function () {
    const restaurant = restaurants.find((item) => item.id === $(this).val());
    selectRestaurant(restaurant || null);
  });

  $("#randomDecision").on("click", function () {
    if (!restaurants.length) return;
    const restaurant = restaurants[Math.floor(Math.random() * restaurants.length)];
    $select.val(restaurant.id);
    selectRestaurant(restaurant);
  });

  $("#confirmDecision").on("click", function () {
    if (!selectedRestaurant) {
      setDecisionStatus("請先選擇店家。", "is-error");
      return;
    }
    const date = $date.val() || getLocalDateString();
    confirmRestaurant(selectedRestaurant, "manual", getVoteSummary(date));
  });

  function renderRestaurantOptions() {
    if (!restaurants.length) {
      $select.html(`<option value="">尚無店家</option>`);
      return;
    }
    $select.html(restaurants.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}｜${escapeHtml(item.priceRange || "價格待補")}</option>`).join(""));
  }

  function selectRestaurant(restaurant) {
    selectedRestaurant = restaurant;
    if (!restaurant) {
      $("#decisionRestaurantName").text("尚未選擇");
      $("#decisionRestaurantMeta").text("確認後會同步到今日訂餐頁。");
      $("#decisionMenuPreview").html("");
      return;
    }
    $("#decisionRestaurantName").text(restaurant.name);
    $("#decisionRestaurantMeta").text(`${restaurant.category || "餐飲"}｜${restaurant.address || "地址待補"}｜${restaurant.priceRange || "價格待補"}`);
    renderMenuPreview("#decisionMenuPreview", restaurant.id);
  }

  function renderVoteResults() {
    const date = $date.val() || getLocalDateString();
    const dayVotes = votes.filter((vote) => vote.date === date);
    if (!dayVotes.length) {
      $("#voteResultMeta").text(voteLoadError ? `${date} 投票資料未連上 Google Sheets。` : `${date} 尚無投票。`);
      $("#voteResultList").html(`<article class="vote-result-row empty-state"><strong>${voteLoadError ? "無法讀取 Sheets 票數" : "沒有票數"}</strong><p class="meta">${escapeHtml(voteLoadError || "投票頁送出後，這裡只會顯示 Google Sheets 已收到的結果。")}</p></article>`);
      toggleVoteReconnect(Boolean(voteLoadError));
      return;
    }
    toggleVoteReconnect(false);

    const counts = getVoteSummary(date);
    const ranked = Object.entries(counts)
      .map(([restaurantId, count]) => ({
        restaurant: restaurants.find((item) => item.id === restaurantId),
        displayRestaurant: getRestaurantById(restaurantId),
        restaurantId,
        count
      }))
      .sort((a, b) => b.count - a.count || String(a.displayRestaurant?.name || a.restaurantId).localeCompare(String(b.displayRestaurant?.name || b.restaurantId), "zh-Hant"));
    const maxVotes = Math.max(...ranked.map((item) => item.count), 1);
    const confirmed = dailySelections.find((item) => item.date === date && item.isConfirmed);

    $("#voteResultMeta").text(`${date}｜${dayVotes.length} 票｜${ranked.length} 間店`);
    $("#voteResultList").html(ranked.map((item, index) => {
      const displayRestaurant = item.displayRestaurant;
      const width = Math.max(8, Math.round((item.count / maxVotes) * 100));
      const isConfirmed = confirmed?.restaurantId === item.restaurantId;
      const canConfirm = index < 3 && item.restaurant;
      return `
        <article class="vote-result-row ${index === 0 ? "is-leading" : ""} ${isConfirmed ? "is-confirmed" : ""}">
          <div class="vote-result-main">
            <strong>${escapeHtml(displayRestaurant?.name || item.restaurantId)}</strong>
            <span>${escapeHtml(displayRestaurant?.category || "餐飲")}｜${escapeHtml(displayRestaurant?.priceRange || "價格待補")}</span>
          </div>
          <div class="vote-result-meter" aria-hidden="true"><i style="width: ${width}%"></i></div>
          <b>${item.count} 票</b>
          ${canConfirm ? `<button class="btn vote-confirm ${isConfirmed ? "is-active" : "primary"}" type="button" data-restaurant-id="${escapeHtml(item.restaurantId)}">${isConfirmed ? "已確認" : "確認"}</button>` : `<span class="vote-result-spacer" aria-hidden="true"></span>`}
        </article>
      `;
    }).join(""));

    $("#voteResultList .vote-confirm").on("click", function () {
      const restaurant = restaurants.find((item) => item.id === $(this).data("restaurant-id"));
      if (!restaurant) {
        setDecisionStatus("找不到要確認的店家。", "is-error");
        return;
      }
      $select.val(restaurant.id);
      selectRestaurant(restaurant);
      confirmRestaurant(restaurant, "vote", counts);
    });
  }

  async function confirmRestaurant(restaurant, selectionMode, voteSummary) {
    const date = $date.val() || getLocalDateString();
    const now = new Date().toISOString();
    const previous = dailySelections.find((item) => item.date === date) || {};
    const payload = {
      id: previous.id || `daily_${date.replaceAll("-", "_")}`,
      date,
      restaurantId: restaurant.id,
      selectionMode: normalizeSelectionMode(selectionMode),
      voteSummary: voteSummary || previous.voteSummary || {},
      confirmedBy: "admin",
      confirmedAt: now,
      isConfirmed: true,
      updatedAt: now
    };

    if (!TFoodDataStore.upsertDailySelection) {
      setDecisionStatus("目前資料層不支援同步今日餐飲，請更新部署檔。", "is-error");
      return;
    }
    if (!hasRemoteAdminToken()) {
      promptGoogleReconnect("確認今日餐飲需要 Google 管理連線。請先登入，成功後再按一次確認。");
      return;
    }

    setConfirmBusy(true);
    upsertDailySelectionLocal({ ...payload, syncStatus: "local" });
    renderVoteResults();
    setDecisionStatus(`已選定 ${date} 吃「${restaurant.name}」，今日訂餐頁已可使用。正在背景同步 Google Sheets。`, "is-ok");

    try {
      const result = await TFoodDataStore.upsertDailySelection(payload);
      if (isPendingRemoteResult(result)) {
        upsertDailySelectionLocal({ ...payload, syncStatus: "pending" });
        renderVoteResults();
        setDecisionStatus(`已選定 ${date} 吃「${restaurant.name}」（本機已保存，Google Sheets 同步待完成）。`, "is-warning");
        return;
      }

      const remoteRow = await verifyRemoteDailySelection(payload);
      upsertDailySelectionLocal({ ...payload, ...remoteRow, syncStatus: "synced" });
      renderVoteResults();
      setDecisionStatus(`已同步 ${date} 吃「${restaurant.name}」，今日訂餐已可讀取。`, "is-ok");
    } catch (error) {
      if (isAuthRequiredError(error)) {
        promptGoogleReconnect("Google 管理連線已失效，請重新登入後再確認今日餐飲。");
        return;
      }
      upsertDailySelectionLocal({ ...payload, syncStatus: "localOnly" });
      renderVoteResults();
      setDecisionStatus(`已選定 ${date} 吃「${restaurant.name}」（遠端同步失敗，仍可在今日訂餐頁使用本機紀錄）。${error?.message ? ` ${error.message}` : ""}`, "is-warning");
    } finally {
      setConfirmBusy(false);
    }
  }

  function renderMenuPreview(target, restaurantId) {
    const restaurantMenus = getRestaurantMenus(restaurantId);
    if (!restaurantMenus.length) {
      $(target).html(`<article class="order-menu-card empty-state"><strong>尚無菜單</strong><p class="meta">請先到店家菜單頁新增餐點。</p></article>`);
      return;
    }
    $(target).html(restaurantMenus.map((item) => `
      <article class="order-menu-card">
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          <p class="meta">${escapeHtml(item.size || "正常")}｜${escapeHtml(item.category || "未分類")}</p>
        </div>
        <span>$${Number(item.price || 0)}</span>
      </article>
    `).join(""));
  }

  function getRestaurantMenus(restaurantId) {
    return menus
      .filter((item) => item.restaurantId === restaurantId && item.isAvailable !== false)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.name).localeCompare(String(b.name), "zh-Hant"));
  }

  function getVoteSummary(date) {
    return votes
      .filter((vote) => vote.date === date)
      .reduce((result, vote) => {
        result[vote.restaurantId] = (result[vote.restaurantId] || 0) + 1;
        return result;
      }, {});
  }

  function upsertDailySelectionLocal(payload) {
    const existingIndex = dailySelections.findIndex((item) => item.date === payload.date);
    if (existingIndex >= 0) {
      dailySelections[existingIndex] = payload;
    } else {
      dailySelections = [payload, ...dailySelections];
    }
    TFoodDataStore.saveDailySelections(dailySelections);
  }

  function normalizeSelectionMode(selectionMode) {
    const value = String(selectionMode || "manual");
    if (value === "voteResult") return "vote";
    return ["vote", "random", "manual", "ranking"].includes(value) ? value : "manual";
  }

  async function verifyRemoteDailySelection(expected) {
    if (!TFoodDataStore.getDailySelectionsFresh) return expected;
    const rows = await TFoodDataStore.getDailySelectionsFresh({ date: expected.date, limit: 5, offset: 0 });
    const found = normalizeResponse(rows).find((item) =>
      item.date === expected.date
      && item.restaurantId === expected.restaurantId
      && item.isConfirmed
    );
    if (!found) throw new Error("Google Sheets 尚未回傳今日確認資料。");
    return found;
  }

  function isPendingRemoteResult(result) {
    return !!(result && (result.pending || result.queued || result.skipped));
  }

  function hasRemoteAdminToken() {
    return !!(window.TFoodAuth && TFoodAuth.hasRemoteToken && TFoodAuth.hasRemoteToken());
  }

  function promptGoogleReconnect(message) {
    toggleVoteReconnect(true);
    setVoteReconnectStatus(message, "is-error");
    setDecisionStatus(message, "is-error");
    $("#voteReconnectPassword").trigger("focus");
  }

  function isAuthRequiredError(error) {
    return /admin token|required|expired|管理登入|管理連線/i.test(String(error?.message || ""));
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

  function getRestaurantById(restaurantId) {
    return restaurants.find((item) => item.id === restaurantId)
      || restaurantLookup.get(restaurantId)
      || null;
  }

  function getSeedRows(tableName) {
    const rows = window.TFoodSeedData?.[tableName];
    return Array.isArray(rows) ? rows : [];
  }

  function loadVotesForSelectedDate() {
    const date = $date.val() || getLocalDateString();
    $("#voteResultMeta").text(`${date} 投票資料讀取中。`);
    $("#voteResultList").html(`<article class="vote-result-row empty-state"><strong>讀取票數中</strong><p class="meta">正在連接 Google Sheets 當日投票資料。</p></article>`);
    getVotesRemoteOnly(date)
      .done((rows) => {
        votes = normalizeResponse(rows);
        renderVoteResults();
      })
      .fail((error) => {
        votes = [];
        voteLoadError = error?.message || "投票結果無法從 Google Sheets 讀取；本頁不使用本機快取票數。";
        renderVoteResults();
      });
  }

  function setDecisionStatus(message, className) {
    $("#decisionStatus").removeClass("is-ok is-error is-warning");
    if (className) $("#decisionStatus").addClass(className);
    $("#decisionStatus").text(message);
  }

  function setConfirmBusy(isBusy) {
    $("#confirmDecision, #randomDecision, #voteResultList .vote-confirm").prop("disabled", isBusy);
  }

  function toggleVoteReconnect(shouldShow) {
    const visible = shouldShow && !hasRemoteAdminToken();
    $("#voteReconnectForm").prop("hidden", !visible);
  }

  function setVoteReconnectStatus(message, className) {
    $("#voteReconnectStatus").removeClass("is-ok is-error");
    if (className) $("#voteReconnectStatus").addClass(className);
    $("#voteReconnectStatus").text(message);
  }

  function getLocalDateString() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function getVotesRemoteOnly(date) {
    const filters = date ? { date, limit: 500, offset: 0 } : {};
    const promise = TFoodDataStore.getVotesRemoteOnly
      ? TFoodDataStore.getVotesRemoteOnly(filters)
      : window.TFoodGoogleSheetsAdapter
        ? window.TFoodGoogleSheetsAdapter.fetchSheet("votes", filters)
        : $.Deferred().reject(new Error("Google Sheets adapter is required for vote results.")).promise();

    return promise.then(
      (rows) => {
        voteLoadError = "";
        return rows;
      },
      (error) => {
        voteLoadError = error?.message || "投票結果無法從 Google Sheets 讀取；本頁不使用本機快取票數。";
        return $.Deferred().reject(error).promise();
      }
    );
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
