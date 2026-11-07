#!/bin/sh
# Disposable MIT KDC. Passwords come from the environment and are never printed.
set -eu
REALM=${REALM:-TEST.LOCAL}
MASTER_PW=$(cat /work/master)
rm -f /work/master
install -d -m 0700 /etc/krb5kdc /var/lib/krb5kdc /work
cat > /etc/krb5.conf <<EOF
[libdefaults]
  default_realm = ${REALM}
  dns_lookup_kdc = false
  dns_lookup_realm = false
  rdns = false
  udp_preference_limit = 1
[realms]
  ${REALM} = {
    kdc = 127.0.0.1
    admin_server = 127.0.0.1
  }
EOF
cat > /etc/krb5kdc/kdc.conf <<EOF
[kdcdefaults]
  kdc_ports = 88
  kdc_tcp_ports = 88
[realms]
  ${REALM} = {
    acl_file = /etc/krb5kdc/kadm5.acl
    max_life = 2m
    max_renewable_life = 0
    supported_enctypes = aes256-cts-hmac-sha1-96 aes128-cts-hmac-sha1-96
  }
EOF
printf '*/admin@%s *\n' "$REALM" > /etc/krb5kdc/kadm5.acl
kdb5_util create -s -r "$REALM" -P "$MASTER_PW"
kadmin.local -q "addprinc -randkey HTTP/host.docker.internal@${REALM}"
kadmin.local -q "addprinc -randkey HTTP/wrong.example@${REALM}"
kadmin.local -q "addprinc -randkey svc/host.docker.internal@${REALM}"
kadmin.local -q "addprinc -randkey alice@${REALM}"
kadmin.local -q "ktadd -k /work/http.keytab HTTP/host.docker.internal@${REALM}"
kadmin.local -q "ktadd -k /work/alice.keytab alice@${REALM}"
kadmin.local -q "ktadd -k /work/svc.keytab svc/host.docker.internal@${REALM}"
chmod 0644 /work/*.keytab
exec krb5kdc -n

