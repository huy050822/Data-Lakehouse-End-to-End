import re


def clean_identifier(value: str) -> str:

    value = str(value).strip().lower()

    value = re.sub(
        r"[^a-zA-Z0-9_]",
        "_",
        value
    )

    value = re.sub(
        r"_+",
        "_",
        value
    )

    value = value.strip("_")

    if not value:

        value = "column"

    if value[0].isdigit():

        value = "col_" + value

    return value


def clean_columns(df):

    seen = {}

    new_names = []

    for old_name in df.columns:

        base = clean_identifier(old_name)

        count = seen.get(base, 0)

        seen[base] = count + 1

        if count == 0:

            new_name = base

        else:

            new_name = f"{base}_{count + 1}"

        new_names.append(new_name)

    for old, new in zip(
        df.columns,
        new_names
    ):

        if old != new:

            df = df.withColumnRenamed(
                old,
                new
            )

    return df


def write_new_table(df, full_table_name: str):

    # create() không overwrite bảng đã tồn tại.

    df.writeTo(
        full_table_name
    ).using(
        "iceberg"
    ).create()