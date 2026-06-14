$(function () {
  let restaurants = [];
  let menus = [];
  let media = [];
  let isReady = false;

  $("#imageSwitchForm button[type='submit']").prop("disabled", true);

  if (!window.TFoodAuth?.hasRemoteToken?.()) {
    isReady = false;
    setStatus("請先回管理頁重新登入 Google 管理帳號，取得遠端 token 後才能列出完整 Media 表與套用圖片。", "is-error");
    updateSubmitState();
    return;
  }

  $.when(
    getFreshOrDefault("getRestaurantsFresh", "getRestaurants"),
    getFreshOrDefault("getMenusFresh", "getMenus"),
    getAdminMediaFresh()
  )
    .done((restaurantData, menuData, mediaData) => {
      restaurants = normalizeResponse(restaurantData);
      menus = normalizeResponse(menuData);
      media = normalizeResponse(mediaData);
      isReady = true;
      renderOptions();
      renderReferences();
      renderPreview();
      updateSubmitState();
    })
    .fail(() => {
      isReady = false;
      updateSubmitState();
      setStatus("圖片資料載入失敗，請重新整理。", "is-error");
    });

  $("#imageUsageType, #imageRestaurantId").on("change", function () {
    renderMenuVisibility();
    renderMenuOptions();
    renderPreview();
    renderReferences();
    updateSubmitState();
  });
  $("#imageMenuItemId, #imageMediaId").on("change", function () {
    renderPreview();
    updateSubmitState();
  });

  $("#imageSwitchForm").on("submit", function (event) {
    event.preventDefault();
    const usageType = $("#imageUsageType").val();
    const restaurantId = $("#imageRestaurantId").val();
    const menuItemId = $("#imageMenuItemId").val();
    const mediaId = $("#imageMediaId").val();
    const now = new Date().toISOString();

    if (!isFormReady()) {
      setStatus("請完整選擇用途、店家、菜單與媒體。", "is-error");
      updateSubmitState();
      return;
    }

    const selectedMedia = media.find((item) => item.id === mediaId && (item.src || item.driveFileId || item.driveViewUrl));
    const selectedRestaurant = restaurants.find((item) => item.id === restaurantId);
    const selectedMenu = menus.find((item) => item.id === menuItemId);
    if (!selectedMedia || !selectedRestaurant || (usageType === "menuItem" && !selectedMenu)) {
      setStatus("找不到選取資料，請重新整理後再試。", "is-error");
      updateSubmitState();
      return;
    }

    if (window.TFoodGoogleSheetsAdapter?.applyMediaUsage) {
      setStatus("正在套用圖片並同步 Google Drive 權限。", "");
      window.TFoodGoogleSheetsAdapter.applyMediaUsage({ mediaId, usageType, restaurantId, menuItemId })
        .done((response) => {
          applyRemoteMediaUsageResult(response, usageType, restaurantId, menuItemId, mediaId);
          setStatus("圖片已套用並同步到 Google Sheets，公開頁可使用。", "is-ok");
        })
        .fail((error) => setStatus(`圖片套用失敗，請確認登入狀態與 Apps Script 版本。${error?.message || ""}`, "is-error"));
      return;
    }

    let updatedRow = null;
    if (usageType === "restaurantCover" || usageType === "restaurantOrder") {
      const key = usageType === "restaurantCover" ? "coverImageId" : "orderImageId";
      restaurants = restaurants.map((item) => {
        if (item.id !== restaurantId) return item;
        updatedRow = { ...item, [key]: mediaId, updatedAt: now };
        return updatedRow;
      });
      TFoodDataStore.saveLocal("restaurants", restaurants);
      setSyncStatus(syncRow("restaurants", restaurantId, updatedRow));
    } else {
      menus = menus.map((item) => {
        if (item.id !== menuItemId) return item;
        updatedRow = { ...item, imageId: mediaId, updatedAt: now };
        return updatedRow;
      });
      TFoodDataStore.saveLocal("menus", menus);
      setSyncStatus(syncRow("menus", menuItemId, updatedRow));
    }

    syncMediaUsage(selectedMedia, usageType, restaurantId, menuItemId);
    renderReferences();
    renderPreview();
    updateSubmitState();
  });

  function renderOptions() {
    $("#imageRestaurantId").html(restaurants.length
      ? restaurants.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name || item.id)}</option>`).join("")
      : `<option value="">尚無店家資料</option>`);
    const usableMedia = getUsableMedia();
    $("#imageMediaId").html(usableMedia.length
      ? usableMedia.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(formatMediaOption(item))}</option>`).join("")
      : `<option value="">尚無可用媒體</option>`);
    renderMenuVisibility();
    renderMenuOptions();
    renderPreview();
    if (!restaurants.length) {
      setStatus("尚無店家資料，請先建立店家。", "is-error");
    } else if (!usableMedia.length) {
      setStatus("尚無可用媒體圖片，請先到媒體庫上傳。", "is-error");
    } else {
      setStatus("選擇圖片用途與媒體後即可套用。");
    }
    updateSubmitState();
  }

  function renderMenuVisibility() {
    $("#imageMenuField").prop("hidden", $("#imageUsageType").val() !== "menuItem");
  }

  function renderMenuOptions() {
    const restaurantId = $("#imageRestaurantId").val();
    const restaurantMenus = menus.filter((item) => item.restaurantId === restaurantId);
    $("#imageMenuItemId").html(restaurantMenus.length
      ? restaurantMenus.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name || item.id)} / $${Number(item.price || 0)}</option>`).join("")
      : `<option value="">此店家尚無菜單項目</option>`);
    if (isReady && $("#imageUsageType").val() === "menuItem" && restaurantId && !restaurantMenus.length) {
      setStatus("此店家尚無菜單項目，請先到店家與菜單新增餐點。", "is-error");
    }
    updateSubmitState();
  }

  function renderPreview() {
    const item = media.find((entry) => entry.id === $("#imageMediaId").val());
    if (!item?.src) {
      $("#imageSwitchPreview").html(item?.driveFileId ? "<span>套用後會產生公開預覽</span>" : "<span>選擇媒體後預覽</span>");
      return;
    }
    $("#imageSwitchPreview").html(`<img src="${escapeHtml(resolveMediaSrc(item.src))}" alt="${escapeHtml(item.alt || item.fileName || "媒體圖片")}">`);
  }

  function renderReferences() {
    const rows = [];
    restaurants.forEach((restaurant) => {
      rows.push({ owner: restaurant.name, type: "首頁", mediaId: restaurant.coverImageId });
      rows.push({ owner: restaurant.name, type: "點餐", mediaId: restaurant.orderImageId });
    });
    menus.forEach((menu) => rows.push({ owner: menu.name, type: "菜單", mediaId: menu.imageId }));
    const usedRows = rows.filter((row) => row.mediaId);
    $("#imageReferenceSummary").text(`${usedRows.length} 個圖片引用`);
    if (!usedRows.length) {
      $("#imageReferenceGrid").html(`<article class="media-library-card empty-state"><strong>尚無引用</strong><p class="meta">套用圖片後會出現在這裡。</p></article>`);
      return;
    }
    $("#imageReferenceGrid").html(usedRows.map((row) => {
      const item = media.find((entry) => entry.id === row.mediaId);
      return `
        <article class="media-library-card">
          <div class="media-library-image">
            ${item?.src ? `<img src="${escapeHtml(resolveMediaSrc(item.src))}" alt="${escapeHtml(item.alt || row.owner)}">` : "<span>無圖</span>"}
          </div>
          <div class="media-library-body">
            <strong>${escapeHtml(row.owner || "未命名")}</strong>
            <p class="meta">${escapeHtml(row.type)}｜${escapeHtml(row.mediaId)}</p>
          </div>
        </article>
      `;
    }).join(""));
  }

  function setSyncStatus(syncStarted) {
    setStatus(syncStarted ? "圖片已套用，正在同步遠端資料。" : "圖片已套用到本機；目前無法連線到 Google Sheets。", syncStarted ? "is-ok" : "is-error");
  }

  function applyRemoteMediaUsageResult(response, usageType, restaurantId, menuItemId, mediaId) {
    const remoteMedia = response?.media;
    const targetRow = response?.targetRow;
    if (remoteMedia?.id) {
      media = media.map((item) => item.id === remoteMedia.id ? remoteMedia : item);
      TFoodDataStore.saveLocal("media", media);
    }
    if (targetRow?.id && response?.targetTable === "Menus") {
      menus = menus.map((item) => item.id === targetRow.id ? targetRow : item);
      TFoodDataStore.saveLocal("menus", menus);
    } else if (targetRow?.id) {
      restaurants = restaurants.map((item) => item.id === targetRow.id ? targetRow : item);
      TFoodDataStore.saveLocal("restaurants", restaurants);
    } else {
      applyLocalReference(usageType, restaurantId, menuItemId, mediaId);
    }
    renderOptions();
    renderReferences();
    renderPreview();
    updateSubmitState();
  }

  function applyLocalReference(usageType, restaurantId, menuItemId, mediaId) {
    if (usageType === "restaurantCover" || usageType === "restaurantOrder") {
      const key = usageType === "restaurantCover" ? "coverImageId" : "orderImageId";
      restaurants = restaurants.map((item) => item.id === restaurantId ? { ...item, [key]: mediaId, updatedAt: new Date().toISOString() } : item);
      TFoodDataStore.saveLocal("restaurants", restaurants);
      return;
    }
    menus = menus.map((item) => item.id === menuItemId ? { ...item, imageId: mediaId, updatedAt: new Date().toISOString() } : item);
    TFoodDataStore.saveLocal("menus", menus);
  }

  function getUsableMedia() {
    return media.filter((item) => {
      if (!item?.id || item.isDeleted === true) return false;
      return item.mediaScope === "project" || item.src || item.driveFileId || item.driveViewUrl;
    });
  }

  function formatMediaOption(item) {
    const isPublic = item.visibility === "public" || (item.usage || []).some((usage) => ["restaurantCover", "restaurantOrder", "menuItem"].includes(String(usage.type || "")));
    const status = isPublic ? "公開中" : "私有庫";
    const source = item.sourceFormResponseId ? "表單" : (item.driveFileId ? "Drive" : "媒體庫");
    return `[${status}/${source}] ${item.alt || item.fileName || item.id}｜${item.id}`;
  }

  function syncMediaUsage(selectedMedia, usageType, restaurantId, menuItemId) {
    if (!window.TFoodGoogleSheetsAdapter?.upsertSheetRow || !selectedMedia?.id) return false;
    const usage = buildUsage(selectedMedia.usage || [], usageType, restaurantId, menuItemId);
    const updatedMedia = {
      ...selectedMedia,
      usage,
      updatedAt: new Date().toISOString()
    };
    media = media.map((item) => item.id === selectedMedia.id ? updatedMedia : item);
    TFoodDataStore.saveLocal("media", media);
    window.TFoodGoogleSheetsAdapter.upsertSheetRow("media", selectedMedia.id, updatedMedia)
      .done((result) => {
        const remoteMedia = result?.row || result?.media;
        if (remoteMedia?.id) {
          media = media.map((item) => item.id === remoteMedia.id ? remoteMedia : item);
          TFoodDataStore.saveLocal("media", media);
          renderOptions();
          renderReferences();
          renderPreview();
        }
      })
      .fail(() => setStatus("圖片已套用；媒體公開權限同步失敗，請稍後重試。", "is-error"));
    return true;
  }

  function buildUsage(currentUsage, usageType, restaurantId, menuItemId) {
    const nextUsage = Array.isArray(currentUsage) ? currentUsage.filter((item) => {
      if (!item || item.type !== usageType) return true;
      if ((usageType === "restaurantCover" || usageType === "restaurantOrder") && item.restaurantId === restaurantId) return false;
      if (usageType === "menuItem" && item.menuItemId === menuItemId) return false;
      return true;
    }) : [];
    if (usageType === "restaurantCover" || usageType === "restaurantOrder") {
      nextUsage.push({ type: usageType, restaurantId });
    } else if (usageType === "menuItem") {
      nextUsage.push({ type: usageType, restaurantId, menuItemId });
    }
    return nextUsage;
  }

  function syncRow(tableKey, id, row) {
    if (!window.TFoodGoogleSheetsAdapter?.upsertSheetRow || !row) return false;
    window.TFoodGoogleSheetsAdapter.upsertSheetRow(tableKey, id, row)
      .done((result) => {
        if (result?.pending || result?.queued) {
          setStatus("圖片已套用，遠端同步較慢；已保留待確認。", "is-ok");
          return;
        }
        setStatus("圖片已套用並同步到 Google Sheets。", "is-ok");
      })
      .fail(() => setStatus("圖片已套用到本機；遠端同步失敗，請稍後重試。", "is-error"));
    return true;
  }

  function isFormReady() {
    const usageType = $("#imageUsageType").val();
    const restaurantId = $("#imageRestaurantId").val();
    const menuItemId = $("#imageMenuItemId").val();
    const mediaId = $("#imageMediaId").val();
    return Boolean(isReady && usageType && restaurantId && mediaId && (usageType !== "menuItem" || menuItemId));
  }

  function updateSubmitState() {
    $("#imageSwitchForm button[type='submit']").prop("disabled", !isFormReady());
  }

  function setStatus(message, className) {
    $("#imageSwitchStatus").removeClass("is-ok is-error");
    if (className) $("#imageSwitchStatus").addClass(className);
    $("#imageSwitchStatus").text(message);
  }

  function resolveMediaSrc(src) {
    const value = String(src || "");
    if (!value || /^(https?:|data:|blob:)/i.test(value) || value.startsWith("../")) return value;
    return `../${value}`;
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function getAdminMediaFresh() {
    if (window.TFoodGoogleSheetsAdapter?.fetchSheet) {
      return window.TFoodGoogleSheetsAdapter.fetchSheet("media", { adminView: true })
        .then((rows) => {
          if (Array.isArray(rows)) TFoodDataStore.saveLocal("media", rows);
          return rows;
        });
    }
    return getFreshOrDefault("getMediaFresh", "getMedia");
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
