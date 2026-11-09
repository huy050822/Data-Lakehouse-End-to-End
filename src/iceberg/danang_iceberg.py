from pyspark.sql import DataFrame, SparkSession

class IcebergWriter:

    def __init__(self, spark: SparkSession, catalog_name: str = "iceberg", namespace: str = "danang_lakehouse"):
        self.spark = spark
        self.catalog_name = catalog_name
        self.namespace = namespace
        self._ensure_namespace_exists()

    def _ensure_namespace_exists(self):
        """Khởi tạo database/namespace trong JDBC catalog nếu chưa có."""
        self.spark.sql(f"CREATE NAMESPACE IF NOT EXISTS {self.catalog_name}.{self.namespace}")

    def write_table(self, df: DataFrame, table_name: str, mode: str = "create_or_replace", partition_cols: list = None):
        """Ghi DataFrame thành bảng Iceberg với định dạng Parquet."""
        full_table_name = f"{self.catalog_name}.{self.namespace}.{table_name}"
        print(f"--> Đang ghi bảng Iceberg: {full_table_name}...")

        writer = df.writeTo(full_table_name).tableProperty("write.format.default", "parquet")

        if partition_cols:
            writer = writer.partitionedBy(*partition_cols)

        if mode == "create_or_replace":
            writer.createOrReplace()
        elif mode == "append":
            writer.append()
        else:
            raise ValueError(f"Chế độ ghi '{mode}' không được hỗ trợ.")

        print(f"--> Hoàn tất ghi bảng: {full_table_name}")