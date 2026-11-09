from airflow import DAG
from airflow.operators.python import PythonOperator
from datetime import datetime
import os
import boto3

DATA_DIR = '/opt/airflow/data'
BUCKET_NAME = 'bronze-zone'

def upload_local_to_minio():
    # Khởi tạo trực tiếp boto3 client trỏ vào MinIO nội bộ Docker
    s3_client = boto3.client(
        's3',
        endpoint_url='http://minio:9000',
        aws_access_key_id='admin',
        aws_secret_access_key='password123',
        region_name='us-east-1'
    )
    
    # Kiểm tra và tạo bucket nếu chưa có
    existing_buckets = [b['Name'] for b in s3_client.list_buckets().get('Buckets', [])]
    if BUCKET_NAME not in existing_buckets:
        s3_client.create_bucket(Bucket=BUCKET_NAME)

    for filename in os.listdir(DATA_DIR):
        file_path = os.path.join(DATA_DIR, filename)
        if os.path.isfile(file_path):
            print(f"Đang upload: {filename} ...")
            s3_client.upload_file(
                Filename=file_path,
                Bucket=BUCKET_NAME,
                Key=f"raw/{filename}"
            )

with DAG(
    dag_id='1_ingest_data_to_bronze_zone',
    default_args={'owner': 'airflow'},
    start_date=datetime(2023, 1, 1),
    schedule_interval=None,
    catchup=False
) as dag:

    ingest_task = PythonOperator(
        task_id='upload_all_files_to_minio',
        python_callable=upload_local_to_minio
    )