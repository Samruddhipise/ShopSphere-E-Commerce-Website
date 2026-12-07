(function (global) {
  const state = {
    orders: [],
    busyCancelId: null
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

  function formatDate(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short"
    });
  }

  function showBanner(msg, type = "error") {
    const el = document.getElementById("ordersBanner");
    if (!el) return;
    if (!msg) {
      el.textContent = "";
      el.className = "alert-banner no-print";
      return;
    }
    el.textContent = msg;
    el.className = `alert-banner no-print ${type}`;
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

  function renderTimelineHtml(timeline) {
    const steps = timeline?.steps || [];
    return `
      <div class="timeline" aria-label="Order tracking timeline">
        ${steps
          .map((s, idx) => {
            const symbol =
              s.state === "completed"
                ? "✓"
                : s.state === "cancelled"
                ? "✕"
                : s.state === "current"
                ? String(idx + 1)
                : String(idx + 1);
            return `
              <div class="tl-step ${escapeHtml(s.state)}">
                <div class="tl-dot">${symbol}</div>
                <div class="tl-label">${escapeHtml(s.label)}</div>
              </div>`;
          })
          .join("")}
      </div>`;
  }

  function bindFallbackImages(root) {
    root.querySelectorAll("img").forEach((img) => {
      img.addEventListener("error", () => {
        if (img.dataset.fallbackApplied === "1") return;
        img.dataset.fallbackApplied = "1";
        img.src = img.dataset.fallback || "/images/fallbacks/electronics.svg";
      });
    });
  }

  function openOrderModal(orderId) {
    const order = state.orders.find((o) => Number(o.id) === Number(orderId));
    if (!order) return;

    const modal = document.getElementById("orderDetailModal");
    const card = document.getElementById("orderDetailCard");
    const addr = order.shipping_address;
    const p = order.pricing;

    card.innerHTML = `
      <div class="panel-head">
        <div>
          <h2>Order Summary — ${escapeHtml(order.order_number)}</h2>
          <div class="subtitle">Placed on ${escapeHtml(formatDate(order.created_at))}</div>
        </div>
        <div class="no-print" style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="printModalOrderBtn">🖨️ Print Summary</button>
          <button type="button" class="btn btn-outline btn-sm" id="closeOrderModalBtn">&times; Close</button>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div><strong>Status:</strong> <span class="status-pill status-${escapeHtml(order.status)}">${escapeHtml(order.status_label)}</span></div>
        <div><strong>Payment:</strong> ${escapeHtml(order.payment_method_label)} (${escapeHtml(order.payment_status)})</div>
      </div>

      ${order.payment_details && order.payment_details.razorpay_payment_id ? `<div class="subtitle" style="margin-bottom:8px;">Razorpay Payment ID: <strong>${escapeHtml(order.payment_details.razorpay_payment_id)}</strong></div>` : ""}
      ${order.payment_details && order.payment_details.failure_reason && order.payment_status !== "paid" ? `<div class="subtitle" style="margin-bottom:8px;color:#b91c1c;">Payment Note: ${escapeHtml(order.payment_details.failure_reason)}</div>` : ""}
      ${order.status === "cancelled" && order.cancellation_reason ? `<div class="subtitle" style="margin-bottom:10px;color:#b91c1c;">Cancellation Reason: ${escapeHtml(order.cancellation_reason)}</div>` : ""}

      ${renderTimelineHtml(order.timeline)}

      <div style="margin:14px 0;padding:12px;border:1px solid var(--border);border-radius:12px;">
        <h3 style="font-size:14.5px;margin-bottom:6px;">Delivery Address Snapshot</h3>
        <div class="addr-lines">
          <div><strong>${escapeHtml(addr.full_name)}</strong> (${escapeHtml(addr.address_type)})</div>
          <div>${escapeHtml(addr.address_line)}${addr.landmark ? `, Landmark: ${escapeHtml(addr.landmark)}` : ""}</div>
          <div>${escapeHtml(addr.city)}, ${escapeHtml(addr.state)} - <strong>${escapeHtml(addr.pincode)}</strong></div>
          <div>Mobile: ${escapeHtml(addr.mobile_number)}</div>
        </div>
      </div>

      <div style="margin:14px 0;">
        <h3 style="font-size:14.5px;margin-bottom:8px;">Items Ordered (${order.items.length})</h3>
        ${order.items
          .map(
            (it) => `
          <div class="item-row">
            <img class="item-thumb" src="${escapeHtml(it.image_url)}" data-fallback="${escapeHtml(it.fallback_image_url)}" alt="${escapeHtml(it.product_name)}">
            <div class="item-info">
              <div class="item-title">${escapeHtml(it.product_name)}</div>
              <div class="item-meta">${escapeHtml(it.brand)} · SKU: ${escapeHtml(it.product_sku)} · Qty: ${it.quantity} × ${formatINR(it.unit_price)}</div>
            </div>
            <div class="item-price-col">${formatINR(it.line_total)}</div>
          </div>`
          )
          .join("")}
      </div>

      <div class="summary-lines" style="padding-top:10px;border-top:2px solid var(--border);">
        <div class="sum-line"><span>Subtotal (MRP)</span><span>${formatINR(p.original_subtotal)}</span></div>
        <div class="sum-line"><span>Product Discounts</span><span class="save-green">-${formatINR(p.discount_total)}</span></div>
        <div class="sum-line"><span>Delivery Charges</span><span>${p.delivery_charge === 0 ? "FREE" : formatINR(p.delivery_charge)}</span></div>
        <div class="sum-line sum-total"><span>Total Payable</span><span>${formatINR(p.total_amount)}</span></div>
      </div>
    `;

    bindFallbackImages(card);
    modal.style.display = "flex";

    document.getElementById("closeOrderModalBtn").addEventListener("click", () => {
      modal.style.display = "none";
    });
    document.getElementById("printModalOrderBtn").addEventListener("click", () => {
      document.body.classList.add("printing-single");
      window.print();
      document.body.classList.remove("printing-single");
    });
  }

  async function handleRetryPayment(orderId) {
    showBanner("");
    try {
      const initRes = await global.ShopSphereAPI.createRazorpayOrder({ retry_order_id: orderId });
      if (typeof global.Razorpay !== "function") {
        throw new Error("Razorpay Checkout script failed to load.");
      }
      const rzpCfg = initRes.razorpay;
      let handled = false;
      const rzp = new global.Razorpay({
        key: rzpCfg.key_id,
        amount: rzpCfg.amount,
        currency: rzpCfg.currency,
        name: "ShopSphere",
        description: `Retry Payment — ${initRes.order.order_number} (Test Mode)`,
        order_id: rzpCfg.order_id,
        prefill: rzpCfg.prefill,
        theme: { color: "#ff6b35" },
        handler: async (response) => {
          handled = true;
          try {
            const verifyRes = await global.ShopSphereAPI.verifyRazorpayPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            });
            const idx = state.orders.findIndex((o) => Number(o.id) === Number(orderId));
            if (idx !== -1 && verifyRes.order) state.orders[idx] = verifyRes.order;
            renderOrders();
            showToast(verifyRes.message || "Payment verified and order confirmed!", "success");
          } catch (err) {
            showBanner(err.message || "Payment verification failed.", "error");
          }
        },
        modal: {
          ondismiss: async () => {
            if (handled) return;
            handled = true;
            await global.ShopSphereAPI.cancelRazorpayAttempt({ razorpay_order_id: rzpCfg.order_id }).catch(() => {});
            showToast("Payment cancelled.", "error");
          }
        }
      });
      rzp.on("payment.failed", async (failResp) => {
        if (handled) return;
        handled = true;
        const desc = failResp?.error?.description || "Payment failed";
        await global.ShopSphereAPI.recordRazorpayFailure({
          razorpay_order_id: rzpCfg.order_id,
          reason: desc
        }).catch(() => {});
        const res = await global.ShopSphereAPI.getOrders().catch(() => null);
        if (res && res.orders) state.orders = res.orders;
        renderOrders();
        showBanner(`Payment failed: ${desc}`, "error");
      });
      rzp.open();
    } catch (err) {
      showBanner(err.message || "Unable to retry Razorpay payment.", "error");
    }
  }

  async function handleCancelOrder(orderId, orderNumber) {
    if (state.busyCancelId) return;
    if (!window.confirm(`Cancel order ${orderNumber}? Stock will be restored automatically.`)) {
      return;
    }

    const reasonInput = window.prompt("Optional cancellation reason:", "Ordered by mistake");
    if (reasonInput === null) return;

    state.busyCancelId = orderId;
    renderOrders();

    try {
      const res = await global.ShopSphereAPI.cancelOrder(orderId, reasonInput.trim() || "Cancelled by customer");
      const idx = state.orders.findIndex((o) => Number(o.id) === Number(orderId));
      if (idx !== -1 && res.order) {
        state.orders[idx] = res.order;
      }
      showToast(res.message || "Order cancelled and stock restored.", "success");
    } catch (err) {
      showToast(err.message || "Unable to cancel order.", "error");
    } finally {
      state.busyCancelId = null;
      renderOrders();
    }
  }

  function renderOrders() {
    const listEl = document.getElementById("ordersList");
    const emptyEl = document.getElementById("ordersEmpty");

    if (!state.orders.length) {
      listEl.innerHTML = "";
      emptyEl.style.display = "block";
      return;
    }

    emptyEl.style.display = "none";
    listEl.innerHTML = state.orders
      .map((order) => {
        const cancelling = state.busyCancelId === order.id;
        const addr = order.shipping_address;
        return `
          <article class="panel" data-order-id="${order.id}">
            <div class="panel-head">
              <div>
                <h2 style="font-size:17px;">Order #${escapeHtml(order.order_number)}</h2>
                <div class="subtitle">Placed on ${escapeHtml(formatDate(order.created_at))} · Payment: ${escapeHtml(order.payment_method_label)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <span class="status-pill status-${escapeHtml(order.status)}">${escapeHtml(order.status_label)}</span>
                <strong style="font-size:17px;">${formatINR(order.pricing.total_amount)}</strong>
              </div>
            </div>

            ${renderTimelineHtml(order.timeline)}

            <div style="margin:10px 0;">
              ${order.items
                .map(
                  (it) => `
                <div class="item-row">
                  <img class="item-thumb" src="${escapeHtml(it.image_url)}" data-fallback="${escapeHtml(it.fallback_image_url)}" alt="${escapeHtml(it.product_name)}">
                  <div class="item-info">
                    <div class="item-title">${escapeHtml(it.product_name)}</div>
                    <div class="item-meta">Qty: ${it.quantity} × ${formatINR(it.unit_price)}</div>
                  </div>
                  <div class="item-price-col">${formatINR(it.line_total)}</div>
                </div>`
                )
                .join("")}
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding-top:10px;border-top:1px solid var(--border);">
              <div class="subtitle">
                Deliver to: <strong>${escapeHtml(addr.full_name)}</strong>, ${escapeHtml(addr.city)} - ${escapeHtml(addr.pincode)}
                ${order.status === "cancelled" && order.stock_restored ? ` · <span style="color:var(--success);font-weight:700;">Stock Restored</span>` : ""}
              </div>
              <div class="no-print" style="display:flex;gap:8px;flex-wrap:wrap;">
                ${
                  order.can_retry_payment
                    ? `<button type="button" class="btn btn-primary btn-sm" data-retry-order="${order.id}">Retry Payment</button>`
                    : ""
                }
                <button type="button" class="btn btn-outline btn-sm" data-view-order="${order.id}">Details &amp; Print Summary</button>
                ${
                  order.can_cancel
                    ? `<button type="button" class="btn btn-danger-soft btn-sm" data-cancel-order="${order.id}" data-order-num="${escapeHtml(order.order_number)}" ${cancelling ? "disabled" : ""}>${cancelling ? "Cancelling..." : "Cancel Order"}</button>`
                    : ""
                }
              </div>
            </div>
          </article>`;
      })
      .join("");

    bindFallbackImages(listEl);

    listEl.querySelectorAll("[data-retry-order]").forEach((btn) => {
      btn.addEventListener("click", () => handleRetryPayment(Number(btn.dataset.retryOrder)));
    });

    listEl.querySelectorAll("[data-view-order]").forEach((btn) => {
      btn.addEventListener("click", () => openOrderModal(Number(btn.dataset.viewOrder)));
    });

    listEl.querySelectorAll("[data-cancel-order]").forEach((btn) => {
      btn.addEventListener("click", () =>
        handleCancelOrder(Number(btn.dataset.cancelOrder), btn.dataset.orderNum)
      );
    });
  }

  async function initOrders() {
    initTheme();

    window.addEventListener("shopsphere:auth-changed", (e) => {
      if (!e.detail || !e.detail.user) {
        window.location.href = "login.html?redirect=orders.html";
      }
    });

    const modal = document.getElementById("orderDetailModal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.style.display = "none";
      });
    }

    if (global.ShopSphereAuth && global.ShopSphereAuth.whenReady) {
      await global.ShopSphereAuth.whenReady();
    }

    const user = global.ShopSphereAuth && global.ShopSphereAuth.getCurrentUser();
    if (!user) {
      window.location.href = "login.html?redirect=orders.html";
      return;
    }

    try {
      const res = await global.ShopSphereAPI.getOrders();
      state.orders = res.orders || [];
      document.getElementById("ordersLoading").style.display = "none";
      renderOrders();
    } catch (err) {
      document.getElementById("ordersLoading").style.display = "none";
      showBanner(err.message || "Failed to load your order history.", "error");
    }
  }

  document.addEventListener("DOMContentLoaded", initOrders);
})(window);
