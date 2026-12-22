<p align="center">
  <img src="assets/icon.png" width="132" alt="Aura Recorder" />
</p>

<h1 align="center">Aura Recorder</h1>

<p align="center">
  <strong>Gravador de tela elegante com liquid glass para Windows 11 e Linux.</strong><br />
  Vídeo nítido, áudio cristalino e uma interface que você sente.
</p>

<p align="center">
  <a href="https://github.com/ronney13/aura-recorder/releases"><img alt="Windows 11" src="https://img.shields.io/badge/Windows%2011-dispon%C3%ADvel-8b5cf6?style=flat-square&logo=windows11&logoColor=white" /></a>
  <img alt="Linux estável" src="https://img.shields.io/badge/Linux-est%C3%A1vel-22d3ee?style=flat-square&logo=linux&logoColor=white" />
  <img alt="Licença MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-f472b6?style=flat-square" />
  <img alt="Electron" src="https://img.shields.io/badge/Electron-45-2b2e3a?style=flat-square&logo=electron&logoColor=9feaf9" />
</p>

---

## O que é

O **Aura Recorder** é um gravador de tela para desktop com uma interface translúcida e luminosa: aurora animada ao fundo, painéis de vidro com blur, bordas com brilho e microinterações suaves.

Grave a tela inteira, uma janela ou só um pedaço da tela - com a sua webcam em um balão elegante, cenas com transição, microfone e áudio do sistema. Tudo é processado **localmente**: nenhuma gravação sai do seu computador.

## Recursos

### Captura de vídeo
- **Tela inteira ou janela específica**, com miniaturas ao vivo para escolher a fonte.
- **Região da tela**: arraste sobre a prévia para gravar apenas a área escolhida.
- **Qualidades**: HD 720p, Full HD 1080p (30/60 fps) e 4K 30 fps.
- **Gravação em streaming para o disco**: gravações longas não estouram a memória.
- Pausar e retomar a qualquer momento.
- Contagem regressiva configurável (0, 3, 5 ou 10 segundos).
- **Parada automática** após 5, 10, 30 ou 60 minutos (opcional).

### Áudio
- **Microfone + áudio do sistema** mixados com ganho equilibrado.
  - Windows: captura loopback nativa do sistema.
  - Linux: captura da saída via fonte de monitor do PipeWire/PulseAudio.
- Escolha do dispositivo de microfone.
- **Volumes independentes** do microfone e do áudio do sistema.
- **Realce de voz** (compressor + corte de graves).
- **Silenciar / reativar o microfone** durante a gravação.
- **Medidor de áudio ao vivo** durante a gravação.

### Webcam e cenas
- **Webcam em balão** redimensionável: pequena, média ou grande.
- Posição em qualquer um dos **4 cantos** - ou **livre**: arraste o balão com o mouse na cena personalizada.
- **Formato** (cantos arredondados ou círculo), **espelhamento** e **filtros de cor** (P&B, quente, frio, suave).
- **Molduras**: clara, de vidro ou nenhuma. Sombra ligável/desligável.
- **Cenas**: Tela · Tela + câmera · Lado a lado · Câmera · Livre.
- **Cenas salvas** com nome: guarde um layout e reaplique quando quiser.
- **Transições**: crossfade, fade preto, deslizar, cortina ou zoom (450 ms), com atalhos `1`-`5`.
- **Zoom da tela** (100-300%) com ponto de foco clicável.
- **Filtros da tela** (vibrante, suave, alto contraste, preto e branco) e **vinheta**.
- **Título e tempo de gravação** sobrepostos ao vídeo (opcional).

### Depois de gravar
- **Galeria integrada** com prévia, duração, tamanho, data e busca por nome.
- Player embutido.
- **Conversão para MP4** com FFmpeg (embutido no app, com fallback para o FFmpeg do sistema).
- **Extração de áudio em MP3** direto da galeria.
- Excluir, mostrar na pasta e abrir a pasta de gravações.

- **Minimizar ao gravar**: a janela sai da gravação e volta ao parar.
- **Atalhos durante a gravação**: `M` mudo, `+`/`-` zoom, `1`-`5` cenas.

### Interface
- Liquid glass: aurora animada, blur, bordas luminosas e transições suaves.
- Tema escuro, tipografia do sistema, janela sem moldura com controles próprios.
- Atalhos globais: `Ctrl+Shift+R` grava/para, `Ctrl+Shift+P` pausa/retoma.

## Plataformas

| Plataforma | Status | Formato |
| --- | --- | --- |
| **Windows 11** (x64) | ✅ Estável | Instalador `.exe` (NSIS) e `.msi` |
| **Ubuntu / Debian** e derivadas | ✅ Estável | `.deb` e AppImage |
| **Fedora / RHEL / openSUSE** | ✅ Estável | `.rpm` |
| **Arch Linux** | ✅ Estável | pacote `pacman` |
| **Flatpak** (universal) | ✅ Estável | `.flatpak` |

> **Wayland**: a fonte de captura é escolhida pelo agregador do sistema (portal PipeWire) - o Aura abre o seletor do próprio desktop na hora de gravar. Em X11, o Aura usa o seletor interno dele. Atalhos globais podem não funcionar no Wayland, dependendo do desktop.
>
> No Linux, o áudio do sistema é capturado pela fonte de monitor do PipeWire/PulseAudio.

## Download

