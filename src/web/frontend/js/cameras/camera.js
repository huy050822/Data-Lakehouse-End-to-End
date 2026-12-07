import { $, API_BASE_URL, apiFetch, showToast } from "../core/config.js";

const CATEGORY_LABELS = {
    vi_pham_giao_thong: "Vi phạm giao thông",
    un_tac: "Ùn tắc giao thông",
    tai_nan: "Tai nạn / Sự cố",
    ha_tang: "Hạ tầng đô thị",
    khac: "Khác"
};

const GRID_CONFIG = {
    2: { classes: "grid grid-cols-1 md:grid-cols-2 gap-4", perPage: 4 },
    3: { classes: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3", perPage: 9 },
    4: { classes: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5", perPage: 12 }
};

const API_ORIGIN = new URL(API_BASE_URL).origin;

function isSafeHttpUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

function normalizeWardName(rawName) {
    const cleaned = String(rawName || "").trim().normalize("NFC");
    if (!cleaned) return "";
    const lower = cleaned.toLowerCase();
    if (["a vuong", "a vương", "avuong", "avương"].includes(lower)) {
        return "Xã A Vương";
    }
    return cleaned;
}

function normExact(value) {
    return String(value ?? "").normalize("NFC").trim().toLowerCase();
}

function normSearch(value) {
    return String(value ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "d")
        .trim()
        .toLowerCase();
}

export function initCameraModule({ getToken, onUnauthorized }) {
    let initialized = false;
    let wardNames = [];
    let allFeeds = [];
    let allMedia = [];

    // Giữ nguyên node DOM đã mount để iframe / video không bao giờ bị reload
    const mountedFeeds = new Map(); // feedId -> { card, header, titleEl, footer, feed, hls }
    const mountedMedia = new Map(); // mediaId -> { card, item }

    let feedEmptyEl = null;
    let mediaEmptyEl = null;
    let focusHlsInstance = null;
    let searchDebounceTimer = null;

    let currentCols = 3;
    let currentCamPage = 1;
    let isWallMode = false;

    function destroyActiveStreams() {
        mountedFeeds.forEach((entry) => {
            if (entry.hls) {
                try {
                    entry.hls.destroy();
                } catch (_) {}
            }
            entry.card.remove();
        });
        mountedFeeds.clear();
    }

    function destroyFocusStream() {
        if (focusHlsInstance) {
            try {
                focusHlsInstance.destroy();
            } catch (_) {}
            focusHlsInstance = null;
        }
    }

    function renderStreamIntoStage(feed, stage, onHlsCreated) {
        if (!isSafeHttpUrl(feed.stream_url)) {
            const errMsg = document.createElement("div");
            errMsg.className = "text-xs text-red-400 p-4 text-center";
            errMsg.textContent = "Đường dẫn luồng không hợp lệ.";
            stage.appendChild(errMsg);
            return;
        }

        if (feed.stream_type === "hls") {
            const video = document.createElement("video");
            video.className = "w-full h-full object-contain";
            video.controls = true;
            video.muted = true;
            video.autoplay = true;
            video.playsInline = true;
            stage.appendChild(video);

            if (window.Hls && window.Hls.isSupported()) {
                const hls = new window.Hls({ lowLatencyMode: true });
                hls.loadSource(feed.stream_url);
                hls.attachMedia(video);
                onHlsCreated?.(hls);
            } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
                video.src = feed.stream_url;
            }
        } else if (feed.stream_type === "mjpeg") {
            const img = document.createElement("img");
            img.src = feed.stream_url;
            img.alt = feed.name;
            img.className = "w-full h-full object-contain";
            img.referrerPolicy = "no-referrer";
            stage.appendChild(img);
        } else if (feed.stream_type === "iframe") {
            const iframe = document.createElement("iframe");
            iframe.className = "w-full h-full border-0";
            iframe.referrerPolicy = "strict-origin-when-cross-origin";
            iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen";
            iframe.allowFullscreen = true;

            const parsedUrl = new URL(feed.stream_url);
            const isYouTube =
                parsedUrl.hostname.includes("youtube.com") ||
                parsedUrl.hostname.includes("youtube-nocookie.com");

            if (!isYouTube) {
                iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
            }

            iframe.src = feed.stream_url;
            stage.appendChild(iframe);
        } else {
            const video = document.createElement("video");
            video.src = feed.stream_url;
            video.className = "w-full h-full object-contain";
            video.controls = true;
            video.muted = true;
            video.autoplay = true;
            video.loop = true;
            video.playsInline = true;
            stage.appendChild(video);
        }
    }

    function populateWardSelects() {
        const targets = [
            { id: "camera-ward-filter", placeholder: "Tất cả xã / phường" },
            { id: "cam-ward", placeholder: "Chọn xã / phường" },
            { id: "media-ward", placeholder: "Chọn xã / phường" }
        ];

        targets.forEach(({ id, placeholder }) => {
            const select = $(id);
            if (!select) return;
            const currentVal = select.value;
            select.replaceChildren();

            const first = document.createElement("option");
            first.value = "";
            first.textContent = placeholder;
            select.appendChild(first);

            wardNames.forEach((ward) => {
                const opt = document.createElement("option");
                opt.value = ward;
                opt.textContent = ward;
                select.appendChild(opt);
            });

            if (currentVal && wardNames.includes(currentVal)) {
                select.value = currentVal;
            }
        });
    }

    async function loadWardOptions() {
        if (wardNames.length > 0) {
            populateWardSelects();
            return;
        }

        const uniqueWards = new Set();
        try {
            const res = await fetch("./all_wards_merged.geojson?v=1");
            if (res.ok) {
                const data = await res.json();
                (data.features || []).forEach((feature) => {
                    const name = normalizeWardName(feature?.properties?.name);
                    if (name) uniqueWards.add(name);
                });
            }
        } catch (err) {
            console.error("Không tải được danh sách xã/phường:", err);
        }

        wardNames = Array.from(uniqueWards).sort((a, b) => a.localeCompare(b, "vi"));
        populateWardSelects();
    }

    function mergeExtraWards(records) {
        let changed = false;
        const existing = new Set(wardNames);
        (records || []).forEach((item) => {
            const w = normalizeWardName(item?.ward_name);
            if (w && !existing.has(w)) {
                existing.add(w);
                changed = true;
            }
        });
        if (changed) {
            wardNames = Array.from(existing).sort((a, b) => a.localeCompare(b, "vi"));
            populateWardSelects();
        }
    }

    // =========================================================
    // LAYOUT SWITCHER & VIDEO WALL FULLSCREEN MODE (NO RELOAD)
    // =========================================================
    function updateLayoutButtons() {
        document.querySelectorAll(".cam-col-btn").forEach((btn) => {
            const cols = Number(btn.dataset.camCols);
            const active = cols === currentCols;
            btn.className = active
                ? "cam-col-btn px-2.5 py-1 bg-[#1565c0] text-white transition border-r border-gray-300 last:border-r-0"
                : isWallMode
                    ? "cam-col-btn px-2.5 py-1 bg-slate-800 text-slate-200 hover:bg-slate-700 transition border-r border-slate-700 last:border-r-0"
                    : "cam-col-btn px-2.5 py-1 bg-white text-gray-700 hover:bg-blue-50 transition border-r border-gray-300 last:border-r-0";
        });
    }

    function updateCardDensity(entry, isCompact) {
        entry.header.className = isCompact
            ? "bg-gray-900 text-white px-2.5 py-1.5 flex items-center justify-between gap-1.5"
            : "bg-gray-900 text-white px-3 py-2 flex items-center justify-between gap-2";
        entry.titleEl.className = isCompact
            ? "text-xs font-semibold truncate"
            : "text-sm font-semibold truncate";
        entry.footer.className = isCompact
            ? "bg-gray-900/95 text-gray-300 px-2.5 py-1.5 text-[11px] flex justify-between items-center gap-2 border-t border-gray-800"
            : "bg-white px-3 py-2 text-xs text-gray-600 flex justify-between items-center gap-2";
    }

    function setWallMode(enabled) {
        const container = $("camera-wall-container");
        const header = $("camera-wall-header");
        const title = $("camera-wall-title");
        const counter = $("camera-feeds-count");
        const toggleBtn = $("btn-toggle-cam-wall");
        const pagination = $("camera-feeds-pagination");
        const pageInfo = $("cam-page-info");
        if (!container) return;

        isWallMode = enabled;

        if (isWallMode) {
            container.className = "fixed inset-0 z-[9990] bg-slate-950 p-4 overflow-y-auto flex flex-col";
            header?.classList.remove("border-gray-200");
            header?.classList.add("border-slate-800");
            title?.classList.remove("text-gray-800");
            title?.classList.add("text-white");
            counter?.classList.remove("text-gray-500");
            counter?.classList.add("text-slate-300");
            pagination?.classList.remove("border-gray-200");
            pagination?.classList.add("border-slate-800");
            pageInfo?.classList.remove("text-gray-600");
            pageInfo?.classList.add("text-slate-300");
            if (toggleBtn) {
                toggleBtn.textContent = "Thu gọn (ESC)";
                toggleBtn.className = "px-3 py-1 text-xs font-semibold border border-slate-600 bg-slate-800 text-white rounded hover:bg-slate-700 transition";
            }
            document.body.classList.add("overflow-hidden");
        } else {
            container.className = "bg-white border border-gray-200 rounded p-4 transition-colors";
            header?.classList.remove("border-slate-800");
            header?.classList.add("border-gray-200");
            title?.classList.remove("text-white");
            title?.classList.add("text-gray-800");
            counter?.classList.remove("text-slate-300");
            counter?.classList.add("text-gray-500");
            pagination?.classList.remove("border-slate-800");
            pagination?.classList.add("border-gray-200");
            pageInfo?.classList.remove("text-slate-300");
            pageInfo?.classList.add("text-gray-600");
            if (toggleBtn) {
                toggleBtn.textContent = "Toàn màn hình";
                toggleBtn.className = "px-3 py-1 text-xs font-semibold border border-gray-300 bg-white text-gray-700 rounded hover:bg-gray-100 transition";
            }
            document.body.classList.remove("overflow-hidden");
        }

        updateLayoutButtons();
    }

    function syncLiveCameraVisibility() {
        const mediaType = $("media-type-filter")?.value || "";
        const wallContainer = $("camera-wall-container");
        if (!wallContainer) return;

        // Chỉ ẩn bằng CSS, KHÔNG hủy iframe/stream để bật lại tức thì
        if (mediaType === "image") {
            if (isWallMode) setWallMode(false);
            wallContainer.classList.add("hidden");
        } else {
            wallContainer.classList.remove("hidden");
        }
    }

    // =========================================================
    // FETCH & RECONCILE LIVE CAMERA FEEDS (KHÔNG XÓA NODE ĐANG CHẠY)
    // =========================================================
    async function fetchAllCameraFeeds() {
        if (!getToken()) return;
        try {
            const res = await apiFetch("/cameras/feeds", {}, { getToken, onUnauthorized });
            if (!res.ok) throw new Error("Không tải được danh sách camera");
            const data = await res.json();
            const fetchedFeeds = Array.isArray(data.feeds) ? data.feeds : [];

            const nextIds = new Set(fetchedFeeds.map((f) => f.id));
            const nextById = new Map(fetchedFeeds.map((f) => [f.id, f]));

            // Chỉ gỡ bỏ camera thực sự đã bị xóa hoặc đổi URL luồng
            for (const [id, entry] of mountedFeeds.entries()) {
                const updated = nextById.get(id);
                if (
                    !nextIds.has(id) ||
                    updated.stream_url !== entry.feed.stream_url ||
                    updated.stream_type !== entry.feed.stream_type
                ) {
                    if (entry.hls) {
                        try {
                            entry.hls.destroy();
                        } catch (_) {}
                    }
                    entry.card.remove();
                    mountedFeeds.delete(id);
                } else {
                    entry.feed = updated;
                }
            }

            allFeeds = fetchedFeeds;
            mergeExtraWards(allFeeds);
            renderCameraFeedsGrid();
        } catch (err) {
            showToast(err.message, true);
        }
    }

    function getFilteredFeeds() {
        const ward = normExact($("camera-ward-filter")?.value || "");
        const q = normSearch($("camera-search-input")?.value || "");

        return allFeeds.filter((feed) => {
            if (ward && normExact(feed.ward_name) !== ward) return false;
            if (q) {
                const haystack = normSearch(
                    `${feed.name || ""} ${feed.location_detail || ""} ${feed.ward_name || ""}`
                );
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    }

    function ensureFeedEmptyElement(grid) {
        if (!feedEmptyEl) {
            feedEmptyEl = document.createElement("div");
            feedEmptyEl.className = "hidden col-span-full text-center py-8 text-sm text-gray-400 border border-dashed border-gray-300 rounded";
            feedEmptyEl.style.order = "99999";
            grid.appendChild(feedEmptyEl);
        }
        return feedEmptyEl;
    }

    function renderCameraFeedsGrid() {
        const grid = $("camera-feeds-grid");
        const counter = $("camera-feeds-count");
        const pagination = $("camera-feeds-pagination");
        const pageInfo = $("cam-page-info");
        const prevBtn = $("cam-prev-page");
        const nextBtn = $("cam-next-page");
        if (!grid) return;

        syncLiveCameraVisibility();

        const config = GRID_CONFIG[currentCols] || GRID_CONFIG[3];
        const isCompact = currentCols >= 3;
        grid.className = config.classes;

        const filteredFeeds = getFilteredFeeds();
        const emptyEl = ensureFeedEmptyElement(grid);

        if (counter) {
            counter.textContent = filteredFeeds.length === allFeeds.length
                ? `${allFeeds.length} luồng`
                : `${filteredFeeds.length} / ${allFeeds.length} luồng`;
        }

        const totalPages = Math.max(1, Math.ceil(filteredFeeds.length / config.perPage));
        currentCamPage = Math.max(1, Math.min(currentCamPage, totalPages));
        const start = (currentCamPage - 1) * config.perPage;
        const pageFeeds = filteredFeeds.slice(start, start + config.perPage);
        const visibleIds = new Set(pageFeeds.map((f) => f.id));

        // Chỉ khởi tạo thẻ cho camera lần đầu xuất hiện; thẻ cũ chỉ đổi CSS order + bỏ hidden
        pageFeeds.forEach((feed, idx) => {
            let entry = mountedFeeds.get(feed.id);
            if (!entry) {
                entry = createCameraCardEntry(feed, isCompact);
                mountedFeeds.set(feed.id, entry);
                grid.appendChild(entry.card);
            } else {
                updateCardDensity(entry, isCompact);
            }
            entry.card.style.order = String(idx);
            entry.card.classList.remove("hidden");
        });

        // Ẩn các camera không thuộc bộ lọc / trang hiện tại mà không gỡ khỏi DOM
        mountedFeeds.forEach((entry, id) => {
            if (!visibleIds.has(id)) {
                entry.card.classList.add("hidden");
            }
        });

        if (filteredFeeds.length === 0) {
            const wardText = $("camera-ward-filter")?.value || "";
            emptyEl.textContent = wardText
                ? `Chưa có camera thời gian thực nào tại ${wardText}.`
                : "Chưa có camera thời gian thực nào khớp bộ lọc hiện tại.";
            emptyEl.classList.remove("hidden");
        } else {
            emptyEl.classList.add("hidden");
        }

        if (pagination) {
            if (filteredFeeds.length > config.perPage) {
                pagination.classList.remove("hidden");
                if (pageInfo) {
                    pageInfo.textContent = `Trang ${currentCamPage} / ${totalPages} (hiển thị ${pageFeeds.length}/${filteredFeeds.length} luồng)`;
                }
                if (prevBtn) prevBtn.disabled = currentCamPage <= 1;
                if (nextBtn) nextBtn.disabled = currentCamPage >= totalPages;
            } else {
                pagination.classList.add("hidden");
            }
        }
    }

    function createCameraCardEntry(feed, isCompact) {
        const card = document.createElement("div");
        card.className = "border border-gray-700/40 rounded overflow-hidden bg-gray-950 flex flex-col";

        const header = document.createElement("div");

        const titleWrap = document.createElement("div");
        titleWrap.className = "min-w-0 flex items-center gap-1.5";

        const dot = document.createElement("span");
        dot.className = "w-2 h-2 rounded-full bg-emerald-400 shrink-0";

        const titleEl = document.createElement("span");
        titleEl.textContent = feed.name;
        titleEl.title = feed.name;

        titleWrap.append(dot, titleEl);

        const right = document.createElement("div");
        right.className = "flex items-center gap-1 shrink-0";

        const zoomBtn = document.createElement("button");
        zoomBtn.type = "button";
        zoomBtn.className = "text-[11px] text-blue-300 hover:text-white px-1.5 py-0.5 rounded border border-blue-400/40";
        zoomBtn.textContent = "Phóng to";
        zoomBtn.addEventListener("click", () => openCameraFocus(feed));
        right.appendChild(zoomBtn);

        if (feed.can_delete) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "text-[11px] text-red-300 hover:text-red-100 px-1.5 py-0.5 rounded border border-red-400/40";
            delBtn.textContent = "Xóa";
            delBtn.addEventListener("click", () => deleteCameraFeed(feed.id, feed.name));
            right.appendChild(delBtn);
        }

        header.append(titleWrap, right);

        const stage = document.createElement("div");
        stage.className = "relative w-full aspect-video bg-black flex items-center justify-center";

        let hlsRef = null;
        renderStreamIntoStage(feed, stage, (hls) => {
            hlsRef = hls;
        });

        const footer = document.createElement("div");

        const leftMeta = document.createElement("div");
        leftMeta.className = "min-w-0 flex items-center gap-1.5";

        const wardBadge = document.createElement("span");
        wardBadge.className = "text-[10px] bg-blue-600 text-white px-1.5 py-0.5 rounded shrink-0";
        wardBadge.textContent = feed.ward_name;

        const loc = document.createElement("span");
        loc.className = "truncate";
        loc.textContent = feed.location_detail || "";
        loc.title = feed.location_detail || "";

        leftMeta.append(wardBadge, loc);

        const meta = document.createElement("span");
        meta.className = "text-gray-400 shrink-0 uppercase text-[10px]";
        meta.textContent = feed.stream_type;

        footer.append(leftMeta, meta);
        card.append(header, stage, footer);

        const entry = { card, header, titleEl, footer, feed, hls: hlsRef };
        updateCardDensity(entry, isCompact);
        return entry;
    }

    function openCameraFocus(feed) {
        const modal = $("camera-focus-modal");
        const stage = $("focus-cam-stage");
        if (!modal || !stage) return;

        destroyFocusStream();
        stage.replaceChildren();

        $("focus-cam-title").textContent = feed.name;
        $("focus-cam-meta").textContent = [
            feed.ward_name,
            feed.location_detail,
            String(feed.stream_type || "").toUpperCase()
        ].filter(Boolean).join(" · ");

        renderStreamIntoStage(feed, stage, (hls) => {
            focusHlsInstance = hls;
        });

        modal.classList.remove("hidden");
    }

    function closeCameraFocus() {
        const modal = $("camera-focus-modal");
        const stage = $("focus-cam-stage");
        destroyFocusStream();
        stage?.replaceChildren();
        modal?.classList.add("hidden");
    }

    async function deleteCameraFeed(feedId, feedName) {
        if (!confirm(`Xóa camera "${feedName}" khỏi danh sách theo dõi?`)) return;
        try {
            const res = await apiFetch(
                `/cameras/feeds/${encodeURIComponent(feedId)}`,
                { method: "DELETE" },
                { getToken, onUnauthorized }
            );
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.detail || "Không thể xóa camera");
            }
            showToast(`Đã xóa camera: ${feedName}`);
            await fetchAllCameraFeeds();
        } catch (err) {
            showToast(err.message, true);
        }
    }

    // =========================================================
    // FETCH & CLIENT-SIDE FILTER FOR VIOLATION MEDIA (NO FLICKER)
    // =========================================================
    async function fetchAllMediaEvidence() {
        if (!getToken()) return;
        try {
            const res = await apiFetch("/cameras/media", {}, { getToken, onUnauthorized });
            if (!res.ok) throw new Error("Không tải được kho ảnh/video");
            const data = await res.json();
            const fetchedItems = Array.isArray(data.items) ? data.items : [];
            const nextIds = new Set(fetchedItems.map((item) => item.id));

            for (const [id, entry] of mountedMedia.entries()) {
                if (!nextIds.has(id)) {
                    entry.card.remove();
                    mountedMedia.delete(id);
                }
            }

            allMedia = fetchedItems;
            mergeExtraWards(allMedia);
            renderMediaEvidenceGrid();
        } catch (err) {
            showToast(err.message, true);
        }
    }

    function getFilteredMedia() {
        const ward = normExact($("camera-ward-filter")?.value || "");
        const category = ($("media-category-filter")?.value || "").trim().toLowerCase();
        const mediaType = ($("media-type-filter")?.value || "").trim().toLowerCase();
        const q = normSearch($("camera-search-input")?.value || "");

        return allMedia.filter((item) => {
            if (ward && normExact(item.ward_name) !== ward) return false;
            if (category && String(item.category || "").toLowerCase() !== category) return false;
            if (mediaType && String(item.media_type || "").toLowerCase() !== mediaType) return false;
            if (q) {
                const haystack = normSearch(
                    `${item.title || ""} ${item.plate_number || ""} ${item.description || ""} ${item.ward_name || ""}`
                );
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    }

    function ensureMediaEmptyElement(grid) {
        if (!mediaEmptyEl) {
            mediaEmptyEl = document.createElement("div");
            mediaEmptyEl.className = "hidden col-span-full text-center py-8 text-sm text-gray-400 border border-dashed border-gray-300 rounded";
            mediaEmptyEl.textContent = "Chưa có ảnh hoặc video nào khớp bộ lọc hiện tại.";
            mediaEmptyEl.style.order = "99999";
            grid.appendChild(mediaEmptyEl);
        }
        return mediaEmptyEl;
    }

    function renderMediaEvidenceGrid() {
        const grid = $("media-evidence-grid");
        const counter = $("media-evidence-count");
        if (!grid) return;

        const filteredItems = getFilteredMedia();
        const visibleIds = new Set(filteredItems.map((item) => item.id));
        const emptyEl = ensureMediaEmptyElement(grid);

        if (counter) {
            counter.textContent = filteredItems.length === allMedia.length
                ? `${allMedia.length} tư liệu`
                : `${filteredItems.length} / ${allMedia.length} tư liệu`;
        }

        filteredItems.forEach((item, idx) => {
            let entry = mountedMedia.get(item.id);
            if (!entry) {
                const card = createMediaCard(item);
                entry = { card, item };
                mountedMedia.set(item.id, entry);
                grid.appendChild(card);
            }
            entry.card.style.order = String(idx);
            entry.card.classList.remove("hidden");
        });

        mountedMedia.forEach((entry, id) => {
            if (!visibleIds.has(id)) {
                entry.card.classList.add("hidden");
            }
        });

        emptyEl.classList.toggle("hidden", filteredItems.length > 0);
    }

    function createMediaCard(item) {
        const mediaUrl = `${API_ORIGIN}${item.file_url}`;
        const card = document.createElement("div");
        card.className = "border border-gray-200 rounded overflow-hidden bg-white flex flex-col hover:shadow-md transition";

        const preview = document.createElement("div");
        preview.className = "relative w-full aspect-video bg-gray-900 cursor-pointer overflow-hidden flex items-center justify-center";
        preview.addEventListener("click", () => openMediaViewer(item, mediaUrl));

        if (item.media_type === "video") {
            const video = document.createElement("video");
            video.src = mediaUrl;
            video.preload = "metadata";
            video.muted = true;
            video.className = "w-full h-full object-cover";
            preview.appendChild(video);

            const badge = document.createElement("span");
            badge.className = "absolute top-2 left-2 bg-black/75 text-white text-[11px] font-bold px-2 py-0.5 rounded";
            badge.textContent = "VIDEO";
            preview.appendChild(badge);
        } else {
            const img = document.createElement("img");
            img.src = mediaUrl;
            img.alt = item.title;
            img.loading = "lazy";
            img.className = "w-full h-full object-cover";
            preview.appendChild(img);

            const badge = document.createElement("span");
            badge.className = "absolute top-2 left-2 bg-black/75 text-white text-[11px] font-bold px-2 py-0.5 rounded";
            badge.textContent = "ẢNH";
            preview.appendChild(badge);
        }

        const catBadge = document.createElement("span");
        catBadge.className = "absolute top-2 right-2 bg-red-600 text-white text-[11px] font-semibold px-2 py-0.5 rounded";
        catBadge.textContent = CATEGORY_LABELS[item.category] || item.category;
        preview.appendChild(catBadge);

        const body = document.createElement("div");
        body.className = "p-3 flex-1 flex flex-col justify-between gap-2";

        const top = document.createElement("div");

        const title = document.createElement("h4");
        title.className = "font-bold text-sm text-gray-900 line-clamp-2 cursor-pointer hover:text-[#1565c0]";
        title.textContent = item.title;
        title.addEventListener("click", () => openMediaViewer(item, mediaUrl));
        top.appendChild(title);

        const metaRow = document.createElement("div");
        metaRow.className = "flex flex-wrap gap-1.5 mt-1.5 text-[11px]";

        const wardSpan = document.createElement("span");
        wardSpan.className = "bg-blue-50 text-[#1565c0] font-semibold px-2 py-0.5 rounded border border-blue-100";
        wardSpan.textContent = item.ward_name;
        metaRow.appendChild(wardSpan);

        if (item.plate_number) {
            const plateSpan = document.createElement("span");
            plateSpan.className = "bg-amber-50 text-amber-800 font-mono font-bold px-2 py-0.5 rounded border border-amber-200";
            plateSpan.textContent = item.plate_number;
            metaRow.appendChild(plateSpan);
        }

        top.appendChild(metaRow);

        if (item.description) {
            const desc = document.createElement("p");
            desc.className = "text-xs text-gray-600 mt-1.5 line-clamp-2";
            desc.textContent = item.description;
            top.appendChild(desc);
        }

        const footer = document.createElement("div");
        footer.className = "flex items-center justify-between pt-2 border-t border-gray-100 text-[11px] text-gray-400";

        const timeSpan = document.createElement("span");
        timeSpan.textContent = `${item.owner_username} · ${item.created_at}`;
        footer.appendChild(timeSpan);

        const actions = document.createElement("div");
        actions.className = "flex items-center gap-2";

        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "text-[#1565c0] font-semibold hover:underline";
        viewBtn.textContent = "Xem";
        viewBtn.addEventListener("click", () => openMediaViewer(item, mediaUrl));
        actions.appendChild(viewBtn);

        if (item.can_delete) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "text-red-600 font-semibold hover:underline";
            delBtn.textContent = "Xóa";
            delBtn.addEventListener("click", () => deleteMediaItem(item.id, item.title));
            actions.appendChild(delBtn);
        }

        footer.appendChild(actions);
        body.append(top, footer);
        card.append(preview, body);
        return card;
    }

    function openMediaViewer(item, mediaUrl) {
        const modal = $("media-viewer-modal");
        const stage = $("viewer-stage");
        if (!modal || !stage) return;

        $("viewer-title").textContent = item.title;
        $("viewer-meta").textContent = [
            item.ward_name,
            CATEGORY_LABELS[item.category] || item.category,
            item.plate_number ? `Biển số: ${item.plate_number}` : "",
            item.created_at
        ].filter(Boolean).join(" · ");
        $("viewer-description").textContent = item.description || "Không có ghi chú thêm.";

        stage.replaceChildren();
        if (item.media_type === "video") {
            const video = document.createElement("video");
            video.src = mediaUrl;
            video.controls = true;
            video.autoplay = true;
            video.className = "max-h-[70vh] w-full";
            stage.appendChild(video);
        } else {
            const img = document.createElement("img");
            img.src = mediaUrl;
            img.alt = item.title;
            img.className = "max-h-[70vh] object-contain";
            stage.appendChild(img);
        }

        modal.classList.remove("hidden");
    }

    function closeMediaViewer() {
        const modal = $("media-viewer-modal");
        const stage = $("viewer-stage");
        if (stage) stage.replaceChildren();
        modal?.classList.add("hidden");
    }

    async function deleteMediaItem(mediaId, title) {
        if (!confirm(`Xóa vĩnh viễn tư liệu "${title}"?`)) return;
        try {
            const res = await apiFetch(
                `/cameras/media/${encodeURIComponent(mediaId)}`,
                { method: "DELETE" },
                { getToken, onUnauthorized }
            );
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.detail || "Không thể xóa tư liệu");
            }
            showToast("Đã xóa tư liệu thành công.");
            await fetchAllMediaEvidence();
        } catch (err) {
            showToast(err.message, true);
        }
    }

    // =========================================================
    // EVENTS (LỌC INSTANT TRÊN CLIENT, KHÔNG RELOAD VIDEO)
    // =========================================================
    function applyInstantFilters() {
        currentCamPage = 1;
        renderCameraFeedsGrid();
        renderMediaEvidenceGrid();
    }

    document.querySelectorAll(".cam-col-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const cols = Number(btn.dataset.camCols);
            if (!GRID_CONFIG[cols] || cols === currentCols) return;
            currentCols = cols;
            currentCamPage = 1;
            updateLayoutButtons();
            renderCameraFeedsGrid();
        });
    });

    $("btn-toggle-cam-wall")?.addEventListener("click", () => {
        setWallMode(!isWallMode);
    });

    $("cam-prev-page")?.addEventListener("click", () => {
        if (currentCamPage > 1) {
            currentCamPage--;
            renderCameraFeedsGrid();
        }
    });

    $("cam-next-page")?.addEventListener("click", () => {
        const perPage = (GRID_CONFIG[currentCols] || GRID_CONFIG[3]).perPage;
        const totalPages = Math.ceil(getFilteredFeeds().length / perPage);
        if (currentCamPage < totalPages) {
            currentCamPage++;
            renderCameraFeedsGrid();
        }
    });

    $("close-camera-focus")?.addEventListener("click", closeCameraFocus);
    $("camera-focus-modal")?.addEventListener("click", (e) => {
        if (e.target === $("camera-focus-modal")) closeCameraFocus();
    });

    document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        if (!$("camera-focus-modal")?.classList.contains("hidden")) {
            closeCameraFocus();
            return;
        }
        if (!$("media-viewer-modal")?.classList.contains("hidden")) {
            closeMediaViewer();
            return;
        }
        if (isWallMode) {
            setWallMode(false);
        }
    });

    $("btn-open-add-camera")?.addEventListener("click", async () => {
        await loadWardOptions();
        $("add-camera-modal")?.classList.remove("hidden");
    });
    $("close-add-camera-modal")?.addEventListener("click", () => {
        $("add-camera-modal")?.classList.add("hidden");
    });
    $("cancel-add-camera")?.addEventListener("click", () => {
        $("add-camera-modal")?.classList.add("hidden");
    });

    $("btn-open-upload-media")?.addEventListener("click", async () => {
        await loadWardOptions();
        $("upload-media-modal")?.classList.remove("hidden");
    });
    $("close-upload-media-modal")?.addEventListener("click", () => {
        $("upload-media-modal")?.classList.add("hidden");
    });
    $("cancel-upload-media")?.addEventListener("click", () => {
        $("upload-media-modal")?.classList.add("hidden");
    });

    $("close-media-viewer")?.addEventListener("click", closeMediaViewer);
    $("media-viewer-modal")?.addEventListener("click", (e) => {
        if (e.target === $("media-viewer-modal")) closeMediaViewer();
    });

    $("add-camera-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = {
            name: $("cam-name")?.value.trim() || "",
            ward_name: $("cam-ward")?.value || "",
            location_detail: $("cam-location")?.value.trim() || "",
            stream_type: $("cam-stream-type")?.value || "hls",
            stream_url: $("cam-stream-url")?.value.trim() || ""
        };

        try {
            const res = await apiFetch(
                "/cameras/feeds",
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                },
                { getToken, onUnauthorized }
            );
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || "Không thể thêm camera");

            $("add-camera-form")?.reset();
            $("add-camera-modal")?.classList.add("hidden");
            showToast("Đã thêm luồng camera mới.");
            await fetchAllCameraFeeds();
        } catch (err) {
            showToast(err.message, true);
        }
    });

    $("upload-media-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fileInput = $("media-file");
        const submitBtn = $("submit-upload-media");
        const file = fileInput?.files?.[0];
        if (!file) {
            showToast("Vui lòng chọn file ảnh hoặc video.", true);
            return;
        }

        const formData = new FormData();
        formData.append("file", file);
        formData.append("title", $("media-title")?.value.trim() || "");
        formData.append("ward_name", $("media-ward")?.value || "");
        formData.append("category", $("media-category")?.value || "vi_pham_giao_thong");
        formData.append("plate_number", $("media-plate")?.value.trim() || "");
        formData.append("description", $("media-desc")?.value.trim() || "");

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = "Đang tải lên...";
        }

        try {
            const res = await apiFetch(
                "/cameras/media",
                { method: "POST", body: formData },
                { getToken, onUnauthorized }
            );
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || "Tải lên thất bại");

            $("upload-media-form")?.reset();
            $("upload-media-modal")?.classList.add("hidden");
            showToast("Đã tải ảnh/video lên hệ thống.");
            await fetchAllMediaEvidence();
        } catch (err) {
            showToast(err.message, true);
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = "Tải lên";
            }
        }
    });

    $("camera-ward-filter")?.addEventListener("change", applyInstantFilters);
    $("media-category-filter")?.addEventListener("change", renderMediaEvidenceGrid);
    $("media-type-filter")?.addEventListener("change", () => {
        syncLiveCameraVisibility();
        renderMediaEvidenceGrid();
    });
    $("camera-search-input")?.addEventListener("input", () => {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(applyInstantFilters, 120);
    });
    $("btn-refresh-camera")?.addEventListener("click", async () => {
        await Promise.all([fetchAllCameraFeeds(), fetchAllMediaEvidence()]);
    });

    async function initializeCameras() {
        updateLayoutButtons();
        if (initialized) {
            syncLiveCameraVisibility();
            return;
        }
        await loadWardOptions();
        await Promise.all([fetchAllCameraFeeds(), fetchAllMediaEvidence()]);
        initialized = true;
    }

    window.initializeCameras = initializeCameras;

    return Object.freeze({
        initializeCameras,
        destroyActiveStreams,
        isInitialized: () => initialized
    });
}