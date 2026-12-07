import os
import pyspark
from pyspark.sql import SparkSession


ICEBERG_VERSION = os.getenv(
    "ICEBERG_VERSION",
    "1.6.1"
)

CATALOG = os.getenv(
    "ICEBERG_CATALOG_NAME",
    "iceberg"
)

WAREHOUSE = os.getenv(
    "ICEBERG_WAREHOUSE",
    "s3://danang-lakehouse/iceberg_data/"
)


def get_spark_session():

    minio_endpoint = os.getenv(
        "MINIO_ENDPOINT",
        "minio:9000"
    )

    access_key = os.getenv(
        "MINIO_ACCESS_KEY",
        "admin"
    )

    secret_key = os.getenv(
        "MINIO_SECRET_KEY",
        "password123"
    )

    jdbc_url = os.getenv(
        "ICEBERG_JDBC_URL",
        "jdbc:postgresql://postgres:5432/airflow"
    )

    jdbc_user = os.getenv(
        "ICEBERG_JDBC_USER",
        "airflow"
    )

    jdbc_password = os.getenv(
        "ICEBERG_JDBC_PASSWORD",
        "airflow"
    )

    packages = ",".join([
        f"org.apache.iceberg:iceberg-spark-runtime-3.5_2.12:{ICEBERG_VERSION}",
        f"org.apache.iceberg:iceberg-aws-bundle:{ICEBERG_VERSION}",
        "org.postgresql:postgresql:42.7.4"
    ])

    builder = (

        SparkSession.builder

        .appName("DaNangLakehouseIngestion")

        .master("local[2]")

        .config(
            "spark.jars.packages",
            packages
        )

        .config(
            "spark.sql.extensions",
            "org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions"
        )

        .config(
            f"spark.sql.catalog.{CATALOG}",
            "org.apache.iceberg.spark.SparkCatalog"
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.catalog-impl",
            "org.apache.iceberg.jdbc.JdbcCatalog"
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.uri",
            jdbc_url
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.jdbc.user",
            jdbc_user
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.jdbc.password",
            jdbc_password
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.warehouse",
            WAREHOUSE
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.io-impl",
            "org.apache.iceberg.aws.s3.S3FileIO"
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.s3.endpoint",
            f"http://{minio_endpoint}"
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.s3.path-style-access",
            "true"
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.s3.access-key-id",
            access_key
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.s3.secret-access-key",
            secret_key
        )

        .config(
            f"spark.sql.catalog.{CATALOG}.client.region",
            "us-east-1"
        )

        .config(
            "spark.sql.shuffle.partitions",
            "4"
        )

        .config(
            "spark.driver.memory",
            "2g"
        )

        .config(
            "spark.executor.memory",
            "2g"
        )

        .config(
            "spark.sql.session.timeZone",
            "Asia/Ho_Chi_Minh"
        )
        .config("spark.ui.enabled", "false")
        .config("spark.default.parallelism", "4")
    )

    spark = builder.getOrCreate()

    spark.sparkContext.setLogLevel("WARN")

    return spark