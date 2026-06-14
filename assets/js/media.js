$(function () {
  const UI = window.TFoodUI || {};
  const $grid = $("#mediaGrid");
  const $status = $("#mediaStatus");
  const $file = $("#mediaFile");
  let media = [];
  let restaurants = [];
  let menus = [];
  let mediaLimits = {
    maxSizeKb: 1024,
    maxWidth: 1600,
    maxHeight: 1200,
    allowedTypes: ["image/jpeg", "image/png", "image/webp"],
    compression: {
      enabled: true,
      mimeType: "image/jpeg",
      quality: 0.82,
      minQuality: 0.58,
      qualityStep: 0.08
    }
  };
  let selectedFilePayload = null;
  let uploadBlockedByAuth = false;

  $.when(
    getFreshOrDefault("getMediaFresh", "getMedia"),
    getFreshOrDefault("getRestaurantsFresh", "getRestaurants"),
    getFreshOrDefault("getMenusFresh", "getMenus"),
    TFoodDataStore.getSettings()
  )
    .done((mediaData, restaurantData, menuData, settingsData) => {
      media = normalizeResponse(mediaData);
      restaurants = normalizeResponse(restaurantData);
      menus = normalizeResponse(menuData);
      mediaLimits = mergeMediaLimits(normalizeObject(settingsData).mediaLimits);
      if (shouldHydrateSeedMedia()) hydrateMediaDefaults();
      renderLimitSummary();
      renderRestaurantOptions();
      renderMediaGrid();
      renderRemoteAuthState();
    })
    .fail(() => {
      setStatus("媒體資料載入失敗，請確認 data/*.json 是否存在。", "is-error");
      $grid.html(`<article class="media-library-card empty-state"><strong>載入失敗</strong><p class="meta">請重新整理或改用 Live Server 開啟。</p></article>`);
    });

  $file.on("change", function () {
    const file = this.files?.[0];
    selectedFilePayload = null;
    if (!file) {
      renderUploadPreview(null);
      return;
    }
    prepareUpload(file);
  });

  $("#mediaPublishMode, #mediaUsageType, #mediaRestaurantId").on("change", function () {
    renderUploadIntentFields();
  });

  $("#mediaUploadForm").on("submit", function (event) {
    event.preventDefault();
    if (uploadBlockedByAuth) {
      setStatus("登入 session 已過期，請回管理頁重新登入後再上傳圖片。", "is-error");
      return;
    }
    if (!selectedFilePayload) {
      setStatus("請先選擇符合限制的圖片。", "is-error");
      return;
    }

    const publishMode = $("#mediaPublishMode").val() || "library";
    const usage = buildUploadUsage();
    if (publishMode === "applyNow" && !usage.length) {
      setStatus("請完整選擇圖片用途、店家與菜單項目。", "is-error");
      return;
    }
    const now = new Date().toISOString();
    const mediaItem = {
      id: `media_${Date.now()}`,
      fileName: selectedFilePayload.fileName,
      mimeType: selectedFilePayload.mimeType,
      sizeKb: selectedFilePayload.sizeKb,
      width: selectedFilePayload.width,
      height: selectedFilePayload.height,
      src: selectedFilePayload.src,
      alt: String($("#mediaAlt").val() || selectedFilePayload.fileName || "媒體圖片").trim(),
      uploadedAt: now,
      mediaScope: "project",
      visibility: usage.length ? "public" : "private",
      libraryStatus: usage.length ? "applied" : "library",
      publishMode,
      usage,
      expectedDrivePath: getExpectedDrivePath(usage, selectedFilePayload.fileName, publishMode),
      localStoragePath: `localStorage → TFoodOrder:media → media_${Date.now()}`
    };
    mediaItem.localStoragePath = `localStorage → TFoodOrder:media → ${mediaItem.id}`;

    setStatus("正在上傳圖片到 Google Drive。", "");
    uploadMediaRemote(mediaItem)
      .done((remoteMedia) => {
        applyMediaItem(remoteMedia || mediaItem);
        refreshRemoteMedia();
        setStatus(usage.length ? "圖片已上傳並套用，公開頁可使用。" : "圖片已上傳到 Google Drive 並加入本專案媒體庫，尚未公開套用。", "is-ok");
      })
      .fail((error) => {
        setStatus(formatUploadError(error), "is-error");
      });
  });

  function formatUploadError(error) {
    const detail = String(error?.message || error || "").trim();
    const suffix = detail ? `原因：${detail}` : "原因：未取得遠端確認。";
    return `遠端上傳失敗，圖片未寫入 Google Drive / Media 表，GitHub Pages 不會使用本機暫存圖片。${suffix}`;
  }

  function uploadMediaRemote(mediaItem) {
    if (!window.TFoodGoogleSheetsAdapter?.uploadMedia) {
      return $.Deferred().reject(new Error("Google Sheets adapter unavailable")).promise();
    }
    if (!window.TFoodAuth?.hasRemoteToken?.()) {
      return $.Deferred().reject(new Error("登入 session 已過期，請回管理頁重新登入；本機 fallback 登入不能上傳圖片到 Google Drive。")).promise();
    }
    return window.TFoodGoogleSheetsAdapter.uploadMedia({
      ...mediaItem,
      dataUrl: mediaItem.src
    });
  }

  function renderRemoteAuthState() {
    const hasToken = !!window.TFoodAuth?.hasRemoteToken?.();
    uploadBlockedByAuth = !hasToken;
    $("#mediaUploadSubmit").prop("disabled", !hasToken);
    $("#mediaUploadForm").toggleClass("is-disabled", !hasToken);
    if (!hasToken) {
      setStatus("登入 session 已過期，請回管理頁重新登入後再上傳圖片。", "is-warning");
    }
  }

  function applyMediaItem(mediaItem) {
    const now = new Date().toISOString();
    media = [mediaItem, ...media.filter((item) => item.id !== mediaItem.id)];
    (mediaItem.usage || []).forEach((usage) => {
      if (usage.type === "restaurantCover" && usage.restaurantId) {
        restaurants = restaurants.map((restaurant) => (
          restaurant.id === usage.restaurantId
            ? { ...restaurant, coverImageId: mediaItem.id, updatedAt: now }
            : restaurant
        ));
      }
      if (usage.type === "restaurantOrder" && usage.restaurantId) {
        restaurants = restaurants.map((restaurant) => (
          restaurant.id === usage.restaurantId
            ? { ...restaurant, orderImageId: mediaItem.id, updatedAt: now }
            : restaurant
        ));
      }
      if (usage.type === "menuItem" && usage.menuItemId) {
        menus = menus.map((menu) => (
          menu.id === usage.menuItemId
            ? { ...menu, imageId: mediaItem.id, updatedAt: now }
            : menu
        ));
      }
    });
    TFoodDataStore.saveLocal("restaurants", restaurants);
    TFoodDataStore.saveLocal("menus", menus);
    TFoodDataStore.saveLocal("media", media);
    clearUploadForm();
    renderMediaGrid();
  }

  function refreshRemoteMedia() {
    if (!window.TFoodGoogleSheetsAdapter?.fetchSheet) return $.Deferred().resolve().promise();
    return window.TFoodGoogleSheetsAdapter.fetchSheet("media", { adminView: true })
      .then((remoteMedia) => {
        if (!Array.isArray(remoteMedia) || !remoteMedia.length) return;
        media = remoteMedia;
        TFoodDataStore.saveLocal("media", media);
        renderMediaGrid();
      })
      .catch(() => {});
  }

  function getFreshOrDefault(freshMethod, fallbackMethod) {
    const method = TFoodDataStore[freshMethod] || TFoodDataStore[fallbackMethod];
    return method();
  }

  function prepareUpload(file) {
    if (!mediaLimits.allowedTypes.includes(file.type)) {
      setStatus(`格式不支援：${file.type || "未知格式"}。`, "is-error");
      $file.val("");
      renderUploadPreview(null);
      return;
    }

    setStatus("正在讀取並自動壓縮圖片。", "");
    const reader = new FileReader();
    reader.onload = function () {
      const image = new Image();
      image.onload = function () {
        compressImage(file, image, reader.result)
          .done((payload) => {
            selectedFilePayload = payload;
            if (!$("#mediaAlt").val()) $("#mediaAlt").val(file.name.replace(/\.[^.]+$/, ""));
            renderUploadPreview(selectedFilePayload);
            const originalKb = Math.ceil(file.size / 1024);
            const compressionText = payload.wasCompressed
              ? `已從 ${originalKb} KB 壓縮為 ${payload.sizeKb} KB。`
              : `圖片大小 ${payload.sizeKb} KB，無需額外壓縮。`;
            setStatus(`${compressionText} 可上傳到媒體庫。`, "is-ok");
          })
          .fail((message) => {
            selectedFilePayload = null;
            setStatus(message || "圖片壓縮失敗，請換一張圖片。", "is-error");
            $file.val("");
            renderUploadPreview(null);
          });
      };
      image.onerror = function () {
        setStatus("圖片讀取失敗，請換一張圖片。", "is-error");
        $file.val("");
        renderUploadPreview(null);
      };
      image.src = reader.result;
    };
    reader.onerror = function () {
      setStatus("檔案讀取失敗，請重新選擇。", "is-error");
    };
    reader.readAsDataURL(file);
  }

  function compressImage(file, image, originalDataUrl) {
    const deferred = $.Deferred();
    const maxWidth = Number(mediaLimits.maxWidth || image.width || 1600);
    const maxHeight = Number(mediaLimits.maxHeight || image.height || 1200);
    const maxSizeKb = Number(mediaLimits.maxSizeKb || 1024);
    const originalSizeKb = Math.ceil(file.size / 1024);
    const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const compression = {
      enabled: true,
      mimeType: "image/jpeg",
      quality: 0.82,
      minQuality: 0.58,
      qualityStep: 0.08,
      ...(mediaLimits.compression || {})
    };

    const originalPayload = {
      fileName: file.name,
      mimeType: file.type,
      sizeKb: originalSizeKb,
      width: image.width,
      height: image.height,
      src: originalDataUrl,
      wasCompressed: false
    };

    if (!compression.enabled && isWithinLimits(originalPayload)) {
      return deferred.resolve(originalPayload).promise();
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      return deferred.reject("瀏覽器不支援圖片壓縮功能。").promise();
    }

    const outputMimeType = mediaLimits.allowedTypes.includes(compression.mimeType)
      ? compression.mimeType
      : "image/jpeg";
    if (outputMimeType === "image/jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);

    const candidates = [];
    let quality = Number(compression.quality || 0.82);
    const minQuality = Number(compression.minQuality || 0.58);
    const qualityStep = Number(compression.qualityStep || 0.08);

    function encodeNext() {
      encodeCanvas(canvas, outputMimeType, quality)
        .done((encoded) => {
          const payload = {
            fileName: replaceImageExtension(file.name, outputMimeType),
            mimeType: outputMimeType,
            sizeKb: encoded.sizeKb,
            width,
            height,
            src: encoded.dataUrl,
            wasCompressed: true
          };
          candidates.push(payload);

          if (isWithinLimits(payload)) {
            const bestPayload = chooseBestPayload(originalPayload, payload);
            deferred.resolve(bestPayload);
            return;
          }

          quality = Number((quality - qualityStep).toFixed(2));
          if (quality >= minQuality) {
            encodeNext();
            return;
          }

          const smallest = candidates.sort((a, b) => a.sizeKb - b.sizeKb)[0];
          deferred.reject(`壓縮後仍有 ${smallest?.sizeKb || 0} KB，超過限制 ${maxSizeKb} KB。請改用更小的圖片。`);
        })
        .fail(() => deferred.reject("圖片壓縮失敗，請換一張圖片。"));
    }

    encodeNext();
    return deferred.promise();
  }

  function encodeCanvas(canvas, mimeType, quality) {
    const deferred = $.Deferred();
    if (canvas.toBlob) {
      canvas.toBlob((blob) => {
        if (!blob) {
          deferred.reject();
          return;
        }
        const reader = new FileReader();
        reader.onload = function () {
          deferred.resolve({
            dataUrl: reader.result,
            sizeKb: Math.ceil(blob.size / 1024)
          });
        };
        reader.onerror = function () {
          deferred.reject();
        };
        reader.readAsDataURL(blob);
      }, mimeType, quality);
      return deferred.promise();
    }

    try {
      const dataUrl = canvas.toDataURL(mimeType, quality);
      deferred.resolve({
        dataUrl,
        sizeKb: estimateDataUrlSizeKb(dataUrl)
      });
    } catch (error) {
      deferred.reject(error);
    }
    return deferred.promise();
  }

  function chooseBestPayload(originalPayload, compressedPayload) {
    if (isWithinLimits(originalPayload) && originalPayload.sizeKb <= compressedPayload.sizeKb) {
      return originalPayload;
    }
    return compressedPayload;
  }

  function isWithinLimits(payload) {
    return payload.sizeKb <= Number(mediaLimits.maxSizeKb || Infinity)
      && payload.width <= Number(mediaLimits.maxWidth || Infinity)
      && payload.height <= Number(mediaLimits.maxHeight || Infinity);
  }

  function estimateDataUrlSizeKb(dataUrl) {
    const base64 = String(dataUrl || "").split(",")[1] || "";
    return Math.ceil((base64.length * 3 / 4) / 1024);
  }

  function replaceImageExtension(fileName, mimeType) {
    const extension = mimeType === "image/webp" ? "webp" : (mimeType === "image/png" ? "png" : "jpg");
    const baseName = String(fileName || "upload").replace(/\.[^.]+$/, "");
    return `${baseName}.${extension}`;
  }

  function renderUploadPreview(payload) {
    if (!payload?.src) {
      $("#mediaUploadPreview").html("<span>選擇圖片後預覽</span>");
      return;
    }
    $("#mediaUploadPreview").html(`<img src="${escapeHtml(payload.src)}" alt="${escapeHtml(payload.fileName)}">`);
  }

  function buildUploadUsage() {
    if (($("#mediaPublishMode").val() || "library") !== "applyNow") return [];
    const usageType = $("#mediaUsageType").val();
    const restaurantId = $("#mediaRestaurantId").val();
    const menuItemId = $("#mediaMenuItemId").val();
    if ((usageType === "restaurantCover" || usageType === "restaurantOrder") && restaurantId) {
      return [{ type: usageType, restaurantId }];
    }
    if (usageType === "menuItem" && restaurantId && menuItemId) {
      return [{ type: usageType, restaurantId, menuItemId }];
    }
    return [];
  }

  function renderUploadIntentFields() {
    const publishMode = $("#mediaPublishMode").val() || "library";
    const usageType = $("#mediaUsageType").val();
    $("#mediaApplyFields").prop("hidden", publishMode !== "applyNow");
    $("#mediaMenuField").prop("hidden", publishMode !== "applyNow" || usageType !== "menuItem");
    renderMenuOptions();
  }

  function renderMenuOptions() {
    const restaurantId = $("#mediaRestaurantId").val();
    const restaurantMenus = menus.filter((item) => item.restaurantId === restaurantId && item.isAvailable !== false);
    $("#mediaMenuItemId").html(restaurantMenus.length
      ? restaurantMenus.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name || item.id)} / $${Number(item.price || 0)}</option>`).join("")
      : `<option value="">此店家尚無菜單項目</option>`);
  }

  function renderMediaGrid() {
    const usageMap = getUsageMap();
    const sourceText = TFoodDataStore.describeCache ? `｜${TFoodDataStore.describeCache(["media", "restaurants", "menus"])}` : "";
    $("#mediaSummary").text(`${media.length} 張圖片｜${Object.keys(usageMap).length} 張正在被引用${sourceText}`);

    if (!media.length) {
      $grid.html(`<article class="media-library-card empty-state"><strong>尚無媒體</strong><p class="meta">上傳圖片後可套用到首頁店家卡片。</p></article>`);
      return;
    }

    $grid.html(media.map((item) => {
      const usages = usageMap[item.id] || [];
      const usageText = usages.length ? usages.join("、") : "已入媒體庫，尚未套用";
      const paths = getMediaPaths(item);
      const isPublic = hasPublicUsage(item) || usages.length > 0 || item.visibility === "public";
      return `
        <article class="media-library-card" data-id="${escapeHtml(item.id)}">
          ${renderMediaThumb(item)}
          <div class="media-library-body">
            <div>
              <strong>${escapeHtml(item.alt || item.fileName || item.id)}</strong>
              <p class="meta">${escapeHtml(item.fileName || item.id)}</p>
            </div>
            <div class="tag-row">
              <span class="tag">專案媒體</span>
              <span class="tag">${isPublic ? "公開使用中" : "私有入庫"}</span>
              <span class="tag">${escapeHtml(item.libraryStatus || (isPublic ? "applied" : "library"))}</span>
              <span class="tag">${escapeHtml(item.mimeType || "image/*")}</span>
              <span class="tag">${Number(item.width || 0)} x ${Number(item.height || 0)}</span>
              <span class="tag">${Number(item.sizeKb || 0)} KB</span>
            </div>
            <p class="meta compact-meta">${escapeHtml(usageText)}</p>
            <div class="media-path-box">
              ${paths.map((path) => `
                <div class="media-path-row">
                  <span>${escapeHtml(path.label)}</span>
                  ${path.href ? `<a href="${escapeHtml(path.href)}" target="_blank" rel="noopener">${escapeHtml(path.value)}</a>` : `<code>${escapeHtml(path.value)}</code>`}
                  <button class="media-copy-path" type="button" data-copy="${escapeHtml(path.copyValue)}">複製</button>
                </div>
              `).join("")}
            </div>
            <div class="admin-actions-row">
              <button class="btn ghost media-delete" type="button" data-id="${escapeHtml(item.id)}">刪除</button>
            </div>
          </div>
        </article>
      `;
    }).join(""));

    $grid.find(".media-delete").on("click", function () {
      deleteMedia($(this).data("id"));
    });
    $grid.find(".media-copy-path").on("click", function () {
      copyText($(this).data("copy"));
    });
  }

  function deleteMedia(mediaId) {
    const target = media.find((item) => item.id === mediaId);
    if (!target) return;
    const usageCount = countReferences(mediaId);
    const message = usageCount
      ? `確定刪除「${target.alt || target.fileName || mediaId}」？會同步移除 ${usageCount} 個引用。`
      : `確定刪除「${target.alt || target.fileName || mediaId}」？`;
    if (!confirmAction(message)) return;

    media = media.filter((item) => item.id !== mediaId);
    restaurants = restaurants.map((restaurant) => ({
      ...restaurant,
      coverImageId: restaurant.coverImageId === mediaId ? "" : restaurant.coverImageId,
      orderImageId: restaurant.orderImageId === mediaId ? "" : restaurant.orderImageId
    }));
    menus = menus.map((menu) => ({
      ...menu,
      imageId: menu.imageId === mediaId ? "" : menu.imageId
    }));

    TFoodDataStore.saveLocal("media", media);
    TFoodDataStore.saveLocal("restaurants", restaurants);
    TFoodDataStore.saveLocal("menus", menus);
    renderMediaGrid();
    renderRestaurantOptions();
    setStatus("圖片已刪除，相關首頁或菜單引用也已清除。", "is-ok");
  }

  function renderRestaurantOptions() {
    const options = ['<option value="">請選擇店家</option>']
      .concat(restaurants.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name || item.id)}</option>`));
    $("#mediaRestaurantId").html(options.join(""));
    renderUploadIntentFields();
  }

  function getUsageMap() {
    const map = {};
    restaurants.forEach((restaurant) => {
      if (restaurant.coverImageId) addUsage(map, restaurant.coverImageId, `${restaurant.name || restaurant.id}｜首頁`);
      if (restaurant.orderImageId) addUsage(map, restaurant.orderImageId, `${restaurant.name || restaurant.id}｜點餐`);
    });
    menus.forEach((menu) => {
      if (menu.imageId) addUsage(map, menu.imageId, `${menu.name || menu.id}｜菜單`);
    });
    media.forEach((item) => {
      (item.usage || []).forEach((usage) => {
        if (usage.restaurantId && !map[item.id]?.length) {
          const restaurant = restaurants.find((entry) => entry.id === usage.restaurantId);
          addUsage(map, item.id, `${restaurant?.name || usage.restaurantId}｜${formatUsageType(usage.type)}`);
        }
      });
    });
    return map;
  }

  function addUsage(map, mediaId, label) {
    if (!map[mediaId]) map[mediaId] = [];
    if (!map[mediaId].includes(label)) map[mediaId].push(label);
  }

  function countReferences(mediaId) {
    return restaurants.filter((item) => item.coverImageId === mediaId || item.orderImageId === mediaId).length
      + menus.filter((item) => item.imageId === mediaId).length;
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

    if (mediaChanged) TFoodDataStore.saveLocal("media", media);
    if (restaurantChanged) TFoodDataStore.saveLocal("restaurants", restaurants);
  }

  function shouldHydrateSeedMedia() {
    return false;
  }

  function renderLimitSummary() {
    $("#mediaLimitSummary").text(`自動壓縮｜${mediaLimits.maxSizeKb} KB｜${mediaLimits.maxWidth} x ${mediaLimits.maxHeight}`);
  }

  function mergeMediaLimits(nextLimits) {
    const merged = {
      ...mediaLimits,
      ...(nextLimits || {}),
      compression: {
        ...mediaLimits.compression,
        ...((nextLimits || {}).compression || {})
      }
    };
    return merged;
  }

  function clearUploadForm() {
    $("#mediaUploadForm")[0].reset();
    selectedFilePayload = null;
    renderUploadPreview(null);
    renderUploadIntentFields();
  }

  function resolveMediaSrc(src) {
    const value = String(src || "");
    if (!value || /^(https?:|data:|blob:)/i.test(value) || value.startsWith("../")) return value;
    return `../${value}`;
  }

  function renderMediaThumb(item) {
    const imageSrc = resolveMediaSrc(item.src);
    if (imageSrc) {
      return `
        <div class="media-library-image">
          <img src="${escapeHtml(imageSrc)}" alt="${escapeHtml(item.alt || item.fileName || "媒體圖片")}" loading="lazy">
        </div>
      `;
    }
    return `
      <div class="media-library-image is-empty">
        <span>${item.driveFileId ? "未公開" : "無預覽"}</span>
      </div>
    `;
  }

  function getMediaPaths(item) {
    const expectedDrivePath = item.expectedDrivePath || getExpectedDrivePath(item.usage || [], item.fileName || item.id);
    if (item.driveFileId || item.driveViewUrl) {
      return [
        {
          label: "Drive 資料夾",
          value: expectedDrivePath,
          copyValue: expectedDrivePath
        },
        {
          label: "Drive 檔案",
          value: item.driveViewUrl || `https://drive.google.com/file/d/${item.driveFileId}/view`,
          href: item.driveViewUrl || `https://drive.google.com/file/d/${item.driveFileId}/view`,
          copyValue: item.driveViewUrl || `https://drive.google.com/file/d/${item.driveFileId}/view`
        },
        {
          label: "圖片 URL",
          value: item.src || "未公開；套用為首頁、點餐或菜單圖片後才產生",
          href: /^(https?:)/i.test(String(item.src || "")) ? item.src : "",
          copyValue: item.src || ""
        },
        {
          label: "試算表",
          value: `Media → ${item.id}`,
          copyValue: `Google Sheets: Media row id=${item.id}`
        }
      ];
    }

    return [
      {
        label: "預計 Drive",
        value: expectedDrivePath,
        copyValue: expectedDrivePath
      },
      {
        label: "目前位置",
        value: item.localStoragePath || `localStorage → TFoodOrder:media → ${item.id}`,
        copyValue: item.localStoragePath || `localStorage → TFoodOrder:media → ${item.id}`
      },
      {
        label: "狀態",
        value: "尚未上傳到 Google Drive，GitHub Pages 不會使用此圖片",
        copyValue: "尚未上傳到 Google Drive，GitHub Pages 不會使用此圖片"
      }
    ];
  }

  function getExpectedDrivePath(usage, fileName, publishMode = "library") {
    const usageType = usage?.[0]?.type || "";
    const folderName = usageType === "menuItem"
      ? "menus"
      : (usageType === "restaurantCover" || usageType === "restaurantOrder" ? "restaurants" : "library");
    return `Google Drive / TFoodOrder_DB / 03_Uploads / ${folderName || publishMode} / ${fileName || ""}`.trim();
  }

  function hasPublicUsage(item) {
    return (item.usage || []).some((usage) => ["restaurantCover", "restaurantOrder", "menuItem"].includes(String(usage.type || "")));
  }

  function copyText(text) {
    const value = String(text || "");
    if (!value) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value)
        .then(() => {
          setStatus("路徑已複製。", "is-ok");
          UI.toast?.("路徑已複製。", "is-ok");
        })
        .catch(() => fallbackCopyText(value));
      return;
    }
    fallbackCopyText(value);
  }

  function fallbackCopyText(text) {
    const $input = $("<textarea>").val(text).attr("readonly", true).css({ position: "fixed", left: "-9999px" });
    $("body").append($input);
    $input[0].select();
    try {
      document.execCommand("copy");
      setStatus("路徑已複製。", "is-ok");
      UI.toast?.("路徑已複製。", "is-ok");
    } catch (error) {
      setStatus("複製失敗，請手動選取路徑。", "is-error");
    }
    $input.remove();
  }

  function formatUsageType(type) {
    if (type === "restaurantCover") return "首頁";
    if (type === "restaurantOrder") return "點餐";
    if (type === "menuItem") return "菜單";
    return "引用";
  }

  function setStatus(message, className) {
    if (UI.setStatus) {
      UI.setStatus($status, message, className);
      return;
    }
    $status.removeClass("is-ok is-error").addClass(className || "").text(message);
  }

  function confirmAction(message) {
    return UI.confirmAction ? UI.confirmAction(message) : window.confirm(message);
  }

  function normalizeResponse(response) {
    return Array.isArray(response?.[0]) ? response[0] : (Array.isArray(response) ? response : []);
  }

  function normalizeObject(response) {
    return Array.isArray(response?.[0]) ? response[0] : (response || {});
  }

  function normalizeSeed(tableName) {
    const seed = window.TFoodSeedData?.[tableName];
    return Array.isArray(seed) ? JSON.parse(JSON.stringify(seed)) : [];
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
