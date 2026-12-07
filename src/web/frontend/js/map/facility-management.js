import { apiFetch, showToast } from "../core/config.js";

const VALID_DOT_TYPES = new Set(["y_te", "cong_an", "truong_hoc", "khac"]);

// =========================================================================
// ADMIN: TÍNH NĂNG CHẤM ĐIỂM BẢN ĐỒ (ADD DOT) - CHỐNG XSS & KHÔNG LỘ HÀM GLOBAL
// =========================================================================
export function initFacilityManagement({ getToken, isAdmin, onUnauthorized, mapState }) {
    const urbanMap = mapState.urbanMap;
    mapState.isAddMode = false;
    if (!Array.isArray(mapState.savedDotsFeatures)) {
        mapState.savedDotsFeatures = [];
    }

    const toggleAddDot = document.getElementById("toggle-add-dot");
    const addDotModal = document.getElementById("add-dot-modal");
    const coordInput = document.getElementById("dot-coord");
    const nameInput = document.getElementById("dot-name");
    const typeSelect = document.getElementById("dot-type");

    function createDotExtraInput(id, labelText, placeholder, inputType = "text") {
        const wrapper = document.createElement("div");
        wrapper.className = "mt-3 w-full";

        const label = document.createElement("label");
        label.htmlFor = id;
        label.className = "block text-sm font-semibold text-gray-700 mb-1";
        label.textContent = labelText;

        const input = document.createElement("input");
        input.id = id;
        input.type = inputType;
        input.placeholder = placeholder;
        input.className = "w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";
        input.autocomplete = inputType === "tel" ? "tel" : "street-address";

        wrapper.append(label, input);
        return { wrapper, input };
    }

    let addressInput = document.getElementById("dot-address");
    let phoneInput = document.getElementById("dot-phone");

    if (!document.getElementById("dot-extra-fields")) {
        const addressField = createDotExtraInput("dot-address", "Địa chỉ", "Nhập địa chỉ cơ sở");
        const phoneField = createDotExtraInput("dot-phone", "Số điện thoại", "Nhập số điện thoại", "tel");
        const extraFieldsContainer = document.createElement("div");
        extraFieldsContainer.id = "dot-extra-fields";
        extraFieldsContainer.className = "w-full";
        extraFieldsContainer.append(addressField.wrapper, phoneField.wrapper);

        if (nameInput?.parentElement) {
            nameInput.parentElement.insertAdjacentElement("afterend", extraFieldsContainer);
        } else if (addDotModal) {
            addDotModal.appendChild(extraFieldsContainer);
        }

        addressInput = addressField.input;
        phoneInput = phoneField.input;
    }

    let currentClickLngLat = null;
    let editingDotId = null;

    if (toggleAddDot) {
        toggleAddDot.addEventListener("change", function (e) {
            if (!isAdmin()) {
                e.target.checked = false;
                mapState.isAddMode = false;
                showToast("Chỉ quản trị viên mới được chấm điểm bản đồ.", true);
                return;
            }
            mapState.isAddMode = e.target.checked;
            if (mapState.isAddMode) {
                urbanMap.getCanvas().style.cursor = "crosshair";
                document.querySelectorAll(".maplibregl-popup").forEach(p => p.remove());
            } else {
                urbanMap.getCanvas().style.cursor = "";
                addDotModal?.classList.add("hidden");
            }
        });
    }

    urbanMap.on("click", function (e) {
        if (mapState.isAddMode) {
            if (!isAdmin()) return;
            e.preventDefault();
            document.querySelectorAll(".maplibregl-popup").forEach(p => p.remove());

            editingDotId = null;
            currentClickLngLat = e.lngLat;
            if (coordInput) coordInput.value = `${currentClickLngLat.lng.toFixed(5)}, ${currentClickLngLat.lat.toFixed(5)}`;
            if (nameInput) nameInput.value = "";
            if (addressInput) addressInput.value = "";
            if (phoneInput) phoneInput.value = "";
            addDotModal?.classList.remove("hidden");
        }
    });

    document.getElementById("cancel-dot-btn")?.addEventListener("click", () => {
        editingDotId = null;
        addDotModal?.classList.add("hidden");
    });

    document.getElementById("save-dot-btn")?.addEventListener("click", async () => {
        if (!isAdmin()) {
            showToast("Bạn không có quyền thực hiện thao tác này.", true);
            return;
        }
        if (!currentClickLngLat) {
            showToast("Vui lòng chọn vị trí trên bản đồ trước.", true);
            return;
        }

        const name = nameInput?.value.trim() || "";
        const rawType = typeSelect?.value || "khac";
        const type = VALID_DOT_TYPES.has(rawType) ? rawType : "khac";

        if (!name) {
            showToast("Vui lòng nhập tên cơ sở!", true);
            return;
        }

        const dotId = editingDotId ? editingDotId : `dot_${Date.now()}`;
        const createdAt = new Date().toLocaleString("vi-VN");

        const newFeature = {
            type: "Feature",
            properties: {
                id: dotId,
                name,
                type,
                dia_chi: addressInput?.value.trim() || "",
                sdt: phoneInput?.value.trim() || "",
                created_at: createdAt
            },
            geometry: {
                type: "Point",
                coordinates: [currentClickLngLat.lng, currentClickLngLat.lat]
            }
        };

        const btn = document.getElementById("save-dot-btn");
        const oldText = btn?.textContent || "Lưu điểm";

        try {
            if (btn) {
                btn.textContent = "Đang lưu...";
                btn.disabled = true;
            }

            const apiPath = editingDotId
                ? `/urban/dots/${encodeURIComponent(editingDotId)}`
                : "/urban/dots";
            const apiMethod = editingDotId ? "PUT" : "POST";

            const response = await apiFetch(
                apiPath,
                {
                    method: apiMethod,
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(newFeature)
                },
                { getToken, onUnauthorized }
            );

            if (!response.ok) throw new Error("Lỗi lưu dữ liệu!");

            if (editingDotId) {
                const idx = mapState.savedDotsFeatures.findIndex(f => f.properties.id === editingDotId);
                if (idx > -1) mapState.savedDotsFeatures[idx] = newFeature;
            } else {
                mapState.savedDotsFeatures.push(newFeature);
            }

            const dotSource = urbanMap.getSource("admin-dots-source");
            if (dotSource) {
                dotSource.setData({
                    type: "FeatureCollection",
                    features: mapState.savedDotsFeatures
                });
            } else {
                console.error("Không tìm thấy admin-dots-source!");
            }

            addDotModal?.classList.add("hidden");
            showToast(editingDotId ? `Đã cập nhật: ${name}` : `Đã thêm mới: ${name}`);

            editingDotId = null;

            const manageModalEl = document.getElementById("manage-dots-modal");
            if (manageModalEl && !manageModalEl.classList.contains("hidden")) {
                renderManageTable();
            }
        } catch (error) {
            showToast(error.message, true);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = oldText;
            }
        }
    });

    // =========================================================================
    // QUẢN LÝ DANH SÁCH ĐIỂM (SỬA / XÓA) - TỰ ĐÓNG KHI CLICK RA NGOÀI
    // =========================================================================
    const manageModal = document.getElementById("manage-dots-modal");
    const manageTbody = document.getElementById("manage-dots-tbody");

    document.getElementById("btn-manage-dots")?.addEventListener("click", () => {
        if (!isAdmin()) {
            showToast("Chỉ quản trị viên mới được quản lý điểm.", true);
            return;
        }
        renderManageTable();
        manageModal?.classList.remove("hidden");
    });

    document.getElementById("close-manage-dots-btn")?.addEventListener("click", () => {
        manageModal?.classList.add("hidden");
    });

    document.addEventListener("click", (e) => {
        const btnManage = document.getElementById("btn-manage-dots");
        const path = e.composedPath ? e.composedPath() : [];
        if (
            manageModal &&
            !manageModal.classList.contains("hidden") &&
            !path.includes(manageModal) &&
            !path.includes(btnManage)
        ) {
            manageModal.classList.add("hidden");
        }
    });

    async function deleteDot(dotId) {
        if (!isAdmin()) {
            showToast("Bạn không có quyền xóa địa điểm.", true);
            return;
        }
        if (!confirm("Bạn có chắc chắn muốn xóa địa điểm này không?")) return;

        try {
            const response = await apiFetch(
                `/urban/dots/${encodeURIComponent(dotId)}`,
                { method: "DELETE" },
                { getToken, onUnauthorized }
            );

            if (!response.ok) throw new Error("Lỗi khi xóa!");

            mapState.savedDotsFeatures = mapState.savedDotsFeatures.filter(
                f => f.properties.id !== dotId
            );
            if (urbanMap.getSource("admin-dots-source")) {
                urbanMap.getSource("admin-dots-source").setData({
                    type: "FeatureCollection",
                    features: mapState.savedDotsFeatures
                });
            }

            showToast("Đã xóa địa điểm thành công");
            renderManageTable();
        } catch (e) {
            showToast(e.message, true);
        }
    }

    function editDot(dotId) {
        if (!isAdmin()) {
            showToast("Bạn không có quyền chỉnh sửa địa điểm.", true);
            return;
        }
        const feature = mapState.savedDotsFeatures.find(f => f.properties.id === dotId);
        if (!feature) return;

        editingDotId = dotId;
        currentClickLngLat = {
            lng: feature.geometry.coordinates[0],
            lat: feature.geometry.coordinates[1]
        };

        if (coordInput) coordInput.value = `${currentClickLngLat.lng.toFixed(5)}, ${currentClickLngLat.lat.toFixed(5)}`;
        if (nameInput) nameInput.value = feature.properties.name || "";
        if (addressInput) addressInput.value = feature.properties.dia_chi || "";
        if (phoneInput) phoneInput.value = feature.properties.sdt || "";
        if (typeSelect) typeSelect.value = feature.properties.type || "khac";

        manageModal?.classList.add("hidden");
        addDotModal?.classList.remove("hidden");
    }

    function createInfoLine(labelText, valueText) {
        const div = document.createElement("div");
        div.className = "text-xs text-gray-600 mb-1";
        const b = document.createElement("b");
        b.textContent = `${labelText}: `;
        div.append(b, document.createTextNode(valueText || "Chưa cập nhật"));
        return div;
    }

    function renderManageTable() {
        if (!manageTbody) return;
        manageTbody.replaceChildren();

        if (mapState.savedDotsFeatures.length === 0) {
            const empty = document.createElement("div");
            empty.className = "text-center p-4 text-sm text-gray-500";
            empty.textContent = "Chưa có địa điểm nào được đánh dấu.";
            manageTbody.appendChild(empty);
            return;
        }

        const typeLabels = {
            y_te: "Trạm Y tế",
            cong_an: "Công an",
            truong_hoc: "Trường học",
            khac: "Khác"
        };

        const reversedDots = [...mapState.savedDotsFeatures].reverse();

        reversedDots.forEach((f) => {
            const props = f.properties || {};
            const coords = f.geometry?.coordinates || [0, 0];
            const safeId = props.id || `legacy_${String(props.name || "dot").replace(/\s+/g, "_")}_${Number(coords[0]).toFixed(3)}`;
            props.id = safeId;

            const card = document.createElement("div");
            card.className = "bg-white border border-gray-200 rounded p-2 text-sm shadow-sm hover:shadow-md transition-shadow";

            const header = document.createElement("div");
            header.className = "flex justify-between items-start mb-1";

            const title = document.createElement("div");
            title.className = "font-bold text-[#1565c0] break-words flex-1 pr-2";
            title.textContent = props.name || "Chưa có tên";

            const badge = document.createElement("span");
            badge.className = "text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded border border-gray-200 whitespace-nowrap";
            badge.textContent = typeLabels[props.type] || "Khác";

            header.append(title, badge);

            const coordDiv = document.createElement("div");
            coordDiv.className = "text-xs text-gray-500 mb-1 font-mono";
            coordDiv.textContent = `${Number(coords[0]).toFixed(5)}, ${Number(coords[1]).toFixed(5)}`;

            const addressDiv = createInfoLine("Địa chỉ", props.dia_chi);
            const phoneDiv = createInfoLine("SĐT", props.sdt);

            const footer = document.createElement("div");
            footer.className = "flex justify-between items-center mt-2 pt-2 border-t border-gray-100";

            const createdSpan = document.createElement("span");
            createdSpan.className = "text-[10px] text-gray-400";
            createdSpan.textContent = props.created_at || "N/A";

            const actions = document.createElement("div");
            actions.className = "space-x-1";

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "text-blue-600 hover:bg-blue-50 px-2 py-1 rounded text-xs font-bold border border-blue-100";
            editBtn.textContent = "Sửa";
            editBtn.addEventListener("click", (event) => {
                event.stopPropagation();
                editDot(safeId);
            });

            const deleteBtn = document.createElement("button");
            deleteBtn.type = "button";
            deleteBtn.className = "text-red-600 hover:bg-red-50 px-2 py-1 rounded text-xs font-bold border border-red-100";
            deleteBtn.textContent = "Xóa";
            deleteBtn.addEventListener("click", (event) => {
                event.stopPropagation();
                deleteDot(safeId);
            });

            actions.append(editBtn, deleteBtn);
            footer.append(createdSpan, actions);

            card.append(header, coordDiv, addressDiv, phoneDiv, footer);
            manageTbody.appendChild(card);
        });
    }

    return Object.freeze({
        renderManageTable
    });
}   