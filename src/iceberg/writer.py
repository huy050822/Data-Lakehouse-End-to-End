def print_java_causes(exc):
    """In lỗi Python và chuỗi nguyên nhân Java nếu có."""
    print("Python error:", repr(exc))

    java_error = getattr(exc, "java_exception", None)
    if java_error is None:
        return

    cause = java_error    
    level = 0

    while cause is not None and level < 15:
        try:
            print(f"JAVA CAUSE {level}: {cause.toString()}")
            cause = cause.getCause()
            level += 1
        except Exception:
            break


def write_df_to_iceberg(df, table_name):
    """
    Ghi DataFrame vào bảng Iceberg thông qua catalog đã cấu hình
    trong SparkSession.
    """
    print(f"-> Đang ghi dữ liệu xuống bảng Iceberg: {table_name}...")

    spark = df.sparkSession
    jvm = spark.sparkContext._jvm

    # 1. Kiểm tra các Java class cần thiết
    class_names = [
        "org.apache.iceberg.aws.s3.S3FileIO",
        "software.amazon.awssdk.services.s3.model.S3Exception",
        "org.postgresql.Driver",
    ]

    print("\n=== KIỂM TRA JAVA CLASSES ===")

    for class_name in class_names:
        try:
            jvm.java.lang.Class.forName(class_name)
            print(f"[OK] {class_name}")
        except Exception as exc:
            print(f"[ERROR] Không nạp được: {class_name}")
            print_java_causes(exc)
            raise

    # 2. Tạo temporary view từ DataFrame
    temp_view = "temp_enriched_orders"
    df.createOrReplaceTempView(temp_view)

    # 3. Tạo hoặc thay thế bảng Iceberg và ghi dữ liệu
    print("\n=== TIẾN HÀNH GHI DỮ LIỆU ICEBERG ===")
    try:
        # Ép Spark khởi tạo catalog và tạo namespace (database) default
        print("-> Khởi tạo Namespace 'default'...")
        spark.sql("CREATE NAMESPACE IF NOT EXISTS iceberg.default")

        print(f"-> Bắt đầu ghi dữ liệu vào bảng {table_name} (Có chia vùng theo order_date)...")
        spark.sql(f"""
            CREATE OR REPLACE TABLE iceberg.default.{table_name}
            USING iceberg
            PARTITIONED BY (order_date)
            AS SELECT * FROM {temp_view}
        """)

        print(
            f"=> THÀNH CÔNG: Đã ghi dữ liệu vào "
            f"Iceberg bảng {table_name}!"
        )

    except Exception as exc:
        print("[ERROR] Lỗi khi tạo hoặc ghi bảng Iceberg.")
        print_java_causes(exc)
        raise