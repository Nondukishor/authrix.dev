# Disposable MIT KDC used by scripts/kerberos_regression.py.
FROM debian:bookworm-slim

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      krb5-kdc \
      krb5-admin-server \
      krb5-config \
    && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh

EXPOSE 88/tcp 88/udp
ENTRYPOINT ["/entrypoint.sh"]
