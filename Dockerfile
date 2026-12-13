# ── Stage 1: build dependencies ──────────────────────────────────────────────
# Отдельный stage для компиляции wheels — финальный образ не тащит gcc, libpq-dev
# и кэш pip. Если зависимости не менялись, Docker переиспользует этот слой целиком.
#
# Тег интерпретатора обязан совпадать с PYTHON_VERSION в .github/workflows/ci.yml:
# иначе зелёный CI ничего не знает о том Python, на котором крутится прод. Ровно
# так и вышло — dependabot поднял базу образа на 3.14 (b0f70da), CI остался на
# 3.12, и расхождение легитимировала доки-проверка, требовавшая лишь «назови обе
# версии в таблице». Равенство держит код:
# backend/test_deployment_manifest.py::TestVersionsMatch
# ·test_dockerfile_interpreter_is_the_one_ci_tests_on
FROM python:3.12-slim AS builder

WORKDIR /build

RUN apt-get update && \
    apt-get install -y --no-install-recommends gcc libpq-dev && \
    rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# ── Stage 2: runtime ─────────────────────────────────────────────────────────
# Минимальный образ: только runtime-зависимости, непривилегированный пользователь,
# код скопирован поверх уже установленных пакетов из builder.
FROM python:3.12-slim AS runtime

RUN apt-get update && \
    apt-get install -y --no-install-recommends libpq5 curl && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -r wake && \
    useradd -r -g wake -d /app -s /sbin/nologin wake

WORKDIR /app

COPY --from=builder /install /usr/local
COPY backend/*.py ./
COPY backend/api/ ./api/
# Миграции живут в образе: `alembic upgrade head` выполняет одноразовый контейнер
# migrate, тому нужны и alembic.ini, и каталог versions. Без них деплой поднимает
# код, которому нечем создать схему.
COPY backend/alembic.ini ./
COPY backend/alembic/ ./alembic/

RUN mkdir -p /app/data && chown -R wake:wake /app

USER wake

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT:-8000}/ready" || exit 1

CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT:-8000}"]
