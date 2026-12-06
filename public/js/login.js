(function () {
  const loginTab = document.getElementById("tabLogin");
  const registerTab = document.getElementById("tabRegister");
  const loginSection = document.getElementById("loginSection");
  const registerSection = document.getElementById("registerSection");
  const statusBanner = document.getElementById("statusBanner");

  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  const regPassword = document.getElementById("regPassword");
  const strengthFill = document.getElementById("strengthFill");
  const strengthText = document.getElementById("strengthText");

  function showMessage(message, type) {
    statusBanner.textContent = message;
    statusBanner.className = `status-banner ${type}`;
  }

  function clearMessage() {
    statusBanner.textContent = "";
    statusBanner.className = "status-banner";
  }

  function switchMode(mode) {
    clearMessage();
    const isRegister = mode === "register";
    loginTab.classList.toggle("active", !isRegister);
    registerTab.classList.toggle("active", isRegister);
    loginSection.classList.toggle("hidden", isRegister);
    registerSection.classList.toggle("hidden", !isRegister);
  }

  function evaluateStrength(pw) {
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[A-Z]/.test(pw)) score++;
    if (/[a-z]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;

    const pct = (score / 5) * 100;
    const labels = ["Enter a strong password", "Very Weak", "Weak", "Fair", "Good", "Strong"];
    const colors = ["#e5e7eb", "#ef4444", "#f97316", "#eab308", "#22c55e", "#16a34a"];

    strengthFill.style.width = `${pct}%`;
    strengthFill.style.backgroundColor = colors[score];
    strengthText.textContent = pw
      ? `Strength: ${labels[score]} (min 8 chars, A-Z, a-z, 0-9 & symbol)`
      : "Use 8+ chars with uppercase, lowercase, number & symbol";
  }

  // Show/hide toggles for all password inputs
  document.querySelectorAll(".toggle-password").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.target);
      if (!target) return;
      const showing = target.type === "text";
      target.type = showing ? "password" : "text";
      btn.textContent = showing ? "Show" : "Hide";
      btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
  });

  function getSafeRedirectUrl() {
    const raw = new URLSearchParams(window.location.search).get("redirect") || "";
    const allowed = new Set(["index.html", "checkout.html", "orders.html"]);
    return allowed.has(raw) ? raw : "index.html";
  }

  async function mergeGuestCartAfterAuth() {
    try {
      const raw = JSON.parse(localStorage.getItem("cart") || "[]");
      if (!Array.isArray(raw) || raw.length === 0) return;
      const items = raw
        .map((item) => ({
          product_id: Number(item.product_id ?? item.id),
          quantity: Math.max(1, Number(item.quantity) || 1)
        }))
        .filter((x) => Number.isInteger(x.product_id) && x.product_id > 0);

      if (items.length > 0) {
        const mergeRes = await window.ShopSphereAPI.mergeGuestCart(items);
        if (mergeRes && mergeRes.message) {
          sessionStorage.setItem("shopsphere_merge_notice", mergeRes.message);
        }
      }
      localStorage.removeItem("cart");
    } catch (_err) {
      // Do not block login redirect if guest cart merge encounters an issue; catalog page retries or handles safely
    }
  }

  loginTab.addEventListener("click", () => switchMode("login"));
  registerTab.addEventListener("click", () => switchMode("register"));
  document.getElementById("goRegister").addEventListener("click", () => switchMode("register"));
  document.getElementById("goLogin").addEventListener("click", () => switchMode("login"));
  regPassword.addEventListener("input", (e) => evaluateStrength(e.target.value));

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();

    const submitBtn = document.getElementById("loginSubmitBtn");
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;

    if (!email || !password) {
      showMessage("Please enter your email address and password.", "error");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Signing In...";

    try {
      const res = await window.ShopSphereAPI.login({ email, password });
      localStorage.removeItem("user");
      await mergeGuestCartAfterAuth();
      showMessage(res.message || "Login successful! Redirecting...", "success");
      const targetUrl = getSafeRedirectUrl();
      setTimeout(() => {
        window.location.href = targetUrl;
      }, 500);
    } catch (err) {
      showMessage(err.message, "error");
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign In";
    }
  });

  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();

    const submitBtn = document.getElementById("registerSubmitBtn");
    const full_name = document.getElementById("regName").value.trim();
    const email = document.getElementById("regEmail").value.trim();
    const mobile = document.getElementById("regMobile").value.trim();
    const password = regPassword.value;
    const confirm_password = document.getElementById("regConfirmPassword").value;

    if (password !== confirm_password) {
      showMessage("Password and confirm password do not match.", "error");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Creating Account...";

    try {
      const res = await window.ShopSphereAPI.register({
        full_name,
        email,
        mobile,
        password,
        confirm_password
      });
      localStorage.removeItem("user");
      await mergeGuestCartAfterAuth();
      showMessage(res.message || "Account created! Redirecting...", "success");
      const targetUrl = getSafeRedirectUrl();
      setTimeout(() => {
        window.location.href = targetUrl;
      }, 650);
    } catch (err) {
      showMessage(err.message, "error");
      submitBtn.disabled = false;
      submitBtn.textContent = "Create Account";
    }
  });

  // Initialize mode from URL (?mode=register) and check existing authenticated session
  (async function init() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "register") {
      switchMode("register");
    }

    try {
      await window.ShopSphereAPI.ensureCsrfToken();
      const me = await window.ShopSphereAPI.getMe();
      if (me && me.user) {
        window.location.href = getSafeRedirectUrl();
      }
    } catch (_err) {
      // Guest user — stay on login/register page
    }
  })();
})();
