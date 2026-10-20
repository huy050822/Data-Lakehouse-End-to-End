import pandas as pd
from faker import Faker
import random
import json
from datetime import datetime, timedelta

fake = Faker()
Faker.seed(42)

# --- CÁC TẬP TỪ KHÓA ĐỂ TĂNG ĐỘ ĐA DẠNG ---
CATEGORIES = ["Electronics", "Clothing", "Home & Kitchen", "Sports & Outdoors", "Books", "Beauty & Personal Care", "Automotive", "Toys & Games", "Groceries", "Health", "Pet Supplies", "Office Products"]
PRODUCT_ADJECTIVES = ["Smart", "Wireless", "Portable", "Ergonomic", "Luxury", "Eco-friendly", "Compact", "Heavy-duty", "Vintage", "Minimalist"]
PRODUCT_NOUNS = ["Speaker", "Monitor", "Jacket", "Backpack", "Blender", "Desk", "Headphones", "Camera", "Tablet", "Sneakers", "Watch", "Coffee Maker"]

OS_LIST = ["iOS", "Android", "Windows", "macOS", "Linux", "ChromeOS", "Ubuntu"]
BROWSERS = ["Chrome", "Safari", "Edge", "Firefox", "Opera", "Brave", "Vivaldi", "Samsung Internet"]

ORDER_STATUSES = ["Pending", "Processing", "Shipped", "Delivered", "Cancelled", "Returned", "Failed Delivery"]
PAYMENT_METHODS = ["Credit Card", "PayPal", "Cash on Delivery", "Bank Transfer", "Apple Pay", "Google Pay", "Crypto"]

WEATHER_CONDITIONS = ["Sunny", "Rainy", "Cloudy", "Storm", "Snow", "Fog", "Clear", "Drizzle", "Overcast", "Windy", "Hail"]

VIDEO_RESOLUTIONS = ["3840x2160 (4K)", "2560x1440 (2K)", "1920x1080 (FHD)", "1280x720 (HD)", "854x480 (SD)"]
CAMERA_ZONES = ["Main Entrance", "Loading Dock A", "Aisle 12", "Checkout Zone", "Warehouse Back", "Parking Lot", "Packaging Area"]

# ==========================================
# 1. TẠO DỮ LIỆU CSV (Products - Danh mục)
# ==========================================
print("Đang tạo products.csv...")
products = []
for _ in range(50000): # Tăng lên 50000 sản phẩm
    products.append({
        "product_id": fake.uuid4(),
        "name": f"{random.choice(PRODUCT_ADJECTIVES)} {random.choice(PRODUCT_NOUNS)} {fake.word().capitalize()}",
        "category": random.choice(CATEGORIES),
        "price": round(random.uniform(5.0, 1500.0), 2),
        "stock_quantity": random.randint(0, 500), # Thêm tồn kho
        "is_active": random.choices([True, False], weights=[0.9, 0.1])[0] # 90% sản phẩm đang bán
    })
df_products = pd.DataFrame(products)
df_products.to_csv("products.csv", index=False)
product_ids = df_products['product_id'].tolist()

# ==========================================
# 2. TẠO DỮ LIỆU QUAN HỆ (Users & Orders)
# ==========================================
print("Đang tạo users.json và orders.json...")
users = []
for _ in range(70000): # Tăng lên 70000 User
    users.append({
        "user_id": fake.uuid4(),
        "name": fake.name(),
        "email": fake.email(), # Thêm email
        "phone": fake.phone_number(), # Thêm sđt
        "city": fake.city(),
        "country": fake.country(), # Thêm quốc gia
        "signup_date": fake.date_between(start_date='-3y', end_date='today').strftime('%Y-%m-%d'),
        "loyalty_tier": random.choices(["Bronze", "Silver", "Gold", "Platinum"], weights=[0.5, 0.3, 0.15, 0.05])[0] # Phân hạng thành viên
    })
user_ids = [u['user_id'] for u in users]

with open("users.json", "w", encoding="utf-8") as f:
    json.dump(users, f, indent=4)

