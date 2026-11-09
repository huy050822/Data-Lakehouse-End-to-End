import pandas as pd
import numpy as np
from faker import Faker
import random
import json
import os
import re
from datetime import datetime, timedelta

# Khởi tạo Faker với locale Việt Nam
fake = Faker('vi_VN')
Faker.seed(42)
random.seed(42)

NUM_CITIZENS = 100000

# --- TỪ KHÓA & DANH MỤC ĐÀ NẴNG ---
WARDS_AND_COMMUNES = [
    "Hải Châu 1", "Hải Châu 2", "Thạch Thang", "Thanh Bình", "Thuận Phước", 
    "Hòa Thuận Tây", "Hòa Cường Bắc", "Hòa Cường Nam", "Bình Hiên",
    "Tam Thuận", "Thanh Khê Tây", "Thanh Khê Đông", "Xuân Hà", 
    "Tân Chính", "Chính Gián", "Vĩnh Trung", "An Khê",
    "Thọ Quang", "Nại Hiên Đông", "Mân Thái", "An Hải Bắc", "An Hải Tây", "Phước Mỹ",
    "Khuê Mỹ", "Mỹ An", "Hòa Quý", "Hòa Hải",
    "Hòa Hiệp Bắc", "Hòa Hiệp Nam", "Hòa Khánh Bắc", "Hòa Khánh Nam", "Hòa Minh",
    "Khuê Trung", "Hòa Phát", "Hòa Thọ Đông", "Hòa Xuân",
    "Hòa Bắc", "Hòa Liên", "Hòa Ninh", "Hòa Sơn", "Hòa Nhơn", "Hòa Phú", 
    "Hòa Phong", "Hòa Châu", "Hòa Tiến", "Hòa Khương", "Hòa Phước"
]

XA_LIST = ["Hòa Phú", "Hòa Phong", "Hòa Châu", "Hòa Tiến", "Hòa Khương", "Hòa Phước", "Hòa Bắc", "Hòa Liên", "Hòa Ninh", "Hòa Sơn", "Hòa Nhơn"]

PROVINCES_MAP = {
    "Hà Nội": "001", "TP. Hồ Chí Minh": "079", "Hải Phòng": "031", 
    "Cần Thơ": "092", "Quảng Nam": "049", "Thừa Thiên Huế": "046", 
    "Quảng Ngãi": "051", "Bình Định": "052", "Nghệ An": "040", 
    "Thanh Hóa": "038", "Quảng Trị": "045", "Quảng Bình": "044",
    "Đắk Lắk": "066", "Gia Lai": "064", "Phú Yên": "054", "Khánh Hòa": "056"
}

DA_NANG_UNIVERSITIES = [
    "Đại học Bách khoa - ĐHĐN", "Đại học Kinh tế - ĐHĐN", "Đại học Sư phạm - ĐHĐN", 
    "Đại học Ngoại ngữ - ĐHĐN", "Đại học Bách khoa", "Đại học Duy Tân", "Đại học Đông Á", 
    "Đại học FPT Đà Nẵng", "Đại học Kiến trúc Đà Nẵng", "Đại học Kỹ thuật Y - Dược Đà Nẵng",
    "Đại học CNTT & Truyền thông Việt - Hàn", "Đại học Thể dục Thể thao Đà Nẵng",
    "Cao đẳng Phương Đông", "Cao đẳng FPT Polytechnic Đà Nẵng",
    "Cao đẳng Giao thông Vận tải Trung ương V", "Cao đẳng Du lịch Đà Nẵng", "Cao đẳng Kinh tế Kế hoạch Đà Nẵng"
]

VEHICLE_BRANDS_BIKE = ["Honda", "Yamaha", "Suzuki", "Piaggio", "SYM", "VinFast", "Kymco"]
VEHICLE_BRANDS_MOTOR_A2 = ["Kawasaki", "Ducati", "Harley-Davidson", "KTM", "Triumph", "BMW Motorrad", "Honda (PKL)", "Yamaha (PKL)"]
VEHICLE_BRANDS_CAR = [
    "Toyota", "Hyundai", "Kia", "Ford", "Mazda", "VinFast", "Mercedes-Benz", 
    "BMW", "Audi", "Lexus", "Porsche", "Volvo", "Peugeot", "Mitsubishi", 
    "Nissan", "Honda", "Subaru", "MG", "Land Rover", "Suzuki", "Isuzu"
]
JOB_TITLES = ["Kỹ sư", "Giáo viên", "Bác sĩ", "Kế toán", "Công nhân", "Bảo vệ", "Nhân viên sales", "Lập trình viên"]

