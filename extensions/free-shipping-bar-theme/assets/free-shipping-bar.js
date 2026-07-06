(function () {
  if (window.location.hostname.includes("admin.shopify.com")) return;
  if (window.__fsbInitialized) return;
  window.__fsbInitialized = true;

  const DISMISS_PREFIX = "fsb-dismissed-";
  const MOUNT_PREFIX = "fsb-mounted-";
  const DRAWER_BAR_ID = "fsb-cart-drawer-bar";
  const VALID_CART_POSITIONS = new Set(["above_summary", "inside_summary", "above_checkout", "below_checkout", "below_cart_title"]);
  const DEFAULT_ACCENT_COLOR = "#6D28D9";
  const FALLBACK_PROGRESS_BORDER = "#DDD6FE";
  const SUCCESS_PROGRESS_GRADIENT = "linear-gradient(90deg, #16A34A, #22C55E)";
  const SUCCESS_PROGRESS_BORDER = "#BBF7D0";
  const INTERNAL_REQUEST_HEADER = "X-Free-Shipping-Bar-Request";
  const SETTINGS_CACHE_TTL = 15000;
  const SETTINGS_FORCE_REFRESH_INTERVAL = 5000;
  const formatterCache = new Map();
  const settingsCache = new Map();
  let cartPromise = null;
  let refreshTimer = null;
  let refreshFrame = null;
  let drawerObserver = null;
  let drawerObserverTimer = null;
  let isRenderingDrawer = false;
  let latestDrawerRender = null;

  function cleanCssValue(value, fallback) {
    const text = String(value || "").trim();
    if (!text || /[;"{}<>]/.test(text)) return fallback;
    return text;
  }

  function getAccentColor(settings) {
    return cleanCssValue(settings && settings.appearance && settings.appearance.accentColor, DEFAULT_ACCENT_COLOR);
  }

  function getCacheBustedUrl(url) {
    try {
      const nextUrl = new URL(url, window.location.origin);
      nextUrl.searchParams.set("_fsb_t", String(Date.now()));
      return nextUrl.toString();
    } catch (_error) {
      const separator = url.indexOf("?") === -1 ? "?" : "&";
      return url + separator + "_fsb_t=" + Date.now();
    }
  }

  function getRequestUrl(input) {
    if (input && typeof input === "object" && input.url) return input.url;
    return input;
  }

  function hasInternalHeader(headers) {
    if (!headers) return false;
    if (typeof Headers !== "undefined" && headers instanceof Headers) {
      return headers.get(INTERNAL_REQUEST_HEADER) === "1";
    }
    if (Array.isArray(headers)) {
      return headers.some(function (header) {
        return String(header[0]).toLowerCase() === INTERNAL_REQUEST_HEADER.toLowerCase() && String(header[1]) === "1";
      });
    }
    return String(headers[INTERNAL_REQUEST_HEADER] || headers[INTERNAL_REQUEST_HEADER.toLowerCase()] || "") === "1";
  }

  function isInternalFetch(input, init) {
    return hasInternalHeader(init && init.headers) || hasInternalHeader(input && input.headers);
  }

  function hexToRgb(color) {
    const match = String(color || "").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!match) return null;

    const hex = match[1].length === 3
      ? match[1].split("").map(function (value) { return value + value; }).join("")
      : match[1];

    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }

  function getSchemaSettings(node) {
    return {
      id: node.dataset.id || "default",
      enabled: node.dataset.enabled !== "false",
      settingsUrl: node.dataset.settingsUrl || "",
      currency: node.dataset.currency || "USD",
      goalAmount: Number(node.dataset.goalAmount || 50),
      messageTemplate: node.dataset.messageTemplate || "Spend {remaining_amount} more to unlock free shipping",
      successMessage: node.dataset.successMessage || "Free shipping unlocked!",
      subtextTemplate: node.dataset.subtextTemplate || "Add {remaining_amount} more to  shipping!",
      successSubtext: node.dataset.successSubtext || "Your order now qualifies for free shipping.",
      fontSize: node.dataset.fontSize || "14px",
      fontFamily: node.dataset.fontFamily || "Inter",
      cartPagePosition: node.dataset.cartPagePosition || "above_checkout",
      appearance: {
        backgroundColor: node.dataset.backgroundColor || "#FFFFFF",
        accentColor: node.dataset.accentColor || "#6D28D9",
        textColor: node.dataset.textColor || "#111827",
        borderRadius: node.dataset.borderRadius || "16px",
      },
      placements: {
        topBar: node.dataset.topBar === "true",
        productPage: node.dataset.productPage === "true",
        cartPage: node.dataset.cartPage === "true",
        cartDrawer: node.dataset.cartDrawer === "true",
      },
    };
  }

  function normalizeExternalSettings(raw) {
    if (!raw) return null;

    return {
      enabled: raw.enabled,
      currency: raw.currency,
      goalAmount: Number(raw.goalAmount || 50),
      messageTemplate: raw.messageTemplate || raw.progressMessage,
      successMessage: raw.successMessage || raw.unlockedMessage,
      subtextTemplate: raw.subtextTemplate,
      successSubtext: raw.successSubtext,
      fontSize: raw.appearance && raw.appearance.fontSize,
      fontFamily: raw.appearance && raw.appearance.fontFamily,
      cartPagePosition: raw.cartPagePosition,
      appearance: raw.appearance
        ? {
            backgroundColor: raw.appearance.backgroundColor,
            accentColor: raw.appearance.accentColor,
            textColor: raw.appearance.textColor,
            borderRadius: raw.appearance.borderRadius,
          }
        : null,
      placements: raw.placements
        ? {
            topBar: raw.placements.topBar,
            productPage: raw.placements.productPage,
            cartPage: raw.placements.cartPage,
            cartDrawer: raw.placements.cartDrawer,
          }
        : null,
    };
  }

  function getSavedDashboardSettings() {
    return window.__FREE_SHIPPING_BAR_SETTINGS__ || null;
  }

  function getSettings(node, externalSettings) {
    const schemaSettings = getSchemaSettings(node);
    const savedSettings = normalizeExternalSettings(externalSettings || getSavedDashboardSettings());

    const settings = {
      ...schemaSettings,
      ...savedSettings,
      appearance: {
        ...schemaSettings.appearance,
        ...(savedSettings && savedSettings.appearance ? savedSettings.appearance : {}),
      },
      placements: {
        ...schemaSettings.placements,
        ...(savedSettings && savedSettings.placements ? savedSettings.placements : {}),
      },
    };

    settings.goalAmount = Number(settings.goalAmount || 50);
    settings.cartPagePosition = VALID_CART_POSITIONS.has(settings.cartPagePosition)
      ? settings.cartPagePosition
      : "above_checkout";

    return settings;
  }

  function fetchExternalSettings(node, forceRefresh) {
    const url = node.dataset.settingsUrl;
    if (!url) return Promise.resolve(null);

    const now = Date.now();
    const cached = settingsCache.get(url);
    const canUseCache = cached
      && cached.expiresAt > now
      && (!forceRefresh || now - cached.fetchedAt < SETTINGS_FORCE_REFRESH_INTERVAL);

    if (canUseCache) {
      return cached.promise;
    }

    const promise = fetch(getCacheBustedUrl(url), {
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(function (response) {
        if (!response.ok) return null;
        return response.json();
      })
      .catch(function () {
        return null;
      });

    settingsCache.set(url, {
      promise: promise,
      fetchedAt: now,
      expiresAt: now + SETTINGS_CACHE_TTL,
    });

    return promise;
  }

  function fetchCart(forceRefresh) {
    if (forceRefresh) cartPromise = null;

    if (!cartPromise) {
      cartPromise = fetch("/cart.js", {
        headers: {
          Accept: "application/json",
          [INTERNAL_REQUEST_HEADER]: "1",
        },
      })
        .then(function (response) {
          return response.json();
        })
        .catch(function () {
          return { total_price: 0, currency: "USD", item_count: 0 };
        });
    }

    return cartPromise;
  }

  function formatMoney(amountCents, currencyCode) {
    const key = currencyCode || "USD";

    if (!formatterCache.has(key)) {
      formatterCache.set(
        key,
        new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: key,
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        }),
      );
    }

    return formatterCache.get(key).format((Number(amountCents) || 0) / 100);
  }

  function toCents(amount) {
    return Math.round((Number(amount) || 0) * 100);
  }

  function calculateProgress(cartTotal, goalAmount) {
    const safeGoal = Number(goalAmount) > 0 ? Number(goalAmount) : 1;
    const total = Math.max(Number(cartTotal) || 0, 0);
    const percent = Math.min(Math.round((total / safeGoal) * 100), 100);
    const remaining = Math.max(safeGoal - total, 0);

    return {
      total: total,
      goal: safeGoal,
      percent: percent,
      remaining: remaining,
      unlocked: total >= safeGoal,
    };
  }

  function getProgressGradient(percent, unlocked, accentColor) {
    if (unlocked || percent >= 100) return SUCCESS_PROGRESS_GRADIENT;

    const safeAccent = cleanCssValue(accentColor, DEFAULT_ACCENT_COLOR);
    return "linear-gradient(90deg, " + safeAccent + ", " + safeAccent + ")";
  }

  function getProgressBorder(percent, unlocked, accentColor) {
    if (unlocked || percent >= 100) return SUCCESS_PROGRESS_BORDER;

    const rgb = hexToRgb(accentColor);
    if (!rgb) return FALLBACK_PROGRESS_BORDER;

    return "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", 0.34)";
  }

  function applyTemplate(template, values) {
    return String(template || "").replace(
      /(\{\{\s*(remaining|goal|cart_total|remaining_amount|goal_amount)\s*\}\}|\{(remaining|goal|cart_total|remaining_amount|goal_amount)\})/gi,
      function (_, _full, liquidKey, braceKey) {
        const key = liquidKey || braceKey;
        return values[key] || "";
      },
    );
  }

  function buildState(settings, cart) {
    const cartTotal = Math.max(Number(cart.total_price || 0) / 100, 0);
    const currencyCode = cart.currency || settings.currency || "USD";
    const progress = calculateProgress(cartTotal, settings.goalAmount);
    const accentColor = getAccentColor(settings);
    const values = {
      remaining_amount: formatMoney(toCents(progress.remaining), currencyCode),
      cart_total: formatMoney(toCents(progress.total), currencyCode),
      goal_amount: formatMoney(toCents(progress.goal), currencyCode),
      goal: formatMoney(toCents(progress.goal), currencyCode),
    };

    return {
      currencyCode: currencyCode,
      progressPercent: progress.percent,
      unlocked: progress.unlocked,
      message: progress.unlocked
        ? applyTemplate(settings.successMessage, values)
        : applyTemplate(settings.messageTemplate, values),
      subtext: progress.unlocked
        ? settings.successSubtext
        : applyTemplate(settings.subtextTemplate, values),
      values: values,
      accentColor: accentColor,
      gradient: getProgressGradient(progress.percent, progress.unlocked, accentColor),
      borderColor: getProgressBorder(progress.percent, progress.unlocked, accentColor),
    };
  }

  function getBarStyle(settings, state) {
    return [
      "--fsb-bg:" + settings.appearance.backgroundColor,
      "--fsb-text:" + settings.appearance.textColor,
      "--fsb-accent:" + state.accentColor,
      "--fsb-radius:" + (settings.appearance.borderRadius || "16px"),
      "--fsb-font-size:" + (settings.fontSize || "14px"),
      "--fsb-font-family:" + (settings.fontFamily || "Inter"),
      "--fsb-progress-percent:" + state.progressPercent + "%",
      "--fsb-progress-gradient:" + state.gradient,
      "--fsb-progress-border:" + state.borderColor,
    ].join("; ");
  }

  function renderProgressTrack(state, modifier) {
    const fillClass = "fsb-progress-fill" + (state.progressPercent > 0 ? " fsb-progress-fill--visible" : "");

    return (
      '<div class="fsb-progress-track' +
      (modifier ? " " + modifier : "") +
      '" aria-hidden="true"><div class="' +
      fillClass +
      '" data-fsb-progress="' +
      state.progressPercent +
      '" style="--fsb-inline-progress:' +
      state.progressPercent +
      "%;--fsb-inline-gradient:" +
      state.gradient +
      ";width:" +
      state.progressPercent +
      "%;background:" +
      state.gradient +
      ';"><span class="fsb-progress-fill__guard">&nbsp;</span></div></div>'
    );
  }

  function renderTopBar(settings, state) {
    return [
      '<div class="fsb-bar fsb-bar--top" style="' + getBarStyle(settings, state) + '">',
      '<span class="fsb-topbar__icon" aria-hidden="true"></span>',
      '<p class="fsb-topbar__message">' + state.message + "</p>",
      renderProgressTrack(state, "fsb-progress-track--top"),
      '<p class="fsb-topbar__amount">' + state.values.cart_total + " / " + state.values.goal_amount + "</p>",
      '<button class="fsb-topbar__dismiss" type="button" data-fsb-dismiss="' + settings.id + '" aria-label="Dismiss free shipping bar"></button>',
      "</div>",
    ].join("");
  }

  function renderCard(settings, state, variant) {
    const className =
      variant === "drawer"
        ? "fsb-bar fsb-bar--card fsb-bar--drawer"
        : variant === "product"
          ? "fsb-bar fsb-bar--card fsb-bar--product"
          : variant === "inline"
            ? "fsb-bar fsb-bar--card fsb-bar--inline"
            : "fsb-bar fsb-bar--card fsb-bar--cart";

    return [
      '<div class="' + className + '" style="' + getBarStyle(settings, state) + '">',
      '<div class="fsb-card__header">',
      '<span class="fsb-card__icon" aria-hidden="true"></span>',
      '<div class="fsb-card__copy">',
      '<p class="fsb-card__title">' + state.message + "</p>",
      (state.subtext ? '<p class="fsb-card__subtext">' + state.subtext + "</p>" : ""),
      "</div>",
      "</div>",
      renderProgressTrack(state, variant === "drawer" ? "fsb-progress-track--compact" : ""),
      '<div class="fsb-card__amounts"><span>' + state.values.cart_total + "</span><span>" + state.values.goal_amount + " goal</span></div>",
      "</div>",
    ].join("");
  }

  function createMount(id, className) {
    let node = document.getElementById(id);
    if (!node) {
      node = document.createElement("div");
      node.id = id;
    }
    node.className = className;
    return node;
  }

  function removeMount(id) {
    const node = document.getElementById(id);
    if (node) node.remove();
  }

  function mountBefore(referenceNode, mount) {
    if (referenceNode && referenceNode.parentNode && mount !== referenceNode.previousSibling) {
      referenceNode.parentNode.insertBefore(mount, referenceNode);
    }
  }

  function mountAfter(referenceNode, mount) {
    if (referenceNode && referenceNode.parentNode && mount !== referenceNode.nextSibling) {
      referenceNode.parentNode.insertBefore(mount, referenceNode.nextSibling);
    }
  }

  function mountInside(host, mount, prepend) {
    if (!host) return;
    if (prepend) {
      if (host.firstChild !== mount) host.insertBefore(mount, host.firstChild);
      return;
    }
    if (mount.parentNode !== host) host.appendChild(mount);
  }

  function findFirst(selectors) {
    for (const selector of selectors) {
      const found = document.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  function matchesCartPage() {
    return document.body.classList.contains("template-cart") || window.location.pathname === "/cart";
  }

  function matchesProductPage() {
    return document.body.classList.contains("template-product") || window.location.pathname.indexOf("/products/") !== -1;
  }

  function getProductHost() {
    return findFirst([
      '[data-product-info-container]',
      ".product__info-wrapper",
      ".product__info-container",
      "product-info",
      'form[action*="/cart/add"]',
    ]);
  }

  function getCartPageTarget(position) {
    const title = findFirst([
      ".cart__warnings + .title-wrapper-with-link",
      ".title-wrapper-with-link",
      "cart-items .title",
      ".cart-items .title",
    ]);
    const summary = findFirst([".cart__footer", ".cart__blocks", ".cart__summary", ".cart-footer"]);
    const checkout = findFirst([".cart__ctas", ".cart__checkout-button", 'button[name="checkout"]']);

    if (position === "below_cart_title" && title) return { type: "after", node: title };
    if (position === "above_summary" && summary) return { type: "before", node: summary };
    if (position === "inside_summary" && summary) return { type: "prepend", node: summary };
    if (position === "below_checkout" && checkout) return { type: "after", node: checkout };
    if (checkout) return { type: "before", node: checkout };
    if (summary) return { type: "prepend", node: summary };
    if (title) return { type: "after", node: title };

    const main = document.querySelector("main");
    return main ? { type: "prepend", node: main } : null;
  }

  function getCartDrawerCandidates() {
    const selectors = [
      "cart-drawer",
      "#CartDrawer",
      ".cart-drawer",
      '[id*="CartDrawer"]',
      ".drawer",
    ];
    const candidates = [];

    selectors.forEach(function (selector) {
      document.querySelectorAll(selector).forEach(function (node) {
        if (!isCartDrawerCandidate(node)) return;
        if (!candidates.includes(node)) candidates.push(node);
      });
    });

    return candidates.filter(function (candidate) {
      return !candidates.some(function (other) {
        return other !== candidate
          && other.contains(candidate)
          && isBetterDrawerRoot(other, candidate);
      });
    });
  }

  function isCartDrawerCandidate(node) {
    if (!node || node === document.body || node === document.documentElement) return false;
    if (isDrawerFooterNode(node)) return false;

    const identity = String((node.id || "") + " " + (node.className || "") + " " + node.tagName).toLowerCase();
    const looksLikeDrawer = /cart-drawer|cartdrawer|drawer/.test(identity);
    if (!looksLikeDrawer) return false;

    return Boolean(
      node.querySelector(".drawer__header, .cart-drawer__header, cart-drawer-items, .cart-drawer__items, .cart-items, form[action*='/cart'], form[action*=\"/cart\"]")
      || node.matches("cart-drawer, #CartDrawer, .cart-drawer"),
    );
  }

  function isBetterDrawerRoot(parent, child) {
    if (parent.matches("cart-drawer")) return true;
    if (parent.id === "CartDrawer" && child.matches(".drawer__inner, form")) return true;
    return parent.matches(".cart-drawer") && child.matches(".drawer__inner, form");
  }

  function isDrawerFooterNode(node) {
    return Boolean(
      node
      && node.matches
      && (
        node.matches(".cart-drawer__footer, .drawer__footer, .cart__footer, .cart-footer, .cart__ctas, [class*='checkout']")
        || node.closest(".cart-drawer__footer, .drawer__footer, .cart__footer, .cart-footer, .cart__ctas")
      )
    );
  }

  function nodeTouchesCartDrawer(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.matches && (node.matches("#" + DRAWER_BAR_ID + ", [data-fsb-placement='cart-drawer']") || isCartDrawerCandidate(node))) {
      return true;
    }
    if (node.closest) {
      const drawer = node.closest("cart-drawer, #CartDrawer, .cart-drawer, [id*='CartDrawer'], .drawer");
      if (drawer && isCartDrawerCandidate(drawer)) return true;
    }
    return Boolean(
      node.querySelector
      && node.querySelector("cart-drawer, #CartDrawer, .cart-drawer, [id*='CartDrawer'], cart-drawer-items, .cart-drawer__items, .cart-items, #" + DRAWER_BAR_ID + ", [data-fsb-placement='cart-drawer']")
    );
  }

  function isVisibleDrawer(drawer) {
    if (!drawer || !drawer.getBoundingClientRect) return false;
    if (drawer.getAttribute("aria-hidden") === "true") return false;
    const rect = drawer.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getActiveCartDrawer(drawers) {
    if (!drawers.length) return null;

    return drawers.find(function (drawer) {
      return drawer.matches("[open], .active, .is-open, .open, .animate")
        || drawer.getAttribute("aria-hidden") === "false";
    }) || drawers.find(isVisibleDrawer) || drawers[0];
  }

  function getDrawerInsertionTarget(drawer) {
    const header = drawer.querySelector(".drawer__header, .cart-drawer__header, [class*='drawer__header']");
    if (header && !isDrawerFooterNode(header)) return { type: "after", node: header };

    const items = drawer.querySelector("cart-drawer-items, .cart-drawer__items, .drawer__contents, .cart-items, form[action*='/cart'], form[action*=\"/cart\"]");
    if (items && !isDrawerFooterNode(items)) return { type: "before", node: items };

    const content = drawer.querySelector(".drawer__inner, .cart-drawer__content, .drawer__contents, form[action*='/cart'], form[action*=\"/cart\"]") || drawer;
    if (content && !isDrawerFooterNode(content)) return { type: "prepend", node: content };

    return null;
  }

  function getExistingDrawerBar(drawer) {
    return drawer.querySelector("#" + DRAWER_BAR_ID + ", [data-fsb-placement='cart-drawer'], .fsb-mounted--drawer");
  }

  function placeDrawerBarAtTarget(target, mount) {
    if (target.type === "after") {
      mountAfter(target.node, mount);
      return;
    }
    if (target.type === "before") {
      mountBefore(target.node, mount);
      return;
    }
    mountInside(target.node, mount, true);
  }

  function getDrawerOwnedBars(drawer) {
    const selectors = [
      "#" + DRAWER_BAR_ID,
      '[data-fsb-placement="cart-drawer"]',
      ".fsb-mounted--drawer",
      "[id^='" + MOUNT_PREFIX + "'][id*='-drawer-']",
      ".fsb-free-shipping-bar",
    ];
    const bars = [];

    selectors.forEach(function (selector) {
      drawer.querySelectorAll(selector).forEach(function (node) {
        if (!bars.includes(node)) bars.push(node);
      });
    });

    return bars;
  }

  function cleanupCartDrawerBars(drawer, keepNode) {
    getDrawerOwnedBars(drawer).forEach(function (bar) {
      if (bar === keepNode || (bar.contains && bar.contains(keepNode))) return;
      bar.remove();
    });
  }

  function cleanupAllCartDrawerBars(keepNode) {
    const drawers = getCartDrawerCandidates();

    drawers.forEach(function (drawer) {
      cleanupCartDrawerBars(drawer, keepNode);
    });

    document.querySelectorAll("#" + DRAWER_BAR_ID + ", [data-fsb-placement='cart-drawer'], .fsb-mounted--drawer").forEach(function (bar) {
      if (keepNode && (bar === keepNode || (bar.contains && bar.contains(keepNode)))) return;
      if (drawers.some(function (drawer) { return drawer.contains(bar); })) return;
      bar.remove();
    });
  }

  function isDismissed(settings) {
    try {
      return window.sessionStorage.getItem(DISMISS_PREFIX + settings.id) === "1";
    } catch (_error) {
      return false;
    }
  }

  function renderTopPlacement(settings, state) {
    const id = MOUNT_PREFIX + settings.id + "-top";
    if (!settings.enabled || !settings.placements.topBar || isDismissed(settings)) {
      removeMount(id);
      return;
    }

    const mount = createMount(id, "fsb-mounted fsb-mounted--top");
    mount.innerHTML = renderTopBar(settings, state);
    mountInside(document.body, mount, true);
  }

  function renderCartPlacement(settings, state) {
    const id = MOUNT_PREFIX + settings.id + "-cart";
    if (!settings.enabled || !settings.placements.cartPage || !matchesCartPage()) {
      removeMount(id);
      return;
    }

    const target = getCartPageTarget(settings.cartPagePosition);
    if (!target) return;

    const positionClass = "fsb-mounted fsb-mounted--cart fsb-mounted--cart-" + settings.cartPagePosition.replace(/_/g, "-");
    const mount = createMount(id, positionClass);
    mount.className = positionClass;
    mount.innerHTML = renderCard(settings, state, "cart");

    if (target.type === "after") return mountAfter(target.node, mount);
    if (target.type === "before") return mountBefore(target.node, mount);
    mountInside(target.node, mount, true);
  }

  function renderOrUpdateDrawerPlacement(settings, state) {
    const drawers = getCartDrawerCandidates();

    if (!settings.enabled || !settings.placements.cartDrawer) {
      cleanupAllCartDrawerBars();
      return;
    }

    const drawer = getActiveCartDrawer(drawers);
    if (!drawer) {
      return;
    }

    const target = getDrawerInsertionTarget(drawer);
    if (!target) return;

    let mount = getExistingDrawerBar(drawer);
    if (!mount) {
      mount = document.createElement("div");
    }

    isRenderingDrawer = true;

    try {
      mount.id = DRAWER_BAR_ID;
      mount.className = "fsb-mounted fsb-mounted--drawer fsb-cart-drawer-bar";
      mount.setAttribute("data-fsb-placement", "cart-drawer");
      mount.innerHTML = renderCard(settings, state, "drawer");

      if (!mount.innerHTML.trim()) {
        mount.remove();
        return;
      }

      placeDrawerBarAtTarget(target, mount);
      cleanupCartDrawerBars(drawer, mount);
      cleanupAllCartDrawerBars(mount);
    } finally {
      window.setTimeout(function () {
        isRenderingDrawer = false;
      }, 0);
    }
  }

  function renderDrawerPlacement(settings, state) {
    latestDrawerRender = { settings: settings, state: state };
    renderOrUpdateDrawerPlacement(settings, state);
  }

  function ensureCartDrawerBar() {
    if (isRenderingDrawer) return;
    if (!latestDrawerRender) {
      scheduleRefresh(120, true);
      return;
    }
    renderOrUpdateDrawerPlacement(latestDrawerRender.settings, latestDrawerRender.state);
  }

  function scheduleCartDrawerBarEnsure(delay) {
    window.clearTimeout(drawerObserverTimer);
    drawerObserverTimer = window.setTimeout(function () {
      window.requestAnimationFrame(ensureCartDrawerBar);
    }, delay || 0);
  }

  function renderProductPlacement(settings, state) {
    const id = MOUNT_PREFIX + settings.id + "-product";
    if (!settings.enabled || !settings.placements.productPage || !matchesProductPage()) {
      removeMount(id);
      return;
    }

    const host = getProductHost();
    if (!host) return;

    const mount = createMount(id, "fsb-mounted fsb-mounted--product");
    mount.innerHTML = renderCard(settings, state, "product");
    mountInside(host, mount, false);
  }

  function renderInline(node, settings, state) {
    node.innerHTML = renderCard(settings, state, "inline");
  }

  function renderNode(node, cart, externalSettings) {
    const settings = getSettings(node, externalSettings);
    const state = buildState(settings, cart);

    if (node.dataset.kind === "embed") {
      renderTopPlacement(settings, state);
      renderCartPlacement(settings, state);
      renderDrawerPlacement(settings, state);
      renderProductPlacement(settings, state);
      return;
    }

    renderInline(node, settings, state);
  }

  function refreshBars(forceRefresh) {
    fetchCart(forceRefresh).then(function (cart) {
      document.querySelectorAll(".fsb-config[data-kind='embed'], .fsb-block-shell[data-kind='inline']").forEach(function (node) {
        fetchExternalSettings(node, forceRefresh).then(function (externalSettings) {
          renderNode(node, cart, externalSettings);
        });
      });
    });
  }

  function scheduleRefresh(delay, forceRefresh) {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(function () {
      if (refreshFrame) window.cancelAnimationFrame(refreshFrame);
      refreshFrame = window.requestAnimationFrame(function () {
        refreshBars(forceRefresh);
      });
    }, delay || 0);
  }

  function scheduleCartRefresh() {
    scheduleCartDrawerBarEnsure(0);
    scheduleRefresh(150, true);
    window.setTimeout(function () {
      scheduleRefresh(0, true);
    }, 700);
    window.setTimeout(function () {
      scheduleCartDrawerBarEnsure(0);
    }, 950);
  }

  function isCartRequest(url) {
    return typeof url === "string" && /\/cart(?:\.js|\/add(?:\.js)?|\/change(?:\.js)?|\/update(?:\.js)?|\/clear(?:\.js)?)(?:[?#]|$)/.test(url);
  }

  function installNetworkRefresh() {
    if (window.__fsbNetworkInstalled) return;
    window.__fsbNetworkInstalled = true;

    const originalFetch = window.fetch;
    if (typeof originalFetch === "function") {
      window.fetch = function () {
        const requestUrl = getRequestUrl(arguments[0]);
        const internalRequest = isInternalFetch(arguments[0], arguments[1]);
        return originalFetch.apply(this, arguments).then(function (response) {
          if (!internalRequest && isCartRequest(requestUrl) && response.ok) scheduleCartRefresh();
          return response;
        });
      };
    }

    const OriginalXHR = window.XMLHttpRequest;
    if (typeof OriginalXHR === "function" && OriginalXHR.prototype) {
      const originalOpen = OriginalXHR.prototype.open;
      const originalSend = OriginalXHR.prototype.send;

      OriginalXHR.prototype.open = function () {
        this.__fsbRequestUrl = getRequestUrl(arguments[1]);
        return originalOpen.apply(this, arguments);
      };

      OriginalXHR.prototype.send = function () {
        const xhr = this;
        const requestUrl = xhr.__fsbRequestUrl;

        if (isCartRequest(requestUrl)) {
          xhr.addEventListener("loadend", function () {
            if (xhr.status >= 200 && xhr.status < 400) scheduleCartRefresh();
          });
        }

        return originalSend.apply(xhr, arguments);
      };
    }
  }

  function installDrawerObserver() {
    if (drawerObserver || typeof MutationObserver !== "function" || !document.body) return;

    drawerObserver = new MutationObserver(function (mutations) {
      if (isRenderingDrawer) return;

      const changedDrawer = mutations.some(function (mutation) {
        if (nodeTouchesCartDrawer(mutation.target)) return true;

        return Array.from(mutation.addedNodes).some(nodeTouchesCartDrawer)
          || Array.from(mutation.removedNodes).some(nodeTouchesCartDrawer);
      });

      if (changedDrawer) scheduleCartDrawerBarEnsure(60);
    });

    drawerObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  document.addEventListener("click", function (event) {
    const dismissButton = event.target.closest("[data-fsb-dismiss]");
    if (dismissButton) {
      try {
        window.sessionStorage.setItem(DISMISS_PREFIX + dismissButton.getAttribute("data-fsb-dismiss"), "1");
      } catch (_error) {
        // sessionStorage can be unavailable in strict privacy modes.
      }

      const mount = dismissButton.closest(".fsb-mounted--top");
      if (mount) mount.remove();
      return;
    }

    if (
      event.target.closest('button[name="add"]') ||
      event.target.closest(".quantity__button") ||
      event.target.closest("cart-remove-button") ||
      event.target.closest(".cart-remove-button")
    ) {
      scheduleCartRefresh();
    }
  });

  document.addEventListener("change", function (event) {
    const target = event.target;
    if (!target) return;

    if (
      target.matches('input[name*="updates"]') ||
      target.matches('input[name="quantity"]') ||
      target.matches('input[type="number"]')
    ) {
      scheduleCartRefresh();
    }
  });

  document.addEventListener("input", function (event) {
    const target = event.target;
    if (!target) return;

    if (
      target.matches('input[name*="updates"]') ||
      target.matches('input[name="quantity"]') ||
      target.matches('input[type="number"]')
    ) {
      scheduleCartRefresh();
    }
  });

  [
    "DOMContentLoaded",
    "pageshow",
    "shopify:section:load",
    "shopify:section:unload",
    "shopify:section:reorder",
    "shopify:section:select",
    "shopify:section:deselect",
    "cart:refresh",
    "cart:updated",
    "ajaxCart:updated",
    "product:added",
    "ajaxProduct:added",
    "ajaxProduct:addedToCart",
  ].forEach(function (eventName) {
    document.addEventListener(eventName, function () {
      scheduleRefresh(0, true);
    });
  });

  window.refreshFreeShippingBars = function (forceRefresh) {
    refreshBars(forceRefresh !== false);
  };
  installNetworkRefresh();
  installDrawerObserver();
  scheduleRefresh(0, true);
})();
