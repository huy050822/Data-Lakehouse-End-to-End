from pyspark.sql.functions import col, to_date

def extract_and_enrich_orders(spark):
    print("-> Đang đọc dữ liệu thô từ Local/Bronze Zone...")
    
    # Sửa các đường dẫn s3a:// thành đường dẫn thư mục local trên ổ E của bạn
    df_users = spark.read.option("multiline", "true").json("E:/project_demo/data/users.json")       # Thay đường dẫn thực tế chứa file users.json của bạn
    df_orders = spark.read.option("multiline", "true").json("E:/project_demo/data/orders.json")     # Thay đường dẫn thực tế chứa file orders.json của bạn
    df_weather = spark.read.option("multiline", "true").json("E:/project_demo/data/weather_api_mock.json") # Hoặc đường dẫn local tương ứng
    df_products = spark.read.option("header", "true").option("inferSchema", "true").csv("E:/project_demo/data/products.csv") # Thay đường dẫn thực tế chứa file products.csv

    df_users = df_users.withColumnRenamed("name", "user_name")
    df_products = df_products.withColumnRenamed("name", "product_name")

    df_orders = df_orders.withColumn("order_date", to_date(col("order_timestamp")))

    # Nối Đơn hàng với Users và Products
    df_joined = df_orders.join(df_users, "user_id", "left") \
                         .join(df_products, "product_id", "left")

    # Nối với Thời tiết
    df_final = df_joined.join(df_weather, 
                              (df_joined.city == df_weather.city) & (df_joined.order_date == df_weather.date), 
                              "left") \
                        .drop(df_weather.city) \
                        .drop(df_weather.date)
    return df_final