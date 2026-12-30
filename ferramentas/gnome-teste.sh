# GNOME Shell isolado e sem tela, para testar sem mexer na sessão nem nos arquivos de verdade.
# Usa um HOME de mentira; a extensão de lá é um atalho para este repositório.
#
#   source ferramentas/gnome-teste.sh     (em um terminal só para isso: troca o HOME)
#   start; shot tela; click 300 200; drag 100 100 600 400; key 0xff1b; word texto; errs; stop
#
# "shot NOME" salva $T/NOME.png. "key" recebe códigos keysym (0xff1b é Esc, 0xff0d é Enter).
# Mudou extension.js ou lib/? Use stop e start.
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export T="${T:-${TMPDIR:-/tmp}/gnome-teste}" SIZE="${SIZE:-1366x768}"
UUIDS=(ondas@victorhumberto01.github.io)
mkdir -p "$T"/{run,home/.cache,home/.config,home/.local/share/gnome-shell/extensions,home/Desk/Fotos}; chmod 700 "$T" "$T/run"
for u in "${UUIDS[@]}"; do ln -sfn "$REPO/$u" "$T/home/.local/share/gnome-shell/extensions/$u"; glib-compile-schemas "$REPO/$u/schemas"; done
echo 'XDG_DESKTOP_DIR="$HOME/Desk"' > "$T/home/.config/user-dirs.dirs"; echo teste > "$T/home/Desk/notas.txt"
export EXT="[$(printf "'%s'," "${UUIDS[@]}" | sed 's/,$//')]"
cat > "$T/ev.py" <<'P'
import sys
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
ok, out = bus.call_sync('org.gnome.Shell', '/org/gnome/Shell', 'org.gnome.Shell', 'Eval',
                        GLib.Variant('(s)', (sys.argv[1],)), None, 0, 10000).unpack()
print(out if ok else f'ERRO {out}')
P
cat > "$T/run.sh" <<'P'
gsettings set org.gnome.shell welcome-dialog-last-shown-version 99
gsettings set org.gnome.desktop.interface enable-hot-corners false
gsettings set org.gnome.desktop.media-handling automount false
gsettings set org.gnome.shell enabled-extensions "$EXT"
echo "$DBUS_SESSION_BUS_ADDRESS" > "$T/bus"
exec gnome-shell --headless --unsafe-mode --no-x11 --virtual-monitor "$SIZE" > "$T/shell.log" 2>&1
P
export HOME="$T/home" XDG_CONFIG_HOME="$T/home/.config" XDG_DATA_HOME="$T/home/.local/share" \
    XDG_CACHE_HOME="$T/home/.cache" XDG_RUNTIME_DIR="$T/run" WAYLAND_DISPLAY= DISPLAY=
ev() { python3 "$T/ev.py" "$1"; }
start() {
    (unset DBUS_SESSION_BUS_ADDRESS; setsid dbus-run-session bash "$T/run.sh" > /dev/null 2>&1 &)
    sleep 13; export DBUS_SESSION_BUS_ADDRESS=$(cat "$T/bus")
    ev "Main.overview.hide(); {const seat = global.stage.context.get_backend().get_default_seat(); globalThis.P = seat.create_virtual_device(0); globalThis.K = seat.create_virtual_device(1);} globalThis.now = () => GLib.get_monotonic_time(); 1" > /dev/null; sleep 2
}
stop() { ev "global.context.terminate(); 1" > /dev/null; sleep 2; pkill -f "$T/home/.local/share/gnome-shell/extensions/"; rm -f "$T/bus"; }
shot() { ev "(async () => {const {default: Shell} = await import('gi://Shell'); const {default: Gio} = await import('gi://Gio'); const f = Gio.File.new_for_path('$T/$1.png').replace(null, false, 0, null); await new Shell.Screenshot().screenshot(true, f); f.close(null);})(); 1" > /dev/null; sleep 1.5; echo "$T/$1.png"; }
move() { ev "P.notify_absolute_motion(now(), $1, $2); 1" > /dev/null; sleep 0.15; }
button() { ev "P.notify_button(now(), $1, $2); 1" > /dev/null; sleep 0.1; }
click() { move "$1" "$2"; button "${3:-1}" 1; button "${3:-1}" 0; sleep "${4:-0.7}"; }
drag() { move "$1" "$2"; button 1 1; for i in 1 2 3 4 5 6 7 8; do move $(($1 + ($3 - $1) * i / 8)) $(($2 + ($4 - $2) * i / 8)); done; sleep 0.4; button 1 0; sleep 1; }
key() { ev "K.notify_keyval(now(), $1, 1); K.notify_keyval(now(), $1, 0); 1" > /dev/null; sleep 0.3; }
word() { for ((i = 0; i < ${#1}; i++)); do key "$(printf '0x%x' "'${1:i:1}")"; done; }
errs() { grep -aiE 'JS |CRIT|Gtk-W|Error|\.js:' "$T/shell.log" | grep -av 'Shell-Message\|a11y\|geoloc' | cut -c1-250 | tail -"${1:-12}"; }
