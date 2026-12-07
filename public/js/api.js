(function (global) {
  const CSRF_COOKIE = "shopsphere_csrf";
  let cachedCsrfToken = "";

  function readCookie(name) {
    const match = document.cookie
      .split("; ")
      .find((row) => row.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.split("=")[1]) : "";
  }

  async function ensureCsrfToken() {
    const fromCookie = readCookie(CSRF_COOKIE);
    if (fromCookie) {
      cachedCsrfToken = fromCookie;
      return fromCookie;
    }
    if (cachedCsrfToken) return cachedCsrfToken;

    const res = await fetch("/api/auth/csrf-token", {
      method: "GET",
      credentials: "include"
    });
    const data = await res.json();
    cachedCsrfToken = data.csrfToken || readCookie(CSRF_COOKIE) || "";
    return cachedCsrfToken;
  }

  async function request(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      const csrfToken = await ensureCsrfToken();
      if (csrfToken) {
        headers["X-CSRF-Token"] = csrfToken;
      }
    }

    const res = await fetch(path, {
      ...options,
      method,
      headers,
      credentials: "include"
    });

    const data = await res.json().catch(() => ({
      success: false,
      message: "Unexpected server response."
    }));

    if (data.csrfToken) {
      cachedCsrfToken = data.csrfToken;
    }

    if (!res.ok) {
      const err = new Error(data.message || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }

    return data;
  }

  function buildQuery(params = {}) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        qs.set(key, String(val).trim());
      }
    });
    const str = qs.toString();
    return str ? `?${str}` : "";
  }

  global.ShopSphereAPI = {
    ensureCsrfToken,
    getMe: () => request("/api/auth/me"),
    register: (payload) =>
      request("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    login: (payload) =>
      request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    logout: () =>
      request("/api/auth/logout", {
        method: "POST"
      }),
    updateProfile: (payload) =>
      request("/api/auth/profile", {
        method: "PUT",
        body: JSON.stringify(payload)
      }),
    changePassword: (payload) =>
      request("/api/auth/change-password", {
        method: "PUT",
        body: JSON.stringify(payload)
      }),
    getCategories: () => request("/api/categories"),
    getProducts: (params) => request(`/api/products${buildQuery(params)}`),
    getFeaturedProducts: (limit = 8) =>
      request(`/api/products/featured${buildQuery({ limit })}`),
    getSearchSuggestions: (q) =>
      request(`/api/products/suggestions${buildQuery({ q })}`),
    getProductById: (id) => request(`/api/products/${encodeURIComponent(id)}`),
    getCart: () => request("/api/cart"),
    addToCart: (product_id, quantity = 1) =>
      request("/api/cart", {
        method: "POST",
        body: JSON.stringify({ product_id, quantity })
      }),
    updateCartQty: (productId, quantity) =>
      request(`/api/cart/${encodeURIComponent(productId)}`, {
        method: "PUT",
        body: JSON.stringify({ quantity })
      }),
    removeFromCart: (productId) =>
      request(`/api/cart/${encodeURIComponent(productId)}`, {
        method: "DELETE"
      }),
    clearCart: () =>
      request("/api/cart", {
        method: "DELETE"
      }),
    mergeGuestCart: (items) =>
      request("/api/cart/merge", {
        method: "POST",
        body: JSON.stringify({ items })
      }),
    getWishlist: () => request("/api/wishlist"),
    addToWishlist: (product_id) =>
      request("/api/wishlist", {
        method: "POST",
        body: JSON.stringify({ product_id })
      }),
    removeFromWishlist: (productId) =>
      request(`/api/wishlist/${encodeURIComponent(productId)}`, {
        method: "DELETE"
      }),
    moveWishlistToCart: (productId) =>
      request(`/api/wishlist/${encodeURIComponent(productId)}/move-to-cart`, {
        method: "POST"
      }),
    getAddresses: () => request("/api/addresses"),
    createAddress: (payload) =>
      request("/api/addresses", {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    updateAddress: (id, payload) =>
      request(`/api/addresses/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify(payload)
      }),
    setDefaultAddress: (id) =>
      request(`/api/addresses/${encodeURIComponent(id)}/default`, {
        method: "PATCH"
      }),
    deleteAddress: (id) =>
      request(`/api/addresses/${encodeURIComponent(id)}`, {
        method: "DELETE"
      }),
    getCheckoutSummary: () => request("/api/orders/checkout-summary"),
    placeOrder: (payload, idempotencyKey = "") =>
      request("/api/orders", {
        method: "POST",
        headers: idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {},
        body: JSON.stringify(payload)
      }),
    getOrders: () => request("/api/orders"),
    getOrderById: (idOrNumber) =>
      request(`/api/orders/${encodeURIComponent(idOrNumber)}`),
    cancelOrder: (idOrNumber, reason = "Cancelled by customer") =>
      request(`/api/orders/${encodeURIComponent(idOrNumber)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason })
      }),
    createRazorpayOrder: (payload, idempotencyKey = "") =>
      request("/api/payments/razorpay/create-order", {
        method: "POST",
        headers: idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {},
        body: JSON.stringify(payload)
      }),
    verifyRazorpayPayment: (payload) =>
      request("/api/payments/razorpay/verify", {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    recordRazorpayFailure: (payload) =>
      request("/api/payments/razorpay/fail", {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    cancelRazorpayAttempt: (payload) =>
      request("/api/payments/razorpay/cancel", {
        method: "POST",
        body: JSON.stringify(payload)
      })
  };
})(window);
