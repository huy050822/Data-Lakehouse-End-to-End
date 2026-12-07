import { $ } from "../core/config.js";

export function createChartBuilder({
    analytics,
    analyticsRequest,
    showAnalyticsMessage,
    renderAnalyticsChart
}) {
    function isNumericColumn(column) {
        const type = String(column?.type || "")
            .toLowerCase()
            .trim();
        return /^(tinyint|smallint|integer|bigint|real|double|decimal|numeric|float|int)(\b|\s|\()/i.test(type);
    }

    function renderAnalyticsFields() {
        const container = $("analytics-field-list");
        const count = $("analytics-field-count");
        if (!container) return;
        container.innerHTML = "";
        if (count) {
            count.textContent = `${analytics.columns.length} trường`;
        }
        if (!analytics.columns.length) {
            container.innerHTML = `
<div class="text-sm text-gray-400 text-center py-6">
Chọn Dataset để tải danh sách trường dữ liệu
</div>`;
            return;
        }
        analytics.columns.forEach(column => {
            const numeric = isNumericColumn(column);
            const item = document.createElement("div");
            item.className =
                "chart-field flex items-center justify-between gap-2 border border-gray-200 bg-white rounded px-3 py-2 mb-2 cursor-grab hover:border-blue-400 hover:bg-blue-50 transition";
            item.draggable = true;
            item.dataset.field = column.name;
            const left = document.createElement("div");
            left.className = "min-w-0";
            const name = document.createElement("div");
            name.className =
                "text-sm font-semibold text-gray-800 truncate";
            name.textContent = column.name;
            const type = document.createElement("div");
            type.className = "text-xs text-gray-400 mt-0.5";
            type.textContent = column.type || "unknown";
            left.append(name, type);
            const tag = document.createElement("span");
            tag.className = numeric
                ? "text-xs px-2 py-1 rounded bg-blue-100 text-blue-700"
                : "text-xs px-2 py-1 rounded bg-gray-100 text-gray-600";
            tag.textContent = numeric ? "Số" : "Dimension";
            item.append(left, tag);
            item.addEventListener("dragstart", (event) => {
                event.dataTransfer.setData("text/plain", column.name);
                event.dataTransfer.effectAllowed = "copy";
                item.classList.add("opacity-50");
            });
            item.addEventListener("dragend", () => {
                item.classList.remove("opacity-50");
            });
            item.addEventListener("click", () => {
                if (!analytics.selectedDimension) {
                    selectChartField("x", column.name);
                } else if (!analytics.selectedMetric) {
                    selectChartField("y", column.name);
                } else {
                    selectChartField("x", column.name);
                }
            });
            container.appendChild(item);
        });
    }

    function renderSelectedChartFields() {
        const selectedX = $("analytics-selected-x");
        const selectedY = $("analytics-selected-y");
        if (selectedX) selectedX.innerHTML = "";
        if (selectedY) selectedY.innerHTML = "";
        const addChip = (container, field, axis) => {
            if (!container || !field) return;
            const chip = document.createElement("div");
            chip.className =
                "chart-selected-field inline-flex items-center gap-2 bg-blue-50 border border-blue-200 text-blue-800 rounded px-3 py-2 text-sm";
            const label = document.createElement("span");
            label.textContent = field;
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className =
                "font-bold text-blue-700 hover:text-red-600";
            remove.textContent = "×";
            remove.title = "Xóa trường";
            remove.addEventListener("click", () => {
                selectChartField(axis, "");
            });
            chip.append(label, remove);
            container.appendChild(chip);
        };
        addChip(selectedX, analytics.selectedDimension, "x");
        addChip(selectedY, analytics.selectedMetric, "y");
        const xPlaceholder = $("analytics-x-placeholder");
        const yPlaceholder = $("analytics-y-placeholder");
        if (xPlaceholder) {
            xPlaceholder.classList.toggle(
                "hidden",
                Boolean(analytics.selectedDimension)
            );
        }
        if (yPlaceholder) {
            yPlaceholder.classList.toggle(
                "hidden",
                Boolean(analytics.selectedMetric)
            );
        }
    }

    function selectChartField(axis, fieldName) {
        analytics.columns.find(
            item => item.name === fieldName
        );
        if (axis === "x") {
            analytics.selectedDimension = fieldName || "";
            if ($("chart-dimension")) {
                $("chart-dimension").value = fieldName || "";
            }
        } else {
            analytics.selectedMetric = fieldName || "";
            if ($("chart-metric")) {
                $("chart-metric").value = fieldName || "";
            }
        }
        renderSelectedChartFields();
    }

    function syncChartBuilderForType() {
        const chartType = $("chart-type")?.value || "bar";
        const aggregation = $("chart-aggregation")?.value || "COUNT";
        const rules = {
            bar: { x: "X-Axis / Dimension", y: "Y-Axis / Metric", xHint: "Phân nhóm", yHint: "Giá trị / COUNT", help: "Bar Chart: X dùng để phân nhóm; Y là giá trị tổng hợp." },
            horizontalBar: { x: "Category / Dimension", y: "Value / Metric", xHint: "Danh mục", yHint: "Giá trị / COUNT", help: "Horizontal Bar: X là danh mục, Y là giá trị; biểu đồ đảo chiều trục." },
            line: { x: "X-Axis / Dimension", y: "Y-Axis / Metric", xHint: "Thời gian / thứ tự / nhóm", yHint: "Giá trị / COUNT", help: "Line Chart: X thường là thời gian hoặc danh mục để thể hiện xu hướng." },
            area: { x: "X-Axis / Dimension", y: "Y-Axis / Metric", xHint: "Thời gian / thứ tự / nhóm", yHint: "Giá trị / COUNT", help: "Area Chart: thể hiện xu hướng và mức biến động theo X." },
            pie: { x: "Category / Dimension", y: "Value / Metric", xHint: "Danh mục bắt buộc", yHint: "Giá trị / COUNT", help: "Pie Chart: cần Category ở X; có thể bỏ Y để dùng COUNT(*)." },
            doughnut: { x: "Category / Dimension", y: "Value / Metric", xHint: "Danh mục bắt buộc", yHint: "Giá trị / COUNT", help: "Doughnut Chart: cần Category ở X; có thể bỏ Y để dùng COUNT(*)." },
            polarArea: { x: "Category / Dimension", y: "Value / Metric", xHint: "Danh mục bắt buộc", yHint: "Giá trị / COUNT", help: "Polar Area: cần Category ở X; có thể bỏ Y để dùng COUNT(*)." },
            radar: { x: "Category / Dimension", y: "Value / Metric", xHint: "Danh mục bắt buộc", yHint: "Giá trị / COUNT", help: "Radar Chart: cần Category ở X và giá trị tổng hợp ở Y." }
        };
        const rule = rules[chartType] || rules.bar;
        const xZone = $("analytics-drop-x");
        const yZone = $("analytics-drop-y");
        const xLabel = xZone?.parentElement?.querySelector("label");
        const yLabel = yZone?.parentElement?.querySelector("label");
        const xHint = xZone?.parentElement?.querySelector("span");
        const yHint = yZone?.parentElement?.querySelector("span");
        if (xLabel) xLabel.textContent = rule.x;
        if (yLabel) yLabel.textContent = rule.y;
        if (xHint) xHint.textContent = rule.xHint;
        if (yHint) yHint.textContent = rule.yHint;
        const yPlaceholder = $("analytics-y-placeholder");
        if (yPlaceholder) {
            yPlaceholder.lastChild.textContent = aggregation === "COUNT"
                ? "Kéo trường bất kỳ vào đây hoặc để trống để COUNT(*)"
                : "Kéo trường dạng số vào đây";
        }
        const hint = $("analytics-builder-hint");
        if (hint) {
            hint.textContent = `${rule.help} ${aggregation === "COUNT" ? "COUNT hỗ trợ mọi kiểu dữ liệu." : aggregation + " chỉ áp dụng cho trường số."}`;
        }
    }

    function setupChartDropZones() {
        const zones = [
            { id: "analytics-drop-x", axis: "x" },
            { id: "analytics-drop-y", axis: "y" }
        ];
        zones.forEach(({ id, axis }) => {
            const zone = $(id);
            if (!zone) return;
            zone.addEventListener("dragover", (event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                zone.classList.add("drag-over");
            });
            zone.addEventListener("dragleave", (event) => {
                if (!zone.contains(event.relatedTarget)) {
                    zone.classList.remove("drag-over");
                }
            });
            zone.addEventListener("drop", (event) => {
                event.preventDefault();
                event.stopPropagation();
                zone.classList.remove("drag-over");
                const fieldName =
                    event.dataTransfer.getData("text/plain");
                if (!fieldName) return;
                const column = analytics.columns.find(
                    item => item.name === fieldName
                );
                if (!column) return;
                selectChartField(axis, fieldName);
                showAnalyticsMessage(
                    `Đã thêm "${fieldName}" vào ${axis.toUpperCase()}-Axis.`
                );
            });
        });
    }

    async function buildAnalyticsChart() {
        const schema = $("analytics-schema")?.value;
        const table = $("analytics-table")?.value;
        const dimension =
            analytics.selectedDimension ||
            $("chart-dimension")?.value ||
            null;
        const metric =
            analytics.selectedMetric ||
            $("chart-metric")?.value ||
            null;
        const aggregation =
            $("chart-aggregation")?.value || "COUNT";
        const chartType =
            $("chart-type")?.value || "bar";
        if (!schema || !table) {
            showAnalyticsMessage(
                "Vui lòng chọn Dataset trước khi tạo biểu đồ.",
                true
            );
            return;
        }
        if (["pie", "doughnut", "polarArea", "radar"].includes(chartType) && !dimension) {
            showAnalyticsMessage("Loại biểu đồ này cần một trường Category / Dimension ở X-Axis.", true);
            return;
        }
        if (aggregation !== "COUNT" && !metric) {
            showAnalyticsMessage(
                "Vui lòng kéo một trường số vào Y-Axis.",
                true
            );
            return;
        }
        if (
            ["SUM", "AVG", "MIN", "MAX"].includes(aggregation) &&
            metric
        ) {
            const column = analytics.columns.find(
                item => item.name === metric
            );
            if (!isNumericColumn(column)) {
                showAnalyticsMessage(
                    `${aggregation} cần một trường dữ liệu dạng số.`,
                    true
                );
                return;
            }
        }
        try {
            const result = await analyticsRequest(
                "/analytics/query",
                {
                    method: "POST",
                    body: JSON.stringify({
                        schema,
                        table,
                        dimension,
                        metric,
                        aggregation,
                        limit: 100
                    })
                }
            );
            analytics.lastChartResult = result;
            analytics.lastChartType = chartType;
            renderAnalyticsChart(result, chartType);
            if (result.data?.length) {
                showAnalyticsMessage("Tạo biểu đồ thành công.");
            }
        } catch (error) {
            showAnalyticsMessage(error.message, true);
        }
    }

    return {
        isNumericColumn,
        renderAnalyticsFields,
        renderSelectedChartFields,
        selectChartField,
        syncChartBuilderForType,
        setupChartDropZones,
        buildAnalyticsChart
    };
}