import requests

from datetime import datetime, timedelta

from airflow import DAG

from airflow.operators.python import PythonOperator


SPARK_API = "http://spark:8090/ingest"


def run_spark_ingestion(**context):

    dag_run = context.get("dag_run")

    conf = dag_run.conf or {}

    required_fields = [
        "bucket",
        "object_key",
        "filename"
    ]

    missing = [

        key

        for key in required_fields

        if not conf.get(key)

    ]

    if missing:

        raise ValueError(
            f"Missing DAG conf fields: {missing}"
        )

    payload = {

        "bucket": conf["bucket"],

        "object_key": conf["object_key"],

        "filename": conf["filename"]

    }

    response = requests.post(

        SPARK_API,

        json=payload,

        timeout=(10, 3600)

    )

    response.raise_for_status()

    result = response.json()

    print(
        "Spark ingestion result:",
        result
    )

    return result


with DAG(

    dag_id="ingest_danang_data_to_bronze",

    description="MinIO Bronze to Iceberg ingestion",

    start_date=datetime(2026, 1, 1),

    schedule_interval=None,

    catchup=False,

    default_args={

        "owner": "airflow",

        "depends_on_past": False,

        "retries": 1,

        "retry_delay": timedelta(
            minutes=1
        )

    },

    tags=[
        "minio",
        "spark",
        "iceberg"
    ]

) as dag:

    spark_ingestion = PythonOperator(

        task_id="spark_ingestion",

        python_callable=run_spark_ingestion

    )