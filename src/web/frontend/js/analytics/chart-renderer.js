import { $ } from "../core/config.js";

export const chartPalettes = {
    professional: [
        "#3B82F6", "#0F766E", "#F59E0B", "#8B5CF6",
        "#EF4444", "#06B6D4", "#64748B", "#EC4899",
        "#84CC16", "#F97316"
    ],
    ocean: [
        "#0C4A6E", "#0369A1", "#0284C7", "#06B6D4",
        "#14B8A6", "#2DD4BF", "#67E8F9", "#A5F3FC",
        "#155E75", "#164E63"
    ],
    sunset: [
        "#7C2D12", "#C2410C", "#EA580C", "#F97316",
        "#FB923C", "#FBBF24", "#E11D48", "#BE123C",
        "#9F1239", "#881337"
    ],
    pastel: [
        "#93C5FD", "#A7F3D0", "#FDE68A", "#FBCFE8",
        "#C4B5FD", "#A5F3FC", "#FED7AA", "#DDD6FE",
        "#D9F99D", "#FECACA"
    ],
    forest: [
        "#14532D", "#166534", "#15803D", "#16A34A",
        "#65A30D", "#4D7C0F", "#0F766E", "#115E59",
        "#3F6212", "#365314"
    ],
    custom: []
};

export function createChartRenderer({ analytics, showAnalyticsMessage, onRenderSelectedFields }) {
    function hexToRgba(hex, alpha = 1) {
        let value = String(hex || "").replace("#", "").trim();
        if (value.length === 3) {
            value = value
                .split("")
                .map(char => char + char)
                .join("");
        }
        if (!/^[0-9a-fA-F]{6}$/.test(value)) {
            return `rgba(59, 130, 246, ${alpha})`;
        }
        const number = parseInt(value, 16);
        const red = (number >> 16) & 255;
        const green = (number >> 8) & 255;
        const blue = number & 255;
        return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    }

    function mixColor(hex, amount = 0.35) {
        let value = String(hex || "#3B82F6").replace("#", "");
        if (value.length === 3) {
            value = value
                .split("")
                .map(char => char + char)
                .join("");
        }
        if (!/^[0-9a-fA-F]{6}$/.test(value)) {
            value = "3B82F6";
        }
        const number = parseInt(value, 16);
        const red = (number >> 16) & 255;
        const green = (number >> 8) & 255;
        const blue = number & 255;
        const nextRed = Math.round(red + (255 - red) * amount);
        const nextGreen = Math.round(green + (255 - green) * amount);
        const nextBlue = Math.round(blue + (255 - blue) * amount);
        return "#" + [nextRed, nextGreen, nextBlue]
            .map(channel => channel.toString(16).padStart(2, "0"))
            .join("");
    }

    function getChartColors(numberOfColors = 10) {
        const paletteName = $("chart-palette")?.value || "professional";
        const mainColor = $("chart-color")?.value || "#3B82F6";
        let colors = chartPalettes[paletteName] || chartPalettes.professional;
        if (paletteName === "custom") {
            colors = [
                mainColor,
                mixColor(mainColor, 0.2),
                mixColor(mainColor, 0.4),
                mixColor(mainColor, 0.6),
                mixColor(mainColor, 0.75),
                mixColor(mainColor, 0.85),
                mixColor(mainColor, 0.1),
                mixColor(mainColor, 0.3),
                mixColor(mainColor, 0.5),
                mixColor(mainColor, 0.7)
            ];
        } else {
            const selectedIndex = colors.findIndex(
                color => color.toLowerCase() === mainColor.toLowerCase()
            );
            if (selectedIndex > 0) {
                colors = [
                    ...colors.slice(selectedIndex),
                    ...colors.slice(0, selectedIndex)
                ];
            }
        }
        const opacity = Number($("chart-opacity")?.value || 80) / 100;
        return Array.from({ length: numberOfColors }, (_, index) => {
            return hexToRgba(colors[index % colors.length], opacity);
        });
    }

    function updatePalettePreview() {
        const container = $("chart-palette-preview");
        if (!container) return;
        const paletteName = $("chart-palette")?.value || "professional";
        const mainColor = $("chart-color")?.value || "#3B82F6";
        let colors = chartPalettes[paletteName] || chartPalettes.professional;
        if (paletteName === "custom") {
            colors = [
                mainColor,
                mixColor(mainColor, 0.2),
                mixColor(mainColor, 0.4),
                mixColor(mainColor, 0.6),
                mixColor(mainColor, 0.8)
            ];
        }
        container.innerHTML = "";
        colors.forEach(color => {
            const swatch = document.createElement("button");
            swatch.type = "button";
            swatch.className = "palette-swatch";
            swatch.style.backgroundColor = color;
            swatch.title = `Chọn màu ${color}`;
            const isSelected =
                color.toLowerCase() === mainColor.toLowerCase();
            if (isSelected) {
                swatch.style.outline = "3px solid #1e293b";
                swatch.style.outlineOffset = "3px";
            }
            swatch.addEventListener("click", () => {
                const colorInput = $("chart-color");
                const hexInput = $("chart-color-hex");
                if (colorInput) colorInput.value = color;
                if (hexInput) hexInput.value = color.toUpperCase();
                updatePalettePreview();
                refreshChartAppearance();
            });
            container.appendChild(swatch);
        });
    }

    function getChartSettings() {
        const mainColor = $("chart-color")?.value || "#3B82F6";
        const borderColor = $("chart-border-color")?.value || "#1565C0";
        const opacity = Number($("chart-opacity")?.value || 80) / 100;
        return {
            mainColor,
            borderColor,
            opacity,
            background: hexToRgba(mainColor, opacity),
            border: borderColor
        };
    }

    function getChartTypeName(type) {
        const names = {
            bar: "Bar Chart",
            horizontalBar: "Horizontal Bar",
            line: "Line Chart",
            area: "Area Chart",
            pie: "Pie Chart",
            doughnut: "Doughnut Chart",
            polarArea: "Polar Area Chart",
            radar: "Radar Chart"
        };
        return names[type] || type;
    }

    function renderAnalyticsChart(result, chartType) {
        const canvas = $("analytics-chart");
        const empty = $("chart-empty");
        if (!canvas) return;
        if (analytics.chart) {
            analytics.chart.destroy();
            analytics.chart = null;
        }
        const rows = result.data || [];
        if (!rows.length) {
            empty?.classList.remove("hidden");
            showAnalyticsMessage(
                "Truy vấn không trả về dữ liệu.",
                true
            );
            if ($("chart-download-btn")) $("chart-download-btn").disabled = true;
            return;
        }
        empty?.classList.add("hidden");
        const labels = rows.map(row =>
            row.label === null || row.label === undefined
                ? "NULL"
                : String(row.label)
        );
        const values = rows.map(row => {
            const value = Number(row.value);
            return Number.isFinite(value) ? value : 0;
        });
        const datasetLabel = result.metric
            ? `${result.aggregation}(${result.metric})`
            : "COUNT(*)";
        const settings = getChartSettings();
        const isCircular = [
            "pie",
            "doughnut",
            "polarArea"
        ].includes(chartType);
        const isRadar = chartType === "radar";
        const isArea = chartType === "area";
        const isLine = chartType === "line" || isArea;
        const isHorizontal = chartType === "horizontalBar";
        const colors = getChartColors(
            Math.max(labels.length, 1)
        );
        const actualType = isHorizontal
            ? "bar"
            : isArea
                ? "line"
                : chartType;
        const dataset = {
            label: datasetLabel,
            data: values,
            borderWidth: 2,
            borderColor: isCircular || isRadar
                ? colors
                : settings.border,
            backgroundColor: isCircular || isRadar
                ? colors
                : isArea
                    ? hexToRgba(settings.mainColor, settings.opacity * 0.25)
                    : settings.background,
            tension: 0.35,
            fill: isArea,
            pointRadius: isLine ? 3 : 0,
            pointHoverRadius: 6
        };
        if (isCircular) {
            dataset.backgroundColor = colors;
            dataset.borderColor = "#ffffff";
            dataset.borderWidth = 2;
        }
        if (isRadar) {
            dataset.backgroundColor =
                hexToRgba(settings.mainColor, settings.opacity * 0.25);
            dataset.borderColor = settings.border;
            dataset.pointBackgroundColor = settings.mainColor;
            dataset.pointBorderColor = "#ffffff";
            dataset.pointRadius = 4;
        }
        if (isHorizontal || chartType === "bar") {
            dataset.backgroundColor = colors;
            dataset.borderColor = colors;
            dataset.borderWidth = 1.5;
            dataset.borderRadius = 5;
        }
        if (isLine) {
            dataset.backgroundColor = isArea
                ? hexToRgba(settings.mainColor, settings.opacity * 0.25)
                : "transparent";
            dataset.borderColor = settings.mainColor;
            dataset.pointBackgroundColor = settings.mainColor;
            dataset.pointBorderColor = "#ffffff";
            dataset.pointRadius = 4;
            dataset.pointHoverRadius = 7;
        }
        const options = {
            responsive: true,
            maintainAspectRatio: false,
            animation: {
                duration: 700
            },
            plugins: {
                legend: {
                    display: true,
                    position: "bottom",
                    labels: {
                        usePointStyle: true,
                        padding: 18
                    }
                },
                tooltip: {
                    enabled: true
                }
            }
        };
        if (isHorizontal) {
            options.indexAxis = "y";
        }
        if (!isCircular) {
            if (isRadar) {
                options.scales = {
                    r: {
                        beginAtZero: true,
                        ticks: {
                            backdropColor: "transparent"
                        },
                        grid: {
                            color: "#e5e7eb"
                        },
                        angleLines: {
                            color: "#e5e7eb"
                        },
                        pointLabels: {
                            color: "#475569"
                        }
                    }
                };
            } else {
                options.scales = {
                    x: {
                        grid: {
                            display: false
                        },
                        ticks: {
                            color: "#64748b"
                        }
                    },
                    y: {
                        beginAtZero: true,
                        grid: {
                            color: "#e5e7eb"
                        },
                        ticks: {
                            color: "#64748b"
                        }
                    }
                };
            }
        }
        analytics.chart = new Chart(canvas, {
            type: actualType,
            data: {
                labels,
                datasets: [dataset]
            },
            options
        });
        if ($("chart-description")) {
            $("chart-description").textContent =
                `${datasetLabel} theo ${result.dimension || "toàn bộ Dataset"} · ${getChartTypeName(chartType)}`;
        }
        if ($("chart-download-btn")) $("chart-download-btn").disabled = false;
    }

    function refreshChartAppearance() {
        if (!analytics.lastChartResult) return;
        renderAnalyticsChart(
            analytics.lastChartResult,
            analytics.lastChartType
        );
    }

    function setCustomPalette() {
        const palette = $("chart-palette");
        if (palette) {
            palette.value = "custom";
        }
        updatePalettePreview();
        refreshChartAppearance();
    }

    function setupChartAppearanceControls() {
        const colorInput = $("chart-color");
        const hexInput = $("chart-color-hex");
        const borderInput = $("chart-border-color");
        const paletteInput = $("chart-palette");
        const opacityInput = $("chart-opacity");
        const opacityLabel = $("chart-opacity-label");

        colorInput?.addEventListener("input", () => {
            if (hexInput) {
                hexInput.value = colorInput.value.toUpperCase();
            }
            setCustomPalette();
        });

        hexInput?.addEventListener("input", () => {
            const value = hexInput.value.trim();
            if (/^#[0-9a-fA-F]{6}$/.test(value)) {
                if (colorInput) {
                    colorInput.value = value;
                }
                setCustomPalette();
            }
        });

        hexInput?.addEventListener("change", () => {
            const value = hexInput.value.trim();
            if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
                if (colorInput) {
                    hexInput.value = colorInput.value.toUpperCase();
                }
            }
        });

        borderInput?.addEventListener("input", () => {
            refreshChartAppearance();
        });

        paletteInput?.addEventListener("change", () => {
            const paletteName = paletteInput.value;
            const colors = chartPalettes[paletteName];
            if (paletteName !== "custom" && colors?.length) {
                const colorInput = $("chart-color");
                const hexInput = $("chart-color-hex");
                const borderInput = $("chart-border-color");
                if (colorInput) {
                    colorInput.value = colors[0];
                }
                if (hexInput) {
                    hexInput.value = colors[0].toUpperCase();
                }
                if (borderInput) {
                    borderInput.value = colors[1] || colors[0];
                }
            }
            updatePalettePreview();
            refreshChartAppearance();
        });

        opacityInput?.addEventListener("input", () => {
            if (opacityLabel) {
                opacityLabel.textContent = `${opacityInput.value}%`;
            }
            updatePalettePreview();
            refreshChartAppearance();
        });

        updatePalettePreview();
    }

    function resetAnalyticsChart() {
        if (analytics.chart) {
            analytics.chart.destroy();
            analytics.chart = null;
        }
        analytics.lastChartResult = null;
        analytics.lastChartType = "bar";
        analytics.selectedDimension = "";
        analytics.selectedMetric = "";
        if ($("chart-dimension")) {
            $("chart-dimension").value = "";
        }
        if ($("chart-metric")) {
            $("chart-metric").value = "";
        }
        if ($("chart-aggregation")) {
            $("chart-aggregation").value = "COUNT";
        }
        if ($("chart-type")) {
            $("chart-type").value = "bar";
        }
        $("chart-empty")?.classList.remove("hidden");
        if ($("chart-description")) {
            $("chart-description").textContent =
                "Biểu đồ sẽ hiển thị sau khi thực hiện truy vấn";
        }
        if ($("chart-download-btn")) $("chart-download-btn").disabled = true;
        onRenderSelectedFields?.();
    }

    return {
        renderAnalyticsChart,
        refreshChartAppearance,
        setupChartAppearanceControls,
        resetAnalyticsChart
    };
}