# Bổ sung danh sách nơi ĐK KCB BĐ tại Đà Nẵng
HOSPITALS_DN = [
    "Bệnh viện Đà Nẵng", "Bệnh viện C Đà Nẵng", "Bệnh viện Phụ sản - Nhi Đà Nẵng", 
    "Bệnh viện Ung bướu Đà Nẵng", "Bệnh viện 199 - Bộ Công An",
    "Bệnh viện Đa khoa Nam Liên Chiểu", "Bệnh viện Đa khoa Hải Châu", 
    "Trung tâm Y tế quận Thanh Khê", "Trung tâm Y tế quận Sơn Trà",
    "Trung tâm Y tế quận Cẩm Lệ", "Trung tâm Y tế huyện Hòa Vang",
    "Bệnh viện Hoàn Mỹ Đà Nẵng", "Bệnh viện Vinmec Đà Nẵng", "Bệnh viện Tâm Trí Đà Nẵng"
]

def get_clean_vietnamese_name():
    raw_name = fake.name()
    clean_name = re.sub(r'^(Ông|Bà|Cô|Chú|Anh|Chị|Em|GS\.|PGS\.|TS\.|ThS\.)\s+', '', raw_name)
    return clean_name.strip()

citizens = []
vehicles_data = []
land_data = []
bhxh_data = []
work_data = []
tax_data = []
ho_ngheo_data = []
nguoi_co_cong_data = []

print(f"Đang tạo bộ dữ liệu rắc rối cho {NUM_CITIZENS} cư dân...")

