# Ondas

Extensão para o GNOME Shell 51: mídia na barra superior, com ondas do áudio real e um player com o visual da libadwaita que abre com um clique. Segue o idioma do sistema: português, espanhol e, nos demais, inglês.

![Ondas](docs/ondas.png)

## Instalação

Precisa do GNOME Shell 51 no Wayland e do PipeWire. No Fedora:

```bash
sudo dnf install pipewire-utils
```

```bash
ferramentas/instalar.sh
```

Saia da sessão, entre de novo e ative:

```bash
gnome-extensions enable ondas@victorhumberto01.github.io
```

## Licença

[GPL-2.0-or-later](LICENSE).
