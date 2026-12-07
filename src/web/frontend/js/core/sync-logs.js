import { apiFetch } from "./config.js";

export function initSyncLogs({ getToken, onUnauthorized }) {
    let allLogs = [];
    let logPollingTimer = null;
    let currentPage = 1;
    let consecutiveErrors = 0;
    const rowsPerPage = 5;
    const MAX_CONSECUTIVE_ERRORS = 5;

    const tableBody = document.getElementById("table-body");
    const reloadBtn = document.getElementById("reload-btn");
    const prevBtn = document.getElementById("prev-btn");
    const nextBtn = document.getElementById("next-btn");
    const pageInfoSpan = document.getElementById("page-info");

    reloadBtn?.addEventListener("click", (e) => {
        e.preventDefault();
        consecutiveErrors = 0;
        loadSyncLogs();
    });

    prevBtn?.addEventListener("click", () => {
        if (currentPage > 1) {
            currentPage--;
            renderTable();
        }
    });

    nextBtn?.addEventListener("click", () => {
        const totalPages = Math.ceil(allLogs.length / rowsPerPage);
        if (currentPage < totalPages) {
            currentPage++;
            renderTable();
        }
    });

    function stopPolling() {
        if (logPollingTimer) {
            clearTimeout(logPollingTimer);
            logPollingTimer = null;
        }
    }

    async function loadSyncLogs() {
        if (!tableBody || !getToken()) return;
        stopPolling();

        if (document.hidden) {
            logPollingTimer = setTimeout(loadSyncLogs, 3000);
            return;
        }

        try {
            const response = await apiFetch("/logs/recent", {}, { getToken, onUnauthorized });

            if (response.status === 401 || response.status === 403) {
                stopPolling();
                return;
            }

            if (response.ok) {
                const payload = await response.json();
                allLogs = Array.isArray(payload) ? payload : [];
                consecutiveErrors = 0;
                renderTable();

                const hasPending = allLogs.some(
                    (row) => row?.status === "Đang xử lý"
                );
                if (hasPending) {
                    logPollingTimer = setTimeout(loadSyncLogs, 1000);
                }
            } else {
                consecutiveErrors++;
                console.error("Không thể tải nhật ký đồng bộ.");
            }
        } catch (error) {
            consecutiveErrors++;
            console.error("Lỗi khi tải logs:", error);
            if (consecutiveErrors < MAX_CONSECUTIVE_ERRORS) {
                logPollingTimer = setTimeout(loadSyncLogs, 3000);
            }
        }
    }

    function renderTable() {
        if (!tableBody) return;
        tableBody.replaceChildren();

        const totalPages = Math.ceil(allLogs.length / rowsPerPage) || 1;
        currentPage = Math.min(currentPage, totalPages);
        if (pageInfoSpan) {
            pageInfoSpan.textContent = `Trang ${currentPage} / ${totalPages}`;
        }
        if (prevBtn) {
            prevBtn.disabled = currentPage === 1;
            prevBtn.style.opacity = currentPage === 1 ? "0.4" : "1";
        }
        if (nextBtn) {
            nextBtn.disabled = currentPage === totalPages;
            nextBtn.style.opacity = currentPage === totalPages ? "0.4" : "1";
        }

        if (!allLogs || allLogs.length === 0) {
            const emptyRow = document.createElement("tr");
            const emptyCell = document.createElement("td");
            emptyCell.colSpan = 5;
            emptyCell.className = "text-center py-4 text-gray-500";
            emptyCell.textContent = "Chưa có nhật ký nào";
            emptyRow.appendChild(emptyCell);
            tableBody.appendChild(emptyRow);
            return;
        }

        const startIndex = (currentPage - 1) * rowsPerPage;
        const currentData = allLogs.slice(startIndex, startIndex + rowsPerPage);

        currentData.forEach((row, index) => {
            const tr = document.createElement("tr");
            tr.className = index % 2 === 0 ? "bg-white" : "bg-gray-50";

            const values = [
                allLogs.length - (startIndex + index),
                row?.source ?? "",
                row?.user ?? "",
                row?.time ?? "",
                row?.status ?? ""
            ];

            values.forEach((value, columnIndex) => {
                const td = document.createElement("td");
                td.className = "border border-gray-300 p-2";
                td.textContent = String(value);

                if ([0, 3, 4].includes(columnIndex)) {
                    td.classList.add("text-center");
                }
                if (columnIndex === 1) {
                    td.classList.add("font-bold", "text-blue-700");
                }
                if (columnIndex === 4) {
                    const color = row?.statusColor || "text-gray-700";
                    if (/^text-(green|red|blue|yellow|gray)-\d{3}$/.test(color)) {
                        td.classList.add(color);
                    }
                    td.classList.add("font-bold");
                }
                tr.appendChild(td);
            });
            tableBody.appendChild(tr);
        });
    }

    return Object.freeze({
        loadSyncLogs,
        renderTable,
        stopPolling
    });
}