for _ in range(NUM_CITIZENS):
    # 1. THÔNG TIN CƠ BẢN
    age = random.randint(18, 85)
    dob = fake.date_of_birth(minimum_age=age, maximum_age=age)
    
    is_native = random.random() < 0.65 
    if is_native:
        noi_sinh = "TP Đà Nẵng"
        ma_tinh = "048"
    else:
        noi_sinh, ma_tinh = random.choice(list(PROVINCES_MAP.items()))
        
    gioi_tinh = random.choice(["Nam", "Nữ"])
    if dob.year < 2000:
        gender_code = "0" if gioi_tinh == "Nam" else "1"
    else:
        gender_code = "2" if gioi_tinh == "Nam" else "3"
        
    year_code = str(dob.year)[-2:]
    cccd = f"{ma_tinh}{gender_code}{year_code}{random.randint(100000, 999999)}"

    location_dn = random.choice(WARDS_AND_COMMUNES)
    prefix_dn = "Xã" if location_dn in XA_LIST else "Phường"
    noi_cu_tru = f"{fake.street_name()}, {prefix_dn} {location_dn}, TP Đà Nẵng"
    
    if random.random() < 0.7:
        ho_khau_thuong_tru = noi_cu_tru 
    else:
        if not is_native:
            ho_khau_thuong_tru = f"{fake.street_name()}, Tỉnh {noi_sinh}" if random.random() < 0.8 else f"{fake.street_name()}, TP {noi_sinh}"
        else:
            diff_loc = random.choice(WARDS_AND_COMMUNES)
            diff_pref = "Xã" if diff_loc in XA_LIST else "Phường"
            ho_khau_thuong_tru = f"{fake.street_name()}, {diff_pref} {diff_loc}, TP Đà Nẵng"

    phone = fake.phone_number() if random.random() > 0.15 else np.nan
    email = fake.email() if random.random() > 0.30 else np.nan
    marital = random.choices(["Độc thân", "Đã kết hôn", "Ly hôn", np.nan], weights=[0.35, 0.55, 0.05, 0.05])[0]

    citizens.append({
        "cccd": cccd,
        "ho_ten": get_clean_vietnamese_name(),
        "ngay_sinh": dob.strftime('%Y-%m-%d'),
        "gioi_tinh": gioi_tinh,
        "noi_sinh": noi_sinh,
        "ho_khau_thuong_tru": ho_khau_thuong_tru,
        "noi_cu_tru_hien_nay": noi_cu_tru,
        "so_dien_thoai": phone,
        "email": email,
        "tinh_trang_hon_nhan": marital
    })

    # 2. CHÍNH SÁCH XÃ HỘI (SỞ LĐ-TB&XH)
    if random.random() < 0.03:
        ho_ngheo_data.append({
            "cccd": cccd,
            "ma_so_ho_ngheo": f"HN{random.randint(100000, 999999)}",
            "phan_loai": random.choices(["Hộ nghèo", "Hộ cận nghèo"], weights=[0.4, 0.6])[0],
            "nam_chung_nhan": random.randint(2021, 2026),
            "muc_tro_cap_thang_vnd": random.choice([500000, 750000, 1000000, np.nan])
        })
        
    if age >= 55 and random.random() < 0.01:
        loai_dt = random.choices(["Thương binh", "Bệnh binh", "Thân nhân liệt sĩ", "Bà mẹ VNAH"], weights=[0.45, 0.25, 0.28, 0.02])[0]
        ty_le_thuong_tat = f"{random.randint(21, 81)}%" if loai_dt in ["Thương binh", "Bệnh binh"] else "Không áp dụng"
        nguoi_co_cong_data.append({
            "cccd": cccd,
            "ma_so_ncc": f"NCC{random.randint(100000, 999999)}",
            "loai_doi_tuong": loai_dt,
            "ty_le_thuong_tat": ty_le_thuong_tat,
            "tro_cap_hang_thang_vnd": random.randint(15, 40) * 100000
        })

    # 3. LAO ĐỘNG & DOANH NGHIÊP
    income = 0
    company = np.nan
    job_title = np.nan
    
    if age <= 23:
        if random.random() < 0.8:
            status = "Sinh viên"
            company = random.choice(DA_NANG_UNIVERSITIES)
            job_title = "Sinh viên"
        else:
            status = "Nhân viên"
            company = f"Công ty {random.choice(['CP', 'TNHH'])} {fake.company()}"
            income = random.randint(6, 15) * 1000000
            job_title = "Nhân viên"
    elif age > 65:
        status = "Hưu trí"
        income = random.randint(3, 8) * 1000000
    else:
        rand_work = random.random()
        if rand_work < 0.05: 
            status = "Chủ doanh nghiệp"
            company = f"Công ty TNHH {fake.word().capitalize()}"
            income = random.randint(40, 500) * 1000000
            job_title = "Giám đốc"
        elif rand_work < 0.15: 
            status = "Thất nghiệp"
        elif rand_work < 0.35: 
            status = "Lao động tự do (Freelance)"
            income = random.randint(5, 25) * 1000000
            job_title = "Tự do"
        else: 
            status = "Nhân viên"
            company = f"Công ty {random.choice(['CP', 'TNHH'])} {fake.company()}"
            income = random.randint(7, 35) * 1000000
            job_title = random.choice(JOB_TITLES)
            
    messy_income = income
    if random.random() < 0.03: messy_income = np.nan
    elif random.random() < 0.02 and income > 0: messy_income = f"{income} VND"

    work_data.append({
        "cccd": cccd,
        "tinh_trang_viec_lam": status,
        "chuc_danh": job_title,
        "noi_lam_viec_hoc_tap": company,
        "thu_nhap_thang": messy_income,
    })

    # 4. PHƯƠNG TIỆN (CSGT)
    if random.random() > 0.2: 
        is_a2 = random.random() < 0.07 
        vehicles_data.append({
            "cccd_chu_xe": cccd,
            "loai_xe": "Xe máy",
            "bien_so": f"43{random.choice(['B1','C1','D1','E1','F1','H1','K1'])}-{random.randint(100, 999)}.{random.randint(10, 99)}",
            "hang_xe": random.choice(VEHICLE_BRANDS_MOTOR_A2) if is_a2 else random.choice(VEHICLE_BRANDS_BIKE),
            "loai_gplx": "A2" if is_a2 else "A1",
            "dang_kiem_han": np.nan 
        })
        
    if random.random() > 0.65: 
        vehicles_data.append({
            "cccd_chu_xe": cccd,
            "loai_xe": "Ô tô",
            "bien_so": f"43{random.choice(['A','B','C','E','F'])}-{random.randint(100, 999)}.{random.randint(10, 99)}",
            "hang_xe": random.choice(VEHICLE_BRANDS_CAR),
            "loai_gplx": random.choices(["B1", "B2", "C"], weights=[0.4, 0.5, 0.1])[0],
            "dang_kiem_han": fake.date_between(start_date='-6m', end_date='+1y').strftime('%Y-%m-%d')
        })

    # 5. TÀI SẢN / ĐẤT ĐAI
    so_luong_lo_dat = random.choices([0, 1, 2, random.randint(3, 4), 5, random.randint(6, 10)], weights=[0.65, 0.22, 0.10, 0.01, 0.0195, 0.0005])[0]
    
    for _ in range(so_luong_lo_dat):
        loai_dat = random.choices(["Đất ở tại đô thị", "Đất ở tại nông thôn", "Đất thương mại, dịch vụ", "Đất trồng cây lâu năm", "Đất nuôi trồng thủy sản"], weights=[0.5, 0.2, 0.1, 0.15, 0.05])[0]
        if "Đất ở" in loai_dat:
            dien_tich_num = round(random.uniform(40.0, 300.0), 1)
            dien_tich_str = f"{dien_tich_num} m2"
            thoi_han = "Lâu dài (Vĩnh viễn)"
        elif "thương mại" in loai_dat:
            dien_tich_num = round(random.uniform(100.0, 2000.0), 1)
            dien_tich_str = f"{dien_tich_num} m2"
            thoi_han = f"Đến ngày {fake.date_between(start_date='+10y', end_date='+50y').strftime('%d/%m/%Y')}"
        else: 
            dien_tich_num = round(random.uniform(1000.0, 50000.0), 1)
            if dien_tich_num >= 10000:
                dien_tich_str = f"{round(dien_tich_num / 10000, 2)} ha"
            else:
                dien_tich_str = f"{dien_tich_num} m2"
            thoi_han = f"Đến ngày {fake.date_between(start_date='+5y', end_date='+40y').strftime('%d/%m/%Y')}"
            
        lat = round(random.uniform(15.9, 16.25), 6)
        lon = round(random.uniform(107.8, 108.35), 6)
        toa_do_gps = f"{lat}, {lon}"
        
        loc = random.choice(WARDS_AND_COMMUNES)
        pref = "Xã" if loc in XA_LIST else "Phường"
        dia_chi_thua_dat = f"Thửa đất {random.randint(1, 2000)}, Tờ bản đồ {random.randint(1, 100)}, {pref} {loc}, TP Đà Nẵng"
        
        land_data.append({
            "cccd_chu_so_huu": cccd,
            "so_so_do": f"CQ{random.randint(100000, 999999)}",
            "dia_chi_thua_dat": dia_chi_thua_dat,
            "toa_do_gps": toa_do_gps,
            "dien_tich": dien_tich_str,
            "loai_dat": loai_dat,
            "thoi_han_su_dung": thoi_han,
            "tinh_trang_the_chap": random.choices(["Có", "Không", np.nan], weights=[0.2, 0.75, 0.05])[0]
        })

    # 6. THUẾ TNCN
    if status in ["Nhân viên", "Chủ doanh nghiệp", "Lao động tự do (Freelance)"]:
        if random.random() > 0.15: 
            tax_data.append({
                "cccd": cccd,
                "ma_so_thue": f"8{random.randint(100000000, 999999999)}",
                "tong_thu_nhap_nam": income * 12 if isinstance(income, (int, float)) else np.nan,
                "tinh_trang_nop_thue": random.choices(["Hoàn thành", "Đang nợ thuế", "Phạt chậm nộp", np.nan], weights=[0.7, 0.15, 0.05, 0.1])[0]
            })
    elif random.random() < 0.02: 
        tax_data.append({
            "cccd": cccd,
            "ma_so_thue": f"8{random.randint(100000000, 999999999)}",
            "tong_thu_nhap_nam": 0,
            "tinh_trang_nop_thue": "Nợ thuế" 
        })

    # 7. BẢO HIỂM (BHXH)
    if status in ["Nhân viên", "Hưu trí", "Sinh viên", "Lao động tự do (Freelance)", "Chủ doanh nghiệp"]:
        if random.random() > 0.05: 
            if status == "Nhân viên" or status == "Chủ doanh nghiệp":
                loai_the = random.choices(["DN", "HC", "CH"], weights=[0.7, 0.2, 0.1])[0]
                noi_cap = "BHXH TP Đà Nẵng" if random.random() < 0.5 else "BHXH Quận " + random.choice(["Hải Châu", "Thanh Khê", "Sơn Trà", "Liên Chiểu", "Cẩm Lệ"])
            elif status == "Sinh viên":
                loai_the = "SV"
                noi_cap = f"BHXH cấp qua {company}" if pd.notna(company) else "BHXH TP Đà Nẵng"
            elif status == "Hưu trí":
                loai_the = "HT"
                noi_cap = "BHXH TP Đà Nẵng"
            else: 
                loai_the = "GD" 
                noi_cap = f"Đại lý thu BHXH {prefix_dn} {location_dn}"
            
            ngay_dang_ky_date = fake.date_between(start_date='-300d', end_date='today')
            ngay_het_han_date = ngay_dang_ky_date + timedelta(days=365)
            
            if age > 25 and random.random() > 0.3:
                ngay_du_5nam_date = ngay_dang_ky_date - timedelta(days=random.randint(1000, 3000))
                ngay_du_5nam = ngay_du_5nam_date.strftime('%Y-%m-%d')
            else:
                ngay_du_5nam = "Chưa đủ 5 năm"

            bhxh_data.append({
                "cccd": cccd,
                "ma_the_bhyt": f"{loai_the}4{random.randint(100000000000, 999999999999)}",
                "noi_dang_ky_mua": noi_cap,
                "noi_kcb_ban_dau": random.choice(HOSPITALS_DN),
                "ngay_dang_ky": ngay_dang_ky_date.strftime('%Y-%m-%d'),
                "ngay_het_han": ngay_het_han_date.strftime('%Y-%m-%d'),
                "thoi_diem_du_5_nam_lien_tuc": ngay_du_5nam,
                "muc_dong_bhxh_thang": (income * 0.08) if status == "Nhân viên" and isinstance(income, (int, float)) else 0,
                "trang_thai": "Đang hiệu lực" if ngay_het_han_date > datetime.now().date() else "Đã hết hạn"
            })

