(function (global) {
  const state = {
    cart: null,
    addresses: [],
    selectedAddressId: null,
    idempotencyKey: "",
    placingOrder: false
  };

  let toastTimer = null;

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatINR(amount) {
    return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
  }

  function newIdempotencyKey() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return `chk_${global.crypto.randomUUID()}`;
    }
    return `chk_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  }

  function showBanner(msg, type = "error") {
    const el = document.getElementById("checkoutBanner");
    if (!el) return;
    if (!msg) {
      el.textContent = "";
      el.className = "alert-banner";
      return;
    }
    el.textContent = msg;
    el.className = `alert-banner ${type}`;
  }

  function showToast(msg, type = "success") {
    const toast = document.getElementById("toastBanner");
    if (!toast) return;
    toast.textContent = msg;
    toast.className = `toast-banner ${type} show`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
  }

  function initTheme() {
    if (localStorage.theme === "dark") {
      document.body.classList.add("dark");
    }
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.addEventListener("click", () => {
        document.body.classList.toggle("dark");
        localStorage.theme = document.body.classList.contains("dark") ? "dark" : "light";
      });
    }
  }

  function openAddressForm(address = null) {
    const form = document.getElementById("addressForm");
    const title = document.getElementById("addressFormTitle");
    if (!form) return;

    document.getElementById("editingAddressId").value = address ? String(address.id) : "";
    document.getElementById("addrFullName").value = address ? address.full_name : "";
    document.getElementById("addrMobile").value = address ? address.mobile_number : "";
    document.getElementById("addrHouse").value = address ? address.house_flat : "";
    document.getElementById("addrStreet").value = address ? address.street_area : "";
    document.getElementById("addrLandmark").value = address ? address.landmark || "" : "";
    document.getElementById("addrCity").value = address ? address.city : "";
    document.getElementById("addrState").value = address ? address.state : "";
    document.getElementById("addrPincode").value = address ? address.pincode : "";
    document.getElementById("addrType").value = address ? address.address_type : "Home";
    document.getElementById("addrDefault").checked = address ? Boolean(address.is_default) : state.addresses.length === 0;

    title.textContent = address ? "Edit Delivery Address" : "Add Delivery Address";
    form.style.display = "block";
    document.getElementById("addrFullName").focus();
  }

  function closeAddressForm() {
    const form = document.getElementById("addressForm");
    if (!form) return;
    form.reset();
    document.getElementById("editingAddressId").value = "";
    form.style.display = "none";
  }

  function renderAddresses() {
    const container = document.getElementById("savedAddressList");
    if (!container) return;

    if (!state.addresses.length) {
      container.innerHTML = `
        <div style="grid-column:1/-1;color:var(--muted);font-size:14px;">
          No saved delivery addresses yet. Add your delivery address below to continue.
        </div>`;
      openAddressForm();
      renderReviewSnapshot();
      return;
    }

    if (!state.selectedAddressId || !state.addresses.some((a) => a.id === state.selectedAddressId)) {
      const def = state.addresses.find((a) => a.is_default) || state.addresses[0];
      state.selectedAddressId = def ? def.id : null;
    }

    container.innerHTML = state.addresses
      .map((addr) => {
        const selected = addr.id === state.selectedAddressId;
        return `
          <div class="address-card ${selected ? "selected" : ""}" data-select-addr="${addr.id}">
            <div class="addr-top">
              <label style="display:flex;align-items:center;gap:7px;font-weight:700;cursor:pointer;">
                <input type="radio" name="selectedAddress" value="${addr.id}" ${selected ? "checked" : ""}>
                ${escapeHtml(addr.full_name)}
              </label>
              <div class="addr-badges">
                <span class="tag-pill">${escapeHtml(addr.address_type)}</span>
                ${addr.is_default ? `<span class="tag-pill tag-default">Default</span>` : ""}
              </div>
            </div>
            <div class="addr-lines">
              <div>${escapeHtml(addr.house_flat)}, ${escapeHtml(addr.street_area)}</div>
              ${addr.landmark ? `<div>Landmark: ${escapeHtml(addr.landmark)}</div>` : ""}
              <div>${escapeHtml(addr.city)}, ${escapeHtml(addr.state)} - <strong>${escapeHtml(addr.pincode)}</strong></div>
              <div>Mobile: <strong>${escapeHtml(addr.mobile_number)}</strong></div>
            </div>
            <div class="addr-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit-addr="${addr.id}">Edit</button>
              ${!addr.is_default ? `<button type="button" class="btn btn-outline btn-sm" data-default-addr="${addr.id}">Set Default</button>` : ""}
              <button type="button" class="btn btn-danger-soft btn-sm" data-del-addr="${addr.id}">Delete</button>
            </div>
          </div>`;
      })
      .join("");

    container.querySelectorAll("[data-select-addr]").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        state.selectedAddressId = Number(card.dataset.selectAddr);
        renderAddresses();
      });
    });

    container.querySelectorAll("[data-edit-addr]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const addr = state.addresses.find((a) => a.id === Number(btn.dataset.editAddr));
        if (addr) openAddressForm(addr);
      });
    });

    container.querySelectorAll("[data-default-addr]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const res = await global.ShopSphereAPI.setDefaultAddress(Number(btn.dataset.defaultAddr));
          state.addresses = res.addresses || [];
          renderAddresses();
          showToast(res.message || "Default address updated.");
        } catch (err) {
          showToast(err.message || "Unable to update default address.", "error");
        }
      });
    });

    container.querySelectorAll("[data-del-addr]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!window.confirm("Delete this saved delivery address?")) return;
        try {
          const id = Number(btn.dataset.delAddr);
          const res = await global.ShopSphereAPI.deleteAddress(id);
          state.addresses = res.addresses || [];
          if (state.selectedAddressId === id) {
            state.selectedAddressId = null;
          }
          renderAddresses();
          showToast(res.message || "Address deleted.");
        } catch (err) {
          showToast(err.message || "Unable to delete address.", "error");
        }
      });
    });

    renderReviewSnapshot();
  }

  function renderReviewSnapshot() {
    const box = document.getElementById("orderReviewSnapshot");
    const confirmBtn = document.getElementById("confirmOrderBtn");
    if (!box) return;

    const selected = state.addresses.find((a) => a.id === state.selectedAddressId);
    const hasStockIssues = Boolean(state.cart?.summary?.has_stock_issues);

    if (!selected) {
      box.innerHTML = "<strong>Action required:</strong> Save and select a delivery address above before confirming your order.";
    } else {
      box.innerHTML = `
        <div><strong>Delivering to:</strong> ${escapeHtml(selected.full_name)} (${escapeHtml(selected.address_type)})</div>
        <div>${escapeHtml(selected.house_flat)}, ${escapeHtml(selected.street_area)}, ${escapeHtml(selected.city)}, ${escapeHtml(selected.state)} - ${escapeHtml(selected.pincode)}</div>
        <div><strong>Mobile:</strong> ${escapeHtml(selected.mobile_number)}</div>
        <div><strong>Payment:</strong> Cash on Delivery (Pay ${formatINR(state.cart?.summary?.payable_total || 0)} at delivery)</div>
      `;
    }

    if (confirmBtn) {
      confirmBtn.disabled = state.placingOrder || !selected || hasStockIssues || !(state.cart?.items?.length);
    }
  }

  function renderCartSummary() {
    const itemsList = document.getElementById("checkoutItemsList");
    const countEl = document.getElementById("reviewItemCount");
    const summary = state.cart?.summary || {};
    const items = state.cart?.items || [];

    if (countEl) countEl.textContent = String(summary.total_quantity || 0);

    if (itemsList) {
      itemsList.innerHTML = items
        .map(
          (item) => `
          <div class="item-row">
            <img class="item-thumb" src="${escapeHtml(item.image_url)}" data-fallback="${escapeHtml(item.fallback_image_url)}" alt="${escapeHtml(item.name)}">
            <div class="item-info">
              <div class="item-title">${escapeHtml(item.name)}</div>
              <div class="item-meta">${escapeHtml(item.brand)} · SKU: ${escapeHtml(item.sku)} · Qty: <strong>${item.quantity}</strong></div>
              ${item.availability_warning ? `<div style="color:#b91c1c;font-size:12px;font-weight:700;margin-top:3px;">${escapeHtml(item.availability_warning)}</div>` : ""}
            </div>
            <div class="item-price-col">
              <div>${formatINR(item.line_selling_total)}</div>
              ${item.line_original_total > item.line_selling_total ? `<div class="mrp-strike">${formatINR(item.line_original_total)}</div>` : ""}
            </div>
          </div>`
        )
        .join("");

      itemsList.querySelectorAll("img").forEach((img) => {
        img.addEventListener("error", () => {
          if (img.dataset.fallbackApplied === "1") return;
          img.dataset.fallbackApplied = "1";
          img.src = img.dataset.fallback || "/images/fallbacks/electronics.svg";
        });
      });
    }

    document.getElementById("sumOriginal").textContent = formatINR(summary.original_subtotal || 0);
    document.getElementById("sumDiscount").textContent = `-${formatINR(summary.discount_total || 0)}`;
    document.getElementById("sumSubtotal").textContent = formatINR(summary.subtotal || 0);

    const deliveryEl = document.getElementById("sumDelivery");
    const hintEl = document.getElementById("freeDeliveryHint");
    const deliveryCharge = Number(summary.delivery_charge || 0);

    if (deliveryCharge === 0) {
      deliveryEl.innerHTML = `<span class="save-green">FREE</span>`;
      hintEl.textContent = "Your order qualifies for FREE standard delivery.";
    } else {
      deliveryEl.textContent = formatINR(deliveryCharge);
      hintEl.textContent = `Add ${formatINR(summary.amount_for_free_delivery || 0)} more for FREE delivery (orders ₹${summary.free_delivery_threshold || 999}+).`;
    }

    document.getElementById("sumTotal").textContent = formatINR(summary.payable_total || 0);

    if (summary.has_stock_issues) {
      showBanner("Some items in your cart exceed current stock or are unavailable. Please adjust your cart on the storefront.", "error");
    }

    renderReviewSnapshot();
  }

  function bindEvents() {
    document.getElementById("toggleNewAddressBtn").addEventListener("click", () => openAddressForm(null));
    document.getElementById("cancelAddressBtn").addEventListener("click", closeAddressForm);

    document.getElementById("addressForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      showBanner("");
      const btn = document.getElementById("saveAddressBtn");
      const editingId = document.getElementById("editingAddressId").value.trim();

      const payload = {
        full_name: document.getElementById("addrFullName").value.trim(),
        mobile_number: document.getElementById("addrMobile").value.trim(),
        house_flat: document.getElementById("addrHouse").value.trim(),
        street_area: document.getElementById("addrStreet").value.trim(),
        landmark: document.getElementById("addrLandmark").value.trim(),
        city: document.getElementById("addrCity").value.trim(),
        state: document.getElementById("addrState").value.trim(),
        pincode: document.getElementById("addrPincode").value.trim(),
        address_type: document.getElementById("addrType").value,
        is_default: document.getElementById("addrDefault").checked
      };

      btn.disabled = true;
      btn.textContent = "Saving...";
      try {
        const res = editingId
          ? await global.ShopSphereAPI.updateAddress(Number(editingId), payload)
          : await global.ShopSphereAPI.createAddress(payload);
        state.addresses = res.addresses || [];
        if (res.address && res.address.id) {
          state.selectedAddressId = res.address.id;
        }
        closeAddressForm();
        renderAddresses();
        showToast(res.message || "Delivery address saved.");
      } catch (err) {
        showBanner(err.message || "Failed to save delivery address.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Save Address";
      }
    });

    document.getElementById("confirmOrderBtn").addEventListener("click", async () => {
      if (state.placingOrder) return;
      showBanner("");

      if (!state.selectedAddressId) {
        showBanner("Please save and select a delivery address first.", "error");
        return;
      }

      const btn = document.getElementById("confirmOrderBtn");
      state.placingOrder = true;
      btn.disabled = true;
      btn.textContent = "Placing Order...";

      try {
        const res = await global.ShopSphereAPI.placeOrder(
          {
            address_id: state.selectedAddressId,
            payment_method: "COD"
          },
          state.idempotencyKey
        );

        showToast(res.message || "Order placed successfully!");
        const orderRef = res.order?.order_number || res.order?.id;
        window.location.href = `order-confirmation.html?order=${encodeURIComponent(orderRef)}`;
      } catch (err) {
        // Rotate key only when validation failed so user can fix cart & retry cleanly
        state.idempotencyKey = newIdempotencyKey();
        showBanner(err.message || "Could not place your order. Please review your details.", "error");
        state.placingOrder = false;
        renderReviewSnapshot();
        btn.textContent = "Confirm & Place Order (COD)";
      }
    });
  }

  async function initCheckout() {
    initTheme();
    bindEvents();

    window.addEventListener("shopsphere:auth-changed", (e) => {
      if (!e.detail || !e.detail.user) {
        window.location.href = "login.html?redirect=checkout.html";
      }
    });

    if (global.ShopSphereAuth && global.ShopSphereAuth.whenReady) {
      await global.ShopSphereAuth.whenReady();
    }

    const user = global.ShopSphereAuth && global.ShopSphereAuth.getCurrentUser();
    if (!user) {
      window.location.href = "login.html?redirect=checkout.html";
      return;
    }

    state.idempotencyKey = newIdempotencyKey();

    try {
      const data = await global.ShopSphereAPI.getCheckoutSummary();
      state.cart = data.cart;
      state.addresses = data.addresses || [];

      document.getElementById("checkoutLoading").style.display = "none";

      if (!state.cart?.items?.length) {
        document.getElementById("checkoutEmpty").style.display = "block";
        return;
      }

      document.getElementById("checkoutContent").style.display = "grid";
      renderCartSummary();
      renderAddresses();

      const mergeNotice = sessionStorage.getItem("shopsphere_merge_notice");
      if (mergeNotice) {
        sessionStorage.removeItem("shopsphere_merge_notice");
        showToast(mergeNotice, "success");
      }
    } catch (err) {
      document.getElementById("checkoutLoading").style.display = "none";
      showBanner(err.message || "Failed to load checkout summary.", "error");
    }
  }

  document.addEventListener("DOMContentLoaded", initCheckout);
})(window);
