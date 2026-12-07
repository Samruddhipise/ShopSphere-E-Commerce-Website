(function (global) {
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

  function showError(msg) {
    const el = document.getElementById("confirmBanner");
    if (!el) return;
    el.textContent = msg;
    el.className = "alert-banner error";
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

  function renderOrder(order) {
    document.getElementById("confOrderNumber").textContent = order.order_number;
    document.getElementById("confOrderDate").textContent = formatDate(order.created_at);

    const statusBadge = document.getElementById("confStatusBadge");
    statusBadge.textContent = order.status_label;
    statusBadge.className = `status-pill status-${order.status}`;

    const totalQty = order.items.reduce((sum, it) => sum + Number(it.quantity || 1), 0);
    document.getElementById("confItemCount").textContent = String(totalQty);

    const itemsBox = document.getElementById("confItemsList");
    itemsBox.innerHTML = order.items
      .map(
        (it) => `
        <div class="item-row">
          <img class="item-thumb" src="${escapeHtml(it.image_url)}" data-fallback="${escapeHtml(it.fallback_image_url)}" alt="${escapeHtml(it.product_name)}">
          <div class="item-info">
            <div class="item-title">${escapeHtml(it.product_name)}</div>
            <div class="item-meta">${escapeHtml(it.brand)} · SKU: ${escapeHtml(it.product_sku)} · Qty: <strong>${it.quantity}</strong></div>
          </div>
          <div class="item-price-col">
            <div>${formatINR(it.line_total)}</div>
            <div class="item-meta">${formatINR(it.unit_price)} each</div>
          </div>
        </div>`
      )
      .join("");

    itemsBox.querySelectorAll("img").forEach((img) => {
      img.addEventListener("error", () => {
        if (img.dataset.fallbackApplied === "1") return;
        img.dataset.fallbackApplied = "1";
        img.src = img.dataset.fallback || "/images/fallbacks/electronics.svg";
      });
    });

    const addr = order.shipping_address;
    document.getElementById("confShippingBox").innerHTML = `
      <div><strong>${escapeHtml(addr.full_name)}</strong> <span class="tag-pill">${escapeHtml(addr.address_type)}</span></div>
      <div style="margin-top:4px;">${escapeHtml(addr.address_line)}</div>
      ${addr.landmark ? `<div>Landmark: ${escapeHtml(addr.landmark)}</div>` : ""}
      <div>${escapeHtml(addr.city)}, ${escapeHtml(addr.state)} - <strong>${escapeHtml(addr.pincode)}</strong></div>
      <div>Mobile: <strong>${escapeHtml(addr.mobile_number)}</strong></div>
    `;

    document.getElementById("confPayMethod").textContent = order.payment_method_label;
    document.getElementById("confPayStatus").textContent =
      order.payment_status === "paid"
        ? "Paid (Verified)"
        : order.payment_status === "failed"
        ? "Payment Failed"
        : order.payment_method === "COD"
        ? "Pending (Pay on Delivery)"
        : "Pending Payment";

    const refRow = document.getElementById("confPayRefRow");
    const refVal = document.getElementById("confPayRef");
    if (refRow && refVal && order.payment_details && order.payment_details.razorpay_payment_id) {
      refVal.textContent = order.payment_details.razorpay_payment_id;
      refRow.style.display = "block";
    }

    const p = order.pricing;
    document.getElementById("confOrigSub").textContent = formatINR(p.original_subtotal);
    document.getElementById("confDisc").textContent = `-${formatINR(p.discount_total)}`;
    document.getElementById("confDelivery").innerHTML =
      p.delivery_charge === 0 ? `<span class="save-green">FREE</span>` : formatINR(p.delivery_charge);
    document.getElementById("confTotal").textContent = formatINR(p.total_amount);

    document.getElementById("printConfirmBtn").addEventListener("click", () => window.print());
  }

  async function initConfirmation() {
    initTheme();

    window.addEventListener("shopsphere:auth-changed", (e) => {
      if (!e.detail || !e.detail.user) {
        window.location.href = "login.html?redirect=orders.html";
      }
    });

    if (global.ShopSphereAuth && global.ShopSphereAuth.whenReady) {
      await global.ShopSphereAuth.whenReady();
    }
    const user = global.ShopSphereAuth && global.ShopSphereAuth.getCurrentUser();
    if (!user) {
      window.location.href = "login.html?redirect=orders.html";
      return;
    }

    const orderRef = new URLSearchParams(window.location.search).get("order");
    if (!orderRef) {
      document.getElementById("confirmLoading").style.display = "none";
      showError("No order reference provided. Open My Orders to view your order history.");
      return;
    }

    try {
      const res = await global.ShopSphereAPI.getOrderById(orderRef);
      document.getElementById("confirmLoading").style.display = "none";
      document.getElementById("confirmContent").style.display = "block";
      renderOrder(res.order);
    } catch (err) {
      document.getElementById("confirmLoading").style.display = "none";
      showError(err.message || "Unable to load order confirmation.");
    }
  }

  document.addEventListener("DOMContentLoaded", initConfirmation);
})(window);