orders = []
for _ in range(75000): # Tăng lên 75000 Đơn hàng
    orders.append({
        "order_id": fake.uuid4(),
        "user_id": random.choice(user_ids),
        "product_id": random.choice(product_ids),
        "quantity": random.choices([1, 2, 3, 4, 5, 10], weights=[0.5, 0.2, 0.1, 0.1, 0.05, 0.05])[0], # Số lượng mua (nhiều khả năng mua 1)
        "order_status": random.choices(ORDER_STATUSES, weights=[0.05, 0.1, 0.2, 0.5, 0.05, 0.05, 0.05])[0], # 50% là Delivered
        "payment_method": random.choice(PAYMENT_METHODS),
        "discount_applied": round(random.uniform(0.0, 50.0), 2) if random.random() > 0.7 else 0.0, # 30% cơ hội có mã giảm giá
        "order_timestamp": fake.date_time_between(start_date='-2y', end_date='now').strftime('%Y-%m-%d %H:%M:%S')
    })

with open("orders.json", "w", encoding="utf-8") as f:
    json.dump(orders, f, indent=4)

# ==========================================
# 3. TẠO DỮ LIỆU NOSQL (Reviews lồng nhau)
# ==========================================
print("Đang tạo reviews.json...")
reviews = []
for _ in range(10000):
    reviews.append({
        "review_id": fake.uuid4(),
        "user_id": random.choice(user_ids),
        "product_id": random.choice(product_ids),
        "rating": random.choices([1, 2, 3, 4, 5], weights=[0.1, 0.05, 0.1, 0.25, 0.5])[0], # Đánh giá nghiêng về 4-5 sao
        "review_title": fake.sentence(nb_words=4), # Thêm tiêu đề review
        "review_text": fake.paragraph(nb_sentences=3),
        "device_info": {
            "os": random.choice(OS_LIST),
            "browser": random.choice(BROWSERS),
            "ip_address": fake.ipv4() # Thêm IP
        },
        "helpful_votes": random.randint(0, 50), # Lượt hữu ích
        "created_at": fake.date_time_between(start_date='-1y', end_date='now').isoformat()
    })

with open("reviews.json", "w", encoding="utf-8") as f:
    json.dump(reviews, f, indent=4)

# ==========================================
# 4. TẠO DỮ LIỆU API (Weather)
# ==========================================
print("Đang tạo weather_api_mock.json...")
weather_data = []
# Lấy danh sách 50 thành phố bất kỳ từ danh sách Users
sample_cities = list(set([u['city'] for u in users]))[:50] 

for i in range(720): # Tạo dữ liệu thời tiết trong 365 ngày qua
    date_str = (datetime.now() - timedelta(days=i)).strftime('%Y-%m-%d')
    for city in sample_cities:
        weather_data.append({
            "city": city,
            "date": date_str,
            "temperature_c": round(random.uniform(-5.0, 42.0), 1), # Nhiệt độ đa dạng hơn
            "condition": random.choice(WEATHER_CONDITIONS),
            "wind_speed_kmh": round(random.uniform(0.0, 100.0), 1), # Thêm tốc độ gió
            "humidity": random.randint(10, 100) # Độ ẩm rộng hơn
        })

with open("weather_api_mock.json", "w", encoding="utf-8") as f:
    json.dump(weather_data, f, indent=4)

# ==========================================
# 5. TẠO DỮ LIỆU VIDEO (Metadata trích xuất)
# ==========================================
print("Đang tạo video_metadata.json...")
video_metadata = []
for i in range(1000): # Tăng lên 1000 files
    video_metadata.append({
        "source_file": f"cam_{fake.ean(length=8)}.mp4", # Tên file ngẫu nhiên hơn
        "camera_zone": random.choice(CAMERA_ZONES), # Thêm khu vực camera
        "resolution": random.choice(VIDEO_RESOLUTIONS),
        "fps": random.choice([24.0, 25.0, 30.0, 50.0, 60.0, 120.0]),
        "total_frames": random.randint(1000, 100000),
        "duration_seconds": random.randint(30, 3600),
        "ai_detected_objects": random.choices(
            [["Person"], ["Person", "Forklift"], ["Truck"], ["Cart"], ["Person", "Box"], []], 
            weights=[0.3, 0.2, 0.1, 0.1, 0.2, 0.1]
        )[0], # Giả lập kết quả AI nhận diện object từ video
        "extracted_at": datetime.now().isoformat()
    })

with open("video_metadata.json", "w", encoding="utf-8") as f:
    json.dump(video_metadata, f, indent=4)

print("Đã chạy xong! Dữ liệu đã đa dạng và chân thực hơn.")