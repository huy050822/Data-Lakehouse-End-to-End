import { apiFetch, showToast } from "../core/config.js";

// =============================================================
// ADMIN: IMPORT HÀNG LOẠT CƠ SỞ TỪ EXCEL (.xlsx/.xls/.csv)
// =============================================================
export function initMapImport({ getToken, isAdmin, onUnauthorized, mapState, onImportSuccess }) {
    let xlsxLibraryPromise = null;

    function loadXlsxLibrary() {
        if (window.XLSX) return Promise.resolve(window.XLSX);
        if (xlsxLibraryPromise) return xlsxLibraryPromise;

        xlsxLibraryPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
            script.crossOrigin = "anonymous";
            script.referrerPolicy = "no-referrer";
            script.onload = () =>
                window.XLSX
                    ? resolve(window.XLSX)
                    : reject(new Error("Không khởi tạo được thư viện đọc Excel."));
            script.onerror = () =>
                reject(new Error("Không tải được thư viện đọc Excel. Hãy kiểm tra kết nối Internet."));
            document.head.appendChild(script);
        });
        return xlsxLibraryPromise;
    }

    function normalizeExcelHeader(value) {
        return String(value ?? "")
            .trim()
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/đ/g, "d")
            .replace(/[^a-z0-9]/g, "");
    }

    function parseExcelCoordinate(value) {
        if (typeof value === "number") return value;
        const normalized = String(value ?? "").trim().replace(/\s/g, "").replace(",", ".");
        if (!normalized) return NaN;
        return Number(normalized);
    }

    function normalizeImportedFacilityType(value) {
        const type = normalizeExcelHeader(value);
        if (!type) return "khac";
        if (["yte", "tramyte", "benhvien", "medical", "health"].includes(type)) return "y_te";
        if (["congan", "police"].includes(type)) return "cong_an";
        if (["truonghoc", "school"].includes(type)) return "truong_hoc";
        if (["khac", "other"].includes(type)) return "khac";
        return "khac";
    }

    function createExcelImportControls() {
        const importButton = document.getElementById("import-facilities-btn");
        const fileInput = document.getElementById("import-facilities-file");

        if (!importButton || !fileInput) return;

        importButton.addEventListener("click", () => {
            if (!isAdmin()) {
                showToast("Chỉ quản trị viên mới được import cơ sở.", true);
                return;
            }
            fileInput.click();
        });

        fileInput.addEventListener("change", async () => {
            const file = fileInput.files?.[0];
            if (!file) return;
            if (!isAdmin()) {
                showToast("Bạn không có quyền import cơ sở.", true);
                fileInput.value = "";
                return;
            }

            importButton.disabled = true;
            importButton.textContent = "Đang đọc file...";
            try {
                const XLSX = await loadXlsxLibrary();
                const buffer = await file.arrayBuffer();
                const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
                const firstSheetName = workbook.SheetNames[0];
                if (!firstSheetName) throw new Error("File Excel không có sheet dữ liệu.");

                const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
                    defval: "",
                    raw: false,
                    blankrows: false
                });
                if (!rows.length) throw new Error("Sheet không có dòng dữ liệu.");

                const firstRow = rows[0];
                const headers = Object.keys(firstRow);
                const findHeader = aliases => headers.find(header => aliases.includes(normalizeExcelHeader(header)));
                const nameHeader = findHeader(["ten", "tencoso", "tencongtrinh", "name", "facilityname"]);
                const addressHeader = findHeader(["diachi", "address", "location"]);
                const phoneHeader = findHeader(["sdt", "sodienthoai", "dienthoai", "phone", "phonenumber", "tel"]);
                const longitudeHeader = findHeader(["tungdo", "kinhdo", "longitude", "long", "lng", "x"]);
                const latitudeHeader = findHeader(["vido", "latitude", "lat", "y"]);
                const typeHeader = findHeader(["loai", "loaicoso", "type", "facilitytype"]);

                const missing = [];
                if (!nameHeader) missing.push("Tên");
                if (!addressHeader) missing.push("Địa chỉ");
                if (!phoneHeader) missing.push("SĐT");
                if (!longitudeHeader) missing.push("Tung độ/Kinh độ");
                if (!latitudeHeader) missing.push("Vĩ độ");
                if (missing.length) throw new Error(`Thiếu cột bắt buộc: ${missing.join(", ")}.`);

                const validFeatures = [];
                const invalidRows = [];
                rows.forEach((row, index) => {
                    const excelRowNumber = index + 2;
                    const name = String(row[nameHeader] ?? "").trim();
                    const address = String(row[addressHeader] ?? "").trim();
                    const phone = String(row[phoneHeader] ?? "").trim();
                    const longitude = parseExcelCoordinate(row[longitudeHeader]);
                    const latitude = parseExcelCoordinate(row[latitudeHeader]);

                    if (!name) {
                        invalidRows.push(`Dòng ${excelRowNumber}: thiếu tên`);
                        return;
                    }
                    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
                        !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
                        invalidRows.push(`Dòng ${excelRowNumber}: tọa độ không hợp lệ`);
                        return;
                    }

                    const now = Date.now();
                    validFeatures.push({
                        type: "Feature",
                        properties: {
                            id: `dot_import_${now}_${index}`,
                            name,
                            type: typeHeader ? normalizeImportedFacilityType(row[typeHeader]) : "khac",
                            dia_chi: address,
                            sdt: phone,
                            created_at: new Date().toLocaleString("vi-VN")
                        },
                        geometry: {
                            type: "Point",
                            coordinates: [longitude, latitude]
                        }
                    });
                });

                if (!validFeatures.length) {
                    throw new Error(`Không có dòng hợp lệ để import. ${invalidRows.slice(0, 5).join("; ")}`);
                }

                const preview = `File: ${file.name}\nTổng dòng dữ liệu: ${rows.length}\nDòng hợp lệ: ${validFeatures.length}\nDòng bị bỏ qua: ${invalidRows.length}${invalidRows.length ? `\n\nLỗi đầu tiên:\n${invalidRows.slice(0, 8).join("\n")}` : ""}\n\nTiến hành import các dòng hợp lệ?`;
                if (!confirm(preview)) return;

                importButton.textContent = `Đang import 0/${validFeatures.length}...`;
                const importedFeatures = [];
                const importErrors = [];

                for (let i = 0; i < validFeatures.length; i++) {
                    const feature = validFeatures[i];
                    try {
                        const response = await apiFetch(
                            "/urban/dots",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify(feature)
                            },
                            { getToken, onUnauthorized }
                        );

                        if (response.status === 401) {
                            break;
                        }
                        if (!response.ok) {
                            const detail = await response.text();
                            throw new Error(detail || `HTTP ${response.status}`);
                        }
                        importedFeatures.push(feature);
                    } catch (error) {
                        importErrors.push(`${feature.properties.name}: ${error.message}`);
                    }
                    importButton.textContent = `Đang import ${i + 1}/${validFeatures.length}...`;
                }

                if (importedFeatures.length) {
                    mapState.savedDotsFeatures.push(...importedFeatures);
                    const dotSource = mapState.urbanMap.getSource("admin-dots-source");
                    if (dotSource) {
                        dotSource.setData({ type: "FeatureCollection", features: mapState.savedDotsFeatures });
                    }
                    if (typeof onImportSuccess === "function" &&
                        document.getElementById("manage-dots-modal") &&
                        !document.getElementById("manage-dots-modal").classList.contains("hidden")) {
                        onImportSuccess();
                    }
                }

                const summary = `Import hoàn tất: ${importedFeatures.length}/${validFeatures.length} cơ sở thành công.` +
                    (invalidRows.length ? ` Bỏ qua ${invalidRows.length} dòng không hợp lệ.` : "") +
                    (importErrors.length ? ` API từ chối ${importErrors.length} dòng.` : "");
                showToast(summary, importedFeatures.length === 0 || importErrors.length > 0 || invalidRows.length > 0);
                if (importErrors.length) console.error("Lỗi import cơ sở:", importErrors);
                if (invalidRows.length) console.warn("Dòng Excel không hợp lệ:", invalidRows);
            } catch (error) {
                console.error("Lỗi import Excel cơ sở:", error);
                showToast(error.message || "Không thể import file Excel.", true);
            } finally {
                importButton.disabled = false;
                importButton.textContent = "Import Excel cơ sở";
                fileInput.value = "";
            }
        });

        if (!isAdmin()) {
            importButton.classList.add("hidden");
        }
    }

    createExcelImportControls();
}