- **Windows**: pegue o instalador mais recente na página de [Releases](https://github.com/ronney13/aura-recorder/releases) (`Aura-Recorder-1.7.0-x64-Setup.exe` ou o `.msi`).
- **Ubuntu / Debian e derivadas**: `aura-recorder_1.7.0_amd64.deb` (instale com `sudo apt install ./aura-recorder_1.7.0_amd64.deb`) ou o AppImage universal `Aura Recorder-1.7.0.AppImage`.
- **Fedora / RHEL / openSUSE**: `aura-recorder-1.7.0.x86_64.rpm` (`sudo dnf install ./aura-recorder-1.7.0.x86_64.rpm`).
- **Arch Linux**: `aura-recorder-1.7.0-1-x86_64.pkg.tar.xz` (`sudo pacman -U aura-recorder-1.7.0-1-x86_64.pkg.tar.xz`).
- **Flatpak**: `Aura-Recorder-1.7.0.flatpak` (`flatpak install ./Aura-Recorder-1.7.0.flatpak`).

> Os instaladores ainda não são assinados digitalmente - o SmartScreen do Windows pode pedir confirmação na primeira execução.

## Como usar

1. Abra o Aura Recorder.
2. Escolha a tela ou janela (aba **Telas** / **Janelas**).
3. Opcional: clique em **Região** para recortar uma área específica.
4. Ligue **Microfone**, **Áudio do sistema** e **Câmera** como quiser.
5. Clique no botão de gravar. Durante a gravação use os chips para trocar de cena.
6. Ao parar, a gravação aparece na **Galeria** - onde você pode reproduzir, converter para MP4 ou excluir.

As gravações ficam em `Vídeos/Aura Recorder` (ou na pasta escolhida em Ajustes).

## Tecnologia

- **Electron 45** (processo principal + renderer isolado com `contextBridge`).
- **Captura**: `desktopCapturer` + `getDisplayMedia` (Chromium/WebRTC).
- **Gravação**: `MediaRecorder` (WebM VP8/VP9 + Opus) com chunks enviados por IPC e escritos em disco.
- **Áudio**: Web Audio API (mixagem de microfone, sistema e monitor).
- **Cenas/região/webcam**: composição em Canvas 2D.
- **MP4**: FFmpeg (`ffmpeg-static`), com fallback para o FFmpeg do sistema.
- **Empacotamento**: electron-builder (NSIS, MSI, AppImage, deb, rpm, pacman, Flatpak).

## Desenvolvimento

```bash
npm install
npm start
```

Requer Node.js 20+.

### Gerar os ícones

```bash
npm run icons
```

### Windows

```bash
npm run dist:win       # NSIS .exe + .msi
npm run dist:win:exe   # somente NSIS
npm run dist:win:msi   # somente MSI
```

Artefatos em `dist/`.

### Linux (Ubuntu, Fedora, Arch)

Pacotes Linux precisam ser gerados **no Linux** (o `.deb`/`.rpm` dependem do `fpm`; o AppImage e o Flatpak dependem das ferramentas do sistema).

```bash
sudo apt install -y ruby ruby-dev rpm build-essential   # Ubuntu
npm install
npm run dist:linux    # AppImage + deb + rpm + pacman
```

### Flatpak

Duas opções:

```bash
# A. Pelo electron-builder (Linux, com flatpak e flatpak-builder instalados)
npm run dist:flatpak
```

```bash
# B. Manifesto standalone (flatpak/com.aura.recorder.yml)
flatpak install flathub org.freedesktop.Platform//25.08 org.freedesktop.Sdk//25.08
flatpak install flathub org.electronjs.Electron2.BaseApp//25.08
npx electron-builder --linux dir
flatpak-builder --user --install --force-clean build-flatpak flatpak/com.aura.recorder.yml
flatpak run com.aura.recorder
```

### Estrutura

```
aura-recorder/
├─ electron/
│  ├─ main.js            # janela, captura, IPC, biblioteca, FFmpeg
│  └─ preload.js         # ponte segura (contextBridge)
├─ src/
│  ├─ index.html         # telas, modais e sprite de ícones
│  ├─ styles/            # base (tokens, aurora, vidro) + componentes
│  └─ js/
│     ├─ app.js          # bootstrap e navegação
│     ├─ recorder.js     # captura, mixagem, cenas e MediaRecorder
│     ├─ record.js       # tela de gravação
│     ├─ library.js      # galeria, player, conversão e exclusão
│     ├─ settings.js     # preferências
│     ├─ store.js        # estado e persistência
│     └─ ui.js           # helpers de DOM, toasts e modal
├─ scripts/generate-icons.mjs
├─ flatpak/              # manifesto Flatpak standalone
├─ build/                # ícones gerados (PNG/ICO)
└─ electron-builder.yml
```

### Teste rápido sem abrir janela

```powershell
$env:AURA_SMOKE="1"; .\node_modules\.bin\electron.cmd .
```

Carrega a interface real em uma janela oculta e verifica erros de console, o DOM montado, o fluxo de gravação via IPC e a conversão FFmpeg.

## Privacidade

- Todas as gravações, ajustes e índices ficam no seu computador.
- Nenhuma telemetria, nenhuma conta, nenhuma nuvem.
- A webcam só é ativada quando você inicia uma gravação.
- O app pede permissão de captura ao próprio Electron; no Linux/Wayland o portal do sistema também pode pedir confirmação.

## Licença

MIT © 2026 Aura Recorder. Veja [LICENSE](LICENSE).

> Feito com calma - e com uma aurora ao fundo.
