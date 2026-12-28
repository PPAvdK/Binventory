#!/usr/bin/env bash
# Installeert BinScan als service op de Raspberry Pi.
# Gebruik (vanuit deze map):  ./install.sh
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
USER_NAME="${SUDO_USER:-$USER}"

echo "→ Pakketten installeren"
sudo apt-get update -qq
sudo apt-get install -y python3-evdev python3-gpiozero

echo "→ $USER_NAME toegang geven tot scanner (input) en GPIO"
sudo usermod -aG input "$USER_NAME"
getent group gpio >/dev/null && sudo usermod -aG gpio "$USER_NAME" || true

if [ ! -f "$DIR/.env" ]; then
  cp "$DIR/binscan.env.example" "$DIR/.env"
  chmod 600 "$DIR/.env"
  echo
  echo "!! Vul nu $DIR/.env in (BINSCAN_URL en INVENTORY_KEY) en start dit script opnieuw."
  exit 0
fi

echo "→ Service installeren"
sed -e "s#__USER__#$USER_NAME#g" -e "s#__DIR__#$DIR#g" "$DIR/binscan.service" \
  | sudo tee /etc/systemd/system/binscan.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now binscan.service

echo
echo "✓ Klaar. Bekijk wat er gebeurt met:  journalctl -u binscan -f"
