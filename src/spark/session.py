from pyspark.sql import SparkSession
import os

# 1. Bổ sung cấu hình AWS để S3FileIO tự động nhận diện thông tin
os.environ["AWS_REGION"] = "us-east-1"
os.environ["AWS_ACCESS_KEY_ID"] = "admin"
os.environ["AWS_SECRET_ACCESS_KEY"] = "password123"

def get_spark_session(app_name="DataLakehouse_Job"):
    spark = (
        SparkSession.builder
        .appName(app_name)

        # CẤP PHÁT BỘ NHỚ RAM ĐỂ TRÁNH LỖI OUT OF MEMORY (OOM)
        .config("spark.driver.memory", "4g")
        .config("spark.executor.memory", "4g")

        # 3. BẮT BUỘC BỔ SUNG ĐỂ CHẠY LỆNH ICEBERG SQL
        .config("spark.sql.extensions", "org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions")

        # 2. Spark local configuration
        .config("spark.master", "local[2]")
        .config("spark.driver.host", "127.0.0.1")
        .config("spark.driver.bindAddress", "127.0.0.1")
        .config("spark.sql.shuffle.partitions", "4")

        # 3. Iceberg JDBC catalog
        .config("spark.sql.catalog.iceberg", "org.apache.iceberg.spark.SparkCatalog")
        .config("spark.sql.catalog.iceberg.catalog-impl", "org.apache.iceberg.jdbc.JdbcCatalog")
        .config("spark.sql.catalog.iceberg.jdbc.driver", "org.postgresql.Driver")
        .config("spark.sql.catalog.iceberg.uri", "jdbc:postgresql://localhost:5432/airflow")
        .config("spark.sql.catalog.iceberg.jdbc.user", "airflow")
        .config("spark.sql.catalog.iceberg.jdbc.password", "airflow")
        .config("spark.sql.catalog.iceberg.jdbc.schema", "public")
        .config("spark.sql.catalog.iceberg.warehouse", "s3a://lakehouse-zone/iceberg_data")

        # 4. Iceberg FileIO - MinIO
        .config("spark.sql.catalog.iceberg.io-impl", "org.apache.iceberg.aws.s3.S3FileIO")
        .config("spark.sql.catalog.iceberg.s3.endpoint", "http://localhost:9000")
        .config("spark.sql.catalog.iceberg.s3.path-style-access", "true")

        # 5. Hadoop S3A - MinIO
        .config("spark.hadoop.fs.s3a.endpoint", "http://localhost:9000")
        .config("spark.hadoop.fs.s3a.access.key", "admin")
        .config("spark.hadoop.fs.s3a.secret.key", "password123")
        .config("spark.hadoop.fs.s3a.path.style.access", "true")
        .config("spark.hadoop.fs.s3a.impl", "org.apache.hadoop.fs.s3a.S3AFileSystem")
        .config("spark.hadoop.fs.s3a.connection.ssl.enabled", "false")
        .config("spark.hadoop.fs.s3a.aws.credentials.provider", "org.apache.hadoop.fs.s3a.SimpleAWSCredentialsProvider")

        # 6. JVM timezone
        .config("spark.driver.extraJavaOptions", "-Duser.timezone=Asia/Ho_Chi_Minh")
        .config("spark.executor.extraJavaOptions", "-Duser.timezone=Asia/Ho_Chi_Minh")

        .getOrCreate()
    )

    # 7. Logging
    spark.sparkContext.setLogLevel("ERROR")

    return spark