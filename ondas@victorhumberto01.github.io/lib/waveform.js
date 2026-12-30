import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

export const BARS = 6;
// Graves no centro e agudos nas pontas
const ORDER = [4, 2, 0, 1, 3, 5];

export const Waveform = GObject.registerClass(
class OndasWaveform extends St.DrawingArea {
    _init() {
        super._init({
            style_class: 'ondas-waveform',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._levels = new Float32Array(BARS);
        this._settleId = 0;
        this.connect('destroy', () => this._stopSettling());
    }

    setLevels(levels) {
        this._stopSettling();
        this._levels.set(levels);
        this.queue_repaint();
    }

    // Recolhe as barras até virarem pontos
    settle() {
        if (this._settleId || this._levels.every(l => l === 0))
            return;
        this._settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
            let moving = false;
            for (let i = 0; i < BARS; i++) {
                this._levels[i] *= 0.7;
                if (this._levels[i] < 0.02)
                    this._levels[i] = 0;
                else
                    moving = true;
            }
            this.queue_repaint();
            if (moving)
                return GLib.SOURCE_CONTINUE;
            this._settleId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopSettling() {
        if (this._settleId)
            GLib.source_remove(this._settleId);
        this._settleId = 0;
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const slot = width / (BARS + (BARS - 1) * 0.6);
        const radius = slot / 2;

        cr.setSourceColor(this.get_theme_node().get_foreground_color());
        for (let i = 0; i < BARS; i++) {
            const x = radius + i * slot * 1.6;
            const half = (height / 2 - radius) * this._levels[ORDER[i]];
            cr.newSubPath();
            cr.arc(x, height / 2 - half, radius, Math.PI, 0);
            cr.arc(x, height / 2 + half, radius, 0, Math.PI);
            cr.closePath();
        }
        cr.fill();
        cr.$dispose();
    }
});
