FROM node:26-alpine AS web
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
COPY internal ./internal
COPY web/embed.go ./web/
COPY --from=web /src/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /fjordscope .

FROM gcr.io/distroless/static:nonroot
COPY --from=build /fjordscope /fjordscope
EXPOSE 8080
ENTRYPOINT ["/fjordscope"]
CMD ["-listen=:8080", "-config=/etc/fjordscope/fjordscope.yml"]
