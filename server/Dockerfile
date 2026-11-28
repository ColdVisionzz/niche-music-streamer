FROM node:24-alpine AS test
WORKDIR /app
COPY . .
RUN node --test

# Copying from the test stage makes the tests a required step of every build.
FROM node:24-alpine
WORKDIR /app
COPY --from=test /app /app
CMD ["node", "main.ts"]
