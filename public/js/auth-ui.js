(function (global) {
  let currentUser = null;
  let resolveAuthReady;
  const authReadyPromise = new Promise((resolve) => {
    resolveAuthReady = resolve;
  });

  function emitAuthChanged() {
    window.dispatchEvent(
      new CustomEvent("shopsphere:auth-changed", {
        detail: { user: currentUser }
      })
    );
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderNavbarAuth() {
    const container = document.getElementById("authNavArea");
    if (!container) return;

    if (!currentUser) {
      container.innerHTML = `
        <a href="login.html" class="nav-auth-btn nav-login-link">Login</a>
        <a href="login.html?mode=register" class="nav-auth-btn nav-register-link">Register</a>
      `;
      return;
    }

    const roleBadge =
      currentUser.role === "admin"
        ? `<span class="role-badge">Admin</span>`
        : "";

    container.innerHTML = `
      <span class="user-greeting" title="${escapeHtml(currentUser.email)}">
        👤 ${escapeHtml(currentUser.full_name)} ${roleBadge}
      </span>
      <a href="orders.html" class="nav-auth-btn nav-orders-link" style="background:rgba(255,255,255,0.16);color:#fff;border:1px solid rgba(255,255,255,0.3);">📦 My Orders</a>
      <button type="button" class="nav-auth-btn profile-nav-btn" id="openProfileBtn">Profile</button>
      <button type="button" class="nav-auth-btn logout-nav-btn" id="logoutBtn">Logout</button>
    `;

    document.getElementById("openProfileBtn").addEventListener("click", openProfileModal);
    document.getElementById("logoutBtn").addEventListener("click", handleLogout);
  }

  function showProfileStatus(message, type) {
    const banner = document.getElementById("profileStatusBanner");
    if (!banner) return;
    banner.textContent = message;
    banner.className = `profile-status ${type}`;
  }

  function clearProfileStatus() {
    const banner = document.getElementById("profileStatusBanner");
    if (!banner) return;
    banner.textContent = "";
    banner.className = "profile-status";
  }

  function openProfileModal() {
    if (!currentUser) {
      window.location.href = "login.html";
      return;
    }
    const modal = document.getElementById("profileModal");
    if (!modal) {
      window.location.href = "index.html?openProfile=1";
      return;
    }
    clearProfileStatus();
    document.getElementById("profileName").value = currentUser.full_name || "";
    document.getElementById("profileEmail").value = currentUser.email || "";
    document.getElementById("profileMobile").value = currentUser.mobile || "";
    document.getElementById("currentPasswordInput").value = "";
    document.getElementById("newPasswordInput").value = "";
    document.getElementById("confirmNewPasswordInput").value = "";
    modal.style.display = "flex";
  }

  function closeProfileModal() {
    const modal = document.getElementById("profileModal");
    if (modal) modal.style.display = "none";
  }

  async function handleLogout() {
    try {
      await global.ShopSphereAPI.logout();
    } catch (_err) {
      // Clear local state regardless
    }
    currentUser = null;
    localStorage.removeItem("user");
    renderNavbarAuth();
    closeProfileModal();
    emitAuthChanged();
  }

  function initProfileModalEvents() {
    const modal = document.getElementById("profileModal");
    const closeBtn = document.getElementById("closeProfileModalBtn");
    const profileForm = document.getElementById("profileForm");
    const passwordForm = document.getElementById("changePasswordForm");

    if (closeBtn) {
      closeBtn.addEventListener("click", closeProfileModal);
    }

    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeProfileModal();
      });
    }

    // Show/hide toggles in profile password form
    document.querySelectorAll("#profileModal .pw-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById(btn.dataset.target);
        if (!input) return;
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "Show" : "Hide";
      });
    });

    if (profileForm) {
      profileForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearProfileStatus();
        const saveBtn = document.getElementById("saveProfileBtn");
        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
        try {
          const res = await global.ShopSphereAPI.updateProfile({
            full_name: document.getElementById("profileName").value.trim(),
            mobile: document.getElementById("profileMobile").value.trim()
          });
          currentUser = res.user;
          renderNavbarAuth();
          showProfileStatus(res.message || "Profile updated successfully.", "success");
        } catch (err) {
          showProfileStatus(err.message, "error");
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = "Save Profile";
        }
      });
    }

    if (passwordForm) {
      passwordForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearProfileStatus();
        const pwBtn = document.getElementById("savePasswordBtn");
        const current_password = document.getElementById("currentPasswordInput").value;
        const new_password = document.getElementById("newPasswordInput").value;
        const confirm_password = document.getElementById("confirmNewPasswordInput").value;

        if (new_password !== confirm_password) {
          showProfileStatus("New password and confirm password do not match.", "error");
          return;
        }

        pwBtn.disabled = true;
        pwBtn.textContent = "Updating...";
        try {
          const res = await global.ShopSphereAPI.changePassword({
            current_password,
            new_password,
            confirm_password
          });
          passwordForm.reset();
          showProfileStatus(res.message || "Password changed successfully.", "success");
        } catch (err) {
          showProfileStatus(err.message, "error");
        } finally {
          pwBtn.disabled = false;
          pwBtn.textContent = "Update Password";
        }
      });
    }
  }

  async function initAuth() {
    // Clean up legacy simulated localStorage auth key
    localStorage.removeItem("user");
    initProfileModalEvents();

    try {
      await global.ShopSphereAPI.ensureCsrfToken();
      const res = await global.ShopSphereAPI.getMe();
      currentUser = res.user || null;
    } catch (_err) {
      currentUser = null;
    }
    renderNavbarAuth();
    resolveAuthReady(currentUser);
    emitAuthChanged();

    const params = new URLSearchParams(window.location.search);
    if (params.get("openProfile") === "1" && currentUser && document.getElementById("profileModal")) {
      openProfileModal();
    }
  }

  global.ShopSphereAuth = {
    initAuth,
    whenReady: () => authReadyPromise,
    getCurrentUser: () => currentUser,
    openProfileModal
  };

  document.addEventListener("DOMContentLoaded", initAuth);
})(window);
