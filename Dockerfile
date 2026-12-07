
FROM apache/airflow:2.7.2-python3.11

USER root

RUN find /etc/apt/sources.list.d -type f \
    \( -name "*.list" -o -name "*.sources" \) \
    -exec sh -c ' \
      for f do \
        if grep -q "apt.postgresql.org/pub/repos/apt" "$f"; then \
          echo "Disabling obsolete repository: $f"; \
          mv "$f" "$f.disabled"; \
        fi; \
      done \
    ' sh {} +

RUN apt-get update \
    && apt-get install -y --no-install-recommends openjdk-17-jre-headless \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

ENV JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
ENV PATH="${JAVA_HOME}/bin:${PATH}"
ENV SPARK_LOCAL_IP=127.0.0.1

USER airflow

RUN pip install --no-cache-dir \
    pyspark==3.5.6 \
    pandas \
    openpyxl \
    xlrd \
    minio \
    psycopg2-binary
