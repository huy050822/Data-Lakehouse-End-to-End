// Chặn trình duyệt tự mở file hoặc điều hướng khi người dùng kéo file
document.addEventListener("dragover", (e) => { e.preventDefault(); }, true);
document.addEventListener("drop", (e) => { e.preventDefault(); }, true);

document.addEventListener("DOMContentLoaded", () => {
    // 1. Hiển thị ngày giờ hiện tại
    const dateElement = document.getElementById("current-date");
    if (dateElement) {
        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        dateElement.textContent = new Date().toLocaleDateString('vi-VN', options);
    }

    const API_BASE_URL = "http://localhost:8000/api/v1";

    // --- BIẾN TOÀN CỤC CHO PHÂN TRANG ---
    let allLogs = [];
    let currentPage = 1;
    const rowsPerPage = 5;

    // --- XỬ LÝ DROPZONE AN TOÀN ---
    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("file-input");
    const fileList = document.getElementById("file-list");

    if (dropzone && fileInput) {
        dropzone.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            fileInput.click();
        });

        dropzone.addEventListener("dragover", (e) => {
            e.preventDefault();
            dropzone.classList.add("bg-gray-200", "border-blue-500");
        });

        dropzone.addEventListener("dragleave", () => {
            dropzone.classList.remove("bg-gray-200", "border-blue-500");
        });

        dropzone.addEventListener("drop", (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.remove("bg-gray-200", "border-blue-500");
            const files = e.dataTransfer.files;
            handleFiles(files);
        });

        fileInput.addEventListener("change", (e) => {
            const files = e.target.files;
            handleFiles(files);
            fileInput.value = "";
        });
    }

    function handleFiles(files) {
        if (files && files.length > 0) {
            let fileNames = Array.from(files).map(f => f.name).join(", ");
            if (fileList) {
                fileList.innerHTML = `<span class="text-blue-600">Đang xử lý tải lên: ${fileNames}...</span>`;
            }
            Array.from(files).forEach(file => {
                uploadToBackend(file);
            });
        }
    }

    async function uploadToBackend(file) {
        const formData = new FormData();
        formData.append("file", file);

        try {
            const response = await fetch(`${API_BASE_URL}/ingest/upload`, {
                method: "POST",
                body: formData
            });

            if (response.ok) {
                if (fileList) {
                    fileList.innerHTML = `<span class="text-green-600">Đã tải lên thành công: ${file.name}. Đã trigger Airflow DAG!</span>`;
                }
                loadSyncLogs(); // Load lại bảng sau khi upload
            } else {
                if (fileList) {
                    fileList.innerHTML = `<span class="text-red-600">Lỗi từ máy chủ khi xử lý file: ${file.name}</span>`;
                }
            }
        } catch (error) {
            console.error("Lỗi Ingestion API:", error);
            if (fileList) {
                fileList.innerHTML = `<span class="text-red-600">Mất kết nối tới Backend API.</span>`;
            }
        }
    }

    // --- XỬ LÝ FORM KẾT NỐI DB ---
    const dbForm = document.getElementById("db-form");
    if (dbForm) {
        const testConnectionBtn = dbForm.querySelector('button[type="button"]');
        if (testConnectionBtn) {
            testConnectionBtn.addEventListener("click", async (e) => {
                e.preventDefault();
                const payload = getFormData();
                testConnectionBtn.textContent = "Đang kiểm tra...";
                try {
                    const response = await fetch(`${API_BASE_URL}/ingest/test-connection`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload)
                    });
                    if (response.ok) alert("Kết nối tới Cơ sở dữ liệu thành công!");
                    else alert("Kết nối thất bại.");
                } catch (error) {
                    alert("Lỗi kết nối tới hệ thống Backend.");
                } finally {
                    testConnectionBtn.textContent = "Kiểm tra kết nối";
                }
            });
        }

        dbForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const payload = getFormData();
            try {
                const response = await fetch(`${API_BASE_URL}/ingest/connect-db`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                if (response.ok) {
                    alert("Thông tin kết nối đã được lưu.");
                    dbForm.reset();
                    loadSyncLogs();
                } else {
                    alert("Có lỗi xảy ra khi lưu thông tin cấu hình.");
                }
            } catch (error) {
                alert("Lỗi kết nối tới hệ thống Backend.");
            }
        });
    }

    function getFormData() {
        const inputs = dbForm ? dbForm.querySelectorAll('input') : [];
        return {
            host: inputs[0] ? inputs[0].value : '',
            port: inputs[1] ? inputs[1].value : '',
            username: inputs[2] ? inputs[2].value : '',
            password: inputs[3] ? inputs[3].value : '',
            database: inputs[4] ? inputs[4].value : ''
        };
    }

    // --- XỬ LÝ NÚT TẢI LẠI TRANG BẢNG ---
    const tableBody = document.getElementById("table-body");
    const buttons = document.querySelectorAll('button');
    buttons.forEach(btn => {
        if (btn.textContent.includes("Tải lại dữ liệu")) {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                loadSyncLogs();
            });
        }
    });

    // --- SETUP NÚT BẤM PHÂN TRANG (< Trước / Tiếp >) ---
    const paginationContainer = document.querySelector('.mt-4.flex.justify-end');
    let pageInfoSpan, prevBtn, nextBtn;
    
    if (paginationContainer) {
        pageInfoSpan = paginationContainer.querySelector('span');
        const btns = paginationContainer.querySelectorAll('button');
        if (btns.length >= 2) {
            prevBtn = btns[0];
            nextBtn = btns[1];

            // Nút lùi trang
            prevBtn.addEventListener("click", (e) => {
                e.preventDefault();
                if (currentPage > 1) {
                    currentPage--;
                    renderTable();
                }
            });

            // Nút tiến trang
            nextBtn.addEventListener("click", (e) => {
                e.preventDefault();
                const totalPages = Math.ceil(allLogs.length / rowsPerPage) || 1;
                if (currentPage < totalPages) {
                    currentPage++;
                    renderTable();
                }
            });
        }
    }

    // --- GỌI API LẤY LOGS ---
    async function loadSyncLogs() {
        if (!tableBody) return;
        try {
            const response = await fetch(`${API_BASE_URL}/logs/recent`);
            if (response.ok) {
                allLogs = await response.json();
                currentPage = 1; // Luôn quay về trang 1 khi có dữ liệu mới
                renderTable();
            }
        } catch (error) {
            console.error("Không thể tải logs:", error);
        }
    }

    // --- HIỂN THỊ DỮ LIỆU CÓ PHÂN TRANG ---
    function renderTable() {
        if (!tableBody) return;
        tableBody.innerHTML = "";

        const totalPages = Math.ceil(allLogs.length / rowsPerPage) || 1;

        // Cập nhật chữ "Trang X / Y"
        if (pageInfoSpan) {
            pageInfoSpan.textContent = `Trang ${currentPage} / ${totalPages}`;
        }

        // Làm mờ nút nếu hết trang
        if (prevBtn && nextBtn) {
            prevBtn.style.opacity = currentPage === 1 ? '0.4' : '1';
            prevBtn.style.cursor = currentPage === 1 ? 'not-allowed' : 'pointer';
            
            nextBtn.style.opacity = currentPage === totalPages ? '0.4' : '1';
            nextBtn.style.cursor = currentPage === totalPages ? 'not-allowed' : 'pointer';
        }

        // Trường hợp rỗng
        if (!allLogs || allLogs.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="5" class="text-center py-4 text-gray-500">
                        Chưa có nhật ký nào
                    </td>
                </tr>`;
            return;
        }

        // Cắt dữ liệu 5 dòng dựa theo trang hiện tại
        const startIndex = (currentPage - 1) * rowsPerPage;
        const endIndex = startIndex + rowsPerPage;
        const currentData = allLogs.slice(startIndex, endIndex);

        // Render HTML
        currentData.forEach((row, index) => {
            const tr = document.createElement("tr");
            tr.className = index % 2 === 0 ? "bg-white hover:bg-[#eef2f5]" : "bg-gray-50 hover:bg-[#eef2f5]";
            tr.innerHTML = `
                <td class="text-center border border-gray-300 p-2">${row.id}</td>
                <td class="font-bold text-blue-700 border border-gray-300 p-2">${row.source}</td>
                <td class="border border-gray-300 p-2">${row.user}</td>
                <td class="border border-gray-300 p-2 text-center">${row.time}</td>
                <td class="${row.statusColor} font-bold border border-gray-300 p-2 text-center">${row.status}</td>
            `;
            tableBody.appendChild(tr);
        });
    }

    // --- TẢI DỮ LIỆU LẦN ĐẦU TIÊN MỞ TRANG ---
    loadSyncLogs();
});