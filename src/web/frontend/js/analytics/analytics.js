import { $, apiFetch } from "../core/config.js";
import { createChartBuilder } from "./chart-builder.js";
import { createChartRenderer } from "./chart-renderer.js";
import { downloadAnalyticsChart } from "./chart-export.js";

export function initAnalytics({ getToken, getUsername, isAdmin, onUnauthorized }) {
    const analytics = {
        initialized: false,
        loading: false,
        chart: null,
        columns: [],
        tableDetails: [],
        lastPreview: null,
        lastChartResult: null,
        lastChartType: "bar",
        selectedDimension: "",
        selectedMetric: ""
    };
    const pendingTableLoads = new Map();

    async function analyticsRequest(path, options = {}) {
        if (!getToken()) {
            throw new Error("Bạn chưa đăng nhập.");
        }

        const headers = {
            ...(options.headers || {}),
            ...(options.body ? { "Content-Type": "application/json" } : {})
        };

        const response = await apiFetch(
            path,
            { ...options, headers },
            { getToken, onUnauthorized }
        );

        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(
                result.detail ||
                result.message ||
                `Lỗi HTTP ${response.status}`
            );
        }
        return result;
    }

    function showAnalyticsMessage(message, isError = false) {
        const box = $("analytics-message");
        if (!box) return;
        box.textContent = message;
        box.className = isError
            ? "mt-4 p-3 text-sm border border-red-300 bg-red-50 text-red-700"
            : "mt-4 p-3 text-sm border border-green-300 bg-green-50 text-green-700";
    }

    function setAnalyticsStatus(connected, message) {
        const dot = $("analytics-status-dot");
        const label = $("analytics-status");
        if (dot) {
            dot.className = connected
                ? "w-2.5 h-2.5 rounded-full bg-green-500"
                : "w-2.5 h-2.5 rounded-full bg-red-500";
        }
        if (label) {
            label.textContent = message;
        }
    }

    function setSelectLoading(select, message) {
        if (!select) return;
        select.replaceChildren();
        const option = document.createElement("option");
        option.value = "";
        option.textContent = message;
        select.appendChild(option);
    }

    function fillSelect(select, values, placeholder) {
        if (!select) return;
        select.replaceChildren();
        const first = document.createElement("option");
        first.value = "";
        first.textContent = placeholder;
        select.appendChild(first);
        (values || []).forEach(value => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = value;
            select.appendChild(option);
        });
    }

    let chartBuilder;
    const {
        renderAnalyticsChart,
        setupChartAppearanceControls,
        resetAnalyticsChart
    } = createChartRenderer({
        analytics,
        showAnalyticsMessage,
        onRenderSelectedFields: () => chartBuilder?.renderSelectedChartFields()
    });

    chartBuilder = createChartBuilder({
        analytics,
        analyticsRequest,
        showAnalyticsMessage,
        renderAnalyticsChart
    });

    const {
        renderAnalyticsFields,
        renderSelectedChartFields,
        syncChartBuilderForType,
        setupChartDropZones,
        buildAnalyticsChart
    } = chartBuilder;

    async function checkAnalyticsConnection() {
        try {
            await analyticsRequest("/analytics/health");
            setAnalyticsStatus(true, "Đã kết nối server thành công");
            return true;
        } catch (error) {
            setAnalyticsStatus(false, `Không kết nối được server: ${error.message}`);
            return false;
        }
    }

    async function loadAnalyticsSchemas() {
        const select = $("analytics-schema");
        setSelectLoading(select, "Đang tải Schema...");
        const result = await analyticsRequest("/analytics/schemas");
        const schemas = result.schemas || [];
        fillSelect(select, schemas, "Chọn Schema");
        if (schemas.includes("danang_lakehouse")) {
            select.value = "danang_lakehouse";
        } else if (schemas.length) {
            select.value = schemas[0];
        }
        if (select.value) {
            await loadAnalyticsTables();
        }
    }

    function updateAnalyticsTableLabel(text) {
        const label = $("analytics-table-label");
        if (label) {
            const displayText = text || "Chọn Dataset";
            label.textContent = displayText;
            label.title = displayText;
        }
    }

    function closeAnalyticsTableMenu() {
        $("analytics-table-menu")?.classList.add("hidden");
    }

    function renderAnalyticsTableDropdown(tables, placeholder = "Chọn Dataset") {
        const menu = $("analytics-table-menu");
        const tableSelect = $("analytics-table");
        const schema = $("analytics-schema")?.value || "";
        const currentUsername = getUsername();
        if (!menu || !tableSelect) return;

        menu.replaceChildren();
        updateAnalyticsTableLabel(tableSelect.value || placeholder);

        if (!tables || tables.length === 0) {
            const emptyDiv = document.createElement("div");
            emptyDiv.className = "px-3 py-2.5 text-sm text-gray-400 text-center";
            emptyDiv.textContent = "Không có bảng dữ liệu nào";
            menu.appendChild(emptyDiv);
            return;
        }

        const detailsMap = new Map(
            (analytics.tableDetails || []).map(item => [item.name, item])
        );

        tables.forEach(tableName => {
            const isSelected = tableSelect.value === tableName;
            const detail = detailsMap.get(tableName) || {
                owner: "admin",
                visibility: "public",
                can_delete: isAdmin()
            };

            const row = document.createElement("div");
            row.className = `flex items-center justify-between gap-2 px-3 py-2 text-sm cursor-pointer border-b border-gray-100 last:border-b-0 ${
                isSelected
                    ? "bg-blue-50 text-[#1565c0] font-bold"
                    : "text-gray-700 hover:bg-gray-100"
            }`;

            const nameSpan = document.createElement("span");
            nameSpan.className = "truncate flex-1";
            nameSpan.textContent = tableName;
            nameSpan.title = `${tableName} (Người tải: ${detail.owner})`;

            const rightGroup = document.createElement("div");
            rightGroup.className = "flex items-center gap-1.5 shrink-0";

            const badge = document.createElement("span");
            if (detail.visibility === "private") {
                badge.textContent = "Riêng tư";
                badge.className = "text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800";
            } else {
                badge.textContent = detail.owner === currentUsername ? "Của tôi" : detail.owner;
                badge.title = `Dữ liệu nội bộ · Chủ sở hữu: ${detail.owner}`;
                badge.className = "text-[11px] font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-600";
            }
            rightGroup.appendChild(badge);

            row.addEventListener("click", async () => {
                tableSelect.value = tableName;
                updateAnalyticsTableLabel(tableName);
                closeAnalyticsTableMenu();
                renderAnalyticsTableDropdown(tables, placeholder);
                try {
                    await loadAnalyticsColumns();
                } catch (error) {
                    showAnalyticsMessage(error.message, true);
                }
            });

            if (detail.can_delete) {
                const deleteBtn = document.createElement("button");
                deleteBtn.type = "button";
                deleteBtn.textContent = "×";
                deleteBtn.title = `Xóa bảng ${tableName} khỏi hệ thống & MinIO`;
                deleteBtn.className =
                    "w-6 h-6 flex items-center justify-center rounded text-red-500 hover:bg-red-100 hover:text-red-700 font-bold text-base leading-none shrink-0 transition";

                deleteBtn.addEventListener("click", async (event) => {
                    event.stopPropagation();
                    await deleteAnalyticsTable(schema, tableName);
                });
                rightGroup.appendChild(deleteBtn);
            }

            row.append(nameSpan, rightGroup);
            menu.appendChild(row);
        });
    }

    async function deleteAnalyticsTable(schema, tableName) {
        if (!schema || !tableName) return;

        const confirmed = confirm(
            `Bạn có chắc chắn muốn xóa bảng "${tableName}" không?\nThao tác này sẽ xóa vĩnh viễn bảng và dữ liệu tương ứng.`
        );
        if (!confirmed) return;

        const wasSelected = $("analytics-table")?.value === tableName;

        try {
            showAnalyticsMessage(`Đang xóa bảng "${tableName}" khỏi hệ thống.`);

            await analyticsRequest(
                `/analytics/tables?schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(tableName)}`,
                { method: "DELETE" }
            );

            closeAnalyticsTableMenu();

            if (wasSelected) {
                resetAnalyticsChart();
                renderAnalyticsPreview([], []);
                if ($("kpi-table")) {
                    $("kpi-table").textContent = "--";
                    $("kpi-table").title = "";
                }
                if ($("kpi-rows")) $("kpi-rows").textContent = "0";
            }

            await loadAnalyticsTables();
            showAnalyticsMessage(`Đã xóa thành công bảng "${tableName}" và dữ liệu.`);
        } catch (error) {
            showAnalyticsMessage(`Lỗi xóa bảng "${tableName}": ${error.message}`, true);
        }
    }

    $("analytics-table-trigger")?.addEventListener("click", (event) => {
        event.stopPropagation();
        $("analytics-table-menu")?.classList.toggle("hidden");
    });

    document.addEventListener("click", (event) => {
        const dropdown = $("analytics-table-dropdown");
        if (dropdown && !dropdown.contains(event.target)) {
            closeAnalyticsTableMenu();
        }
    });

    async function loadAnalyticsTables() {
        const schema = $("analytics-schema")?.value;
        const tableSelect = $("analytics-table");
        if (!schema) {
            fillSelect(tableSelect, [], "Chọn Dataset");
            renderAnalyticsTableDropdown([], "Chọn Dataset");
            resetAnalyticsColumns();
            return;
        }
        const pendingLoad = pendingTableLoads.get(schema);
        if (pendingLoad) return pendingLoad;

        const loadPromise = (async () => {
            setSelectLoading(tableSelect, "Đang tải Dataset...");
            updateAnalyticsTableLabel("Đang tải Dataset...");
            const result = await analyticsRequest(
                `/analytics/tables?schema=${encodeURIComponent(schema)}`
            );
            if ($("analytics-schema")?.value !== schema) return;

            const tables = result.tables || [];
            analytics.tableDetails = result.table_details || [];
            fillSelect(tableSelect, tables, "Chọn Dataset");
            resetAnalyticsColumns();
            if (tables.length) {
                tableSelect.value = tables[0];
                renderAnalyticsTableDropdown(tables, "Chọn Dataset");
                await loadAnalyticsColumns();
            } else {
                renderAnalyticsTableDropdown([], "Không có Dataset");
                if ($("kpi-table")) {
                    $("kpi-table").textContent = "--";
                    $("kpi-table").title = "";
                }
                if ($("kpi-rows")) $("kpi-rows").textContent = "0";
                renderAnalyticsPreview([], []);
            }
        })();
        pendingTableLoads.set(schema, loadPromise);
        try {
            await loadPromise;
        } finally {
            if (pendingTableLoads.get(schema) === loadPromise) {
                pendingTableLoads.delete(schema);
            }
        }
    }

    function resetAnalyticsColumns() {
        analytics.columns = [];
        analytics.selectedDimension = "";
        analytics.selectedMetric = "";
        fillSelect($("chart-dimension"), [], "Không phân nhóm");
        fillSelect($("chart-metric"), [], "COUNT toàn bộ bản ghi");
        if ($("analytics-dataset-info")) {
            $("analytics-dataset-info").textContent = "Chưa chọn Dataset";
        }
        renderAnalyticsFields();
        renderSelectedChartFields();
    }

    async function loadAnalyticsColumns() {
        const schema = $("analytics-schema")?.value;
        const table = $("analytics-table")?.value;
        if (!schema || !table) {
            resetAnalyticsColumns();
            return;
        }
        const result = await analyticsRequest(
            `/analytics/columns?schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(table)}`
        );
        analytics.columns = result.columns || [];
        const names = analytics.columns.map(column => column.name);
        fillSelect($("chart-dimension"), names, "Không phân nhóm");
        fillSelect($("chart-metric"), names, "COUNT toàn bộ bản ghi");
        analytics.selectedDimension = "";
        analytics.selectedMetric = "";
        if ($("kpi-schema")) {
            $("kpi-schema").textContent = schema;
            $("kpi-schema").title = schema;
        }
        if ($("kpi-table")) {
            $("kpi-table").textContent = table;
            $("kpi-table").title = table;
        }
        if ($("analytics-dataset-info")) {
            $("analytics-dataset-info").textContent = `${analytics.columns.length} trường dữ liệu`;
        }
        renderAnalyticsFields();
        renderSelectedChartFields();
    }

    setupChartDropZones();
    syncChartBuilderForType();

    function renderAnalyticsPreview(columns, data) {
        const head = $("analytics-preview-head");
        const body = $("analytics-preview-body");
        if (!head || !body) return;
        head.replaceChildren();
        body.replaceChildren();

        if (!columns || columns.length === 0) {
            const emptyRow = document.createElement("tr");
            const emptyCell = document.createElement("td");
            emptyCell.className = "p-5 text-center text-gray-400";
            emptyCell.textContent = "Không có dữ liệu";
            emptyRow.appendChild(emptyCell);
            body.appendChild(emptyRow);
            return;
        }

        const headerRow = document.createElement("tr");
        columns.forEach(column => {
            const th = document.createElement("th");
            th.className = "border border-gray-200 p-3 text-left whitespace-nowrap";
            th.textContent = String(column);
            headerRow.appendChild(th);
        });
        head.appendChild(headerRow);

        (data || []).forEach((row, index) => {
            const tr = document.createElement("tr");
            tr.className = index % 2 === 0 ? "bg-white" : "bg-gray-50";
            columns.forEach(column => {
                const td = document.createElement("td");
                td.className = "border border-gray-200 p-3 whitespace-nowrap";
                const value = row?.[column];
                td.textContent = value === null || value === undefined ? "NULL" : String(value);
                tr.appendChild(td);
            });
            body.appendChild(tr);
        });

        if ($("preview-count")) {
            $("preview-count").textContent = `${(data || []).length} bản ghi`;
        }
        if ($("kpi-rows")) {
            $("kpi-rows").textContent = (data || []).length.toLocaleString("vi-VN");
        }
    }

    async function loadAnalyticsPreview() {
        const schema = $("analytics-schema")?.value;
        const table = $("analytics-table")?.value;
        if (!schema || !table) {
            showAnalyticsMessage("Vui lòng chọn Schema và Dataset.", true);
            return;
        }
        try {
            const result = await analyticsRequest(
                `/analytics/preview?schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(table)}&limit=100`
            );
            analytics.lastPreview = result;
            renderAnalyticsPreview(result.columns, result.data);
            showAnalyticsMessage(
                `Đã tải ${result.total_returned ?? (result.data || []).length} bản ghi từ bảng ${table}.`
            );
        } catch (error) {
            showAnalyticsMessage(error.message, true);
        }
    }

    setupChartAppearanceControls();

    async function initializeAnalytics() {
        if (analytics.loading) return;
        analytics.loading = true;
        try {
            const connected = await checkAnalyticsConnection();
            if (!connected) return;
            if (!analytics.initialized) {
                await loadAnalyticsSchemas();
                analytics.initialized = true;
            }
        } catch (error) {
            console.error("Analytics initialization error:", error);
            showAnalyticsMessage(error.message, true);
        } finally {
            analytics.loading = false;
        }
    }

    window.initializeAnalytics = initializeAnalytics;

    $("analytics-schema")?.addEventListener("change", async () => {
        try {
            await loadAnalyticsTables();
        } catch (error) {
            showAnalyticsMessage(error.message, true);
        }
    });

    $("analytics-table")?.addEventListener("change", async () => {
        try {
            await loadAnalyticsColumns();
        } catch (error) {
            showAnalyticsMessage(error.message, true);
        }
    });

    $("chart-type")?.addEventListener("change", syncChartBuilderForType);
    $("chart-aggregation")?.addEventListener("change", syncChartBuilderForType);
    $("analytics-load-preview")?.addEventListener("click", loadAnalyticsPreview);
    $("analytics-build-chart")?.addEventListener("click", buildAnalyticsChart);
    $("chart-download-btn")?.addEventListener("click", () => {
        downloadAnalyticsChart({ analytics, showAnalyticsMessage });
    });
    $("analytics-reset-chart")?.addEventListener("click", resetAnalyticsChart);

    $("analytics-refresh")?.addEventListener("click", async () => {
        analytics.initialized = false;
        try {
            await initializeAnalytics();
            if ($("analytics-table")?.value) {
                await loadAnalyticsColumns();
                await loadAnalyticsPreview();
            }
        } catch (error) {
            showAnalyticsMessage(error.message, true);
        }
    });

    return Object.freeze({
        initializeAnalytics
    });
}