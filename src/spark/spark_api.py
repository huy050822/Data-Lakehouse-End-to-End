import logging
import traceback

from fastapi import FastAPI, HTTPException

from pydantic import BaseModel, Field
import threading
from src.spark.ingestion import ingest_file

ingest_lock = threading.Lock()
logging.basicConfig(
    level=logging.INFO
)

logger = logging.getLogger(
    "spark-api"
)


app = FastAPI(
    title="Da Nang Spark Ingestion API",
    version="1.0.0"
)


class IngestionRequest(BaseModel):

    bucket: str = Field(
        min_length=1
    )

    object_key: str = Field(
        min_length=1
    )

    filename: str = Field(
        min_length=1
    )


@app.get("/health")
def health():

    return {

        "status": "healthy",

        "service": "spark",

        "spark_version": "3.5.6"

    }


@app.post("/ingest")
def ingest(request: IngestionRequest):

    try:

        with ingest_lock:
            result = ingest_file(
                bucket=request.bucket,
                object_key=request.object_key,
                filename=request.filename
            )

        return {
            "status": "success",
            "result": result
        }
    
    except Exception as exc:

        logger.error(
            traceback.format_exc()
        )

        raise HTTPException(

            status_code=500,

            detail=str(exc)

        )