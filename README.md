<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/logo/mark-on-dark.svg" />
    <img src="assets/branding/logo/mark.svg" alt="Portable AI Studio logo" width="120" height="120" />
  </picture>
</p>

<h1 align="center">Portable AI Studio</h1>

<p align="center">
  <strong>A premium, zero-configuration local AI studio and offline GUI for Stable Diffusion (Image Generation), LLMs (Chat), Whisper (Speech-to-Text), and Kokoro (Text-to-Speech) that works directly with the files on your computer. Browse your folders, attach any file, and get answers without anything leaving your machine. Powered by hardware-accelerated GPU and NPU execution on Windows, Linux, and macOS.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Offline-100%25-green?style=for-the-badge&logo=offline" alt="100% Offline" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux%20%7C%20macOS-blue?style=for-the-badge" alt="Platforms" />
  <img src="https://img.shields.io/badge/License-MIT-orange?style=for-the-badge" alt="License" />
</p>

<p align="center">
  🎥 <strong>Watch the Setup & Demo Video:</strong> <a href="https://youtu.be/yeFvP3SWMak">https://youtu.be/yeFvP3SWMak</a>
</p>

<p align="center">
  <a href="https://youtu.be/yeFvP3SWMak">
    <img src="https://img.youtube.com/vi/yeFvP3SWMak/maxresdefault.jpg" alt="Uncensored AI Studio Video Tutorial" width="800" style="border-radius: 8px;" />
  </a>
</p>

---

## <a id="screenshots"></a>📸 Screenshots

<p align="center">
  <img src="docs/screenshots/chat.jpg" alt="Offline chat with a local LLM" width="900" />
  <br />
  <sub><strong>Chat</strong> with local LLMs about your own files, fully offline</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/images.jpg" alt="Image generation with Stable Diffusion" />
      <br /><sub><strong>Images:</strong> Stable Diffusion generation and gallery</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/transcribe.jpg" alt="Speech to text with Whisper" />
      <br /><sub><strong>Transcribe:</strong> speech to text with Whisper</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/voice.jpg" alt="Text to speech with Kokoro" />
      <br /><sub><strong>Voice:</strong> natural text to speech with Kokoro</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/models.jpg" alt="Built-in model manager" />
      <br /><sub><strong>Models:</strong> browse and download models in one click</sub>
    </td>
  </tr>
</table>

---


