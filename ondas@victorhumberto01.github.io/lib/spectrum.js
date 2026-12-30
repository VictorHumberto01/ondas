// Lê o áudio que está saindo do computador (pw-record no monitor da saída
// padrão) e o transforma em níveis de 0 a 1 por faixa de frequência.
// O som só passa pela memória: nada é gravado em disco.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const RATE = 16000;
const FFT_SIZE = 1024;
const READ_BYTES = 32768;
const MIN_FREQ = 60;
const MAX_FREQ = 7000;
const FLOOR_DB = -72;
const RANGE_DB = 34;
const MAX_RETRIES = 5;
// Cada quadro faz o GNOME redesenhar a barra: 25 por segundo bastam
const FRAME_US = 36000;

export class Spectrum {
    constructor(bands, onLevels) {
        this._bands = bands;
        this._onLevels = onLevels;
        this._samples = new Float32Array(FFT_SIZE);
        this._re = new Float32Array(FFT_SIZE);
        this._im = new Float32Array(FFT_SIZE);
        this._levels = new Float32Array(bands);
        this._window = Float32Array.from({length: FFT_SIZE},
            (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT_SIZE - 1)));
        this._cos = Float32Array.from({length: FFT_SIZE / 2},
            (_, i) => Math.cos(2 * Math.PI * i / FFT_SIZE));
        this._sin = Float32Array.from({length: FFT_SIZE / 2},
            (_, i) => Math.sin(2 * Math.PI * i / FFT_SIZE));

        // Limites logarítmicos das faixas, em posições da FFT
        this._edges = Array.from({length: bands + 1}, (_, i) => {
            const freq = MIN_FREQ * (MAX_FREQ / MIN_FREQ) ** (i / bands);
            return Math.max(1, Math.round(freq * FFT_SIZE / RATE));
        });
        for (let i = 1; i <= bands; i++)
            this._edges[i] = Math.max(this._edges[i], this._edges[i - 1] + 1);

        this._retries = 0;
        this._retryId = 0;
        this._lastFrame = 0;
        this._proc = null;
    }

    get running() {
        return this._proc !== null || this._retryId !== 0;
    }

    start() {
        if (this.running)
            return;
        this._retries = 0;
        this._spawn();
    }

    stop() {
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
        this._proc?.send_signal(15);
        this._proc = null;
        this._samples.fill(0);
        this._levels.fill(0);
        this._peak = FLOOR_DB;
    }

    _spawn() {
        this._peak = FLOOR_DB;
        let proc;
        try {
            // Sem o stdbuf, o pw-record só entrega o som a cada 128 ms
            proc = Gio.Subprocess.new([
                'stdbuf', '-o0', 'pw-record', '--raw',
                '-P', '{ stream.capture.sink=true node.name=ondas media.name=Ondas }',
                '--rate', `${RATE}`, '--channels', '1', '--format', 's16',
                '--latency', '32ms', '-',
            ], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            console.warn(`Ondas: não foi possível ler o áudio: ${e.message}`);
            return;
        }
        this._proc = proc;
        this._cancellable = new Gio.Cancellable();
        this._read(proc, proc.get_stdout_pipe(), this._cancellable).catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`Ondas: ${e.message}`);
        });
    }

    async _read(proc, stream, cancellable) {
        try {
            while (!cancellable.is_cancelled()) {
                // Pede um bloco grande: se o Shell atrasar, o acumulado vem de
                // uma vez e só o trecho mais recente é usado.
                // eslint-disable-next-line no-await-in-loop
                const bytes = await new Promise((resolve, reject) => {
                    stream.read_bytes_async(READ_BYTES, GLib.PRIORITY_DEFAULT_IDLE,
                        cancellable, (s, res) => {
                            try {
                                resolve(s.read_bytes_finish(res));
                            } catch (e) {
                                reject(e);
                            }
                        });
                });
                if (cancellable.is_cancelled())
                    return;
                if (bytes.get_size() === 0)
                    break;
                this._retries = 0;
                this._push(bytes.toArray());
                const now = GLib.get_monotonic_time();
                if (now - this._lastFrame < FRAME_US)
                    continue;
                this._lastFrame = now;
                this._analyze();
                this._onLevels(this._levels);
            }
        } finally {
            stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
        }

        // O pw-record terminou sozinho (PipeWire reiniciado, por exemplo)
        if (this._proc !== proc)
            return;
        this._proc = null;
        if (this._retries++ >= MAX_RETRIES)
            return;
        this._retryId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            this._retryId = 0;
            this._spawn();
            return GLib.SOURCE_REMOVE;
        });
    }

    _push(data) {
        const count = Math.min(data.length >> 1, FFT_SIZE);
        const start = (data.length >> 1) - count;
        this._samples.copyWithin(0, count);
        const base = FFT_SIZE - count;
        for (let i = 0; i < count; i++) {
            const at = (start + i) * 2;
            const value = data[at] | (data[at + 1] << 8);
            this._samples[base + i] = (value > 32767 ? value - 65536 : value) / 32768;
        }
    }

    _fft() {
        const {_re: re, _im: im} = this;
        for (let i = 0, j = 0; i < FFT_SIZE; i++) {
            re[j] = this._samples[i] * this._window[i];
            im[j] = 0;
            let bit = FFT_SIZE >> 1;
            while (j & bit) {
                j ^= bit;
                bit >>= 1;
            }
            j |= bit;
        }
        for (let size = 2; size <= FFT_SIZE; size <<= 1) {
            const half = size >> 1;
            const step = FFT_SIZE / size;
            for (let i = 0; i < FFT_SIZE; i += size) {
                for (let k = 0; k < half; k++) {
                    const c = this._cos[k * step];
                    const s = -this._sin[k * step];
                    const a = i + k;
                    const b = a + half;
                    const tr = re[b] * c - im[b] * s;
                    const ti = re[b] * s + im[b] * c;
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
            }
        }
    }

    _analyze() {
        this._fft();
        const db = [];
        for (let band = 0; band < this._bands; band++) {
            let max = 0;
            for (let i = this._edges[band]; i < this._edges[band + 1]; i++)
                max = Math.max(max, this._re[i] ** 2 + this._im[i] ** 2);
            // 4/N compensa a janela; agudos ganham um reforço de 3 dB por faixa
            db.push(10 * Math.log10(max * (4 / FFT_SIZE) ** 2 + 1e-12) + band * 3);
        }

        // O teto acompanha a música, para que faixas baixas também se mexam
        const loudest = Math.max(...db);
        this._peak = Math.max(loudest, this._peak - 0.15, FLOOR_DB + RANGE_DB);

        for (let band = 0; band < this._bands; band++) {
            const target = Math.clamp((db[band] - this._peak + RANGE_DB) / RANGE_DB, 0, 1);
            const speed = target > this._levels[band] ? 0.65 : 0.28;
            this._levels[band] += (target - this._levels[band]) * speed;
        }
    }
}
