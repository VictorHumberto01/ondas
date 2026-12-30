import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

const PREFIX = 'org.mpris.MediaPlayer2.';
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

const RootProxy = Gio.DBusProxy.makeProxyWrapper(`
<node><interface name="org.mpris.MediaPlayer2">
  <method name="Raise"/>
  <property name="CanRaise" type="b" access="read"/>
  <property name="Identity" type="s" access="read"/>
  <property name="DesktopEntry" type="s" access="read"/>
</interface></node>`);

const PlayerProxy = Gio.DBusProxy.makeProxyWrapper(`
<node><interface name="${PLAYER_IFACE}">
  <method name="Next"/>
  <method name="Previous"/>
  <method name="PlayPause"/>
  <method name="Seek"><arg direction="in" type="x"/></method>
  <method name="SetPosition">
    <arg direction="in" type="o"/><arg direction="in" type="x"/>
  </method>
  <signal name="Seeked"><arg type="x"/></signal>
  <property name="PlaybackStatus" type="s" access="read"/>
  <property name="LoopStatus" type="s" access="readwrite"/>
  <property name="Shuffle" type="b" access="readwrite"/>
  <property name="Metadata" type="a{sv}" access="read"/>
  <property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/>
  <property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/>
  <property name="CanSeek" type="b" access="read"/>
</interface></node>`);

const text = value => typeof value === 'string' ? value : '';

class Player extends Signals.EventEmitter {
    constructor(busName) {
        super();
        this.busName = busName;
        this.lastPlayed = 0;
        this._cancellable = new Gio.Cancellable();
        this._init().catch(e => {
            if (!this._cancellable.is_cancelled())
                console.warn(`Ondas: ${busName}: ${e.message}`);
        });
    }

    async _init() {
        const flags = Gio.DBusProxyFlags.DO_NOT_AUTO_START;
        const make = Proxy => Proxy.newAsync(Gio.DBus.session, this.busName, PATH,
            this._cancellable, flags);
        const [root, player] = await Promise.all([make(RootProxy), make(PlayerProxy)]);
        if (this._cancellable.is_cancelled())
            return;
        this._root = root;
        this._player = player;
        this._changedId = player.connect('g-properties-changed', () => this._changed());
        this._rootChangedId = root.connect('g-properties-changed', () => this._changed());
        this._seekedId = player.connectSignal('Seeked', (_p, _s, [position]) =>
            this.emit('seeked', Number(position)));
        this._changed();
    }

    _changed() {
        if (this.playing)
            this.lastPlayed = GLib.get_monotonic_time();
        this.emit('changed');
    }

    get _metadata() {
        return this._player?.Metadata ?? {};
    }

    _meta(key) {
        try {
            return this._metadata[key]?.deepUnpack();
        } catch {
            return undefined;
        }
    }

    get usable() {
        return !!this._player && this._player.PlaybackStatus !== 'Stopped' &&
            (!!this._player.CanPlay || this.playing);
    }

    get playing() {
        return this._player?.PlaybackStatus === 'Playing';
    }

    get title() {
        return text(this._meta('xesam:title')) || this.appName;
    }

    get artist() {
        const artist = this._meta('xesam:artist');
        return Array.isArray(artist)
            ? artist.filter(a => typeof a === 'string' && a).join(', ')
            : text(artist);
    }

    get artUrl() {
        return text(this._meta('mpris:artUrl'));
    }

    get length() {
        const length = Number(this._meta('mpris:length') ?? 0);
        return Number.isFinite(length) && length > 0 ? length : 0;
    }

    get trackKey() {
        return `${this._meta('mpris:trackid')}|${this.title}|${this.artist}`;
    }

    get app() {
        const id = this._root?.DesktopEntry;
        return id ? Shell.AppSystem.get_default().lookup_app(`${id}.desktop`) : null;
    }

    get appName() {
        return this.app?.get_name() || this._root?.Identity || _('Media');
    }

    get appIcon() {
        return this.app?.get_icon() ?? new Gio.ThemedIcon({name: 'audio-x-generic-symbolic'});
    }

    get canNext() {
        return !!this._player?.CanGoNext;
    }

    get canPrevious() {
        return !!this._player?.CanGoPrevious;
    }

    get canToggle() {
        return this.playing ? !!this._player?.CanPause : !!this._player?.CanPlay;
    }

    get canSeek() {
        return !!this._player?.CanSeek && this.length > 0;
    }

    // null quando o aplicativo não oferece o recurso
    get shuffle() {
        return this._player?.Shuffle ?? null;
    }

    get loop() {
        return this._player?.LoopStatus ?? null;
    }

    _call(method, ...args) {
        this._player?.[`${method}Async`](...args).catch(e =>
            console.debug(`Ondas: ${method}: ${e.message}`));
    }

