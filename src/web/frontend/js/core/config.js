export const API_BASE_URL = "http://localhost:8000/api/v1";

// Đổi sang "cookie" sau khi Backend hỗ trợ JWT qua HttpOnly Cookie + CORS allow_credentials=True
export const AUTH_MODE = "cookie";

export const $ = (id) => document.getElementById(id);

export function escapePopupText(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

export function sanitizePhoneHref(phone) {
    return String(phone ?? "").replace(/[^0-9+]/g, "");
}

export async function apiFetch(path, options = {}, { getToken, onUnauthorized } = {}) {
    // Chặn gửi kèm token ra URL bên ngoài (chỉ cho phép đường dẫn tương đối bắt đầu bằng "/")
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
        throw new Error("Đường dẫn API không hợp lệ.");
    }

    const headers = new Headers(options.headers || {});
    const fetchOptions = {
        cache: "no-store",
        referrerPolicy: "no-referrer",
        ...options,
        headers
    };

    if (AUTH_MODE === "cookie") {
        fetchOptions.credentials = "include";
    } else if (typeof getToken === "function") {
        const token = getToken();
        if (token) {
            headers.set("x-user-token", token);
        }
    }

    const response = await fetch(`${API_BASE_URL}${path}`, fetchOptions);

    if (response.status === 401 && typeof onUnauthorized === "function") {
        onUnauthorized("Phiên đăng nhập đã hết hạn hoặc không hợp lệ.");
    }

    return response;
}

export function showToast(message, isError = false) {
    let container = document.getElementById("toast-container");
    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.className = "fixed top-5 right-5 z-[9999] flex flex-col gap-2";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    const bgColor = isError ? "bg-red-600" : "bg-green-600";
    toast.className = `${bgColor} text-white px-4 py-3 rounded shadow-xl flex items-center gap-3 transform transition-all duration-300 translate-x-full opacity-0 border border-white/20 min-w-[250px] max-w-md`;
    toast.setAttribute("role", "status");

    const badge = document.createElement("span");
    badge.className = "text-xs font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/20 shrink-0";
    badge.textContent = isError ? "Lỗi" : "OK";

    const text = document.createElement("span");
    text.className = "font-medium text-sm break-words";
    text.textContent = String(message ?? "");

    toast.append(badge, text);
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.remove("translate-x-full", "opacity-0");
    }, 10);

    setTimeout(() => {
        toast.classList.add("translate-x-full", "opacity-0");
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}