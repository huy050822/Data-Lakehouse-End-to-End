from src.spark.danang_session import get_spark_session
from src.etl.danang_transformers import DanangDataTransformer
from src.iceberg.danang_iceberg import IcebergWriter

def run():
    print("=== 1. KHỞI TẠO SPARK SESSION VỚI POSTGRES JDBC & ICEBERG CATALOG ===")
    spark = get_spark_session(app_name="Danang_Bronze_to_Iceberg")

    # Đọc dữ liệu từ bucket bronze-danang
    raw_path = "s3a://bronze-danang/raw/danang"

    print("=== 2. ĐỌC DỮ LIỆU NGUỒN TỪ MINIO BRONZE ===")
    df_congan = spark.read.option("header", "true").csv(f"{raw_path}/CongAn_HanhChinh.csv")
    df_vieclam_raw = spark.read.option("header", "true").csv(f"{raw_path}/SoLDTBXH_ViecLam_HocTap.csv")
    df_datdai_raw = spark.read.option("header", "true").csv(f"{raw_path}/TNMT_DatDai.csv")
    df_thue_raw = spark.read.option("header", "true").csv(f"{raw_path}/CucThue_TNCN.csv")
    df_bhxh_raw = spark.read.option("header", "true").csv(f"{raw_path}/BHXH_BHYT.csv")
    df_hongheo = spark.read.option("header", "true").csv(f"{raw_path}/SoLDTBXH_HoNgheo.csv")
    df_ncc = spark.read.option("header", "true").csv(f"{raw_path}/SoLDTBXH_NguoiCoCong.csv")
    df_xe = spark.read.option("multiline", "true").json(f"{raw_path}/CSGT_PhuongTien.json")

    print("=== 3. BIẾN ĐỔI, LÀM SẠCH VÀ CHUẨN HÓA DỮ LIỆU ===")
    transformer = DanangDataTransformer()
    df_vieclam_clean = transformer.clean_labor_data(df_vieclam_raw)
    df_datdai_clean = transformer.clean_land_data(df_datdai_raw)
    df_thue_clean = transformer.clean_tax_data(df_thue_raw)
    df_bhxh_clean = transformer.clean_insurance_data(df_bhxh_raw)

    # Tạo bảng nhân khẩu học và tài sản tổng hợp (Citizen 360)
    df_dim_citizens = transformer.build_citizen_360(
        df_congan=df_congan,
        df_vieclam=df_vieclam_clean,
        df_thue=df_thue_clean,
        df_bhxh=df_bhxh_clean,
        df_hongheo=df_hongheo,
        df_ncc=df_ncc,
        df_datdai=df_datdai_clean,
        df_xe=df_xe
    )

    print("=== 4. GHI DỮ LIỆU VÀO APACHE ICEBERG CATALOG (BUCKET: danang-lakehouse) ===")
    writer = IcebergWriter(spark, catalog_name="iceberg", namespace="danang_lakehouse")

    # 1. Bảng chiều tổng hợp cư dân
    writer.write_table(df_dim_citizens, "dim_citizens")

    # 2. Bảng fact chi tiết đất đai
    writer.write_table(df_datdai_clean, "fact_properties")

    # 3. Bảng fact chi tiết phương tiện giao thông
    writer.write_table(df_xe, "fact_vehicles")

    print("=== HOÀN TẤT PIPELINE VÀ ĐÓNG SPARK SESSION ===")
    spark.stop()

if __name__ == "__main__":
    run()