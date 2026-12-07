import { apiFetch, showToast } from "../core/config.js";

const ALLOWED_VISIBILITIES = new Set(["public", "private"]);

export function initUpload({ getToken, onUnauthorized, loadSyncLogs }) {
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
            handleFiles(e.dataTransfer.files);
        });
        fileInput.addEventListener("change", (e) => {
            handleFiles(e.target.files);
            fileInput.value = "";
        });
    }

    function handleFiles(files) {
        if (!files || files.length === 0) return;
        if (fileList) {
            fileList.textContent = "Đang xử lý tải lên...";
            fileList.className = "mt-3 text-sm text-gray-600 font-bold";
        }
        Array.from(files).forEach(uploadToBackend);
    }

    async function uploadToBackend(file) {
        if (!getToken()) {
            showToast("Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.", true);
            return;
        }

        const formData = new FormData();
        formData.append("file", file);

        const rawVisibility = document.getElementById("upload-visibility")?.value || "public";
        const visibility = ALLOWED_VISIBILITIES.has(rawVisibility) ? rawVisibility : "public";
        formData.append("visibility", visibility);

        try {
            const response = await apiFetch(
                "/ingest/upload",
                {
                    method: "POST",
                    body: formData
                },
                { getToken, onUnauthorized }
            );

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.detail || "Upload thất bại");
            }

            if (fileList) {
                fileList.textContent = `Đã tải lên, đang xử lý đồng bộ: ${file.name}`;
                fileList.className = "mt-3 text-sm text-blue-600 font-bold";
            }
            loadSyncLogs();
        } catch (error) {
            console.error("Upload error:", error);
            if (fileList) {
                fileList.textContent = `Upload thất bại: ${file.name} - ${error.message}`;
                fileList.className = "mt-3 text-sm text-red-600 font-bold";
            }
        }
    }
}