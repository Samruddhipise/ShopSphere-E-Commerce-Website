(function (global) {
  const state = {
    page: 1,
    limit: 20,
    category: "all",
    brand: "all",
    search: "",
    minPrice: "",
    maxPrice: "",
    availability: "all",
    sort: "popular",
    featuredOnly: false,
    categories: [],
    imageMeta: {},
    productsById: new Map(),
    cart: [],
    cartSummary: {
      item_count: 0,
      total_quantity: 0,
      original_subtotal: 0,
      discount_total: 0,
      subtotal: 0,
      total_amount: 0,
      has_stock_issues: false
    },
    wish: [],
    listsLoading: false,
    clearingCart: false,
    busyCartIds: new Set(),
    busyWishIds: new Set()
  };

  let searchTimer = null;
  let suggestionTimer = null;
  let toastTimer = null;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatINR(amount) {
    return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
  }

  function getStockMeta(product) {
    if (!product.is_available || Number(product.stock_quantity) <= 0) {
      return { label: "Out of Stock", cls: "badge-out", disabled: true };
    }
    if (Number(product.stock_quantity) <= 5) {
      return {
        label: `Low Stock (${product.stock_quantity} left)`,
        cls: "badge-low",
        disabled: false
      };
    }
    return { label: "In Stock", cls: "badge-in", disabled: false };
  }

  function isAuthenticated() {
    return Boolean(global.ShopSphereAuth && global.ShopSphereAuth.getCurrentUser());
  }

  function emptyCartSummary() {
    return {
      item_count: 0,
      total_quantity: 0,
      original_subtotal: 0,
      discount_total: 0,
      subtotal: 0,
      total_amount: 0,
      has_stock_issues: false
    };
  }

  function computeGuestSummary(items) {
    let totalQty = 0;
    let origSub = 0;
    let sub = 0;
    for (const item of items) {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const orig = Number(item.original_price ?? item.selling_price ?? 0);
      const sell = Number(item.selling_price ?? 0);
      totalQty += qty;
      origSub += orig * qty;
      sub += sell * qty;
    }
    origSub = Math.round(origSub * 100) / 100;
    sub = Math.round(sub * 100) / 100;
    return {
      item_count: items.length,
      total_quantity: totalQty,
      original_subtotal: origSub,
      discount_total: Math.max(0, Math.round((origSub - sub) * 100) / 100),
      subtotal: sub,
      total_amount: sub,
      has_stock_issues: false
    };
  }

  function loadLocalLists() {
    try {
      const rawCart = JSON.parse(localStorage.getItem("cart") || "[]");
      state.cart = Array.isArray(rawCart)
        ? rawCart.map((item) => ({
            id: Number(item.product_id ?? item.id),
            product_id: Number(item.product_id ?? item.id),
            name: item.name,
            brand: item.brand || "ShopSphere",
            original_price: Number(item.original_price ?? item.selling_price ?? item.price ?? 0),
            selling_price: Number(item.selling_price ?? item.price ?? 0),
            stock_quantity: item.stock_quantity !== undefined ? Number(item.stock_quantity) : null,
            image_url: item.image_url || item.img || "",
            fallback_image_url: item.fallback_image_url || "/images/fallbacks/electronics.svg",
            quantity: Math.max(1, Number(item.quantity) || 1)
          }))
        : [];
    } catch (_e) {
      state.cart = [];
    }

    try {
      const rawWish = JSON.parse(localStorage.getItem("wish") || "[]");
      state.wish = Array.isArray(rawWish)
        ? rawWish.map((item) => ({
            id: Number(item.product_id ?? item.id),
            product_id: Number(item.product_id ?? item.id),
            name: item.name,
            brand: item.brand || "ShopSphere",
            original_price: Number(item.original_price ?? item.selling_price ?? item.price ?? 0),
            selling_price: Number(item.selling_price ?? item.price ?? 0),
            image_url: item.image_url || item.img || "",
            fallback_image_url: item.fallback_image_url || "/images/fallbacks/electronics.svg"
          }))
        : [];
    } catch (_e) {
      state.wish = [];
    }

    state.cartSummary = computeGuestSummary(state.cart);
  }

  function saveLocalLists() {
    if (isAuthenticated()) return;
    localStorage.setItem("cart", JSON.stringify(state.cart));
    localStorage.setItem("wish", JSON.stringify(state.wish));
  }

  function applyServerCart(res) {
    state.cart = Array.isArray(res?.items) ? res.items : [];
    state.cartSummary = res?.summary || emptyCartSummary();
  }

  function applyServerWishlist(res) {
    state.wish = Array.isArray(res?.items) ? res.items : [];
  }

  function syncLocalListImages() {
    let changed = false;
    for (const item of state.cart) {
      const pid = Number(item.product_id ?? item.id);
      const fresh = state.productsById.get(pid);
      if (fresh && item.image_url !== fresh.image_url) {
        item.image_url = fresh.image_url;
        item.fallback_image_url = fresh.fallback_image_url;
        changed = true;
      }
    }
    for (const item of state.wish) {
      const pid = Number(item.product_id ?? item.id);
      const fresh = state.productsById.get(pid);
      if (fresh && item.image_url !== fresh.image_url) {
        item.image_url = fresh.image_url;
        item.fallback_image_url = fresh.fallback_image_url;
        changed = true;
      }
    }
    if (changed) {
      saveLocalLists();
      renderSidebar();
    }
  }

  function handleImageError(img) {
    if (img.dataset.fallbackApplied === "1") return;
    img.dataset.fallbackApplied = "1";
    const fallback = img.dataset.fallback || "/images/fallbacks/electronics.svg";
    img.src = fallback;
  }

  function renderCategories() {
    const bar = document.getElementById("categoryBar");
    if (!bar) return;

    const totalCount = state.categories.reduce(
      (sum, c) => sum + Number(c.product_count || 0),
      0
    );

    const buttons = [
      `<button type="button" class="cat-btn ${state.category === "all" && !state.featuredOnly ? "active" : ""}" data-cat="all">All (${totalCount})</button>`,
      `<button type="button" class="cat-btn ${state.featuredOnly ? "active" : ""}" data-cat="__featured__">⭐ Featured</button>`
    ];

    for (const cat of state.categories) {
      const active = !state.featuredOnly && state.category === cat.slug ? "active" : "";
      buttons.push(
        `<button type="button" class="cat-btn ${active}" data-cat="${escapeHtml(cat.slug)}">${escapeHtml(cat.name)} (${Number(cat.product_count || 0)})</button>`
      );
    }

    bar.innerHTML = buttons.join("");
    bar.querySelectorAll(".cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.dataset.cat;
        if (chosen === "__featured__") {
          state.featuredOnly = !state.featuredOnly;
          state.category = "all";
        } else {
          state.featuredOnly = false;
          state.category = chosen;
        }
        state.brand = "all";
        state.page = 1;
        renderCategories();
        loadProducts();
      });
    });
  }

  function renderBrandOptions(brands) {
    const select = document.getElementById("filterBrand");
    if (!select) return;
    const prev = state.brand;
    const opts = [`<option value="all">All Brands</option>`];
    for (const b of brands || []) {
      const sel = prev.toLowerCase() === b.toLowerCase() ? "selected" : "";
      opts.push(`<option value="${escapeHtml(b)}" ${sel}>${escapeHtml(b)}</option>`);
    }
    select.innerHTML = opts.join("");
  }

  function showLoading() {
    const main = document.getElementById("main");
    if (!main) return;
    main.innerHTML = `
      <div class="catalog-state-box">
        <div class="spinner" aria-hidden="true"></div>
        <p>Loading ShopSphere catalog...</p>
      </div>
    `;
  }

  function showError(message) {
    const main = document.getElementById("main");
    if (!main) return;
    main.innerHTML = `
      <div class="catalog-state-box error-box">
        <h3>Unable to load products</h3>
        <p>${escapeHtml(message)}</p>
        <button type="button" class="retry-btn" id="retryCatalogBtn">Retry</button>
      </div>
    `;
    document.getElementById("retryCatalogBtn").addEventListener("click", loadProducts);
  }

  function renderProducts(products, pagination) {
    const main = document.getElementById("main");
    const summary = document.getElementById("catalogSummary");
    const paginationDiv = document.getElementById("paginationBar");
    if (!main) return;

    if (summary) {
      const start = pagination.totalItems === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
      const end = Math.min(pagination.page * pagination.limit, pagination.totalItems);
      summary.textContent = `Showing ${start}–${end} of ${pagination.totalItems} products`;
    }

    if (!products.length) {
      main.innerHTML = `
        <div class="catalog-state-box">
          <h3>No matching products found</h3>
          <p>Try adjusting your search keywords, category, brand, or price range.</p>
          <button type="button" class="retry-btn" id="emptyResetBtn">Reset All Filters</button>
        </div>
      `;
      document.getElementById("emptyResetBtn").addEventListener("click", resetFilters);
      if (paginationDiv) paginationDiv.innerHTML = "";
      return;
    }

    const cardsHtml = products.map((p) => {
      const stock = getStockMeta(p);
      const hasDiscount = p.discount_percentage > 0 && p.original_price > p.selling_price;
      const descPreview = p.description.length > 78
        ? `${p.description.slice(0, 75)}...`
        : p.description;

      const imgMeta = state.imageMeta[p.sku];
      const isIllustrative = imgMeta && imgMeta.sourceType === "illustrative";

      return `
        <article class="card">
          <div class="card-media" data-view-id="${p.id}">
            <img
              src="${escapeHtml(p.image_url)}"
              data-fallback="${escapeHtml(p.fallback_image_url)}"
              alt="${escapeHtml(p.name)}"
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
            >
            ${p.is_featured ? `<span class="featured-pill">Featured</span>` : ""}
            ${isIllustrative ? `<span class="illustrative-pill" title="Illustrative product image — studio representation">Illustrative</span>` : ""}
            <span class="stock-badge ${stock.cls}">${escapeHtml(stock.label)}</span>
          </div>
          <div class="card-content">
            <div class="card-meta">
              <span class="brand-tag">${escapeHtml(p.brand)}</span>
              <span class="cat-tag">${escapeHtml(p.category_name)}</span>
            </div>
            <div class="name" data-view-id="${p.id}">${escapeHtml(p.name)}</div>
            <p class="card-desc">${escapeHtml(descPreview)}</p>
            <div class="price-row">
              <span class="price">${formatINR(p.selling_price)}</span>
              ${hasDiscount ? `<span class="mrp">${formatINR(p.original_price)}</span><span class="discount-tag">${p.discount_percentage}% off</span>` : ""}
            </div>
            <div class="card-actions">
              <button type="button" class="add" data-add-id="${p.id}" ${stock.disabled ? "disabled" : ""}>
                ${stock.disabled ? "Out of Stock" : "Add to Cart"}
              </button>
              <button type="button" class="wish" data-wish-id="${p.id}">Wishlist</button>
              <button type="button" class="view" data-view-id="${p.id}">View Details</button>
            </div>
          </div>
        </article>
      `;
    });

    main.innerHTML = `<div class="products">${cardsHtml.join("")}</div>`;

    main.querySelectorAll("img").forEach((img) => {
      img.addEventListener("error", () => handleImageError(img));
    });

    main.querySelectorAll("[data-add-id]").forEach((btn) => {
      btn.addEventListener("click", () => addToCart(Number(btn.dataset.addId)));
    });

    main.querySelectorAll("[data-wish-id]").forEach((btn) => {
      btn.addEventListener("click", () => addToWishlist(Number(btn.dataset.wishId)));
    });

    main.querySelectorAll("[data-view-id]").forEach((el) => {
      el.addEventListener("click", () => openProductDetail(Number(el.dataset.viewId)));
    });

    renderPagination(pagination);
  }

  function renderPagination(pagination) {
    const bar = document.getElementById("paginationBar");
    if (!bar) return;

    if (pagination.totalPages <= 1) {
      bar.innerHTML = "";
      return;
    }

    const parts = [];
    parts.push(
      `<button type="button" class="page-btn" ${!pagination.hasPrevPage ? "disabled" : ""} data-page="${pagination.page - 1}">← Prev</button>`
    );

    for (let p = 1; p <= pagination.totalPages; p++) {
      if (
        p === 1 ||
        p === pagination.totalPages ||
        Math.abs(p - pagination.page) <= 1
      ) {
        parts.push(
          `<button type="button" class="page-btn ${p === pagination.page ? "active" : ""}" data-page="${p}">${p}</button>`
        );
      } else if (
        (p === 2 && pagination.page > 3) ||
        (p === pagination.totalPages - 1 && pagination.page < pagination.totalPages - 2)
      ) {
        parts.push(`<span class="page-ellipsis">…</span>`);
      }
    }

    parts.push(
      `<button type="button" class="page-btn" ${!pagination.hasNextPage ? "disabled" : ""} data-page="${pagination.page + 1}">Next →</button>`
    );

    bar.innerHTML = parts.join("");
    bar.querySelectorAll(".page-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextPage = Number(btn.dataset.page);
        if (!nextPage || nextPage === state.page) return;
        state.page = nextPage;
        loadProducts();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  async function loadProducts() {
    showLoading();
    try {
      const params = {
        page: state.page,
        limit: state.limit,
        sort: state.sort
      };
      if (state.category !== "all") params.category = state.category;
      if (state.brand !== "all") params.brand = state.brand;
      if (state.search) params.search = state.search;
      if (state.minPrice !== "") params.minPrice = state.minPrice;
      if (state.maxPrice !== "") params.maxPrice = state.maxPrice;
      if (state.availability !== "all") params.availability = state.availability;
      if (state.featuredOnly) params.featured = "true";

      const res = await global.ShopSphereAPI.getProducts(params);
      state.productsById.clear();
      for (const p of res.products) {
        state.productsById.set(Number(p.id), p);
      }
      syncLocalListImages();
      renderBrandOptions(res.filters?.brands || []);
      renderProducts(res.products, res.pagination);
    } catch (err) {
      showError(err.message || "Failed to fetch products.");
    }
  }

  async function openProductDetail(productId) {
    const modal = document.getElementById("detail");
    const box = document.getElementById("detailBox");
    if (!modal || !box) return;

    box.innerHTML = `<div class="spinner" style="margin:24px auto;"></div><p>Loading product details...</p>`;
    modal.style.display = "flex";

    try {
      const res = await global.ShopSphereAPI.getProductById(productId);
      const p = res.product;
      state.productsById.set(Number(p.id), p);

      const stock = getStockMeta(p);
      const hasDiscount = p.discount_percentage > 0 && p.original_price > p.selling_price;
      const reviews = Array.isArray(p.reviews) ? p.reviews : [];
      const imgMeta = state.imageMeta[p.sku];
      const isIllustrative = imgMeta && imgMeta.sourceType === "illustrative";

      const reviewsHtml = reviews.length
        ? `<div class="detail-reviews">
            <h4>Product Feedback</h4>
            ${reviews
              .map(
                (r) => `
              <div class="review-item">
                <div class="review-head">
                  <strong>${escapeHtml(r.reviewer_label)}</strong>
                  ${r.is_demo ? `<span class="demo-review-pill">Demo Data</span>` : ""}
                  <span>${"★".repeat(Number(r.rating))}${"☆".repeat(5 - Number(r.rating))}</span>
                </div>
                <p>${escapeHtml(r.comment)}</p>
              </div>`
              )
              .join("")}
          </div>`
        : "";

      box.innerHTML = `
        <button type="button" class="detail-close-x" id="closeDetailBtn" aria-label="Close">&times;</button>
        <img src="${escapeHtml(p.image_url)}" data-fallback="${escapeHtml(p.fallback_image_url)}" alt="${escapeHtml(p.name)}" referrerpolicy="no-referrer">
        ${isIllustrative ? `<div><span class="detail-illustrative-note">Illustrative Image — Studio Representation</span></div>` : ""}
        <div class="detail-meta-row">
          <span class="brand-tag">${escapeHtml(p.brand)}</span>
          <span class="cat-tag">${escapeHtml(p.category_name)}</span>
          <span class="stock-badge ${stock.cls}">${escapeHtml(stock.label)}</span>
        </div>
        <h2>${escapeHtml(p.name)}</h2>
        <div class="detail-sku">SKU: ${escapeHtml(p.sku)}</div>
        <div class="price-row" style="justify-content:center;margin:10px 0;">
          <span class="price">${formatINR(p.selling_price)}</span>
          ${hasDiscount ? `<span class="mrp">${formatINR(p.original_price)}</span><span class="discount-tag">${p.discount_percentage}% off</span>` : ""}
        </div>
        <p class="detail-desc">${escapeHtml(p.description)}</p>
        <div class="detail-actions">
          <button type="button" id="detailAddBtn" ${stock.disabled ? "disabled" : ""}>
            ${stock.disabled ? "Out of Stock" : "Add to Cart"}
          </button>
          <button type="button" class="wish-detail-btn" id="detailWishBtn">Add to Wishlist</button>
        </div>
        ${reviewsHtml}
      `;

      box.querySelector("img").addEventListener("error", (e) => handleImageError(e.target));
      document.getElementById("closeDetailBtn").addEventListener("click", () => {
        modal.style.display = "none";
      });
      document.getElementById("detailAddBtn").addEventListener("click", () => addToCart(p.id));
      document.getElementById("detailWishBtn").addEventListener("click", () => addToWishlist(p.id));
    } catch (err) {
      box.innerHTML = `
        <button type="button" class="detail-close-x" id="closeDetailBtn">&times;</button>
        <p style="color:#b91c1c;margin:16px 0;">${escapeHtml(err.message)}</p>
      `;
      document.getElementById("closeDetailBtn").addEventListener("click", () => {
        modal.style.display = "none";
      });
    }
  }

  function showToast(msg, type = "info") {
    const msgEl = document.getElementById("paymentMessage");
    if (msgEl) {
      msgEl.textContent = msg;
      msgEl.dataset.customMsg = "1";
    }
    const toast = document.getElementById("toastBanner");
    if (toast) {
      toast.textContent = msg;
      toast.className = `toast-banner ${type} show`;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.classList.remove("show");
      }, 3200);
    }
  }

  async function syncAuthenticatedLists() {
    if (!isAuthenticated()) {
      loadLocalLists();
      renderSidebar();
      return;
    }

    state.listsLoading = true;
    renderSidebar();

    try {
      // Safely merge any guest cart left in localStorage into customer's MySQL cart
      let mergeMessage = sessionStorage.getItem("shopsphere_merge_notice") || "";
      if (mergeMessage) {
        sessionStorage.removeItem("shopsphere_merge_notice");
      }

      try {
        const rawGuest = JSON.parse(localStorage.getItem("cart") || "[]");
        if (Array.isArray(rawGuest) && rawGuest.length > 0) {
          const mergeItems = rawGuest
            .map((entry) => ({
              product_id: Number(entry.product_id ?? entry.id),
              quantity: Math.max(1, Number(entry.quantity) || 1)
            }))
            .filter((x) => Number.isInteger(x.product_id) && x.product_id > 0);
          if (mergeItems.length > 0) {
            const mergeRes = await global.ShopSphereAPI.mergeGuestCart(mergeItems);
            if (mergeRes && mergeRes.message) {
              mergeMessage = mergeRes.message;
            }
          }
          localStorage.removeItem("cart");
        }
      } catch (_mergeErr) {
        // Ignore malformed guest cart storage
      }

      const [cartRes, wishRes] = await Promise.all([
        global.ShopSphereAPI.getCart(),
        global.ShopSphereAPI.getWishlist()
      ]);

      applyServerCart(cartRes);
      applyServerWishlist(wishRes);

      if (mergeMessage && state.cart.length > 0) {
        showToast(mergeMessage, "success");
      }
    } catch (err) {
      showToast(err.message || "Failed to load saved cart and wishlist.", "error");
    } finally {
      state.listsLoading = false;
      renderSidebar();
    }
  }

  async function addToCart(productId) {
    const pid = Number(productId);
    const product = state.productsById.get(pid);
    if (product && (!product.is_available || Number(product.stock_quantity) <= 0)) {
      showToast(`"${product.name}" is currently out of stock.`, "error");
      return;
    }

    if (isAuthenticated()) {
      if (state.busyCartIds.has(pid)) return;
      state.busyCartIds.add(pid);
      renderSidebar();
      try {
        const res = await global.ShopSphereAPI.addToCart(pid, 1);
        applyServerCart(res);
        showToast(res.message || "Added to cart.", "success");
      } catch (err) {
        showToast(err.message || "Could not add item to cart.", "error");
      } finally {
        state.busyCartIds.delete(pid);
        renderSidebar();
      }
      return;
    }

    if (!product) return;
    const existing = state.cart.find((c) => Number(c.product_id ?? c.id) === pid);
    if (existing) {
      if (Number(product.stock_quantity) > 0 && existing.quantity >= Number(product.stock_quantity)) {
        showToast(`Only ${product.stock_quantity} unit(s) available for "${product.name}".`, "error");
        return;
      }
      existing.quantity += 1;
    } else {
      state.cart.push({
        id: pid,
        product_id: pid,
        name: product.name,
        brand: product.brand,
        original_price: Number(product.original_price ?? product.selling_price),
        selling_price: Number(product.selling_price),
        stock_quantity: Number(product.stock_quantity),
        image_url: product.image_url,
        fallback_image_url: product.fallback_image_url,
        quantity: 1
      });
    }

    state.cartSummary = computeGuestSummary(state.cart);
    saveLocalLists();
    renderSidebar();
    showToast(`Added "${product.name}" to guest cart.`, "success");
  }

  async function changeCartQty(productId, delta) {
    const pid = Number(productId);
    const item = state.cart.find((c) => Number(c.product_id ?? c.id) === pid);
    if (!item) return;

    const nextQty = Number(item.quantity) + delta;

    if (isAuthenticated()) {
      if (state.busyCartIds.has(pid)) return;
      state.busyCartIds.add(pid);
      renderSidebar();
      try {
        const res =
          nextQty <= 0
            ? await global.ShopSphereAPI.removeFromCart(pid)
            : await global.ShopSphereAPI.updateCartQty(pid, nextQty);
        applyServerCart(res);
        if (nextQty <= 0) {
          showToast(res.message || "Item removed from cart.", "info");
        }
      } catch (err) {
        showToast(err.message || "Unable to update cart quantity.", "error");
      } finally {
        state.busyCartIds.delete(pid);
        renderSidebar();
      }
      return;
    }

    if (nextQty <= 0) {
      state.cart = state.cart.filter((c) => Number(c.product_id ?? c.id) !== pid);
      showToast(`Removed "${item.name}" from guest cart.`, "info");
    } else {
      const stockLimit = Number(
        state.productsById.get(pid)?.stock_quantity ?? item.stock_quantity ?? 0
      );
      if (stockLimit > 0 && nextQty > stockLimit) {
        showToast(`Only ${stockLimit} unit(s) available for "${item.name}".`, "error");
        return;
      }
      item.quantity = nextQty;
    }

    state.cartSummary = computeGuestSummary(state.cart);
    saveLocalLists();
    renderSidebar();
  }

  async function removeFromCart(productId) {
    const pid = Number(productId);

    if (isAuthenticated()) {
      if (state.busyCartIds.has(pid)) return;
      state.busyCartIds.add(pid);
      renderSidebar();
      try {
        const res = await global.ShopSphereAPI.removeFromCart(pid);
        applyServerCart(res);
        showToast(res.message || "Removed item from cart.", "info");
      } catch (err) {
        showToast(err.message || "Failed to remove item.", "error");
      } finally {
        state.busyCartIds.delete(pid);
        renderSidebar();
      }
      return;
    }

    state.cart = state.cart.filter((c) => Number(c.product_id ?? c.id) !== pid);
    state.cartSummary = computeGuestSummary(state.cart);
    saveLocalLists();
    renderSidebar();
    showToast("Removed item from guest cart.", "info");
  }

  async function clearCart() {
    if (!state.cart.length) return;

    if (isAuthenticated()) {
      if (state.clearingCart) return;
      state.clearingCart = true;
      renderSidebar();
      try {
        const res = await global.ShopSphereAPI.clearCart();
        applyServerCart(res);
        showToast(res.message || "Cart cleared.", "info");
      } catch (err) {
        showToast(err.message || "Failed to clear cart.", "error");
      } finally {
        state.clearingCart = false;
        renderSidebar();
      }
      return;
    }

    state.cart = [];
    state.cartSummary = emptyCartSummary();
    saveLocalLists();
    renderSidebar();
    showToast("Guest cart cleared.", "info");
  }

  async function addToWishlist(productId) {
    const pid = Number(productId);
    const product = state.productsById.get(pid);

    if (isAuthenticated()) {
      if (state.busyWishIds.has(pid)) return;
      state.busyWishIds.add(pid);
      renderSidebar();
      try {
        const res = await global.ShopSphereAPI.addToWishlist(pid);
        applyServerWishlist(res);
        showToast(res.message || "Saved to wishlist.", "success");
      } catch (err) {
        if (err.status === 409) {
          showToast(err.message || "Already in your wishlist.", "info");
        } else {
          showToast(err.message || "Could not save item to wishlist.", "error");
        }
      } finally {
        state.busyWishIds.delete(pid);
        renderSidebar();
      }
      return;
    }

    if (!product) return;
    if (!state.wish.some((w) => Number(w.product_id ?? w.id) === pid)) {
      state.wish.push({
        id: pid,
        product_id: pid,
        name: product.name,
        brand: product.brand,
        original_price: Number(product.original_price ?? product.selling_price),
        selling_price: Number(product.selling_price),
        image_url: product.image_url,
        fallback_image_url: product.fallback_image_url
      });
      saveLocalLists();
      renderSidebar();
      showToast(`Saved "${product.name}" to wishlist.`, "success");
    } else {
      showToast(`"${product.name}" is already in your wishlist.`, "info");
    }
  }

  async function removeFromWishlist(productId) {
    const pid = Number(productId);

    if (isAuthenticated()) {
      if (state.busyWishIds.has(pid)) return;
      state.busyWishIds.add(pid);
      renderSidebar();
      try {
        const res = await global.ShopSphereAPI.removeFromWishlist(pid);
        applyServerWishlist(res);
        showToast(res.message || "Removed from wishlist.", "info");
      } catch (err) {
        showToast(err.message || "Failed to remove wishlist item.", "error");
      } finally {
        state.busyWishIds.delete(pid);
        renderSidebar();
      }
      return;
    }

    state.wish = state.wish.filter((w) => Number(w.product_id ?? w.id) !== pid);
    saveLocalLists();
    renderSidebar();
    showToast("Removed from wishlist.", "info");
  }

  async function moveWishlistToCart(productId) {
    const pid = Number(productId);

    if (isAuthenticated()) {
      if (state.busyWishIds.has(pid) || state.busyCartIds.has(pid)) return;
      state.busyWishIds.add(pid);
      state.busyCartIds.add(pid);
      renderSidebar();
      try {
        const res = await global.ShopSphereAPI.moveWishlistToCart(pid);
        if (res.cart) applyServerCart(res.cart);
        if (res.wishlist) applyServerWishlist(res.wishlist);
        showToast(res.message || "Moved item to cart.", "success");
      } catch (err) {
        showToast(err.message || "Unable to move item to cart.", "error");
      } finally {
        state.busyWishIds.delete(pid);
        state.busyCartIds.delete(pid);
        renderSidebar();
      }
      return;
    }

    const wishItem = state.wish.find((w) => Number(w.product_id ?? w.id) === pid);
    if (!wishItem) return;
    const product = state.productsById.get(pid);
    if (product && (!product.is_available || Number(product.stock_quantity) <= 0)) {
      showToast(`"${wishItem.name}" is currently out of stock.`, "error");
      return;
    }
    const existingCart = state.cart.find((c) => Number(c.product_id ?? c.id) === pid);
    if (existingCart) {
      const limit = Number(product?.stock_quantity ?? existingCart.stock_quantity ?? 0);
      if (limit > 0 && existingCart.quantity >= limit) {
        showToast(`Only ${limit} unit(s) available for "${wishItem.name}".`, "error");
        return;
      }
      existingCart.quantity += 1;
    } else {
      state.cart.push({
        id: pid,
        product_id: pid,
        name: wishItem.name,
        brand: wishItem.brand,
        original_price: Number(wishItem.original_price ?? wishItem.selling_price),
        selling_price: Number(wishItem.selling_price),
        stock_quantity: product ? Number(product.stock_quantity) : null,
        image_url: wishItem.image_url,
        fallback_image_url: wishItem.fallback_image_url,
        quantity: 1
      });
    }
    state.wish = state.wish.filter((w) => Number(w.product_id ?? w.id) !== pid);
    state.cartSummary = computeGuestSummary(state.cart);
    saveLocalLists();
    renderSidebar();
    showToast(`Moved "${wishItem.name}" to cart.`, "success");
  }

  function renderSidebar() {
    const cartDiv = document.getElementById("cart");
    const wishDiv = document.getElementById("wish");
    const totalDiv = document.getElementById("total");
    const origSubEl = document.getElementById("summaryOriginalSubtotal");
    const discEl = document.getElementById("summaryDiscountTotal");
    const sideCartCountEl = document.getElementById("sideCartCount");
    const sideWishCountEl = document.getElementById("sideWishCount");
    const navCartCountEl = document.getElementById("navCartCount");
    const navWishCountEl = document.getElementById("navWishCount");
    const clearCartBtn = document.getElementById("clearCartBtn");
    const orderBtn = document.getElementById("placeOrderBtn");
    const msgEl = document.getElementById("paymentMessage");

    const summary = isAuthenticated()
      ? state.cartSummary
      : computeGuestSummary(state.cart);

    const totalCount = Number(summary.total_quantity || 0);
    const wishCount = state.wish.length;

    if (sideCartCountEl) sideCartCountEl.textContent = String(totalCount);
    if (navCartCountEl) navCartCountEl.textContent = String(totalCount);
    if (sideWishCountEl) sideWishCountEl.textContent = String(wishCount);
    if (navWishCountEl) navWishCountEl.textContent = String(wishCount);

    if (clearCartBtn) {
      clearCartBtn.hidden = state.cart.length === 0 || state.listsLoading;
      clearCartBtn.disabled = state.clearingCart;
      clearCartBtn.textContent = state.clearingCart ? "Clearing..." : "Clear Cart";
    }

    if (cartDiv) {
      if (state.listsLoading) {
        cartDiv.innerHTML = `<span class="empty-side">Loading your saved cart...</span>`;
      } else if (!state.cart.length) {
        cartDiv.innerHTML = `<span class="empty-side">Cart Empty</span>`;
      } else {
        cartDiv.innerHTML = state.cart
          .map((item) => {
            const pid = Number(item.product_id ?? item.id);
            const busy = state.busyCartIds.has(pid) || state.clearingCart;
            const stockQty = item.stock_quantity !== null && item.stock_quantity !== undefined ? Number(item.stock_quantity) : null;
            const atMaxStock = stockQty !== null && stockQty > 0 && Number(item.quantity) >= stockQty;
            const lineTotal = item.line_selling_total !== undefined
              ? item.line_selling_total
              : Number(item.selling_price || 0) * Number(item.quantity || 1);

            return `
              <div class="side-item">
                <img class="side-thumb" src="${escapeHtml(item.image_url)}" data-fallback="${escapeHtml(item.fallback_image_url)}" alt="${escapeHtml(item.name)}">
                <div class="side-item-info">
                  <div class="side-item-name">${escapeHtml(item.name)}</div>
                  <div class="side-item-price">${formatINR(item.selling_price)} × ${item.quantity} = <strong>${formatINR(lineTotal)}</strong></div>
                  ${item.availability_warning ? `<div class="side-item-warn">${escapeHtml(item.availability_warning)}</div>` : ""}
                </div>
                <div class="side-actions-col">
                  <div class="side-qty">
                    <button type="button" data-qty-id="${pid}" data-delta="-1" aria-label="Decrease" ${busy ? "disabled" : ""}>-</button>
                    <span>${item.quantity}</span>
                    <button type="button" data-qty-id="${pid}" data-delta="1" aria-label="Increase" ${busy || atMaxStock || item.has_stock_issue ? "disabled" : ""} title="${atMaxStock ? `Max stock reached (${stockQty})` : "Increase quantity"}">+</button>
                  </div>
                  <button type="button" class="cart-rm-btn" data-rm-cart="${pid}" title="Remove item" aria-label="Remove item" ${busy ? "disabled" : ""}>&times;</button>
                </div>
              </div>`;
          })
          .join("");

        cartDiv.querySelectorAll("img").forEach((img) => {
          img.addEventListener("error", () => handleImageError(img));
        });
        cartDiv.querySelectorAll("[data-qty-id]").forEach((btn) => {
          btn.addEventListener("click", () =>
            changeCartQty(Number(btn.dataset.qtyId), Number(btn.dataset.delta))
          );
        });
        cartDiv.querySelectorAll("[data-rm-cart]").forEach((btn) => {
          btn.addEventListener("click", () => removeFromCart(Number(btn.dataset.rmCart)));
        });
      }
    }

    if (wishDiv) {
      if (state.listsLoading) {
        wishDiv.innerHTML = `<span class="empty-side">Loading your wishlist...</span>`;
      } else if (!state.wish.length) {
        wishDiv.innerHTML = `<span class="empty-side">No Wishlist Items</span>`;
      } else {
        wishDiv.innerHTML = state.wish
          .map((item) => {
            const pid = Number(item.product_id ?? item.id);
            const busy = state.busyWishIds.has(pid) || state.busyCartIds.has(pid);
            const outOfStock = item.stock_status === "OUT_OF_STOCK" || item.is_available === false || Number(item.stock_quantity) === 0;
            return `
              <div class="side-item">
                <img class="side-thumb" src="${escapeHtml(item.image_url)}" data-fallback="${escapeHtml(item.fallback_image_url)}" alt="${escapeHtml(item.name)}">
                <div class="side-item-info">
                  <div class="side-item-name">${escapeHtml(item.name)}</div>
                  <div class="side-item-price">${formatINR(item.selling_price)}</div>
                  ${outOfStock ? `<div class="side-item-warn">Out of stock</div>` : ""}
                </div>
                <div class="side-actions-col">
                  <button type="button" class="wish-move-btn" data-move-wish="${pid}" title="Move to Cart" ${busy || outOfStock ? "disabled" : ""}>Move</button>
                  <button type="button" class="wish-rm-btn" data-rm-wish="${pid}" title="Remove" aria-label="Remove wishlist item" ${busy ? "disabled" : ""}>&times;</button>
                </div>
              </div>`;
          })
          .join("");

        wishDiv.querySelectorAll("img").forEach((img) => {
          img.addEventListener("error", () => handleImageError(img));
        });
        wishDiv.querySelectorAll("[data-move-wish]").forEach((btn) => {
          btn.addEventListener("click", () => moveWishlistToCart(Number(btn.dataset.moveWish)));
        });
        wishDiv.querySelectorAll("[data-rm-wish]").forEach((btn) => {
          btn.addEventListener("click", () => removeFromWishlist(Number(btn.dataset.rmWish)));
        });
      }
    }

    if (origSubEl) origSubEl.textContent = formatINR(summary.original_subtotal || 0);
    if (discEl) discEl.textContent = `-${formatINR(summary.discount_total || 0)}`;
    if (totalDiv) totalDiv.textContent = formatINR(summary.total_amount || 0);

    if (orderBtn) {
      const blocked = state.cart.length === 0 || Boolean(summary.has_stock_issues);
      orderBtn.disabled = blocked;
      orderBtn.style.opacity = blocked ? "0.7" : "1";
    }
    if (msgEl && !msgEl.dataset.customMsg) {
      if (summary.has_stock_issues) {
        msgEl.textContent = "Resolve stock warnings in your cart before checkout.";
      } else {
        msgEl.textContent = state.cart.length
          ? `Ready to checkout ${totalCount} item${totalCount > 1 ? "s" : ""}.`
          : "Add items to cart to checkout.";
      }
    }
  }

  function resetFilters() {
    state.page = 1;
    state.category = "all";
    state.brand = "all";
    state.search = "";
    state.minPrice = "";
    state.maxPrice = "";
    state.availability = "all";
    state.sort = "popular";
    state.featuredOnly = false;

    const searchInput = document.getElementById("searchInput");
    if (searchInput) searchInput.value = "";
    const minEl = document.getElementById("filterMinPrice");
    if (minEl) minEl.value = "";
    const maxEl = document.getElementById("filterMaxPrice");
    if (maxEl) maxEl.value = "";
    const brandEl = document.getElementById("filterBrand");
    if (brandEl) brandEl.value = "all";
    const availEl = document.getElementById("filterAvailability");
    if (availEl) availEl.value = "all";
    const sortEl = document.getElementById("filterSort");
    if (sortEl) sortEl.value = "popular";

    hideSuggestions();
    renderCategories();
    loadProducts();
  }

  function hideSuggestions() {
    const box = document.getElementById("searchSuggestions");
    if (box) {
      box.innerHTML = "";
      box.style.display = "none";
    }
  }

  async function fetchSuggestions(query) {
    const box = document.getElementById("searchSuggestions");
    if (!box) return;
    if (query.trim().length < 2) {
      hideSuggestions();
      return;
    }

    try {
      const res = await global.ShopSphereAPI.getSearchSuggestions(query.trim());
      const items = res.suggestions || [];
      if (!items.length) {
        hideSuggestions();
        return;
      }

      box.innerHTML = items
        .map(
          (item) => `
        <button type="button" class="suggestion-item" data-sug-name="${escapeHtml(item.name)}" data-sug-id="${item.id}">
          <img class="sug-thumb" src="${escapeHtml(item.image_url)}" data-fallback="${escapeHtml(item.fallback_image_url)}" alt="${escapeHtml(item.name)}">
          <div class="sug-text">
            <span class="sug-title">${escapeHtml(item.name)}</span>
            <span class="sug-meta">${escapeHtml(item.brand)} · ${escapeHtml(item.category_name)} · ${formatINR(item.selling_price)}</span>
          </div>
        </button>`
        )
        .join("");
      box.style.display = "block";

      box.querySelectorAll("img").forEach((img) => {
        img.addEventListener("error", () => handleImageError(img));
      });

      box.querySelectorAll(".suggestion-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const searchInput = document.getElementById("searchInput");
          if (searchInput) searchInput.value = btn.dataset.sugName;
          state.search = btn.dataset.sugName;
          state.page = 1;
          hideSuggestions();
          loadProducts();
        });
      });
    } catch (_err) {
      hideSuggestions();
    }
  }

  function bindToolbarAndSearch() {
    const searchInput = document.getElementById("searchInput");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        const val = e.target.value;
        clearTimeout(suggestionTimer);
        suggestionTimer = setTimeout(() => fetchSuggestions(val), 220);

        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.search = val.trim();
          state.page = 1;
          loadProducts();
        }, 380);
      });

      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          clearTimeout(searchTimer);
          hideSuggestions();
          state.search = searchInput.value.trim();
          state.page = 1;
          loadProducts();
        }
      });
    }

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search")) {
        hideSuggestions();
      }
    });

    const filterBrand = document.getElementById("filterBrand");
    const filterAvailability = document.getElementById("filterAvailability");
    const filterSort = document.getElementById("filterSort");
    const filterMin = document.getElementById("filterMinPrice");
    const filterMax = document.getElementById("filterMaxPrice");
    const applyPriceBtn = document.getElementById("applyPriceBtn");
    const resetBtn = document.getElementById("resetFiltersBtn");

    if (filterBrand) {
      filterBrand.addEventListener("change", () => {
        state.brand = filterBrand.value;
        state.page = 1;
        loadProducts();
      });
    }

    if (filterAvailability) {
      filterAvailability.addEventListener("change", () => {
        state.availability = filterAvailability.value;
        state.page = 1;
        loadProducts();
      });
    }

    if (filterSort) {
      filterSort.addEventListener("change", () => {
        state.sort = filterSort.value;
        state.page = 1;
        loadProducts();
      });
    }

    function applyPriceRange() {
      const minVal = filterMin ? filterMin.value.trim() : "";
      const maxVal = filterMax ? filterMax.value.trim() : "";
      if (minVal !== "" && maxVal !== "" && Number(minVal) > Number(maxVal)) {
        showError("Minimum price cannot be greater than maximum price.");
        return;
      }
      state.minPrice = minVal;
      state.maxPrice = maxVal;
      state.page = 1;
      loadProducts();
    }

    if (applyPriceBtn) applyPriceBtn.addEventListener("click", applyPriceRange);
    if (resetBtn) resetBtn.addEventListener("click", resetFilters);

    const detailModal = document.getElementById("detail");
    if (detailModal) {
      detailModal.addEventListener("click", (e) => {
        if (e.target === detailModal) detailModal.style.display = "none";
      });
    }

    const clearCartBtn = document.getElementById("clearCartBtn");
    if (clearCartBtn) {
      clearCartBtn.addEventListener("click", clearCart);
    }

    const navCartBtn = document.getElementById("navCartBtn");
    const navWishBtn = document.getElementById("navWishBtn");
    const scrollToSide = () => {
      const side = document.getElementById("cartWishSidebar");
      if (side) side.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    if (navCartBtn) navCartBtn.addEventListener("click", scrollToSide);
    if (navWishBtn) navWishBtn.addEventListener("click", scrollToSide);

    const orderBtn = document.getElementById("placeOrderBtn");
    if (orderBtn) {
      orderBtn.addEventListener("click", () => {
        if (!state.cart.length) {
          showToast("Your cart is empty. Add items before placing an order.", "error");
          return;
        }
        const currentUser = global.ShopSphereAuth && global.ShopSphereAuth.getCurrentUser();
        if (!currentUser) {
          showToast("Please sign in to proceed to checkout.", "info");
          window.location.href = "login.html?redirect=checkout.html";
          return;
        }
        const summary = state.cartSummary;
        if (summary.has_stock_issues) {
          showToast("Please resolve out-of-stock or quantity warnings in your cart first.", "error");
          return;
        }
        window.location.href = "checkout.html";
      });
    }
  }

  async function initCatalog() {
    bindToolbarAndSearch();

    window.addEventListener("shopsphere:auth-changed", (e) => {
      const user = e.detail && e.detail.user;
      if (user) {
        syncAuthenticatedLists();
      } else {
        state.cart = [];
        state.wish = [];
        state.cartSummary = emptyCartSummary();
        loadLocalLists();
        renderSidebar();
      }
    });

    try {
      const metaRes = await fetch("/images/image-meta.json");
      if (metaRes.ok) {
        state.imageMeta = await metaRes.json();
      }
    } catch (_err) {
      // Optional image attribution metadata
    }

    const catalogPromise = (async () => {
      try {
        const catRes = await global.ShopSphereAPI.getCategories();
        state.categories = catRes.categories || [];
        renderCategories();
      } catch (_err) {
        // Categories fallback if failed
      }
      await loadProducts();
    })();

    const authPromise = (async () => {
      if (global.ShopSphereAuth && global.ShopSphereAuth.whenReady) {
        await global.ShopSphereAuth.whenReady();
      }
      if (isAuthenticated()) {
        await syncAuthenticatedLists();
      } else {
        loadLocalLists();
        renderSidebar();
      }
    })();

    await Promise.all([catalogPromise, authPromise]);
  }

  global.ShopSphereCatalog = {
    initCatalog,
    reload: loadProducts
  };

  document.addEventListener("DOMContentLoaded", initCatalog);
})(window);
