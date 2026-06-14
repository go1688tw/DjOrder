const TFoodNav = [
  { href: "pages/order.html", rootHref: "order.html", label: "今日訂餐", protected: false },
  { href: "pages/reviews.html", rootHref: "reviews.html", label: "餐飲評價", protected: false },
  { href: "pages/statistics.html", rootHref: "statistics.html", label: "數據統計", protected: false },
  { href: "pages/vote.html", rootHref: "vote.html", label: "投票", protected: false },
  { href: "pages/admin.html", rootHref: "admin.html", label: "管理", protected: false, newTab: true }
];

$(function initNav() {
  const UI = window.TFoodUI || {};
  const isPageFolder = location.pathname.includes("/pages/");
  const current = document.body.dataset.page || "";
  const isAdminPage = current === "admin";
  const params = new URLSearchParams(location.search);
  const isAdminEmbed = params.get("embed") === "admin";
  const isAdminFrame = params.get("frame") === "1";
  const protectedPages = ["menus", "today-restaurant", "daily-orders", "media", "edit-restaurant-images"];
  const adminHref = isPageFolder ? "admin.html" : "pages/admin.html";
  const homeHref = isPageFolder ? "../index.html" : "index.html";

  if (isAdminEmbed) {
    document.body.classList.add("admin-embed-page");
    if (isAdminFrame) {
      document.body.classList.add("admin-frame-page");
    }
  }

  if (isAdminEmbed) {
    $("#siteNav").empty().prop("hidden", true);
    return;
  }

  renderNav();
  $(window).on("tfood:auth-changed", renderNav);

  function renderNav() {
    if (isAdminPage && !TFoodAuth.isLoggedIn()) {
      $("#siteNav").empty().prop("hidden", true);
      return;
    }

    const links = isAdminPage ? "" : TFoodNav.map((item) => {
      const href = isPageFolder ? item.rootHref : item.href;
      const slug = href.split("/").pop().replace(".html", "") || "home";
      const active = current === slug || (current === "home" && item.label === "首頁") ? " is-active" : "";
      const protectedAttrs = item.protected ? " data-protected='true'" : "";
      const targetAttrs = item.newTab ? ` target="_blank" rel="noopener"` : "";
      return `<a class="nav-link${active}" href="${href}"${protectedAttrs}${targetAttrs}>${item.label}</a>`;
    }).join("");
    const authAction = renderAuthAction();
    const navToggle = isAdminPage ? "" : `
      <button class="nav-toggle" id="navToggle" type="button" aria-label="展開主選單" aria-expanded="false" aria-controls="navLinks">
        <span></span>
        <span></span>
        <span></span>
      </button>
    `;
    const linksPanel = `<div class="nav-links" id="navLinks">${links}${authAction}</div>`;

    $("#siteNav").prop("hidden", false).css("display", "").html(`
      <div class="nav-head">
        <a class="nav-brand" href="${homeHref}"${isAdminPage ? ` target="_blank" rel="noopener"` : ""}>德鍵中餐</a>
        ${isAdminPage ? `<div class="nav-admin-shortcuts" id="adminNavShortcuts" aria-label="功能捷徑"></div>` : ""}
        ${navToggle}
      </div>
      ${linksPanel}
    `);

    bindNavEvents();
  }

  function bindNavEvents() {
    $("#navToggle").off("click.tfoodNav").on("click.tfoodNav", function () {
      const isOpen = $("#siteNav").toggleClass("is-open").hasClass("is-open");
      $(this).attr("aria-expanded", String(isOpen)).attr("aria-label", isOpen ? "收合主選單" : "展開主選單");
    });

    $("#siteNav").off("click.tfoodNavProtected").on("click.tfoodNavProtected", "a[data-protected='true']", function (event) {
      event.preventDefault();
      location.href = adminHref;
    });

    $("#logoutButton").off("click.tfoodNav").on("click.tfoodNav", function () {
      TFoodAuth.logout();
      if (isAdminPage) {
        location.href = location.pathname;
        return;
      }
      if (protectedPages.includes(current)) {
        location.href = homeHref;
        return;
      }
      renderNav();
    });
  }

  if (protectedPages.includes(current) && !TFoodAuth.isLoggedIn()) {
    location.href = adminHref;
  }

  function renderAuthAction() {
    if (!window.TFoodAuth || !TFoodAuth.isLoggedIn()) return "";
    const user = TFoodAuth.getDecodedPayload();
    const displayName = getDisplayName(user);
    return `<span class="nav-user-chip" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span><button class="nav-link nav-auth-btn" id="logoutButton" type="button">登出</button>`;
  }

  function getDisplayName(user) {
    const rawName = String(user?.displayName || user?.username || "").trim();
    if (!rawName || rawName.toLowerCase() === "admin") return "管理者";
    return rawName;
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
