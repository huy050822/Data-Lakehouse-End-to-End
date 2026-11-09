from src.spark.session import get_spark_session
import traceback
import os

print("=== BẮT ĐẦU CHẨN ĐOÁN ICEBERG CAO CẤP ===")

# 1. Kiểm tra biến môi trường AWS
print("\n--- KIỂM TRA BIẾN MÔI TRƯỜNG AWS ---")
print("AWS_REGION:", os.environ.get("AWS_REGION", "Chưa thiết lập (CẢNH BÁO)"))
print("AWS_ACCESS_KEY_ID:", "Đã thiết lập" if os.environ.get("AWS_ACCESS_KEY_ID") else "Chưa thiết lập (CẢNH BÁO)")
print("AWS_SECRET_ACCESS_KEY:", "Đã thiết lập" if os.environ.get("AWS_SECRET_ACCESS_KEY") else "Chưa thiết lập (CẢNH BÁO)")

spark = get_spark_session("Diagnose_Iceberg_Advanced")

try:
    # 2. Kiểm tra cấu hình Spark Session
    print("\n--- KIỂM TRA CẤU HÌNH SPARK SESSION ---")
    configs_to_check = [
        "spark.sql.extensions",
        "spark.sql.catalog.iceberg",
        "spark.sql.catalog.iceberg.io-impl",
        "spark.sql.catalog.iceberg.s3.endpoint",
        "spark.sql.catalog.iceberg.warehouse"
    ]
    for conf in configs_to_check:
        val = spark.conf.get(conf, "KHÔNG TỒN TẠI (CẢNH BÁO)")
        print(f"{conf}: {val}")

    # 3. Kiểm tra tính khả dụng của Catalog trong Spark SQL
    print("\n--- KIỂM TRA CATALOG TRONG SPARK SQL ---")
    try:
        catalogs = spark.sql("SHOW CATALOGS").collect()
        catalog_names = [row['catalog'] for row in catalogs]
        print("Các Catalog hiện có:", catalog_names)
        if "iceberg" in catalog_names:
            print("=> Trạng thái: TUYỆT VỜI - Catalog 'iceberg' ĐÃ ĐƯỢC Spark nhận diện.")
        else:
            print("=> Trạng thái: LỖI - Chưa nhận diện được catalog 'iceberg'. Cần kiểm tra lại spark.sql.extensions!")
    except Exception as e:
        print("=> LỖI KHI TRUY VẤN CATALOG:", str(e).split('\n')[0])

    # 4. Kiểm tra nạp Class như cũ (có tinh chỉnh log cho gọn)
    jvm = spark.sparkContext._jvm
    thread = jvm.java.lang.Thread.currentThread()

    loaders = {
        "ContextClassLoader": thread.getContextClassLoader(),
        "SparkClassLoader": spark.sparkContext._jsc.sc().getClass().getClassLoader(),
    }

    classes = [
        "org.apache.iceberg.aws.s3.S3FileIO",
        "org.apache.iceberg.Table",
        "software.amazon.awssdk.services.s3.S3Client",
        "software.amazon.awssdk.services.s3.model.S3Exception",
        "software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient",
        "org.postgresql.Driver",
    ]

    for loader_name, loader in loaders.items():
        print(f"\n{'=' * 25} {loader_name} {'=' * 25}")

        for name in classes:
            print(f"\nCLASS: {name}")

            try:
                cls = jvm.java.lang.Class.forName(name, True, loader)
                print("STATUS: LOADED")
                print("CLASS LOADER:", cls.getClassLoader())

                try:
                    source = cls.getProtectionDomain().getCodeSource()
                    print("JAR:", source.getLocation().toString() if source else "Unknown")
                except Exception as e:
                    print("JAR LOCATION ERROR:", str(e).split('\n')[0])

                if name.endswith("S3FileIO"):
                    try:
                        # Cách gọi tương thích Py4J an toàn hơn để tránh rác log
                        instance = cls.newInstance()
                        print("NO-ARG CONSTRUCTOR: SUCCESS (Instantiated)")
                    except Exception as ex:
                        print("NO-ARG CONSTRUCTOR: FAILED (Do hạn chế gọi ẩn của Py4J, không ảnh hưởng Spark)")

            except Exception as e:
                print("STATUS: FAILED")
                print("LỖI NẠP LỚP:", str(e).split('\n')[0])

    print("\n=== KẾT THÚC CHẨN ĐOÁN ===")

finally:
    spark.stop()