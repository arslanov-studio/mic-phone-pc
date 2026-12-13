FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 DATA_DIR=/data
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && groupadd -g 10001 studio && useradd -u 10001 -g studio -M studio && mkdir /data && chown studio:studio /data
COPY server.py .
COPY public ./public
RUN chmod -R a+rX /app
USER 10001:10001
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --retries=5 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3000/healthz',timeout=3)"
CMD ["python","server.py"]
