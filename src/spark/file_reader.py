import gc
import os
import pandas as pd
from openpyxl import load_workbook
from pyspark.sql.types import StringType, StructField, StructType


def _normalize_column_names(raw_headers):
    seen = {}
    clean_cols = []
    for idx, col in enumerate(raw_headers):
        base = (
            str(col).strip()
            if col is not None and str(col).strip() != ""
            else f"col_{idx + 1}"
        )
        count = seen.get(base, 0)
        seen[base] = count + 1
        clean_cols.append(
            base if count == 0 else f"{base}_{count + 1}"
        )
    return clean_cols


def _read_xlsx_streaming(local_path: str):
   
    wb = load_workbook(local_path, read_only=True, data_only=True)
    try:
        ws = wb.active
        if hasattr(ws, "reset_dimensions"):
            ws.reset_dimensions()

        raw_headers = None
        raw_rows = []
        empty_streak = 0

        for row in ws.iter_rows(values_only=True):
            last_non_empty = -1
            for i in range(len(row) - 1, -1, -1):
                val = row[i]
                if val is not None and str(val).strip() != "":
                    last_non_empty = i
                    break

            if last_non_empty == -1:
                if raw_headers is not None:
                    empty_streak += 1
                    if empty_streak >= 2000:
                        break
                continue

            empty_streak = 0
            trimmed = row[: last_non_empty + 1]

            if raw_headers is None:
                raw_headers = trimmed
            else:
                raw_rows.append(trimmed)
    finally:
        wb.close()

    if not raw_headers or not raw_rows:
        raise ValueError("Excel file has no usable data")

    max_cols = max(len(raw_headers), max(len(r) for r in raw_rows))

    active_col_indices = []
    for col_idx in range(max_cols):
        has_header = (
            col_idx < len(raw_headers)
            and raw_headers[col_idx] is not None
            and str(raw_headers[col_idx]).strip() != ""
        )
        has_data = any(
            col_idx < len(r)
            and r[col_idx] is not None
            and str(r[col_idx]).strip() != ""
            for r in raw_rows
        )
        if has_header or has_data:
            active_col_indices.append(col_idx)

    if not active_col_indices:
        raise ValueError("Excel file has no usable data")

    selected_headers = [
        raw_headers[i] if i < len(raw_headers) else None
        for i in active_col_indices
    ]
    clean_cols = _normalize_column_names(selected_headers)

    rows = [
        tuple(
            None
            if (
                i >= len(r)
                or r[i] is None
                or (isinstance(r[i], str) and r[i].strip() == "")
            )
            else str(r[i])
            for i in active_col_indices
        )
        for r in raw_rows
    ]

    del raw_rows
    return clean_cols, rows


def read_file(spark, local_path: str, filename: str):

    ext = os.path.splitext(
        filename.lower()
    )[1]

    # =========================
    # CSV
    # =========================

    if ext == ".csv":

        df = (
            spark.read
            .option("header", "true")
            .option("inferSchema", "true")
            .option("encoding", "UTF-8")
            .csv(local_path)
        )

    # =========================
    # EXCEL (.xlsx streaming)
    # =========================

    elif ext == ".xlsx":

        clean_cols, rows = _read_xlsx_streaming(local_path)

        schema = StructType([
            StructField(col_name, StringType(), True)
            for col_name in clean_cols
        ])

        df = spark.createDataFrame(rows, schema=schema)
        del rows
        gc.collect()

    # =========================
    # EXCEL CŨ (.xls)
    # =========================

    elif ext == ".xls":

        pdf = pd.read_excel(
            local_path,
            dtype="string"
        )

        pdf = pdf.dropna(
            axis=1,
            how="all"
        ).dropna(
            axis=0,
            how="all"
        )

        if pdf.empty or len(pdf.columns) == 0:
            raise ValueError("Excel file has no usable data")

        clean_cols = _normalize_column_names(pdf.columns)
        pdf.columns = clean_cols

        schema = StructType([
            StructField(col_name, StringType(), True)
            for col_name in clean_cols
        ])

        rows = [
            tuple(None if pd.isna(val) else str(val) for val in row)
            for row in pdf.itertuples(index=False, name=None)
        ]
        del pdf

        if not rows:
            raise ValueError("Excel file contains no rows")

        df = spark.createDataFrame(rows, schema=schema)
        del rows
        gc.collect()

    # =========================
    # JSON
    # =========================

    elif ext == ".json":

        df = (
            spark.read
            .option("multiLine", "true")
            .json(local_path)
        )

    else:

        raise ValueError(
            f"Unsupported file format: {ext}"
        )

    if not df.columns:

        raise ValueError(
            "No columns detected"
        )

    if df.limit(1).count() == 0:

        raise ValueError(
            "Uploaded file is empty"
        )

    return df