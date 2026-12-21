FROM node:22-alpine
WORKDIR /app

# El contexto de build es la raiz del repositorio (ver docker-compose.yml),
# para poder copiar tambien la carpeta datos/.
COPY app/package*.json ./
RUN npm ci

COPY app/tsconfig.json ./
COPY app/src ./src
COPY app/test ./test
COPY app/sql ./sql
COPY datos /datos

ENV RUTA_DATOS=/datos
ENV NODE_ENV=production

RUN npm run build

EXPOSE 3000
CMD ["npm", "start"]