## 📖 Table of Contents
* [Screenshots](#screenshots)
* [What is Portable AI Studio?](#what-is-uncensored-ai-studio)
* [Key Features](#key-features)
* [Chat With Your Files](#chat-with-your-files)
* [Memory, Learning & Research](#memory-learning-research)
* [Command Line (CLI)](#command-line)
* [Workspace & Engine Architecture](#workspace-architecture)
* [Supported Models](#supported-models)
* [Folder Architecture](#folder-architecture)
* [Getting Started](#getting-started)
  * [Windows Setup](#windows-setup)
  * [Linux Setup](#linux-setup)
  * [macOS Setup](#macos-setup)
* [Hardware Compatibility & Acceleration](#hardware-compatibility-acceleration)
* [Troubleshooting & FAQ](#troubleshooting-faq)
* [Building From Source](#building-from-source)
* [Licensing](#licensing)

---

## <a id="what-is-uncensored-ai-studio"></a>📖 What is Portable AI Studio?

**Portable AI Studio** is a completely offline, zero-setup, self-contained AI studio for Windows, Linux, and macOS. Unlike cloud-based AI systems, it runs entirely on your own hardware with no censorship, tracking, subscriptions, or login requirements.

It brings local AI to the files you already have: open any document, spreadsheet, slide deck, recording, image, archive or code file from your own folders and work with it in a private chat. It does this through four local AI capabilities in one high-performance desktop interface:
1. **🎨 Image Generation (Stable Diffusion):** Generate and edit high-quality images offline using `.safetensors`, `.gguf`, or `.ckpt` model weights.
2. **💬 Text Chat (LLMs):** Converse privately with open-source language models (GGUF format) powered by official, high-performance `llama.cpp` backends. Browse your computer's files from inside the chat and attach any file type: documents become text, images go to vision models, and recordings are transcribed.
3. **🎙️ Speech-to-Text (Whisper):** Transcribe voice recordings and speech to text in real-time with an integrated `whisper.cpp` engine.
4. **🗣️ Text-to-Speech (Kokoro TTS):** Convert text outputs into highly natural, lifelike vocal audio offline using the `Kokoro-82M` ONNX model.

---

## <a id="key-features"></a>🌟 Key Features

*   **Private & Offline by Default:** Everything runs locally, with no telemetry, cloud logging or API keys. The internet is only used when you turn on web search, start a research job or ask it to learn a link.
*   **Learns and Remembers:** Remembers facts you tell it, keeps what it reads on the web, learns pages and files you give it, and researches topics on its own. Every chat draws on that knowledge, stored on your computer.
*   **Works With Your Local Files:** A built-in file browser opens your Home, Desktop, Documents, Downloads and external drives, so you can attach files without uploading them anywhere.
*   **Attach Any File Type:** PDF, Word, Excel, PowerPoint, OpenDocument, EPUB, RTF, notebooks, ZIP archives, code, images, audio and video are all accepted, by button, drag-and-drop or paste.
*   **Full Command Line:** Chat with files, research topics, generate images, transcribe and speak from the terminal with `./studio`, and pipe text in and out of your scripts.
*   **Zero-Install Portability:** Entire runtime (Node.js, models, GPU backends) is self-contained. Zero global system environment changes.
*   **Auto-Configured Acceleration:** Auto-detects hardware specs to load CUDA (Nvidia), ROCm (AMD), Vulkan (Intel/AMD/NVIDIA), Metal (macOS), or OpenVINO (Intel NPU) backends.
*   **Integrated Model Manager:** Paste Hugging Face URLs to download weights directly, or drag-and-drop local weights to import them.
*   **Live Performance Monitor:** Track CPU, RAM, GPU, and VRAM utilization in real-time directly inside the web UI.
*   **Local Output Gallery:** Saves generated images side-by-side with prompt parameters and metadata JSON files.

---

## <a id="chat-with-your-files"></a>📂 Chat With Your Files

Text Chat is built to work with the files on your computer.

**Ways to add files**
*   **Folder button:** opens an in-app browser of your computer, with shortcuts to Home, Desktop, Documents, Downloads and mounted drives, a path bar you can paste into, a filter, and multi-select. **System dialog…** opens your operating system's own picker instead.
*   **+ button:** the browser's standard upload dialog.
*   **Drag and drop** files onto the message box, or **paste** them.

**What the model receives**

| File | Handled as |
| :--- | :--- |
| Images (PNG, JPEG, WebP, GIF, BMP, AVIF, ICO) | Image input for vision models (models with an `mmproj` file); otherwise a short description |
| PDF | Text, page by page (scanned PDFs have no text to extract) |
| Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`) | Text; spreadsheets as CSV per sheet, slides with speaker notes |
| OpenDocument (`.odt`, `.ods`, `.odp`), EPUB, RTF, Jupyter notebooks | Text |
| ZIP archives | A list of the files inside plus the contents of any text files |
| Code, Markdown, CSV, JSON, logs, subtitles and any other text file | Text, detected by content even without a file extension |
| Audio and video | A transcript, when a Whisper speech model is installed |
| Anything else | The file's name, type and size, plus any readable text inside it |

Each request is fitted to the loaded model's context size before it is sent. Earlier messages are dropped first, then attached text is cut, with a note telling the model what was removed. Your question is always kept. To include more of a large file, reload the model with a larger context size in Settings. Each attachment is also capped at 200,000 characters. Files are read by the local server and never leave your computer.

> [!NOTE]
> Browsing your computer's files only works from the computer running the studio. The server refuses these requests from other websites and from other devices, even when the studio is shared on your network with `UAIS_HOST=0.0.0.0`.

---

## <a id="memory-learning-research"></a>🧠 Memory, Learning & Research

The studio builds up its own knowledge base as you use it, and every chat draws on it. The model itself isn't retrained: what it learns is stored as searchable text in `app/knowledge/` on your computer, and the most relevant parts are added to each request automatically.

**How it learns**

| Source | How |
| :--- | :--- |
| **Memories** | Say *"remember that I live in Lisbon"* or *"from now on, answer in metric units"* in a chat, or add facts on the **Knowledge** page. Memories are short facts that every chat can see. |
| **Web searches** | With **Web** on, the pages a chat reads are kept, so later questions can use them without searching again. |
| **Links** | Paste a link on the Knowledge page to learn a web page, or a PDF, Word, Excel, PowerPoint or EPUB file online. |
| **Files** | Add files from your computer on the Knowledge page. Every format chat accepts works, and recordings are transcribed. |
| **Research** | Give it a topic. The loaded model plans several searches, reads the most relevant pages, takes notes on each and writes a cited overview. The notes and the overview are all kept. |

**How chats use it**

*   Each message is matched against the knowledge base (BM25 keyword search, which needs no extra model). Only passages that clearly relate to the question are added, along with your memories, within the room the model's context has left.
*   Answers cite what they used as `[K1]`, `[K2]` and so on, and list those sources under the reply. Web results are numbered `[1]`, `[2]`.
*   The **Memory** button next to **Web** in the message box turns this off for a chat. In the CLI, use `--no-knowledge` or `/memory off`.

**The Knowledge page** (in the sidebar) lists your memories and everything learned, with filters and a viewer. You can forget any item, start research and follow its progress, and turn off keeping web pages or saving "remember that…" requests.

> [!NOTE]
> Research takes a minute or more per page, depending on your computer, because the model reads and summarizes each page. Web search uses DuckDuckGo, with DuckDuckGo Lite and Wikipedia as fallbacks. If searches are rate-limited, wait a few minutes. Like local files, the knowledge base is only available to the app on this computer. Other websites and devices can't read it, and chats from them don't use it.

---

## <a id="command-line"></a>⌨️ Command Line (CLI)

Everything the studio does is also available from a terminal, with the `studio` command in the project folder (`studio.bat` on Windows). The CLI talks to the running studio, so start it first with `./mac.sh`, `./linux.sh` or `windows.bat`. Models, settings, the image gallery and voice outputs are shared with the web UI.

```bash
./studio status                                   # what is loaded
./studio models                                   # installed models, plus ones you can download
./studio load text qwen --ctx 16384               # load a model by name (any unique part of it)

./studio chat                                     # interactive chat; type /help inside
./studio chat "Summarize this" -f report.pdf -f budget.xlsx
cat notes.md | ./studio chat "Turn this into a to-do list"
git diff | ./studio chat                          # piped text alone becomes the message

./studio image "a lighthouse at dusk, oil painting" -o lighthouse.png
./studio transcribe meeting.m4a -o meeting.txt
./studio speak "Your build finished" --voice af_bella --play
./studio download speech base.en                  # with a progress bar
./studio extract slides.pptx                      # show the text a file turns into

./studio research "how heat pumps work" --pages 6 # research a topic into the knowledge base
./studio learn https://example.com/guide.pdf notes.docx
./studio remember "I prefer metric units"
./studio knowledge search "heat pump efficiency" # see what chats will find
```

*   **Attach any file** with `-f` (repeatable). The CLI handles files the same way as the web chat (PDF, Office, OpenDocument, EPUB, ZIP, code, images for vision models, audio and video transcribed), and fits each request to the model's context in the same way.
*   **Interactive chat** keeps the conversation and supports `/attach <files>`, `/web`, `/memory`, `/remember <fact>`, `/learn <url|file>`, `/think`, `/system`, `/model`, `/clear` and `/save chat.md`. Ctrl-C stops a reply in progress.
*   **Knowledge**: `studio knowledge` lists everything learned, `studio memories` lists memories, `studio forget <id>` deletes either, and `studio knowledge settings` turns automatic learning on or off. Ctrl-C during `studio research` stops it and keeps what it has learned so far.
*   **Audio input**: WAV at any sample rate is converted automatically, and macOS converts M4A, MP3, AIFF and others with its built-in tools. On Linux and Windows, other formats need `ffmpeg`.
*   **Scripting**: `status` and `models` accept `--json`. Errors go to stderr with a non-zero exit code, and `-o` saves results to a file.
*   Run `./studio help` for every command and option.

### Running the launcher

The project folder has two launchers: `studio` for macOS and Linux, and `studio.bat` for Windows. Both use the Node.js runtime that `./mac.sh`, `./linux.sh` or `windows.bat` installs in `app/tools/`, so run the studio's setup once and nothing else is needed. If that runtime isn't there, they use the Node.js on your `PATH` instead.

| System | From the project folder | From anywhere |
|---|---|---|
| **macOS** (zsh or bash) | `./studio help` | `mkdir -p ~/bin && ln -s "$PWD/studio" ~/bin/studio`, then add `export PATH="$HOME/bin:$PATH"` to `~/.zshrc` |
| **Linux** | `./studio help` | `mkdir -p ~/.local/bin && ln -s "$PWD/studio" ~/.local/bin/studio` (`~/.local/bin` is on the `PATH` in most distributions) |
| **Windows** (Command Prompt) | `studio help` | Add the project folder to your user `PATH` (see below), then open a new terminal |
| **Windows** (PowerShell) | `.\studio help` | Same as Command Prompt; after that, plain `studio help` works |

*   **Use a symlink, not a copy**, on macOS and Linux. The launcher follows symlinks back to the project folder, but a copied `studio` can't find the rest of the CLI.
*   **Windows `PATH`**: open *Settings → System → About → Advanced system settings → Environment Variables*, edit `Path` under your user variables and add the project folder. Or run this in PowerShell from the project folder:
    ```powershell
    [Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$PWD", "User")
    ```
*   **Folder names** with spaces, parentheses or `&` work, and so do file names with them. Quote them as usual: `studio chat "Sum this up" -f "My Files/Q3 (final).xlsx"`.
*   **Other port or machine**: set `STUDIO_URL` before running. That's `STUDIO_URL=http://127.0.0.1:1420 ./studio status` on macOS and Linux, `set STUDIO_URL=http://127.0.0.1:1420` in Command Prompt, and `$env:STUDIO_URL = "http://127.0.0.1:1420"` in PowerShell.
*   **Exit codes** come through to the shell, to PowerShell's `$LASTEXITCODE` and to scripts: `0` on success, `1` on an error, such as when the studio isn't running.
*   **"Node.js was not found"** means the studio's setup hasn't been run yet. Run `./mac.sh`, `./linux.sh` or `windows.bat` once, or install Node.js 20 or newer.

---

## <a id="workspace-architecture"></a>⚙️ Workspace & Engine Architecture

To avoid exhausting system RAM or VRAM, text and image engines are mutually exclusive by default. You can switch between workspaces inside the UI:

*   **Image Generation Workspace:** Uses a dedicated `stable-diffusion.cpp` backend node. Model weights are stored in `app/models/`.
*   **Text Chat Workspace:** Uses a portable `llama.cpp` server backend. Model weights (.gguf) are stored in `app/llm-models/`. A small Qwen2.5 Coder starter model can be downloaded directly from the Text Chat panel. Files you attach are read through the local server and converted in the browser before they reach the model.
*   **Speech Worker (Whisper):** Runs a localized `whisper-cli` process to convert your vocal input to text.
*   **Audio Output (Kokoro TTS):** Utilizes `kokoro-js` locally on the server side to read responses in natural voices.

---

## <a id="supported-models"></a>Supported Models

The app is designed around single-file local models that can be loaded directly by the bundled backend engines.

### Image generation

| Model type | Supported | Put files in | Notes |
| :--- | :--- | :--- | :--- |
| Stable Diffusion 1.5 checkpoints | Yes | `app/models/` | Best compatibility. Use `.safetensors` or `.ckpt` files. |
| SDXL checkpoints | Yes | `app/models/` | Supported as single-file checkpoints. Requires more RAM/VRAM than SD 1.5. |
| Single-file SD/SDXL GGUF checkpoints | Limited | `app/models/` | Only complete single-file checkpoints are supported. |
| OpenVINO image model folders | Intel NPU only | `app/openvino-models/` | Download from the Model Manager after running the OpenVINO setup. |
| CoreML image models | Apple Silicon only | `app/models/` | Requires macOS on Apple Silicon and the CoreML setup path. |
| Flux, HiDream, Hunyuan, Wan, Qwen Image, Z-Image workflows | No | N/A | These usually require separate diffusion, VAE, and text encoder files and are not one-click checkpoint loads in this app. |
| LoRA, ControlNet, VAE-only, text-encoder-only, or diffusion-only files | No | N/A | Companion files are not loaded as standalone image models. |

Known-good image models available from the Model Manager:

| Name | Filename | Type | Approx. size | Recommended use |
| :--- | :--- | :--- | :--- | :--- |
| Juggernaut XL v9 Lightning | `Juggernaut_RunDiffusionPhoto2_Lightning_4Steps.safetensors` | SDXL | 7.1 GB | High-quality photorealism on mid/high tier machines. |
| DreamShaper XL Lightning | `DreamShaperXL_Lightning.safetensors` | SDXL | 6.9 GB | General SDXL images, fantasy, renders, and illustration. |
| DreamShaper 8 | `DreamShaper_8_pruned.safetensors` | SD 1.5 | 2.1 GB | Faster, lower-memory image generation. |
| CyberRealistic V8 | `CyberRealistic_V8_FP16.safetensors` | SD 1.5 | 2.0 GB | Realistic SD 1.5 images and lower-memory systems. |
| Rev Animated | `rev-animated-v1-2-2.safetensors` | SD 1.5 | 2.0 GB | Stylized/anime SD 1.5 images. |
| LCM DreamShaper OpenVINO | `OpenVINO/LCM_Dreamshaper_v7-fp16-ov` | OpenVINO | 2.7 GB | Intel Core Ultra NPU test model. |

### Text, speech, and TTS

| Workspace | Supported model files | Put files in | Notes |
| :--- | :--- | :--- | :--- |
| Text Chat | `.gguf` llama.cpp models | `app/llm-models/` | Use single-file GGUF chat/instruct models. Vision models may also require a matching `mmproj` file. |
| Speech-to-Text | whisper.cpp `.bin` models | `app/speech-models/` | Use Whisper GGML/whisper.cpp model files. |
| Text-to-Speech | Kokoro `.json` manifests and model assets | `app/tts-models/` / `app/tts-runtime/` | Use the built-in Kokoro setup and Model Manager entries. |

> [!NOTE]
> Linux release binaries are built for Ubuntu 24.04-era systems and require `glibc 2.38+` plus `GLIBCXX_3.4.32+`. On older Ubuntu/Debian VMs, a model such as CyberRealistic may be valid but the backend can still fail before loading it. Upgrade the VM OS or build the backend from source.

---

## <a id="folder-architecture"></a>📁 Folder Architecture

```
Portable-AI-Studio/
├── windows.bat                # Windows Launcher (Double-click entrypoint)
├── linux.sh                   # Linux Launcher (Terminal entrypoint)
├── mac.sh                     # macOS Launcher (Terminal entrypoint)
├── studio / studio.bat        # Command-line interface (run ./studio help)
├── LICENSE                    # MIT Open Source License
├── .gitignore                 # Excludes models and output images from version control
├── README.md                  # Detailed system documentation
├── scripts/
│   ├── setup/                 # Platform setup and backend installers
│   ├── reset/                 # Clean install & environment repair
│   ├── server/                # UI web server and backend lifecycle manager
│   ├── cli/                   # Command-line client (studio.cjs) and file extraction
│   ├── knowledge/             # Memory, knowledge base search and research
│   ├── search/                # Web search and page fetching
│   ├── workers/               # Local worker processes
│   ├── build/                 # Optional source build helpers
│   └── config/                # Runtime configuration catalogs
└── app/
    ├── frontend/              # UI source code (Vite + React)
    ├── models/                # Place image weights here (.safetensors, .gguf, .ckpt)
    ├── llm-models/            # Place text GGUF weights here
    ├── knowledge/             # What the studio has learned (memories, pages, research)
    └── outputs/               # Saved images and parameters metadata
```

---

## <a id="getting-started"></a>🚀 Getting Started

Ensure you have a modern web browser installed. Follow the quick guide below for your platform:

### Windows Setup

1. **Launch:** Double-click **`windows.bat`**.
   > [!NOTE]
   > On the first run, the script will automatically download a portable Node.js runtime and configure pre-compiled GPU/CPU backend binaries.
2. **Add Models:** Drop `.safetensors`, `.gguf`, or `.ckpt` weights into `app/models/` (or download them via the **Model Manager** tab in the UI).
3. **Generate:** Open `http://localhost:1420` in your browser, select your model, and write a prompt.

### Linux Setup

1. **Make executable:** Open a terminal in the project folder and make the script executable:
   ```bash
   chmod +x linux.sh
   ```
2. **Launch:** Run **`./linux.sh`**.
   - **NVIDIA GPU Users:** You will be prompted to set up the high-performance **CUDA** backend (downloads prebuilt or automatically compiles from source as a fallback).
   - **AMD Radeon Performance:** Run with **`./linux.sh --max-perf`** to add the ROCm backend (~1.3 GB download).
   - **Intel Core Ultra NPU:** Run with **`./linux.sh --setup-openvino`** to configure Intel NPU support (requires Intel Linux NPU driver).
3. **Add Models:** Drop your weights into `app/models/` or download them via the **Model Manager** tab.
4. **Generate:** Open `http://localhost:1420` in your browser.

### macOS Setup

1. **Make executable:** Open a terminal in the project folder and make the script executable:
   ```bash
   chmod +x mac.sh
   ```
2. **Launch:** Run **`./mac.sh`**.
   > [!IMPORTANT]
   > The prebuilt macOS backend is optimized for **Apple Silicon (M1 or newer)** and uses **Metal** GPU acceleration. *(macOS Intel hardware is completely unsupported)*.
3. **Add Models:** Drop your weights into `app/models/` or download them via the **Model Manager** tab.
4. **Generate:** Open `http://localhost:1420` in your browser.

---

## <a id="hardware-compatibility-acceleration"></a>🖥️ Hardware Compatibility & Acceleration

### Windows

| GPU Vendor | Tech | Status | Notes |
| :--- | :--- | :--- | :--- |
| **Nvidia** | CUDA | ✅ Native | Maps `sd-cuda.exe` with Nvidia SDK 12 optimizations. |
| **AMD Radeon** | Vulkan | ✅ Native | Maps `sd-vulkan.exe` with Vulkan API acceleration. |
| **Intel Arc** | Vulkan | ✅ Native | Maps `sd-vulkan.exe` for Intel hardware. |
| **Integrated / None** | CPU | ⚠️ Fallback | Runs on logical CPU threads (slow). |

### Linux

| GPU Vendor | Primary | Fallback | Notes |
| :--- | :--- | :--- | :--- |
| **NVIDIA** | CUDA / Vulkan | Vulkan / CPU | Auto-detects NVIDIA. Prompt-driven CUDA setup downloads prebuilt or compiles from source. Falls back to Vulkan for GTX. |
| **AMD Radeon** | ROCm | Vulkan | ROCm provides best AMD performance when host ROCm drivers are available. |
| **Intel Arc / integrated** | Vulkan | CPU | Cross-vendor Vulkan support. |
| **Intel Core Ultra NPU** | OpenVINO NPU | CPU | Requires the Intel Linux NPU driver, kernel 6.6+, Python 3, and `./linux.sh --setup-openvino`. |
| **Integrated / None** | CPU | — | Runs on logical CPU threads (slow). |

### macOS

| Hardware | Primary | Fallback | Notes |
| :--- | :--- | :--- | :--- |
| **Apple Silicon (M1 or newer)** | Metal | CPU | Uses the official Darwin arm64 stable-diffusion.cpp backend. |

> [!IMPORTANT]
> **System Requirements & Notes:**
> - **64-bit Windows 10 or Windows 11** is required for the portable Node.js 22 runtime used by the Windows launcher.
> - **glibc 2.38 or newer** is required for the prebuilt Linux backends (Ubuntu 24.04, Fedora 40+, etc.). The setup script will warn you if your glibc is older.
> - **Linux runtime libraries:** The prebuilt backends require `libgomp.so.1`; Vulkan additionally requires `libvulkan.so.1` and a working GPU driver. The setup script now checks these before installing a backend and prints the exact distro package command when one is missing.
> - **Linux OpenVINO NPU:** Intel Core Ultra, x86_64 Linux, kernel 6.6+, a working `/dev/accel/accel0` device, Python 3 with `venv`, and the Intel Linux NPU driver are required.

---

## <a id="troubleshooting-faq"></a>🛠️ Troubleshooting & FAQ

<details>
  <summary><strong> Reset Environment: If a build fails or you want to clear dependencies</strong></summary>
  <p>Run <code>scripts/reset/reset.ps1</code> (Windows) or <code>scripts/reset/reset.sh</code> (Linux/macOS). This will clear temporary compilation and package caches to repair your environment. <em>(Note: This preserves your model weights and generated output images).</em></p>
</details>

<details>
  <summary><strong> Linux backends fail to start with <code>GLIBC_2.38 not found</code></strong></summary>
  <p>The prebuilt binaries require glibc 2.38+ (e.g. Ubuntu 24.04). If your distribution uses an older glibc version, you can upgrade your operating system or compile the backend from source (see the <a href="#building-from-source">Building From Source</a> guide below).</p>
</details>

<details>
  <summary><strong> Port Conflicts: Default port address already busy</strong></summary>
  <p>The web user interface runs on port <code>1420</code> by default. The GPU backend manager attempts to bind to port <code>8080</code> first, then automatically detects and falls back to a free system port if <code>8080</code> is already occupied.</p>
</details>

<details>
  <summary><strong> Opening the studio from another device on your network</strong></summary>
  <p>The web interface only accepts connections from the computer it runs on, because it has no login. To reach it from another device on purpose, start it with <code>UAIS_HOST=0.0.0.0</code> (for example <code>UAIS_HOST=0.0.0.0 ./linux.sh</code>, or <code>set UAIS_HOST=0.0.0.0</code> before running <code>windows.bat</code>). Anyone on that network can then use it. Browsing this computer's files from chat (the folder button) stays limited to the computer itself, even then.</p>
</details>

<details>
  <summary><strong> An attached file shows up as a description instead of its contents</strong></summary>
  <p>That happens when there is nothing readable to extract: an image sent to a model without vision support (load one with an <code>mmproj</code> file), a scanned PDF (export the pages as images and use a vision model), audio or video with no Whisper model installed (download one in Models), or a binary format. See <a href="#chat-with-your-files">Chat With Your Files</a> for how each type is handled.</p>
</details>

<details>
  <summary><strong> Web search or research says it is rate-limited</strong></summary>
  <p>DuckDuckGo briefly blocks computers that send many searches in a row. The studio then tries DuckDuckGo Lite and Wikipedia, and reports the block only if all of them fail. Wait a few minutes and try again. Research pauses between its searches to make this less likely.</p>
</details>

<details>
  <summary><strong> How do I make it forget something?</strong></summary>
  <p>Open <strong>Knowledge</strong> in the sidebar and use the trash button on a memory or learned item, or run <code>studio forget &lt;id&gt;</code>. To start over, quit the studio and delete the <code>app/knowledge</code> folder.</p>
</details>

<details>
  <summary><strong> Linux ROCm not loading for AMD Radeon GPUs</strong></summary>
  <p>Ensure your AMD GPU hardware and host kernel are fully compatible with ROCm 7.13. If ROCm fails to initialize correctly, the application will automatically fall back to Vulkan acceleration.</p>
</details>

<details>
  <summary><strong> Linux uses the integrated GPU instead of the discrete GPU</strong></summary>
  <p>On dual-GPU Linux systems, Vulkan device order can put the integrated Intel GPU at <code>vulkan0</code> and the discrete AMD/NVIDIA GPU at <code>vulkan1</code>. The launcher now tries to prefer a discrete Vulkan device when <code>vulkaninfo --summary</code> is available. To force a device manually, start the app with <code>SD_VULKAN_DEVICE=vulkan1 ./linux.sh</code> or use another index such as <code>vulkan0</code>/<code>vulkan2</code>.</p>
</details>

<details>
  <summary><strong> Windows exits with code <code>3221225781</code> (0xC0000135)</strong></summary>
  <p>This code means Windows could not locate a required backend DLL:</p>
  <ul>
    <li><strong>For AMD/Intel Vulkan:</strong> Rerun <code>scripts/setup/setup.ps1</code>. Setup installs the required Microsoft Visual C++ x64 runtime and replaces stale Vulkan binaries with the compatible pinned build. Approve the Windows administrator prompt when it appears.</li>
    <li><strong>For NVIDIA CUDA:</strong> Install or update your NVIDIA graphics driver, then rerun the setup script to restore the CUDA runtime DLLs.</li>
  </ul>
  <p>If setup cannot install the runtime, install Microsoft's official <a href="https://aka.ms/vc14/vc_redist.x64.exe">Visual C++ Redistributable for x64</a> manually, restart Windows, and rerun setup. A custom Vulkan build is not the first fix for this exit code.</p>
</details>

<details>
  <summary><strong> Windows exits with code <code>3221225501</code> (0xC000001D)</strong></summary>
  <p>This is an illegal CPU instruction from an older machine-specific Windows backend build; it is not evidence that the model or RTX GPU is unsupported. Rerun <code>scripts/setup/setup.ps1</code> to replace the CPU/CUDA binaries with runtime-dispatched builds and install the matching CUDA 12.8 runtime. The corrected CUDA package includes Blackwell targets for RTX 50-series GPUs.</p>
</details>

<details>
  <summary><strong> Generation shows "server is not responding or crashed"</strong></summary>
  <p>This indicates that the local backend engine process terminated. Check your launch terminal (where you executed <code>windows.bat</code>, <code>./linux.sh</code>, or <code>./mac.sh</code>) for the exact console error. Common causes include glibc version mismatches, missing Vulkan drivers, or system out-of-memory (OOM) issues.</p>
</details>

---

## <a id="building-from-source"></a>🔨 Building From Source

The setup script (`scripts/setup/setup.sh`) now automates building and setting up the CUDA backend from source when selected. If you want to manually build all backends (CPU, Vulkan, and CUDA) at once, you can run the included `scripts/build/build_from_source.sh` script.

For macOS, the included `scripts/build/build_from_source.sh` builds the Metal backend and copies it to `app/backend/mac/sd`.

### Requirements
- `git`, `cmake`, `make` (or `ninja`), and a C++17 compiler (`g++` / `clang++`).
- For **CUDA**: the NVIDIA CUDA toolkit (`nvcc`) must be on your `PATH`.
- For **Vulkan**: the Vulkan SDK / loader, a compatible driver, and `glslc` (Ubuntu/Debian package: `glslc`).
- For **ROCm**: AMD ROCm development libraries.
- For **macOS Metal**: Apple Command Line Tools or Xcode.

### Build commands

```bash
# 1. Clone upstream
git clone https://github.com/leejet/stable-diffusion.cpp.git
cd stable-diffusion.cpp
mkdir build && cd build

# 2. Configure for your backend (pick ONE)
# CPU only
cmake .. -DSD_BUILD_SHARED_LIBS=ON -DCMAKE_BUILD_TYPE=Release

# CUDA
cmake .. -DSD_CUDA=ON -DSD_BUILD_SHARED_LIBS=ON -DCMAKE_BUILD_TYPE=Release

# Vulkan
cmake .. -DSD_VULKAN=ON -DSD_BUILD_SHARED_LIBS=ON -DCMAKE_BUILD_TYPE=Release

# ROCm
cmake .. -DSD_HIPBLAS=ON -DSD_BUILD_SHARED_LIBS=ON -DCMAKE_BUILD_TYPE=Release

# macOS Metal
cmake .. -DSD_METAL=ON -DSD_BUILD_SHARED_LIBS=ON -DCMAKE_BUILD_TYPE=Release

# 3. Build
cmake --build . --config Release -j$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu)

# 4. Copy the binaries into this project
cp bin/sd* /path/to/Portable-AI-Studio/app/backend/linux/<backend>/
```

After copying, rename the server binary to match what `scripts/server/serve.cjs` expects:
- Vulkan: `sd` → `sd-vulkan`
- ROCm: `sd` → `sd-rocm`

Then restart the app with `./linux.sh` (Linux) or `./mac.sh` (macOS).

---

## <a id="licensing"></a>📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file. Bundles [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) (MIT License). Model weights are subject to their respective creators' licenses.