    playPause() {
        this._call('PlayPause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    _set(name, variant) {
        this._player?.g_connection.call(this.busName, PATH,
            'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', [PLAYER_IFACE, name, variant]),
            null, Gio.DBusCallFlags.NONE, -1, this._cancellable, (c, res) => {
                try {
                    c.call_finish(res);
                } catch (e) {
                    console.debug(`Ondas: ${name}: ${e.message}`);
                }
            });
    }

    toggleShuffle() {
        this._set('Shuffle', new GLib.Variant('b', !this.shuffle));
    }

    cycleLoop() {
        const next = {None: 'Playlist', Playlist: 'Track', Track: 'None'}[this.loop] ?? 'None';
        this._set('LoopStatus', new GLib.Variant('s', next));
    }

    // A posição não é avisada por sinal: precisa ser perguntada
    getPosition() {
        return new Promise(resolve => {
            if (!this._player) {
                resolve(null);
                return;
            }
            this._player.g_connection.call(this.busName, PATH,
                'org.freedesktop.DBus.Properties', 'Get',
                new GLib.Variant('(ss)', [PLAYER_IFACE, 'Position']),
                new GLib.VariantType('(v)'), Gio.DBusCallFlags.NONE, 1000,
                this._cancellable, (c, res) => {
                    try {
                        const position = Number(c.call_finish(res).recursiveUnpack()[0]);
                        resolve(Number.isFinite(position) ? position : null);
                    } catch {
                        resolve(null);
                    }
                });
        });
    }

    async seekTo(position) {
        const target = Math.round(Math.clamp(position, 0, this.length));
        const track = this._meta('mpris:trackid');
        if (typeof track === 'string' && GLib.Variant.is_object_path(track)) {
            this._call('SetPosition', track, target);
            return;
        }
        const current = await this.getPosition();
        if (current !== null)
            this._call('Seek', target - Math.round(current));
    }

    raise() {
        if (this.app)
            this.app.activate();
        else if (this._root?.CanRaise)
            this._root.RaiseAsync().catch(() => {});
    }

    destroy() {
        this._cancellable.cancel();
        if (this._player) {
            this._player.disconnect(this._changedId);
            this._player.disconnectSignal(this._seekedId);
            this._root.disconnect(this._rootChangedId);
        }
        this._player = null;
        this._root = null;
        this.disconnectAll();
    }
}

export class Players extends Signals.EventEmitter {
    constructor() {
        super();
        this._players = new Map();
        this._pinned = null;
        this._cancellable = new Gio.Cancellable();
        this._watchId = Gio.DBus.session.signal_subscribe('org.freedesktop.DBus',
            'org.freedesktop.DBus', 'NameOwnerChanged', '/org/freedesktop/DBus',
            PREFIX.slice(0, -1), Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE,
            (_c, _s, _p, _i, _n, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (oldOwner)
                    this._remove(name);
                if (newOwner)
                    this._add(name);
            });
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListNames', null, new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE, -1, this._cancellable, (c, res) => {
                try {
                    const [names] = c.call_finish(res).deepUnpack();
                    names.filter(n => n.startsWith(PREFIX)).forEach(n => this._add(n));
                } catch (e) {
                    if (!this._cancellable.is_cancelled())
                        console.warn(`Ondas: ${e.message}`);
                }
            });
    }

    _add(name) {
        // O playerctld só repete outro player
        if (this._players.has(name) || name === `${PREFIX}playerctld`)
            return;
        const player = new Player(name);
        let wasPlaying = false;
        player.connect('changed', () => {
            // Quem começa a tocar assume o lugar do escolhido à mão
            if (player.playing && !wasPlaying && this._pinned !== player)
                this._pinned = null;
            wasPlaying = player.playing;
            this.emit('changed');
        });
        player.connect('seeked', (_p, position) => {
            if (player === this.active)
                this.emit('seeked', position);
        });
        this._players.set(name, player);
    }

    _remove(name) {
        const player = this._players.get(name);
        if (!player)
            return;
        this._players.delete(name);
        if (this._pinned === player)
            this._pinned = null;
        player.destroy();
        this.emit('changed');
    }

    get list() {
        return [...this._players.values()].filter(p => p.usable);
    }

    get active() {
        const list = this.list;
        if (this._pinned && list.includes(this._pinned))
            return this._pinned;
        list.sort((a, b) => b.playing - a.playing || b.lastPlayed - a.lastPlayed);
        return list[0] ?? null;
    }

    pin(player) {
        this._pinned = player;
        this.emit('changed');
    }

    destroy() {
        this._cancellable.cancel();
        Gio.DBus.session.signal_unsubscribe(this._watchId);
        this._players.forEach(p => p.destroy());
        this._players.clear();
        this.disconnectAll();
    }
}