# --- XUẤT RA FILE ---
print("Đang ghi dữ liệu ra file...")

os.makedirs("da_nang_data", exist_ok=True)

pd.DataFrame(citizens).to_csv("da_nang_data/CongAn_HanhChinh.csv", index=False, encoding='utf-8-sig')
pd.DataFrame(work_data).to_csv("da_nang_data/SoLDTBXH_ViecLam_HocTap.csv", index=False, encoding='utf-8-sig')
pd.DataFrame(land_data).to_csv("da_nang_data/TNMT_DatDai.csv", index=False, encoding='utf-8-sig')
pd.DataFrame(tax_data).to_csv("da_nang_data/CucThue_TNCN.csv", index=False, encoding='utf-8-sig')
pd.DataFrame(bhxh_data).to_csv("da_nang_data/BHXH_BHYT.csv", index=False, encoding='utf-8-sig')
pd.DataFrame(ho_ngheo_data).to_csv("da_nang_data/SoLDTBXH_HoNgheo.csv", index=False, encoding='utf-8-sig')
pd.DataFrame(nguoi_co_cong_data).to_csv("da_nang_data/SoLDTBXH_NguoiCoCong.csv", index=False, encoding='utf-8-sig')

with open("da_nang_data/CSGT_PhuongTien.json", "w", encoding="utf-8") as f:
    json.dump(vehicles_data, f, indent=4, ensure_ascii=False)

print("Đã hoàn tất!")