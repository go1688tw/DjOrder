$(function () {
  const UI = window.TFoodUI || {};
  const $grid = $("#voteRestaurantGrid");
  const $search = $("#voteSearch");
  const $chips = $("#voteCategoryChips");
  const $sortMode = $("#voteSortMode");
  const today = getLocalDateString();
  let restaurants = [];
  let votes = [];
  let selectedRestaurant = null;
  let activeCategory = "全部";
  let searchTimer = null;

  $("#voteDateLabel").text(today);
  renderVoteSkeleton();
  $("#voteResultSummary").text("正在載入候選店家...");

  $.when(getFreshOrDefault("getRestaurantsFresh", "getRestaurants", { limit: 80, offset: 0 }))
    .done((restaurantData) => {
      restaurants = normalizeResponse(restaurantData).filter((item) => item.isActive !== false && item.isVoteCandidate !== false);
      votes = readLastVoteAsRows();
      renderChips();
      renderRestaurants();
      hydrateExistingVote();
    })
    .fail(() => {
      $("#voteResultSummary").text("資料載入失敗，請確認 data/*.json 是否存在。");
      $grid.html(`<article class="restaurant-card empty-state"><h3>資料載入失敗</h3><p class="meta">請重新整理，或改用 Live Server 開啟頁面。</p></article>`);
    });

  $search.on("input", function () {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(renderRestaurants, 120);
  });

  $sortMode.on("change", renderRestaurants);

  $("#clearVoteSearch").on("click", function () {
    $search.val("");
    activeCategory = "全部";
    $sortMode.val("distance");
    renderChips();
    renderRestaurants();
    $search.trigger("focus");
  });

  $("#voteForm").on("submit", function (event) {
    event.preventDefault();
    if (!selectedRestaurant) {
      setVoteStatus("請先選擇一間候選店。", "is-error");
      return;
    }

    const voterName = String($("#voterName").val() || "匿名").trim() || "匿名";
    const voterKey = getVoterKey();
    const now = new Date().toISOString();
    const existingIndex = votes.findIndex((vote) => vote.date === today && vote.voterKey === voterKey);
    const existingVote = existingIndex >= 0 ? votes[existingIndex] : null;
    const votePayload = {
      id: existingVote?.id || `vote_${Date.now()}`,
      date: today,
      restaurantId: selectedRestaurant.id,
      restaurantName: selectedRestaurant.name || "",
      voterName,
      voterKey,
      syncStatus: "pending",
      createdAt: existingVote?.createdAt || now,
      updatedAt: now
    };

    const $submitButton = $("#voteForm").find('button[type="submit"]');
    $submitButton.prop("disabled", true);
    setVoteStatus("已收到投票，正在背景同步。", "is-ok");
    TFoodDataStore.appendVote(votePayload)
      .done((result) => {
        const savedVote = result?.row || votePayload;
        if (existingIndex >= 0) {
          votes[existingIndex] = savedVote;
        } else {
          votes = [savedVote, ...votes];
        }

        TFoodDataStore.saveLocal("votes", votes);
        localStorage.setItem("TFoodOrder:vote:last", JSON.stringify({
          id: savedVote.id,
          date: today,
          restaurantId: selectedRestaurant.id,
          restaurantName: selectedRestaurant.name || "",
          voterName,
          voterKey,
          createdAt: savedVote.createdAt,
          updatedAt: now
        }));
        showReceipt(selectedRestaurant, savedVote);
        setVoteStatus(existingIndex >= 0 ? "已收到並更新今天的選擇，正在同步。公開頁不顯示票數。" : "投票已收到，正在同步。公開頁不顯示票數。", "is-ok");
        watchBackgroundSync(result?.syncPromise, {
          success: existingIndex >= 0 ? "已同步到 Google Sheets，並更新今天的選擇。公開頁不顯示票數。" : "投票已同步到 Google Sheets。公開頁不顯示票數。",
          slow: "遠端同步較慢，投票已保留待同步。公開頁不顯示票數。"
        });
      })
      .fail((error) => {
        if (existingIndex >= 0) {
          votes[existingIndex] = votePayload;
        } else {
          votes = [votePayload, ...votes];
        }
        TFoodDataStore.saveLocal("votes", votes);
        showReceipt(selectedRestaurant, votePayload);
        setVoteStatus(`投票已保留在本機待同步。${error?.message ? ` ${error.message}` : ""}`, "is-error");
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
    });
  }

  function renderRestaurants() {
    const filtered = getFilteredRestaurants();
    const keyword = normalizeKeyword($search.val());
    const sourceText = TFoodDataStore.describeCache ? `｜${TFoodDataStore.describeCache("restaurants")}` : "";
    $("#voteResultSummary").text(`找到 ${filtered.length} / ${restaurants.length} 家候選店${keyword ? `｜關鍵字「${keyword}」` : ""}${sourceText}`);

    if (!filtered.length) {
      $grid.html(`<article class="restaurant-card empty-state"><h3>找不到候選店</h3><p class="meta">換個關鍵字或清除篩選再試一次。</p></article>`);
      return;
    }

    $grid.html(filtered.map((item) => `
      <article class="restaurant-card vote-card ${selectedRestaurant?.id === item.id ? "is-selected" : ""}" data-id="${escapeHtml(item.id)}">
        <div class="card-topline">
          <span class="category-pill">${escapeHtml(item.category || "餐飲")}</span>
          <span class="distance">${Number(item.distanceKm || 0).toFixed(2)} km</span>
        </div>
        <h3>${highlightKeyword(escapeHtml(item.name), keyword)}</h3>
        <p class="meta">${highlightKeyword(escapeHtml(item.address || "地址待補"), keyword)}</p>
        <div class="service-badges">
          ${item.takeoutAvailable ? `<span>外帶候選</span>` : ""}
          ${item.deliveryAvailable ? `<span>外送需確認</span>` : ""}
        </div>
        <div class="tag-row">
          ${getTags(item).slice(0, 4).map((tag) => `<span class="tag">${highlightKeyword(escapeHtml(tag), keyword)}</span>`).join("")}
        </div>
        <p class="meta compact-meta">${escapeHtml(item.businessHours || item.serviceNotes || "營業狀態請訂餐前確認。")}</p>
        <button class="vote-pick-btn" type="button" data-vote-id="${escapeHtml(item.id)}">選這間</button>
      </article>
    `).join(""));

    $grid.find(".vote-card").on("click", function () {
      const restaurant = restaurants.find((item) => item.id === $(this).data("id"));
      if (restaurant) selectRestaurant(restaurant);
    });

    $grid.find(".vote-pick-btn").on("click", function (event) {
      event.stopPropagation();
      const restaurant = restaurants.find((item) => item.id === $(this).data("vote-id"));
      if (restaurant) selectRestaurant(restaurant);
    });
  }

  function selectRestaurant(restaurant) {
    selectedRestaurant = restaurant;
    $("#selectedRestaurantId").val(restaurant.id);
    $("#selectedVoteTitle").text(restaurant.name);
    $("#selectedVoteMeta").text(`${restaurant.category || "餐飲"}｜${restaurant.address || "地址待補"}｜${formatService(restaurant)}`);
    updateMiniMap(restaurant);
    $(".vote-card").removeClass("is-selected");
    $(`.vote-card[data-id="${restaurant.id}"]`).addClass("is-selected");
    setVoteStatus("準備好了，送出後只會顯示你的投票已收到。", "");
  }

  function hydrateExistingVote() {
    const lastVote = readLastVote();
    if (!lastVote || lastVote.date !== today) {
      if (restaurants[0]) selectRestaurant(restaurants[0]);
      return;
    }

    const restaurant = restaurants.find((item) => item.id === lastVote.restaurantId);
    if (!restaurant) {
      if (restaurants[0]) selectRestaurant(restaurants[0]);
      return;
    }

    $("#voterName").val(lastVote.voterName === "匿名" ? "" : lastVote.voterName);
    selectRestaurant(restaurant);
    showReceipt(restaurant, lastVote);
    setVoteStatus("已讀取今天在此瀏覽器留下的選擇，可直接改投另一間。", "is-ok");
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
      return matchKeyword && matchCategory;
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

  function showReceipt(restaurant, vote) {
    $("#myVoteReceipt").prop("hidden", false);
    $("#myVoteRestaurant").text(restaurant.name);
    $("#myVoteTime").text(`${vote.date || today} ${formatTime(vote.updatedAt || vote.createdAt)}`);
  }

  function readLastVote() {
    try {
      const raw = localStorage.getItem("TFoodOrder:vote:last");
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function readLastVoteAsRows() {
    const lastVote = readLastVote();
    if (!lastVote || lastVote.date !== today) return [];
    return [{
      id: lastVote.id || "",
      date: lastVote.date,
      restaurantId: lastVote.restaurantId,
      restaurantName: lastVote.restaurantName || "",
      voterName: lastVote.voterName || "匿名",
      voterKey: getVoterKey(),
      createdAt: lastVote.createdAt || lastVote.updatedAt || "",
      updatedAt: lastVote.updatedAt || ""
    }];
  }

  function getVoterKey() {
    const storageKey = "TFoodOrder:vote:voterKey";
    const existing = localStorage.getItem(storageKey);
    if (existing) return existing;
    const generated = `browser_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(storageKey, generated);
    return generated;
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function renderVoteSkeleton() {
    $grid.html(Array.from({ length: 6 }, () => `
      <article class="restaurant-card vote-card skeleton-card" aria-hidden="true">
        <span class="skeleton-line short"></span>
        <span class="skeleton-line title"></span>
        <span class="skeleton-line"></span>
        <div class="tag-row">
          <span class="skeleton-pill"></span>
          <span class="skeleton-pill"></span>
        </div>
        <span class="skeleton-line medium"></span>
      </article>
    `).join(""));
  }

  function getFreshOrDefault(freshMethod, fallbackMethod, filters = {}) {
    const method = TFoodDataStore[freshMethod] || TFoodDataStore[fallbackMethod];
    return method(filters);
  }

  function getLocalDateString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function formatService(item) {
    const services = [];
    if (item.takeoutAvailable) services.push("外帶候選");
    if (item.deliveryAvailable) services.push("外送需確認");
    return services.join(" / ") || "服務待確認";
  }

  function updateMiniMap(item) {
    if (!item.lat || !item.lng) return;
    const centerLat = 22.9952867;
    const centerLng = 120.19939;
    const latOffset = Math.max(-1, Math.min(1, (Number(item.lat) - centerLat) / 0.02));
    const lngOffset = Math.max(-1, Math.min(1, (Number(item.lng) - centerLng) / 0.02));
    $("#voteMiniMapPin").css({ left: `${50 + lngOffset * 38}%`, top: `${50 - latOffset * 38}%` });
  }

  function formatTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" });
  }

  function setVoteStatus(message, className) {
    if (UI.setStatus) {
      UI.setStatus("#voteStatus", message, className);
      return;
    }
    $("#voteStatus").removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function watchBackgroundSync(syncPromise, messages) {
    const pendingMessage = "已收到投票，正在同步到 Google Sheets。公開頁不顯示票數。";
    const unconfirmedMessage = "投票已暫存在本機，尚未取得 Google Sheets 寫入確認；管理頁只會顯示已寫入的票數。";
    if (!syncPromise || !syncPromise.then) {
      setVoteStatus(unconfirmedMessage, "is-error");
      return;
    }
    setVoteStatus(pendingMessage, "is-ok");
    const slowTimer = window.setTimeout(() => {
      setVoteStatus(unconfirmedMessage, "is-error");
    }, 4000);
    syncPromise
      .done((result) => {
        window.clearTimeout(slowTimer);
        if (result?.pending || result?.queued) {
          setVoteStatus(unconfirmedMessage, "is-error");
          return;
        }
        setVoteStatus(messages.success, "is-ok");
      })
      .fail(() => {
        window.clearTimeout(slowTimer);
        setVoteStatus(unconfirmedMessage, "is-error");
      });
  }

  function normalizeKeyword(value) {
    return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function getTags(item) {
    return Array.isArray(item?.tags) ? item.tags : [];
  }

  function highlightKeyword(text, keyword) {
    if (!keyword) return text;
    const firstToken = keyword.split(" ").filter(Boolean)[0];
    if (!firstToken) return text;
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
