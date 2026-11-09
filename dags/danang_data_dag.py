
from airflow import DAG
from airflow.operators.python import PythonOperator
from datetime import datetime, timedelta
from minio import Minio

default_args = {
    "owner": "airflow",
    "depends_on_past": False,
    "retries": 1,
    "retry_delay": timedelta(minutes=1),
}


def validate_bronze_object(**context):

    # Lấy thông tin file từ FastAPI gửi qua DAG Config
    dag_run = context.get("dag_run")
    conf = dag_run.conf or {}

    bucket_name = conf.get("bucket")
    object_key = conf.get("object_key")
    filename = conf.get("filename")

    if not bucket_name or not object_key:
        raise ValueError(
            "Missing bucket or object_key in DAG configuration."
        )

    client = Minio(
        "minio:9000",
        access_key="admin",
        secret_key="password123",
        secure=False,
    )

    # Kiểm tra file đã tồn tại trong MinIO Bronze
    try:
        object_info = client.stat_object(
            bucket_name,
            object_key,
        )

        print("========== BRONZE OBJECT ==========")
        print(f"Filename: {filename}")
        print(f"Bucket: {bucket_name}")
        print(f"Object key: {object_key}")
        print(f"Size: {object_info.size} bytes")
        print("Status: File exists in MinIO Bronze")
        print("===================================")

    except Exception as e:
        raise RuntimeError(
            f"Cannot find object in MinIO: "
            f"{bucket_name}/{object_key}. Error: {e}"
        )


with DAG(
    dag_id="ingest_danang_data_to_bronze",
    default_args=default_args,
    description="Validate uploaded Da Nang data in MinIO Bronze Zone",
    schedule_interval=None,
    start_date=datetime(2023, 1, 1),
    catchup=False,
    tags=["danang", "bronze", "minio"],
) as dag:

    validate_bronze_task = PythonOperator(
        task_id="validate_bronze_object",
        python_callable=validate_bronze_object,
    )
