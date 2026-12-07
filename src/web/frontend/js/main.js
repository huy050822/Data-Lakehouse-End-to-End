import { API_BASE_URL } from "./core/config.js";
import { initNavigation, restoreLastSection } from "./core/navigation.js";
import { initSyncLogs } from "./core/sync-logs.js";
import { initAuth } from "./core/auth.js";
import { initUpload } from "./ingestion/upload.js";
import { initAnalytics } from "./analytics/analytics.js";
import { initCameraModule } from "./cameras/camera.js";
import { initUrbanMapModule } from "./map/urban-map.js";

document.addEventListener("dragover", (e) => e.preventDefault(), true);
document.addEventListener("drop", (e) => e.preventDefault(), true);

document.addEventListener("DOMContentLoaded", () => {
    initNavigation();

    let loadSyncLogsFn = () => {};
    let stopPollingFn = () => {};

    const auth = initAuth({
        API_BASE_URL,
        restoreLastSection,
        loadSyncLogs: () => loadSyncLogsFn()
    });

    const handleUnauthorized = (message) => {
        stopPollingFn();
        auth.forceLogout(message);
    };

    const syncLogs = initSyncLogs({
        getToken: auth.getToken,
        onUnauthorized: handleUnauthorized
    });
    loadSyncLogsFn = syncLogs.loadSyncLogs;
    stopPollingFn = syncLogs.stopPolling;

    initUpload({
        getToken: auth.getToken,
        onUnauthorized: handleUnauthorized,
        loadSyncLogs: syncLogs.loadSyncLogs
    });

    initAnalytics({
        getToken: auth.getToken,
        getUsername: auth.getUsername,
        isAdmin: auth.isAdmin,
        onUnauthorized: handleUnauthorized
    });

    initCameraModule({
        getToken: auth.getToken,
        onUnauthorized: handleUnauthorized
    });

    initUrbanMapModule({
        getToken: auth.getToken,
        isAdmin: auth.isAdmin,
        onUnauthorized: handleUnauthorized
    });

    auth.checkAuth();
});