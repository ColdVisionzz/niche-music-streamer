FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG GIT_COMMIT=unknown
RUN npm test && GIT_COMMIT=$GIT_COMMIT npm run build

FROM alpine:3.22
COPY --from=build /app/dist /dist
# Replace the shared volume's contents with this build, then exit.
CMD ["sh", "-c", "rm -rf /out/* && cp -r /dist/. /out/"]
