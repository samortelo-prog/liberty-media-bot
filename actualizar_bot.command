#!/bin/bash
# Doble clic: prueba el bot (opcional) y sube los cambios a GitHub.
# Railway se actualiza solo después de subir.
cd "$(dirname "$0")" || exit 1

read -r -p "¿Quieres probar el bot antes de subirlo? (s/n): " probar
if [[ "$probar" =~ ^[sS] ]]; then
  echo "Escribe como cliente. Para terminar la prueba: Ctrl+C"
  trap ':' INT
  node probar_chat.js
  trap - INT
  echo
fi

read -r -p "¿Subir los cambios a Railway ahora? (s/n): " subir
if [[ "$subir" =~ ^[sS] ]]; then
  if git push origin main; then
    echo "✅ Subido. Railway se actualiza en 1 o 2 minutos."
  else
    echo "❌ No se pudo subir. Copia este texto y pásaselo a Claude."
  fi
else
  echo "No se subió nada."
fi
read -r -p "Presiona Enter para cerrar."
