$(function () {
  let activeWorkspaceId = "overview";

  const adminTree = [
    {
      id: "daily",
      title: "每日作業",
      children: [
        {
          id: "today",
          title: "本日餐飲",
          href: "today-restaurant.html",
          icon: "今"
        },
        {
          id: "orders",
          title: "每日訂餐",
          href: "daily-orders.html",
          icon: "訂"
        }
      ]
    },
    {
      id: "content",
      title: "內容管理",
      children: [
        {
          id: "menus",
          title: "店家與菜單",
          href: "menus.html",
          icon: "店"
        },
        {
          id: "images",
          title: "替換圖片",
          href: "edit-restaurant-images.html",
          icon: "圖"
        },
        {
          id: "media",
          title: "媒體庫",
          href: "media.html",
          icon: "庫"
        }
      ]
    },
  ];

  renderAuthState();

  $("#adminLoginForm").on("submit", async function (event) {
    event.preventDefault();
    const username = String($("#adminUsername").val() || "").trim();
    const password = String($("#adminPassword").val() || "");
    if (!username || !password) {
      setLoginStatus("請輸入帳號與密碼。", "is-error");
      return;
    }

    setLoginStatus("正在驗證帳號密碼。", "");
    try {
      await TFoodAuth.confirmPassword(password, username);
      $("#adminPassword").val("");
      $(window).trigger("tfood:auth-changed");
      renderAuthState();
      setLoginStatus("登入成功。", "is-ok");
    } catch (error) {
      setLoginStatus(error.message || "登入失敗。", "is-error");
    }
  });

  $("#adminFrameOpenLink").on("click", function (event) {
    const pageHref = $(this).attr("href");
    if (!pageHref || pageHref === "#") return;
    event.preventDefault();
    window.open(pageHref, "_blank", "noopener");
  });

  function renderAuthState() {
    const user = TFoodAuth.getDecodedPayload();
    if (!user) {
      $("#adminLoginPanel").prop("hidden", false);
      $("#adminTreeSidebar").prop("hidden", true);
      $("#adminDashboardPanel").prop("hidden", true);
      return;
    }

    $("#adminLoginPanel").prop("hidden", true);
    $("#adminTreeSidebar").prop("hidden", false);
    $("#adminDashboardPanel").prop("hidden", false);
    $("main.admin-shell-layout").addClass("is-sidebar-collapsed");
    $("#adminWelcomeTitle").text(getDisplayName(user));
    $("#adminDashboardStatus").text("");
    renderAdminTree();
    renderNavShortcuts();
    const initialTarget = findItemById(location.hash.replace("#", "")) || { section: "overview", id: "overview", title: "管理功能" };
    openAdminItem(initialTarget);
  }

  function renderAdminTree() {
    $("#adminTreeNav").html(adminTree.map((group) => `
      <details class="admin-tree-group" open>
        <summary aria-label="${escapeHtml(group.title)}"></summary>
        <div class="admin-tree-children">
          ${group.children.map((item) => renderTreeItem(item)).join("")}
        </div>
      </details>
    `).join(""));

    $("#adminTreeNav").find("[data-admin-section], [data-admin-href]").on("click", function () {
      const item = findItemById($(this).data("admin-id"));
      if (item) openAdminItem(item);
    });
  }

  function renderTreeItem(item) {
    if (item.href) {
      return `
        <button class="admin-tree-item" type="button" data-admin-id="${escapeHtml(item.id)}" data-admin-href="${escapeHtml(item.href)}" aria-label="${escapeHtml(item.title)}" title="${escapeHtml(item.title)}">
          <span aria-hidden="true">${escapeHtml(item.icon || item.title.slice(0, 1))}</span>
        </button>
      `;
    }

    return `
      <button class="admin-tree-item" type="button" data-admin-id="${escapeHtml(item.id)}" data-admin-section="${escapeHtml(item.section)}" aria-label="${escapeHtml(item.title)}" title="${escapeHtml(item.title)}">
        <span aria-hidden="true">${escapeHtml(item.icon || item.title.slice(0, 1))}</span>
      </button>
    `;
  }

  function renderNavShortcuts() {
    const links = adminTree.flatMap((group) => group.children).filter((item) => item.href);
    $("#adminDashboardGrid").empty();
    $("#adminNavShortcuts").html(links.map((item) => `
      <a class="nav-shortcut-link" href="${escapeHtml(item.href)}" data-admin-id="${escapeHtml(item.id)}" data-admin-href="${escapeHtml(item.href)}" title="${escapeHtml(item.title)}">
        <span aria-hidden="true">${escapeHtml(item.icon || item.title.slice(0, 1))}</span>
        <b>${escapeHtml(item.title)}</b>
      </a>
    `).join(""));

    $("#adminNavShortcuts").find("[data-admin-href]").on("click", function (event) {
      event.preventDefault();
      const item = findItemById($(this).data("admin-id"));
      if (item) openAdminItem(item);
    });
  }

  function openAdminItem(item) {
    activeWorkspaceId = item.id || item.section || "overview";
    if (item.href) {
      showFrame(item);
    } else {
      showSection(item.section || "overview", item);
    }
    if (activeWorkspaceId !== "overview") {
      history.replaceState(null, "", `#${activeWorkspaceId}`);
    } else {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  function showSection(sectionName, item) {
    const target = sectionName || "overview";
    $(".admin-console-section, .admin-console-frame-section").prop("hidden", true);
    $(`[data-admin-section="${escapeSelector(target)}"]`).prop("hidden", false);
    $("#adminWelcomeTitle").text(sectionName === "overview" ? "管理功能" : (item?.title || "功能"));
    setActiveTreeItem(activeWorkspaceId);
  }

  function showFrame(item) {
    const src = withEmbedParam(item.href, true);
    const openHref = withEmbedParam(item.href, false);
    $(".admin-console-section, .admin-console-frame-section").prop("hidden", true);
    $(`[data-admin-section="frame"]`).prop("hidden", false);
    $("#adminFrameTitle").text(item.title || "功能");
    $("#adminFrameOpenLink").attr("href", openHref);
    if ($("#adminWorkspaceFrame").attr("src") !== src) {
      $("#adminWorkspaceFrame").attr("src", src);
    }
    setActiveTreeItem(item.id);
  }

  function setActiveTreeItem(id) {
    $(".admin-tree-item").removeClass("is-active");
    $(".nav-shortcut-link").removeClass("is-active");
    $(`.admin-tree-item[data-admin-id="${escapeSelector(id)}"]`).addClass("is-active");
    $(`.nav-shortcut-link[data-admin-id="${escapeSelector(id)}"]`).addClass("is-active");
  }

  function withEmbedParam(href, isFrame) {
    const url = new URL(href, location.href);
    url.searchParams.set("embed", "admin");
    if (isFrame) {
      url.searchParams.set("frame", "1");
    } else {
      url.searchParams.delete("frame");
    }
    return `${url.pathname.split("/").pop()}${url.search}${url.hash}`;
  }

  function findItemById(id) {
    if (!id) return null;
    const items = adminTree.flatMap((group) => group.children);
    return items.find((item) => item.id === id || item.section === id) || null;
  }

  function setLoginStatus(message, className) {
    $("#adminLoginStatus").removeClass("is-ok is-error");
    if (className) $("#adminLoginStatus").addClass(className);
    $("#adminLoginStatus").text(message);
  }

  function getDisplayName(user) {
    const rawName = String(user?.displayName || user?.username || "").trim();
    if (!rawName || rawName.toLowerCase() === "admin") return "管理者";
    return rawName;
  }

  function escapeSelector(value) {
    if (window.CSS?.escape) return CSS.escape(String(value));
    return String(value).replace(/["\\]/g, "\\$&");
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
