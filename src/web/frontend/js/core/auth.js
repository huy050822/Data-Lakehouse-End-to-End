import { AUTH_MODE, showToast } from "./config.js";

const STORAGE_KEYS = Object.freeze({
    token: "auth_token",
    role: "auth_role",
    user: "auth_user",
    section: "active_section"
});

export function initAuth({ API_BASE_URL, restoreLastSection, loadSyncLogs }) {
    // Dọn token cũ còn sót ở localStorage để tránh tồn tại vĩnh viễn trên máy dùng chung
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.removeItem(STORAGE_KEYS.role);
    localStorage.removeItem(STORAGE_KEYS.user);

    let currentUserToken = sessionStorage.getItem(STORAGE_KEYS.token);
    let currentRole = sessionStorage.getItem(STORAGE_KEYS.role);
    let currentUsername = sessionStorage.getItem(STORAGE_KEYS.user);
    let isSubmitting = false;

    const loginScreen = document.getElementById("login-screen");
    const mainApp = document.getElementById("main-app");
    const loginForm = document.getElementById("login-form");
    const logoutBtn = document.getElementById("logout-btn");
    const userDisplay = document.getElementById("user-display");

    function getToken() {
        return currentUserToken;
    }

    function getRole() {
        return currentRole;
    }

    function getUsername() {
        return currentUsername || currentUserToken;
    }

    function isAdmin() {
        return getUsername() === "admin";
    }

    function clearSensitiveDOM() {
        const sensitiveIds = [
            "table-body",
            "analytics-preview-head",
            "analytics-preview-body",
            "manage-dots-tbody",
            "facility-list-body",
            "leader-list-body"
        ];
        sensitiveIds.forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.replaceChildren();
        });
        document.getElementById("manage-dots-modal")?.classList.add("hidden");
        document.getElementById("add-dot-modal")?.classList.add("hidden");
    }

    function clearSessionState() {
        Object.values(STORAGE_KEYS).forEach((key) => {
            sessionStorage.removeItem(key);
            localStorage.removeItem(key);
        });
        currentUserToken = null;
        currentRole = null;
        currentUsername = null;
        clearSensitiveDOM();
    }

    function forceLogout(reason = "") {
        clearSessionState();
        loginScreen?.classList.remove("hidden");
        mainApp?.classList.add("hidden");
        if (reason) {
            showToast(reason, true);
        }
    }

    function applyAuthenticatedUI() {
        loginScreen?.classList.add("hidden");
        mainApp?.classList.remove("hidden");

        if (userDisplay) {
            const displayName = getUsername() || "";
            userDisplay.textContent = currentRole
                ? `Xin chào, ${displayName} (${currentRole})`
                : `Xin chào, ${displayName}`;
        }

        const adminTools = document.getElementById("admin-map-tools");
        if (adminTools) {
            if (isAdmin()) {
                adminTools.classList.remove("hidden");
            } else {
                adminTools.classList.add("hidden");
            }
        }

        restoreLastSection();
        setTimeout(loadSyncLogs, 100);
    }

    async function checkAuth() {
        if (AUTH_MODE === "cookie") {
            try {
                const res = await fetch(`${API_BASE_URL}/auth/me`, {
                    cache: "no-store",
                    credentials: "include"
                });
                if (!res.ok) {
                    forceLogout();
                    return;
                }
                const data = await res.json();
                currentUserToken = "cookie-session";
                currentUsername = data.username || "";
                currentRole = data.role || "";
                applyAuthenticatedUI();
            } catch {
                forceLogout();
            }
            return;
        }

        if (currentUserToken) {
            applyAuthenticatedUI();
        } else {
            loginScreen?.classList.remove("hidden");
            mainApp?.classList.add("hidden");
        }
    }

    loginForm?.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;

        const usernameInput = document.getElementById("username");
        const passwordInput = document.getElementById("password");
        const submitBtn = loginForm.querySelector('button[type="submit"]');

        const user = usernameInput?.value.trim() || "";
        const pass = passwordInput?.value || "";

        if (!user || !pass) {
            showToast("Vui lòng nhập đầy đủ tài khoản và mật khẩu.", true);
            return;
        }

        isSubmitting = true;
        if (submitBtn) submitBtn.disabled = true;

        try {
            const fetchOptions = {
                method: "POST",
                cache: "no-store",
                referrerPolicy: "no-referrer",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    username: user,
                    password: pass
                })
            };
            if (AUTH_MODE === "cookie") {
                fetchOptions.credentials = "include";
            }

            const res = await fetch(`${API_BASE_URL}/auth/login`, fetchOptions);

            // Xóa mật khẩu khỏi DOM ngay sau khi gửi request
            if (passwordInput) passwordInput.value = "";

            if (res.status === 429) {
                showToast("Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.", true);
                return;
            }
            if (!res.ok) {
                showToast("Sai tài khoản hoặc mật khẩu! Vui lòng thử lại.", true);
                return;
            }

            const data = await res.json();
            currentUsername = data.username || user;
            currentRole = data.role || "";

            if (AUTH_MODE === "cookie") {
                currentUserToken = "cookie-session";
            } else {
                if (!data.token || typeof data.token !== "string") {
                    throw new Error("Máy chủ không trả về mã phiên hợp lệ.");
                }
                currentUserToken = data.token;
                sessionStorage.setItem(STORAGE_KEYS.token, currentUserToken);
                sessionStorage.setItem(STORAGE_KEYS.role, currentRole);
                sessionStorage.setItem(STORAGE_KEYS.user, currentUsername);
            }

            applyAuthenticatedUI();
        } catch (err) {
            console.error(err);
            showToast("Không thể kết nối đến máy chủ.", true);
        } finally {
            isSubmitting = false;
            if (submitBtn) submitBtn.disabled = false;
        }
    });

    logoutBtn?.addEventListener("click", async () => {
        if (AUTH_MODE === "cookie") {
            await fetch(`${API_BASE_URL}/auth/logout`, {
                method: "POST",
                credentials: "include"
            }).catch(() => {});
        }
        clearSessionState();
        window.location.reload();
    });

    return Object.freeze({
        getToken,
        getRole,
        getUsername,
        isAdmin,
        checkAuth,
        forceLogout
    });
}