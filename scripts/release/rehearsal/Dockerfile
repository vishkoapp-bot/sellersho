FROM python:3.12-alpine
RUN apk add --no-cache postgresql-client
WORKDIR /app
COPY app.py /app/server
CMD ["python", "/app/server"]
