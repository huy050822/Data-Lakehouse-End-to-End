const VALID_SECTION_PATTERN = /^[a-z0-9-]+-section$/;

function isValidSectionId(sectionId) {
    return typeof sectionId === "string" && VALID_SECTION_PATTERN.test(sectionId);
}

export function initNavigation() {
    const originalShowSection = window.showSection;
    window.showSection = function(sectionId, clickedButton) {
        if (!isValidSectionId(sectionId)) return;
        if (originalShowSection) originalShowSection(sectionId, clickedButton);
        sessionStorage.setItem("active_section", sectionId);

        document.getElementById("manage-dots-modal")?.classList.add("hidden");
        document.getElementById("add-dot-modal")?.classList.add("hidden");
    };

    const currentDate = document.getElementById("current-date");
    if (currentDate) {
        currentDate.textContent = new Date().toLocaleDateString("vi-VN");
    }
}

export function restoreLastSection() {
    const lastSection = sessionStorage.getItem("active_section");
    if (!isValidSectionId(lastSection)) {
        sessionStorage.removeItem("active_section");
        return;
    }

    const btnId = lastSection.replace(/-section$/, "");
    const btn = document.getElementById(`menu-${btnId}`);
    if (window.showSection && btn) {
        window.showSection(lastSection, btn);
    }
}