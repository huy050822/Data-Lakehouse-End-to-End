
import os
import sys
import traceback


# =========================================================
# 1. CẤU HÌNH MÔI TRƯỜNG JAVA, PYTHON VÀ HADOOP
# =========================================================

os.environ["JAVA_HOME"] = (r"C:\Users\DELL\AppData\Local\Programs\Microsoft\jdk-17.0.20.101-hotspot"
)

os.environ["PYSPARK_PYTHON"] = sys.executable
os.environ["PYSPARK_DRIVER_PYTHON"] = sys.executable

os.environ["HADOOP_HOME"] = r"E:\project_demo\hadoop"


# =========================================================
# 2. IMPORT CÁC MODULE CỦA PROJECT
# =========================================================

from src.spark.session import get_spark_session
from src.etl.transformer import extract_and_enrich_orders
from src.iceberg.writer import write_df_to_iceberg


# =========================================================
# 3. KIỂM TRA CÁC JAVA CLASS CẦN THIẾT
# =========================================================

def check_iceberg_classes(spark):
    print("\n=== KIỂM TRA ICEBERG / AWS SDK ===")

    jvm = spark.sparkContext._jvm
    loader = (
        jvm.java.lang.Thread
        .currentThread()
        .getContextClassLoader()
    )

    classes = [
        "org.apache.iceberg.aws.s3.S3FileIO",
        "software.amazon.awssdk.services.s3.model.S3Exception",
        "org.postgresql.Driver",
    ]

    all_ok = True

    for class_name in classes:
        try:
            loader.loadClass(class_name)
            print(f"[OK] {class_name}")
        except Exception as e:
            all_ok = False
            print(f"[ERROR] {class_name}")
            print(f"        Chi tiết: {e}")

    if all_ok:
        print("Các Java class cần kiểm tra đều đã được nạp.")
    else:
        print(
            "Có class chưa nạp được. "
            "Hãy xem lỗi phía trên để kiểm tra dependency."
        )

    print("=== KẾT THÚC KIỂM TRA CLASS ===\n")

    return all_ok


# =========================================================
# 4. CHẠY DATA LAKEHOUSE PIPELINE
# =========================================================

def run_pipeline():
    print("=== KHỞI ĐỘNG DATA LAKEHOUSE PIPELINE ===")

    spark = None

    try:
        # Bước 1: Khởi tạo Spark Session
        spark = get_spark_session("Bronze_To_Iceberg_Pipeline")

        # Bước 2: Kiểm tra Java class của Iceberg và AWS SDK
        check_iceberg_classes(spark)

        # Bước 3: Đọc dữ liệu và thực hiện ETL
        print("-> Đang đọc và xử lý dữ liệu Bronze...")

        df_enriched = extract_and_enrich_orders(spark)

        # Bước 4: Hiển thị dữ liệu mẫu
        print("\n[Preview 5 dòng dữ liệu đầu tiên]")
        df_enriched.show(5, truncate=True)

        # Bước 5: Ghi dữ liệu xuống Iceberg
        print("\n-> Bắt đầu ghi dữ liệu xuống Iceberg...")

        write_df_to_iceberg(
            df_enriched,
            "enriched_orders"
        )

        print("\nSUCCESS: DATA LAKEHOUSE PIPELINE HOÀN TẤT!")

    except Exception as e:
        print("\n" + "=" * 65)
        print("PIPELINE THẤT BẠI")
        print("=" * 65)

        print(f"\nLoại lỗi: {type(e).__name__}")
        print(f"Thông báo: {e}")

        print("\n=== PYTHON TRACEBACK ===")
        traceback.print_exc()

        # In thêm nguyên nhân Java nếu PySpark cung cấp
        java_error = getattr(e, "java_exception", None)

        if java_error is not None:
            print("\n=== JAVA ROOT CAUSES ===")

            cause = java_error
            level = 0

            while cause is not None and level < 10:
                try:
                    print(
                        f"CAUSE {level}: "
                        f"{cause.toString()}"
                    )
                    cause = cause.getCause()
                    level += 1
                except Exception as cause_error:
                    print(
                        "Không đọc thêm được Java cause:",
                        cause_error
                    )
                    break

        print("\nHãy kiểm tra lỗi phía trên để xác định nguyên nhân.")

    finally:
        # Bước 6: Đóng Spark Session
        if spark is not None:
            try:
                spark.stop()
                print("\nĐã đóng Spark Session.")
            except Exception as stop_error:
                print(
                    "Cảnh báo khi đóng Spark:",
                    stop_error
                )

        print("=== PIPELINE KẾT THÚC ===")


# =========================================================
# 5. ENTRY POINT
# =========================================================

if __name__ == "__main__":
    run_pipeline()
