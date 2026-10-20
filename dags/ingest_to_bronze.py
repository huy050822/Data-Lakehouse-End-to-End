from airflow import DAG
from airflow.operators.python import PythonOperator
from airflow.providers.amazon.aws.hooks.s3 import S3Hook
from datetime import datetime
import os

DATA_DIR = '/opt/airflow/data'
BUCKET_NAME = 'bronze-zone'

def upload_local_to_minio():
    s3_hook = S3Hook(aws_conn_id='minio_conn')
    for filename in os.listdir(DATA_DIR):
        file_path = os.path.join(DATA_DIR, filename)
        if os.path.isfile(file_path):
            print(f"Đang upload: {filename} ...")
            s3_hook.load_file(
                filename=file_path,
                key=f"raw/{filename}",
                bucket_name=BUCKET_NAME,
                replace=True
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