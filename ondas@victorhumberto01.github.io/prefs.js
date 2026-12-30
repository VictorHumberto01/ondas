import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class OndasPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const boxes = [['left', _('Left')], ['center', _('Center')], ['right', _('Right')]];
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: _('Panel')});

        const position = new Adw.ComboRow({
            title: _('Position'),
            subtitle: _('Area of the panel where the pill appears'),
            model: Gtk.StringList.new(boxes.map(([, name]) => name)),
            selected: boxes.findIndex(([id]) => id === settings.get_string('panel-box')),
        });
        position.connect('notify::selected', () =>
            settings.set_string('panel-box', boxes[position.selected][0]));
        group.add(position);

        for (const [key, title, subtitle] of [
            ['show-title', _('Show track title'), _('Displays the title between the cover and the waves')],
            ['hide-when-paused', _('Hide when paused'), _('The pill only appears while something is playing')],
        ]) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        }

        page.add(group);
        window.add(page);
    }
}
