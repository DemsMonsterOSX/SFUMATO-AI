#!/usr/bin/env bash
# Install and configure the Mosquitto broker for the Meraki MV cameras on the dashboard VM (Debian).
# Run by scripts/gcp_mqtt.ps1. Idempotent: the CA and server certificate are created once and then kept,
# because the CA file is uploaded by hand in the Meraki dashboard.
# Usage: mqtt-setup.sh <env-file>   with BROKER_HOST, BROKER_IP, CAMERA_PASSWORD, SUB_PASSWORD
set -euo pipefail
. "$1"
: "${BROKER_HOST:?}" "${BROKER_IP:?}" "${CAMERA_PASSWORD:?}" "${SUB_PASSWORD:?}"

if ! command -v mosquitto >/dev/null || ! command -v mosquitto_sub >/dev/null; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mosquitto mosquitto-clients >/dev/null
fi

C=/etc/mosquitto/certs
sudo mkdir -p "$C"
if ! sudo test -f "$C/server.crt"; then
  sudo openssl req -x509 -newkey rsa:3072 -nodes -keyout "$C/ca.key" -out "$C/ca.crt" -days 825 -subj "/CN=SFUMATO MQTT CA" 2>/dev/null
  sudo openssl req -newkey rsa:3072 -nodes -keyout "$C/server.key" -out "$C/server.csr" -subj "/CN=$BROKER_HOST" 2>/dev/null
  printf 'subjectAltName=DNS:%s,IP:%s\n' "$BROKER_HOST" "$BROKER_IP" | sudo tee "$C/san.ext" >/dev/null
  sudo openssl x509 -req -in "$C/server.csr" -CA "$C/ca.crt" -CAkey "$C/ca.key" -CAcreateserial -out "$C/server.crt" -days 825 -extfile "$C/san.ext" 2>/dev/null
fi
sudo chown mosquitto:mosquitto "$C/server.key" "$C/server.crt" "$C/ca.crt"
sudo chmod 600 "$C/server.key"

# two accounts: the cameras may only publish, SFUMATO may only read
sudo rm -f /etc/mosquitto/passwd
sudo touch /etc/mosquitto/passwd
sudo mosquitto_passwd -b /etc/mosquitto/passwd meraki "$CAMERA_PASSWORD"
sudo mosquitto_passwd -b /etc/mosquitto/passwd sfumato "$SUB_PASSWORD"
printf 'user meraki\ntopic write /merakimv/#\ntopic write merakimv/#\n\nuser sfumato\ntopic read /merakimv/#\ntopic read merakimv/#\n' | sudo tee /etc/mosquitto/acl >/dev/null
sudo chown mosquitto:mosquitto /etc/mosquitto/passwd /etc/mosquitto/acl
sudo chmod 600 /etc/mosquitto/passwd /etc/mosquitto/acl

sudo tee /etc/mosquitto/conf.d/sfumato.conf >/dev/null <<'CONF'
allow_anonymous false
password_file /etc/mosquitto/passwd
acl_file /etc/mosquitto/acl
# cameras, from the Internet (the cloud firewall limits the source addresses)
listener 8883
cafile /etc/mosquitto/certs/ca.crt
certfile /etc/mosquitto/certs/server.crt
keyfile /etc/mosquitto/certs/server.key
tls_version tlsv1.2
# SFUMATO backend, same machine only
listener 1883 127.0.0.1
CONF
sudo systemctl enable mosquitto >/dev/null 2>&1
sudo systemctl restart mosquitto
sleep 2
systemctl is-active mosquitto
echo "-----CA-----"
sudo cat "$C/ca.crt"
