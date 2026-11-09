from pyspark.sql import DataFrame
from pyspark.sql import functions as F
from pyspark.sql.types import DoubleType, LongType

class DanangDataTransformer:

    @staticmethod
    def clean_labor_data(df: DataFrame) -> DataFrame:
        """Chuẩn hóa thu nhập tháng, loại bỏ chuỗi rác VND."""
        return df \
            .withColumn("clean_income_str", F.regexp_replace(F.col("thu_nhap_thang"), r"[^\d]", "")) \
            .withColumn("thu_nhap_thang", F.when(F.col("clean_income_str") == "", None)
                                          .otherwise(F.col("clean_income_str").cast(LongType()))) \
            .drop("clean_income_str")

    @staticmethod
    def clean_land_data(df: DataFrame) -> DataFrame:
        """Xử lý diện tích âm, quy đổi ha -> m2, tách tọa độ GPS."""
        return df \
            .withColumn("is_hecta", F.col("dien_tich").contains("ha")) \
            .withColumn("raw_area_num", F.regexp_replace(F.col("dien_tich"), r"[^\d\.]", "").cast(DoubleType())) \
            .withColumn("dien_tich_m2", F.abs(F.col("raw_area_num"))) \
            .withColumn("dien_tich_m2", F.when(F.col("is_hecta"), F.col("dien_tich_m2") * 10000.0)
                                         .otherwise(F.col("dien_tich_m2"))) \
            .withColumn("latitude", F.split(F.col("toa_do_gps"), ",")[0].cast(DoubleType())) \
            .withColumn("longitude", F.split(F.col("toa_do_gps"), ",")[1].cast(DoubleType())) \
            .drop("raw_area_num", "is_hecta", "dien_tich")

    @staticmethod
    def clean_tax_data(df: DataFrame) -> DataFrame:
        """Chuẩn hóa dữ liệu thuế TNCN."""
        return df.withColumn("tong_thu_nhap_nam", F.col("tong_thu_nhap_nam").cast(DoubleType()))

    @staticmethod
    def clean_insurance_data(df: DataFrame) -> DataFrame:
        """Chuẩn hóa ngày đăng ký, hạn dùng và mức đóng BHXH."""
        return df \
            .withColumn("muc_dong_bhxh_thang", F.col("muc_dong_bhxh_thang").cast(DoubleType())) \
            .withColumn("ngay_dang_ky", F.to_date(F.col("ngay_dang_ky"), "yyyy-MM-dd")) \
            .withColumn("ngay_het_han", F.to_date(F.col("ngay_het_han"), "yyyy-MM-dd"))

    @staticmethod
    def build_citizen_360(
        df_congan: DataFrame,
        df_vieclam: DataFrame,
        df_thue: DataFrame,
        df_bhxh: DataFrame,
        df_hongheo: DataFrame,
        df_ncc: DataFrame,
        df_datdai: DataFrame,
        df_xe: DataFrame
    ) -> DataFrame:
        """Liên kết toàn bộ dữ liệu qua cccd."""
        agg_vehicles = df_xe.groupBy("cccd_chu_xe").agg(
            F.count("bien_so").alias("so_luong_phuong_tien"),
            F.count(F.when(F.col("loai_xe") == "Ô tô", 1)).alias("so_luong_o_to"),
            F.count(F.when(F.col("loai_xe") == "Xe máy", 1)).alias("so_luong_xe_may"),
        )

        agg_properties = df_datdai.groupBy("cccd_chu_so_huu").agg(
            F.count("so_so_do").alias("so_luong_bat_dong_san"),
            F.round(F.sum("dien_tich_m2"), 2).alias("tong_dien_tich_dat_m2")
        )

        return df_congan \
            .join(df_vieclam, on="cccd", how="left") \
            .join(df_thue, on="cccd", how="left") \
            .join(df_bhxh.select("cccd", "ma_the_bhyt", "noi_kcb_ban_dau", F.col("trang_thai").alias("trang_thai_bhyt")), on="cccd", how="left") \
            .join(df_hongheo.select("cccd", F.col("phan_loai").alias("phan_loai_ho_ngheo")), on="cccd", how="left") \
            .join(df_ncc.select("cccd", F.col("loai_doi_tuong").alias("doi_tuong_nguoi_co_cong")), on="cccd", how="left") \
            .join(agg_vehicles, df_congan.cccd == agg_vehicles.cccd_chu_xe, how="left") \
            .join(agg_properties, df_congan.cccd == agg_properties.cccd_chu_so_huu, how="left") \
            .withColumn("so_luong_phuong_tien", F.coalesce(F.col("so_luong_phuong_tien"), F.lit(0))) \
            .withColumn("so_luong_o_to", F.coalesce(F.col("so_luong_o_to"), F.lit(0))) \
            .withColumn("so_luong_bat_dong_san", F.coalesce(F.col("so_luong_bat_dong_san"), F.lit(0))) \
            .withColumn("la_ho_ngheo", F.when(F.col("phan_loai_ho_ngheo").isNotNull(), True).otherwise(False)) \
            .withColumn("la_nguoi_co_cong", F.when(F.col("doi_tuong_nguoi_co_cong").isNotNull(), True).otherwise(False)) \
            .drop("cccd_chu_xe", "cccd_chu_so_huu")