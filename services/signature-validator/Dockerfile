FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml .
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B package
FROM eclipse-temurin:17-jre-jammy
RUN useradd --system --uid 10001 --create-home validator
WORKDIR /app
COPY --from=build /build/target/signature-validator-1.0.0.jar /app/validator.jar
USER validator
ENV PORT=8080
EXPOSE 8080
CMD ["java","-Xmx256m","-jar","/app/validator.jar"]
