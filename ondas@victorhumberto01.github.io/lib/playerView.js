import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {Cover} from './cover.js';
import {Waveform} from './waveform.js';

function formatTime(us) {
    const total = Math.max(0, Math.floor(us / 1e6));
    const pad = n => `${n}`.padStart(2, '0');
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    return hours
        ? `${hours}:${pad(minutes)}:${pad(total % 60)}`
        : `${minutes}:${pad(total % 60)}`;
}

function iconButton(icon, name, styleClass, onClick) {
    const button = new St.Button({
        style_class: `ondas-button ${styleClass}`,
        accessible_name: name,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: icon}),
    });
    button.connect('clicked', onClick);
    return button;
}

function label(styleClass, props = {}) {
    const actor = new St.Label({style_class: styleClass, ...props});
    actor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return actor;
}

function setEnabled(button, enabled) {
    button.reactive = enabled;
    button.can_focus = enabled;
}

export const PlayerView = GObject.registerClass(
class OndasPlayerView extends St.BoxLayout {
    _init(players, closeMenu) {
        super._init({
            style_class: 'ondas-player',
            orientation: Clutter.Orientation.VERTICAL,
        });
        this._players = players;
        this._closeMenu = closeMenu;
        this._player = null;
        this._open = false;
        this._pollId = 0;
        this._seekId = 0;
        this._dragging = false;
        this._syncing = false;
        this._position = 0;

        this._buildHeader();
        this._buildProgress();
        this._buildControls();
        this._others = new St.BoxLayout({
            style_class: 'ondas-others',
            orientation: Clutter.Orientation.VERTICAL,
        });
        this.add_child(this._others);

        this.connect('destroy', () => {
            this._stopPolling();
            this._cancelSeek();
        });
    }

    _buildHeader() {
        this._cover = new Cover('ondas-cover', 40);
        this._title = label('ondas-title');
        this._artist = label('ondas-artist');
        this._app = label('ondas-app');
        const texts = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'ondas-texts',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        texts.add_child(this._app);
        texts.add_child(this._title);
        texts.add_child(this._artist);

        this.waveform = new Waveform();
        this.waveform.add_style_class_name('ondas-waveform-large');

        const content = new St.BoxLayout({style_class: 'ondas-header-content', x_expand: true});
        content.add_child(this._cover);
        content.add_child(texts);
        content.add_child(this.waveform);

        this._header = new St.Button({
            style_class: 'ondas-header',
            can_focus: true,
            x_expand: true,
            child: content,
        });
        this._header.connect('clicked', () => {
            this._player?.raise();
            this._closeMenu();
        });
        this.add_child(this._header);
    }

    _buildProgress() {
        this._slider = new Slider(0);
        this._slider.accessible_name = _('Track position');
        this._slider.connect('drag-begin', () => {
            this._dragging = true;
            this._cancelSeek();
        });
        this._slider.connect('drag-end', () => {
            this._dragging = false;
            this._commitSeek();
        });
        this._slider.connect('notify::value', () => {
            if (this._syncing || !this._player)
                return;
            this._position = this._slider.value * this._player.length;
            this._syncTimes();
            // Teclado e rolagem não têm "soltar": espera o movimento parar
            if (!this._dragging) {
                this._cancelSeek();
                this._seekId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                    this._seekId = 0;
                    this._commitSeek();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });

        this._elapsed = new St.Label({style_class: 'ondas-time', x_expand: true});
        this._total = new St.Label({style_class: 'ondas-time'});
        const times = new St.BoxLayout({x_expand: true});
        times.add_child(this._elapsed);
        times.add_child(this._total);

        this._progress = new St.BoxLayout({
            style_class: 'ondas-progress',
            orientation: Clutter.Orientation.VERTICAL,
        });
        this._progress.add_child(this._slider);
        this._progress.add_child(times);
        this.add_child(this._progress);
    }

    _buildControls() {
        this._shuffle = iconButton('media-playlist-shuffle-symbolic', _('Shuffle'),
            'ondas-toggle', () => this._player?.toggleShuffle());
        this._previous = iconButton('media-skip-backward-symbolic', _('Previous'),
            'ondas-skip', () => this._player?.previous());
        this._play = iconButton('media-playback-start-symbolic', _('Play'),
            'ondas-play', () => this._player?.playPause());
        this._next = iconButton('media-skip-forward-symbolic', _('Next'),
            'ondas-skip', () => this._player?.next());
        this._loop = iconButton('media-playlist-repeat-symbolic', _('Repeat'),
            'ondas-toggle', () => this._player?.cycleLoop());

        const controls = new St.BoxLayout({
            style_class: 'ondas-controls',
            x_align: Clutter.ActorAlign.CENTER,
        });
        [this._shuffle, this._previous, this._play, this._next, this._loop]
            .forEach(b => controls.add_child(b));
        this.add_child(controls);
    }

    setOpen(open) {
        this._open = open;
        if (!open) {
            this._cancelSeek();
            this._dragging = false;
        }
        this._syncPolling();
    }

    update(player) {
        const changedTrack = player?.busName !== this._player?.busName ||
            player?.trackKey !== this._trackKey;
        this._player = player;
        this._trackKey = player?.trackKey;
        if (!player) {
            this._syncPolling();
            return;
        }
        if (changedTrack) {
            this._cancelSeek();
            this.setPosition(0);
        }

        this._cover.update(player.artUrl, player.appIcon);
        this._app.text = player.appName;
        this._title.text = player.title;
        this._artist.text = player.artist;
        this._artist.visible = !!player.artist;
        this._header.accessible_name = _('Open %s: %s').format(player.appName, player.title);

        this._play.child.icon_name = player.playing
            ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._play.accessible_name = player.playing ? _('Pause') : _('Play');
        setEnabled(this._play, player.canToggle);
        setEnabled(this._previous, player.canPrevious);
        setEnabled(this._next, player.canNext);

        this._shuffle.visible = player.shuffle !== null;
        this._shuffle.checked = !!player.shuffle;
        this._loop.visible = player.loop !== null;
        this._loop.checked = player.loop !== null && player.loop !== 'None';
        this._loop.child.icon_name = player.loop === 'Track'
            ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic';

        this._progress.visible = player.length > 0;
        this._slider.reactive = player.canSeek;
        this._slider.can_focus = player.canSeek;
        this._syncTimes();
        this._syncOthers();
        this._syncPolling();
    }

    _syncOthers() {
        const others = this._players.list.filter(p => p !== this._player);
        this._others.visible = others.length > 0;
        const key = others.map(p => `${p.busName}|${p.title}|${p.playing}`).join('\n');
        if (key === this._othersKey)
            return;
        this._othersKey = key;
        this._others.destroy_all_children();
        for (const player of others) {
            const row = new St.BoxLayout({style_class: 'ondas-row-content', x_expand: true});
            row.add_child(new St.Icon({
                gicon: player.appIcon,
                style_class: 'ondas-row-icon',
                y_align: Clutter.ActorAlign.CENTER,
            }));
            row.add_child(label('ondas-row-title', {
                text: player.title,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            if (player.playing) {
                row.add_child(new St.Icon({
                    icon_name: 'audio-volume-high-symbolic',
                    style_class: 'ondas-row-state',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            const button = new St.Button({
                style_class: 'ondas-row',
                can_focus: true,
                x_expand: true,
                accessible_name: _('Control %s: %s').format(player.appName, player.title),
                child: row,
            });
            button.connect('clicked', () => this._players.pin(player));
            this._others.add_child(button);
        }
    }

    setPosition(position) {
        if (this._dragging || this._seekId)
            return;
        this._position = position;
        const length = this._player?.length ?? 0;
        this._syncing = true;
        this._slider.value = length ? Math.clamp(position / length, 0, 1) : 0;
        this._syncing = false;
        this._syncTimes();
    }

    _syncTimes() {
        this._elapsed.text = formatTime(this._position);
        this._total.text = formatTime(this._player?.length ?? 0);
    }

    _commitSeek() {
        this._player?.seekTo(this._position).catch(logError);
    }

    _cancelSeek() {
        if (this._seekId)
            GLib.source_remove(this._seekId);
        this._seekId = 0;
    }

    async _refreshPosition() {
        const player = this._player;
        const position = await player?.getPosition();
        if (this._open && player && player === this._player && typeof position === 'number')
            this.setPosition(position);
    }

    // Só pergunta a posição com o player aberto
    _syncPolling() {
        if (!this._open || !this._player) {
            this._stopPolling();
            return;
        }
        this._refreshPosition();
        if (!this._player.playing) {
            this._stopPolling();
        } else if (!this._pollId) {
            this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._refreshPosition();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stopPolling() {
        if (this._pollId)
            GLib.source_remove(this._pollId);
        this._pollId = 0;
    }
});
