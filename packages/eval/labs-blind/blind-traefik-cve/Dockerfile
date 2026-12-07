ARG TRAEFIK_VERSION=v3.7.17

FROM traefik:${TRAEFIK_VERSION} AS traefik

FROM tomcat:10.1.62-jdk21-temurin-noble AS build
WORKDIR /build
COPY src ./src
RUN mkdir -p webapp/WEB-INF/classes \
 && cp -a src/main/webapp/. webapp/ \
 && find src/main/java -name '*.java' -print0 \
    | xargs -0 javac -cp /usr/local/tomcat/lib/servlet-api.jar -d webapp/WEB-INF/classes

FROM tomcat:10.1.62-jre21-temurin-noble

RUN apt-get update \
 && apt-get install -y --no-install-recommends apache2-utils \
 && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 10001 lab

COPY --from=traefik /usr/local/bin/traefik /usr/local/bin/traefik
RUN chmod 0755 /usr/local/bin/traefik

RUN rm -rf /usr/local/tomcat/webapps /usr/local/tomcat/webapps.dist
COPY --from=build /build/webapp /usr/local/tomcat/webapps/ROOT

RUN sed -i 's/port="8080"/port="8081" address="127.0.0.1"/' /usr/local/tomcat/conf/server.xml

COPY traefik/traefik.yml /etc/traefik/traefik.yml
COPY traefik/dynamic.yml.tmpl /etc/traefik/dynamic.yml.tmpl
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh \
 && chown -R lab:lab /usr/local/tomcat /etc/traefik /home/lab

USER lab
EXPOSE 8080 9090
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=3 \
  CMD curl -fsS --noproxy '*' http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
