
FROM apache/superset:latest

USER root

# Install Trino driver into Superset's actual Python virtual environment
RUN . /app/.venv/bin/activate && \
    uv pip install --no-cache-dir "trino[sqlalchemy]"

USER superset
