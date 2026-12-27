FROM python:3.12-slim AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM base AS test
COPY requirements-dev.txt .
RUN pip install --no-cache-dir -r requirements-dev.txt
COPY . .

FROM base AS runtime
COPY . .
RUN useradd --system --no-create-home southerly
USER southerly
CMD ["uvicorn", "southerly.api.app:app", "--host", "0.0.0.0", "--port", "8000"]
