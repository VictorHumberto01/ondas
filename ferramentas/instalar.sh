#!/bin/bash
# Instala ou atualiza a extensão deste repositório para o usuário atual.
# Uso: ferramentas/instalar.sh
set -e
cd "$(dirname "$0")/.."
uuid="ondas@victorhumberto01.github.io"
destino="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
mkdir -p "$destino"
rm -rf "${destino:?}/$uuid"
cp -r "$uuid" "$destino/"
glib-compile-schemas --strict "$destino/$uuid/schemas"
echo "$uuid instalada"
echo "Saia da sessão e entre de novo. Depois, ative com: gnome-extensions enable $uuid"
