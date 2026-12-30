import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Cover} from './lib/cover.js';
import {Players} from './lib/mpris.js';
import {PlayerView} from './lib/playerView.js';
import {Spectrum} from './lib/spectrum.js';
import {BARS, Waveform} from './lib/waveform.js';

const Indicator = GObject.registerClass(
class OndasIndicator extends PanelMenu.Button {
    _init(settings) {
        super._init(0.5, _('Media'));
        this.add_style_class_name('ondas-indicator');
        this._settings = settings;

        this._cover = new Cover('ondas-pill-cover', 14);
        this._title = new St.Label({
            style_class: 'ondas-pill-title',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._waveform = new Waveform();

        const pill = new St.BoxLayout({
            style_class: 'ondas-pill',
            y_align: Clutter.ActorAlign.CENTER,
        });
        pill.add_child(this._cover);
        pill.add_child(this._title);
        pill.add_child(this._waveform);
        this.add_child(pill);

        this._players = new Players();
        this._view = new PlayerView(this._players, () => this.menu.close());
        this.menu.box.add_style_class_name('ondas-menu');
        this.menu.box.add_child(this._view);
        this.menu.connect('open-state-changed', (_m, open) => this._view.setOpen(open));

        this._spectrum = new Spectrum(BARS, levels => {
            this._waveform.setLevels(levels);
            if (this.menu.isOpen)
                this._view.waveform.setLevels(levels);
        });

        this._players.connect('changed', () => this._sync());
        this._players.connect('seeked', (_p, position) => this._view.setPosition(position));
        this._settings.connectObject('changed', () => this._sync(), this);
        St.Settings.get().connectObject('notify::enable-animations', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const player = this._players.active;
        const playing = !!player?.playing;
        this.visible = !!player &&
            (playing || this.menu.isOpen || !this._settings.get_boolean('hide-when-paused'));

        if (player) {
            this._cover.update(player.artUrl, player.appIcon);
            this._title.text = player.title;
            this.accessible_name = _('Media: %s').format(player.title);
        }
        this._title.visible = this._settings.get_boolean('show-title');
        this._view.update(player);

        // Só escuta o áudio enquanto algo toca
        if (playing && St.Settings.get().enable_animations) {
            this._spectrum.start();
        } else {
            this._spectrum.stop();
            this._waveform.settle();
            this._view.waveform.settle();
        }
    }

    _onDestroy() {
        this._spectrum.stop();
        this._players.destroy();
        this._settings.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        super._onDestroy();
    }
});

export default class OndasExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settings.connectObject('changed::panel-box', () => {
            this._indicator?.destroy();
            this._create();
        }, this);
        this._create();
    }

    _create() {
        this._indicator = new Indicator(this._settings);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0,
            this._settings.get_string('panel-box'));
    }

    disable() {
        this._settings.disconnectObject(this);
        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }
}
