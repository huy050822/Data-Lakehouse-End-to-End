import { apiFetch, escapePopupText, sanitizePhoneHref, showToast } from "../core/config.js";
import {
    createBasemapStyle,
    createBasemapSwitcher,
    assignDistinctWardColors,
    addWardLayers,
    addWardLabelLayer,
    addAdminDotsLayerAndFilter
} from "./map-layers.js";
import { initMapImport } from "./map-import.js";
import { initFacilityManagement } from "./facility-management.js";

// =========================================================
// URBAN MANAGEMENT MAP 3D (TÍCH HỢP TÌM KIẾM, DỮ LIỆU)
// =========================================================
export function initUrbanMapModule({ getToken, isAdmin, onUnauthorized }) {
    const mapState = {
        urbanMap: null,
        globalGeojsonData: null,
        savedDotsFeatures: [],
        isAddMode: false
    };

    function appendPhoneLinks(cell, sdtString) {
        if (!sdtString || sdtString === "Đang cập nhật") {
            const span = document.createElement("span");
            span.className = "text-gray-400 italic";
            span.textContent = "Đang cập nhật";
            cell.appendChild(span);
            return;
        }

        const phones = String(sdtString).split(";").map(p => p.trim()).filter(Boolean);
        phones.forEach((phone, idx) => {
            if (idx > 0) {
                cell.appendChild(document.createTextNode(" ; "));
            }
            const href = sanitizePhoneHref(phone);
            if (href) {
                const link = document.createElement("a");
                link.href = `tel:${href}`;
                link.className = "text-blue-600 hover:underline font-bold";
                link.textContent = phone;
                cell.appendChild(link);
            } else {
                cell.appendChild(document.createTextNode(phone));
            }
        });
    }

    function createEmptyRow(text) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 3;
        td.className = "text-center p-4 text-gray-500";
        td.textContent = text;
        tr.appendChild(td);
        return tr;
    }

    // HÀM 1: IN RA BẢNG DANH SÁCH BÊN DƯỚI BẢN ĐỒ (KHÔNG DÙNG innerHTML)
    function renderFacilityList(feature) {
        const container = document.getElementById("facility-list-container");
        const facilityBody = document.getElementById("facility-list-body");
        const leaderBody = document.getElementById("leader-list-body");
        const facWardName = document.getElementById("facility-ward-name");
        const leaderWardName = document.getElementById("leader-ward-name");

        if (!container || !facilityBody || !leaderBody) return;

        const props = feature.properties || {};
        const wardName = props.name || "Chưa có tên";
        if (facWardName) facWardName.textContent = wardName;
        if (leaderWardName) leaderWardName.textContent = wardName;

        facilityBody.replaceChildren();
        leaderBody.replaceChildren();

        let coSoList = [];
        let lanhDaoList = [];

        try {
            if (props.co_so_nha_nuoc) {
                coSoList = typeof props.co_so_nha_nuoc === "string"
                    ? JSON.parse(props.co_so_nha_nuoc)
                    : props.co_so_nha_nuoc;
            }
            if (props.can_bo_lanh_dao) {
                lanhDaoList = typeof props.can_bo_lanh_dao === "string"
                    ? JSON.parse(props.can_bo_lanh_dao)
                    : props.can_bo_lanh_dao;
            }
        } catch (e) {
            console.warn("Lỗi parse dữ liệu mảng:", e);
        }

        if (!Array.isArray(lanhDaoList) || lanhDaoList.length === 0) {
            leaderBody.appendChild(createEmptyRow("Chưa có thông tin lãnh đạo."));
        } else {
            lanhDaoList.forEach((lanhDao, index) => {
                const tr = document.createElement("tr");
                tr.className = index % 2 === 0 ? "bg-white hover:bg-gray-50" : "bg-blue-50/40 hover:bg-blue-100/50";

                const tdRole = document.createElement("td");
                tdRole.className = "p-3 border border-gray-200 font-bold text-[#1565c0]";
                tdRole.textContent = lanhDao?.chuc_vu || "-";

                const tdName = document.createElement("td");
                tdName.className = "p-3 border border-gray-200 text-gray-800 font-semibold";
                tdName.textContent = lanhDao?.ho_ten || "-";

                const tdPhone = document.createElement("td");
                tdPhone.className = "p-3 border border-gray-200";
                appendPhoneLinks(tdPhone, lanhDao?.sdt);

                tr.append(tdRole, tdName, tdPhone);
                leaderBody.appendChild(tr);
            });
        }

        if (!Array.isArray(coSoList) || coSoList.length === 0) {
            facilityBody.appendChild(createEmptyRow("Chưa có thông tin cơ sở hành chính."));
        } else {
            coSoList.forEach((coso, index) => {
                const tr = document.createElement("tr");
                tr.className = index % 2 === 0 ? "bg-white hover:bg-gray-50" : "bg-blue-50/40 hover:bg-blue-100/50";

                const tdName = document.createElement("td");
                tdName.className = "p-3 border border-gray-200 font-bold text-[#1565c0]";
                tdName.textContent = coso?.ten || "-";

                const tdAddress = document.createElement("td");
                tdAddress.className = "p-3 border border-gray-200 text-gray-700";
                tdAddress.textContent = coso?.dia_chi || "-";

                const tdPhone = document.createElement("td");
                tdPhone.className = "p-3 border border-gray-200";
                appendPhoneLinks(tdPhone, coso?.sdt);

                tr.append(tdName, tdAddress, tdPhone);
                facilityBody.appendChild(tr);
            });
        }

        container.classList.remove("hidden");
    }

    function showAdminDotPopup(feature, lngLat) {
        if (mapState.isAddMode || !feature?.properties || !mapState.urbanMap) return;

        const props = feature.properties;
        const name = escapePopupText(props.name || "Cơ sở chưa có tên");
        const address = escapePopupText(props.dia_chi || "Chưa cập nhật");
        const phone = String(props.sdt || "").trim();
        const safePhone = escapePopupText(phone || "Chưa cập nhật");
        const phoneHref = sanitizePhoneHref(phone);
        const typeLabels = {
            cong_an: "Cơ sở công an",
            y_te: "Cơ sở y tế",
            truong_hoc: "Trường học",
            khac: "Cơ sở khác"
        };
        const typeLabel = escapePopupText(typeLabels[props.type] || "Cơ sở");
        const phoneHtml = phoneHref
            ? `<a class="text-blue-700 hover:underline" href="tel:${phoneHref}">${safePhone}</a>`
            : safePhone;

        new maplibregl.Popup({ closeOnClick: true, maxWidth: "320px" })
            .setLngLat(lngLat)
            .setHTML(`
                <div class="p-1 min-w-[240px]">
                    <div class="text-xs font-semibold text-blue-600 mb-1">${typeLabel}</div>
                    <h4 class="font-bold text-gray-900 text-[15px] border-b border-gray-200 pb-2 mb-2">${name}</h4>
                    <ul class="text-sm text-gray-700 space-y-2">
                        <li><b class="text-gray-900">Địa chỉ:</b> ${address}</li>
                        <li><b class="text-gray-900">SĐT:</b> ${phoneHtml}</li>
                    </ul>
                </div>
            `)
            .addTo(mapState.urbanMap);
    }

    function showPopupInfo(feature, lngLat) {
        if (mapState.isAddMode === true || !mapState.urbanMap) {
            return;
        }

        const props = feature.properties || {};
        const rawWardName = props.name || "Chưa có dữ liệu tên";
        if (mapState.urbanMap.getLayer("ward-selected")) {
            mapState.urbanMap.setFilter("ward-selected", ["==", ["get", "name"], rawWardName]);
        }
        if (mapState.urbanMap.getLayer("ward-selected-outline")) {
            mapState.urbanMap.setFilter("ward-selected-outline", ["==", ["get", "name"], rawWardName]);
        }

        const wardName = escapePopupText(rawWardName);
        const danSo = escapePopupText(
            props.dan_so ? `${Number(props.dan_so).toLocaleString("vi-VN")} người` : "Đang cập nhật..."
        );
        const dienTich = escapePopupText(
            props.dien_tich ? `${props.dien_tich} km²` : "Đang cập nhật..."
        );
        const gopTu = escapePopupText(props.gop_tu || "Chưa có thông tin sáp nhập");
        const diaChi = escapePopupText(props.dia_chi || "Đang cập nhật...");

        const popupHtml = `
            <div class="p-1 min-w-[280px]">
                <h4 class="font-bold text-[#1565c0] text-[15px] uppercase border-b-2 border-blue-200 pb-1 mb-2">${wardName}</h4>
                <ul class="text-sm text-gray-700 space-y-2">
                    <li><b class="text-gray-900">Trụ sở UBND:</b> ${diaChi}</li>
                    <li class="bg-blue-50 p-1.5 rounded text-xs border border-blue-100">
                        <b class="text-[#1565c0]">Sáp nhập từ:</b> <i>${gopTu}</i>
                    </li>
                    <hr class="my-1.5 border-gray-200">
                    <li><b class="text-gray-900">Dân số:</b> ${danSo}</li>
                    <li><b class="text-gray-900">Diện tích:</b> ${dienTich}</li>
                </ul>
            </div>
        `;

        new maplibregl.Popup({ closeOnClick: true, maxWidth: "320px" })
            .setLngLat(lngLat)
            .setHTML(popupHtml)
            .addTo(mapState.urbanMap);

        renderFacilityList(feature);
    }

    // =====================================================
    // HIỂN THỊ THÔNG TIN ĐẶC KHU HOÀNG SA
    // =====================================================
    window.hienThiThongTinHoangSa = function () {
        if (!mapState.globalGeojsonData || !Array.isArray(mapState.globalGeojsonData.features)) {
            showToast("Dữ liệu bản đồ đang tải, vui lòng thử lại sau giây lát!", true);
            return;
        }

        const hoangSaFeature = mapState.globalGeojsonData.features.find(f => {
            const name = String(f.properties?.name || "").toLowerCase().normalize("NFC");
            return name.includes("hoàng sa");
        });

        if (!hoangSaFeature) {
            showToast("Không tìm thấy dữ liệu Đặc khu Hoàng Sa trong GeoJSON.", true);
            return;
        }

        if (mapState.urbanMap) {
            const currentCenter = mapState.urbanMap.getCenter();
            showPopupInfo(hoangSaFeature, currentCenter);
        } else {
            renderFacilityList(hoangSaFeature);
        }

        const facilityContainer = document.getElementById("facility-list-container");
        if (facilityContainer) {
            facilityContainer.classList.remove("hidden");
            facilityContainer.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
    };

    window.initUrbanMap = function () {
        const mapContainer = document.getElementById("danang-map");
        if (!mapContainer) return;

        if (mapState.urbanMap) {
            requestAnimationFrame(() => {
                mapState.urbanMap.resize();
            });
            return;
        }

        const regionBounds = [
            [97.0000, 5.5000],
            [118.0000, 24.5000]
        ];

        const activeBasemapId = "earth";
        const { basemapSources, basemapLayers } = createBasemapStyle(activeBasemapId);

        const urbanMap = new maplibregl.Map({
            container: "danang-map",
            style: {
                version: 8,
                glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
                sources: basemapSources,
                layers: basemapLayers
            },
            center: [108.067, 16.030],
            zoom: 10.5,
            minZoom: 5,
            maxZoom: 19,
            maxBounds: regionBounds,
            pitch: 45,
            bearing: -10,
            antialias: true
        });

        mapState.urbanMap = urbanMap;

        urbanMap.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
        urbanMap.addControl(new maplibregl.FullscreenControl());

        createBasemapSwitcher({
            mapContainer,
            urbanMap,
            initialBasemapId: activeBasemapId
        });

        urbanMap.on("load", function () {
            urbanMap.resize();

            if (!urbanMap.getSource("admin-dots-source")) {
                urbanMap.addSource("admin-dots-source", {
                    type: "geojson",
                    data: {
                        type: "FeatureCollection",
                        features: []
                    }
                });
            }

            apiFetch("/urban/dots", {}, { getToken, onUnauthorized })
                .then(async response => {
                    if (!response.ok) {
                        const errorText = await response.text();
                        throw new Error(`HTTP ${response.status}: ${errorText}`);
                    }
                    return response.json();
                })
                .then(data => {
                    let loadedDots = Array.isArray(data.features) ? data.features : [];
                    loadedDots = loadedDots.filter(feature => {
                        const coordinates = feature?.geometry?.coordinates;
                        return (
                            feature?.geometry?.type === "Point" &&
                            Array.isArray(coordinates) &&
                            coordinates.length >= 2 &&
                            Number.isFinite(Number(coordinates[0])) &&
                            Number.isFinite(Number(coordinates[1]))
                        );
                    });

                    mapState.savedDotsFeatures = loadedDots;
                    urbanMap.getSource("admin-dots-source").setData({
                        type: "FeatureCollection",
                        features: mapState.savedDotsFeatures
                    });
                })
                .catch(error => {
                    console.error("Lỗi tải điểm admin:", error);
                });

            fetch("./all_wards_merged.geojson?v=1")
                .then(response => {
                    if (!response.ok) throw new Error("Không thể tải file GeoJSON");
                    return response.json();
                })
                .then(data => {
                    let geojsonData = data;
                    if (data.type !== "FeatureCollection" && data.features) {
                        geojsonData = { type: "FeatureCollection", features: data.features };
                    }

                    const wardNameFixes = {
                        "a vuong": "Xã A Vương",
                        "a vương": "Xã A Vương",
                        "avuong": "Xã A Vương",
                        "avương": "Xã A Vương"
                    };

                    (geojsonData.features || []).forEach(feature => {
                        const rawName = String(feature?.properties?.name || "").trim();
                        if (!rawName) return;
                        const normalizedKey = rawName.toLowerCase().normalize("NFC");
                        if (wardNameFixes[normalizedKey]) {
                            feature.properties.name = wardNameFixes[normalizedKey];
                        }
                    });
                    mapState.globalGeojsonData = geojsonData;

                    assignDistinctWardColors(geojsonData.features || []);
                    addWardLayers(urbanMap, geojsonData);
                    addWardLabelLayer(urbanMap, geojsonData);
                    addAdminDotsLayerAndFilter(urbanMap);
                })
                .catch(err => {
                    console.error("Lỗi khi tải bản đồ:", err);
                });
        });

        urbanMap.on("click", "admin-dots-layer", function (e) {
            if (mapState.isAddMode || !e.features?.length) return;
            e.preventDefault();
            showAdminDotPopup(e.features[0], e.lngLat);
        });

        urbanMap.on("mouseenter", "admin-dots-layer", function () {
            if (!mapState.isAddMode) urbanMap.getCanvas().style.cursor = "pointer";
        });

        urbanMap.on("mouseleave", "admin-dots-layer", function () {
            if (!mapState.isAddMode) urbanMap.getCanvas().style.cursor = "";
        });

        urbanMap.on("click", "ward-fills", function (e) {
            if (mapState.isAddMode) {
                e.preventDefault();
                return;
            }
            const clickedDot = urbanMap.queryRenderedFeatures(e.point, { layers: ["admin-dots-layer"] });
            if (clickedDot.length) return;
            showPopupInfo(e.features[0], e.lngLat);
        });

        urbanMap.on("mouseenter", "ward-fills", function () {
            if (!mapState.isAddMode) urbanMap.getCanvas().style.cursor = "pointer";
        });

        urbanMap.on("mouseleave", "ward-fills", function () {
            if (!mapState.isAddMode) urbanMap.getCanvas().style.cursor = "";
        });

        const { renderManageTable } = initFacilityManagement({
            getToken,
            isAdmin,
            onUnauthorized,
            mapState
        });

        initMapImport({
            getToken,
            isAdmin,
            onUnauthorized,
            mapState,
            onImportSuccess: renderManageTable
        });

        const searchBtn = document.getElementById("ward-search-btn");
        const searchInput = document.getElementById("ward-search-input");

        if (searchBtn && searchInput) {
            searchBtn.addEventListener("click", performSearch);
            searchInput.addEventListener("keypress", function (e) {
                if (e.key === "Enter") {
                    e.preventDefault();
                    performSearch();
                }
            });
        }

        function performSearch() {
            if (!mapState.globalGeojsonData) {
                showToast("Bản đồ chưa tải xong dữ liệu, vui lòng đợi giây lát!", true);
                return;
            }

            const query = searchInput.value.toLowerCase().trim();
            if (!query) return;

            const foundFeature = mapState.globalGeojsonData.features.find(f =>
                f.properties?.name && f.properties.name.toLowerCase().includes(query)
            );

            if (foundFeature) {
                if (query.includes("hoàng sa") || query.includes("hoang sa")) {
                    window.hienThiThongTinHoangSa();
                    return;
                }

                if (typeof turf === "undefined") {
                    showToast("Lỗi: Thư viện tính toán không gian (Turf.js) chưa được tải.", true);
                    return;
                }

                const bbox = turf.bbox(foundFeature);

                urbanMap.fitBounds(bbox, {
                    padding: 60,
                    duration: 2000,
                    maxZoom: 13
                });

                const centerPoint = turf.centroid(foundFeature).geometry.coordinates;

                setTimeout(() => {
                    showPopupInfo(foundFeature, centerPoint);
                }, 2000);
            } else {
                showToast(`Không tìm thấy Phường/Xã nào có tên chứa "${query}"`, true);
            }
        }
    };
}