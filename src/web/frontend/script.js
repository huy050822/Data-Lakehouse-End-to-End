document.addEventListener("dragover", (e) => e.preventDefault(), true);
document.addEventListener("drop", (e) => e.preventDefault(), true);

document.addEventListener("DOMContentLoaded", () => {
    const API_BASE_URL = "http://localhost:8000/api/v1";
    
    // Đổi lại sang localStorage để chống lỗi mất session khi F5 ở chế độ file:///
    let currentUserToken = localStorage.getItem("auth_token");
    let currentRole = localStorage.getItem("auth_role");

    // --- QUẢN LÝ GIAO DIỆN ĐĂNG NHẬP ---
    const loginScreen = document.getElementById("login-screen");
    const mainApp = document.getElementById("main-app");
    const loginForm = document.getElementById("login-form");
    const logoutBtn = document.getElementById("logout-btn");
    const userDisplay = document.getElementById("user-display");

    function checkAuth() {
        if (currentUserToken) {
            loginScreen.classList.add("hidden");
            mainApp.classList.remove("hidden");
            if(userDisplay) {
                userDisplay.textContent = `Xin chào, ${currentUserToken} (${currentRole})`;
            }
            // Gọi load log ngay khi xác nhận có token
            setTimeout(() => {
                loadSyncLogs(); 
            }, 100);
        } else {
            loginScreen.classList.remove("hidden");
            mainApp.classList.add("hidden");
        }
    }

    // Xử lý Form đăng nhập
    if (loginForm) {
        loginForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const user = document.getElementById("username").value;
            const pass = document.getElementById("password").value;

            try {
                const res = await fetch(`${API_BASE_URL}/auth/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ username: user, password: pass })
                });

                if (res.ok) {
                    const data = await res.json();
                    localStorage.setItem("auth_token", data.token);
                    localStorage.setItem("auth_role", data.role);
                    currentUserToken = data.token;
                    currentRole = data.role;
                    checkAuth();
                } else {
                    alert("Sai tài khoản hoặc mật khẩu! Vui lòng thử lại.");
                }
            } catch (err) {
                alert("Không thể kết nối đến máy chủ");
            }
        });
    }

    // Xử lý Đăng xuất
    if (logoutBtn) {
        logoutBtn.addEventListener("click", () => {
            localStorage.removeItem("auth_token");
            localStorage.removeItem("auth_role");
            currentUserToken = null;
            currentRole = null;
            window.location.reload(); 
        });
    }

    // --- BIẾN PHÂN TRANG ---
    let allLogs = [];
    let currentPage = 1;
    const rowsPerPage = 5;

    // --- XỬ LÝ DROPZONE AN TOÀN ---
    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("file-input");
    const fileList = document.getElementById("file-list");

    if (dropzone && fileInput) {
        dropzone.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            fileInput.click();
        });
        dropzone.addEventListener("dragover", (e) => {
            e.preventDefault(); dropzone.classList.add("bg-gray-200", "border-blue-500");
        });
        dropzone.addEventListener("dragleave", () => dropzone.classList.remove("bg-gray-200", "border-blue-500"));
        dropzone.addEventListener("drop", (e) => {
            e.preventDefault(); e.stopPropagation();
            dropzone.classList.remove("bg-gray-200", "border-blue-500");
            handleFiles(e.dataTransfer.files);
        });
        fileInput.addEventListener("change", (e) => {
            handleFiles(e.target.files);
            fileInput.value = "";
        });
    }

    function handleFiles(files) {
        if (files && files.length > 0) {
            if (fileList) fileList.innerHTML = `<span class="text-blue-600">Đang xử lý tải lên...</span>`;
            Array.from(files).forEach(file => uploadToBackend(file));
        }
    }

    async function uploadToBackend(file) {
        if (!currentUserToken) {
            alert("Lỗi: Không tìm thấy phiên đăng nhập. Vui lòng F5 lại trang.");
            return;
        }

        const formData = new FormData();
        formData.append("file", file);

        try {
            const response = await fetch(`${API_BASE_URL}/ingest/upload`, {
                method: "POST",
                headers: {
                    "x-user-token": currentUserToken
                },
                body: formData
            });

            if (response.ok) {
                if (fileList) fileList.innerHTML = `<span class="text-green-600">Upload thành công!</span>`;
                loadSyncLogs();
            }
        } catch (error) {
            console.error(error);
        }
    }

    // --- LẤY DỮ LIỆU & PHÂN TRANG ---
    const tableBody = document.getElementById("table-body");
    const reloadBtn = document.getElementById("reload-btn");
    
    if (reloadBtn) {
        reloadBtn.addEventListener("click", (e) => {
            e.preventDefault();
            loadSyncLogs();
        });
    }

    const prevBtn = document.getElementById("prev-btn");
    const nextBtn = document.getElementById("next-btn");
    const pageInfoSpan = document.getElementById("page-info");

    if (prevBtn && nextBtn) {
        prevBtn.addEventListener("click", () => {
            if (currentPage > 1) { currentPage--; renderTable(); }
        });
        nextBtn.addEventListener("click", () => {
            const totalPages = Math.ceil(allLogs.length / rowsPerPage) || 1;
            if (currentPage < totalPages) { currentPage++; renderTable(); }
        });
    }

    async function loadSyncLogs() {
        if (!tableBody || !currentUserToken) return;
        
        try {
            const response = await fetch(`${API_BASE_URL}/logs/recent`, {
                headers: {
                    "x-user-token": currentUserToken
                }
            });
            
            if (response.ok) {
                allLogs = await response.json();
                renderTable();
            } else {
                console.error("Backend từ chối token hoặc token hết hạn.");
            }
        } catch (error) {
            console.error("Lỗi khi tải logs:", error);
        }
    }

    function renderTable() {
        if (!tableBody) return;
        tableBody.innerHTML = "";
        const totalPages = Math.ceil(allLogs.length / rowsPerPage) || 1;

        if (pageInfoSpan) pageInfoSpan.textContent = `Trang ${currentPage} / ${totalPages}`;

        if (prevBtn && nextBtn) {
            prevBtn.style.opacity = currentPage === 1 ? '0.4' : '1';
            nextBtn.style.opacity = currentPage === totalPages ? '0.4' : '1';
        }

        if (!allLogs || allLogs.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-gray-500">Chưa có nhật ký nào</td></tr>`;
            return;
        }

        if (currentPage > totalPages) {
            currentPage = totalPages;
        }

        const startIndex = (currentPage - 1) * rowsPerPage;
        const currentData = allLogs.slice(startIndex, startIndex + rowsPerPage);

        currentData.forEach((row, index) => {
            // Calculate a local sequential index (STT) starting from 1 for the newest item
            // Since allLogs is ordered DESC by ID, the first item in the array is the newest.
            const displaySTT = allLogs.length - (startIndex + index);
            
            const tr = document.createElement("tr");
            tr.className = index % 2 === 0 ? "bg-white" : "bg-gray-50";
            tr.innerHTML = `
                <td class="text-center border border-gray-300 p-2">${displaySTT}</td>
                <td class="font-bold text-blue-700 border border-gray-300 p-2">${row.source}</td>
                <td class="border border-gray-300 p-2">${row.user}</td>
                <td class="border border-gray-300 p-2 text-center">${row.time}</td>
                <td class="${row.statusColor} font-bold border border-gray-300 p-2 text-center">${row.status}</td>
            `;
            tableBody.appendChild(tr);
        });
    }

    // Bắt đầu quy trình kiểm tra xác thực khi load web
    checkAuth();
});