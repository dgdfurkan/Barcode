#!/bin/bash
# Jet Barkod Terminal Köprüsü: çift tıklayınca başlar, pencere açık kaldıkça çalışır.
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js bulunamadı. https://nodejs.org adresinden LTS sürümünü kurup bu dosyayı yeniden aç."
  read -r -p "Kapatmak için Enter'a bas." _
  exit 1
fi
node kopru.js
read -r -p "Köprü kapandı. Kapatmak için Enter'a bas." _
