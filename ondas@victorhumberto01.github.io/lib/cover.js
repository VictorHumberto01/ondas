import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

const MAX_BYTES = 8 * 1024 * 1024;

// Capa do álbum com cantos arredondados; sem capa, mostra o ícone do aplicativo.
export const Cover = GObject.registerClass(
class OndasCover extends St.Bin {
    _init(styleClass, iconSize) {
        super._init({
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            icon_size: iconSize,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
        });
        this.child = this._icon;
        this._url = null;
        this.connect('destroy', () => this._cancellable?.cancel());
    }

    update(url, fallback) {
        this._icon.gicon = fallback;
        if (url === this._url)
            return;
        this._url = url;
        this._cancellable?.cancel();
        this._cancellable = new Gio.Cancellable();
        this._load(url, this._cancellable).catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                console.debug(`Ondas: capa: ${e.message}`);
                this._show(null);
            }
        });
    }

    _show(path) {
        this.style = path
            ? `background-image: url("${GLib.filename_to_uri(path, null)}"); background-size: cover;`
            : null;
        this._icon.visible = !path;
    }

    async _load(url, cancellable) {
        if (!url) {
            this._show(null);
            return;
        }
        const source = Gio.File.new_for_uri(url);
        if (source.is_native()) {
            this._show(source.query_exists(null) ? source.get_path() : null);
            return;
        }

        // Capa da internet (Spotify, por exemplo): guarda uma cópia no cache
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ondas']);
        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, url, -1);
        const target = Gio.File.new_for_path(GLib.build_filenamev([dir, name]));
        if (!target.query_exists(null)) {
            this._show(null);
            const data = await new Promise((resolve, reject) => {
                source.load_contents_async(cancellable, (f, res) => {
                    try {
                        resolve(f.load_contents_finish(res)[1]);
                    } catch (e) {
                        reject(e);
                    }
                });
            });
            if (data.length > MAX_BYTES)
                throw new Error('imagem grande demais');
            GLib.mkdir_with_parents(dir, 0o700);
            await new Promise((resolve, reject) => {
                target.replace_contents_bytes_async(new GLib.Bytes(data), null, false,
                    Gio.FileCreateFlags.PRIVATE, cancellable, (f, res) => {
                        try {
                            resolve(f.replace_contents_finish(res));
                        } catch (e) {
                            reject(e);
                        }
                    });
            });
        }
        if (!cancellable.is_cancelled())
            this._show(target.get_path());
    }
});
