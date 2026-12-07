import { $ } from "../core/config.js";


export function downloadAnalyticsChart({ analytics, showAnalyticsMessage }) {
    if (!analytics.chart) {
        showAnalyticsMessage(
            "Vui lòng tạo biểu đồ trước khi tải xuống.",
            true
        );
        return;
    }

    const format = $("chart-download-format")?.value;
    if (!format) return;

    const canvas = $("analytics-chart");

    if (!canvas) {
        showAnalyticsMessage(
            "Không tìm thấy biểu đồ.",
            true
        );
        return;
    }

    const fileName = `analytics_chart_${Date.now()}`;

    function createExportCanvas() {
        const exportCanvas = document.createElement("canvas");
        exportCanvas.width = canvas.width;
        exportCanvas.height = canvas.height;
        const context = exportCanvas.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(
            0,
            0,
            exportCanvas.width,
            exportCanvas.height
        );
        context.drawImage(canvas, 0, 0);
        return exportCanvas;
    }

    if (format === "png") {
        const image = createExportCanvas().toDataURL("image/png");
        const link = document.createElement("a");
        link.href = image;
        link.download = `${fileName}.png`;
        link.click();
        showAnalyticsMessage("Đã xuất biểu đồ thành công dưới định dạng PNG.");
        return;
    }

    if (format === "jpeg") {
        const image = createExportCanvas().toDataURL("image/jpeg", 0.95);
        const link = document.createElement("a");
        link.href = image;
        link.download = `${fileName}.jpg`;
        link.click();
        showAnalyticsMessage("Đã xuất biểu đồ thành công dưới định dạng JPEG.");
        return;
    }

    if (format === "pdf") {
        const exportToPDF = () => {
            try {
                const jsPDF = window.jspdf ? window.jspdf.jsPDF : window.jsPDF;
                if (!jsPDF) throw new Error("Vẫn không thể tải thư viện jsPDF.");

                const pdf = new jsPDF({
                    orientation: "landscape",
                    unit: "mm",
                    format: "a4"
                });

                const image = createExportCanvas().toDataURL("image/jpeg", 1.0);
                const pdfWidth = pdf.internal.pageSize.getWidth ? pdf.internal.pageSize.getWidth() : pdf.internal.pageSize.width;
                const pdfHeight = pdf.internal.pageSize.getHeight ? pdf.internal.pageSize.getHeight() : pdf.internal.pageSize.height;

                const cWidth = canvas.width || canvas.clientWidth || 800;
                const cHeight = canvas.height || canvas.clientHeight || 400;
                const canvasRatio = cWidth / cHeight;

                let imgWidth = pdfWidth - 20;
                let imgHeight = imgWidth / canvasRatio;

                if (imgHeight > pdfHeight - 20) {
                    imgHeight = pdfHeight - 20;
                    imgWidth = imgHeight * canvasRatio;
                }

                const x = (pdfWidth - imgWidth) / 2;
                const y = (pdfHeight - imgHeight) / 2;

                pdf.addImage(image, 'JPEG', x, y, imgWidth, imgHeight);
                pdf.save(`${fileName}.pdf`);

                showAnalyticsMessage("Đã xuất biểu đồ thành công dưới định dạng PDF.");
            } catch (error) {
                console.error("Lỗi xuất PDF:", error);
                showAnalyticsMessage("Lỗi tạo PDF: " + error.message, true);
            }
        };

        if (typeof window.jspdf === 'undefined' && typeof window.jsPDF === 'undefined') {
            showAnalyticsMessage("Đang tải tệp hỗ trợ PDF (chỉ mất vài giây)...");
            const script = document.createElement("script");
            script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
            script.onload = () => exportToPDF();
            script.onerror = () => showAnalyticsMessage("Lỗi mạng: Không thể tải thư viện PDF.", true);
            document.head.appendChild(script);
        } else {
            exportToPDF();
        }
        return;
    }

    showAnalyticsMessage(
        "Định dạng không hợp lệ. Vui lòng chọn png, jpeg hoặc pdf.",
        true
    );
}