## macOS/Linux Lite installers

These packages contain **ZhiDian v1.0.0** without the large Qwen base-model or LoRA `.gguf` weights. Deterministic Office, PDF, Formula Sheet, PPT Blueprint, Redline Diff, and standalone MCP (`zhidian-mcp`) utilities work immediately without a model; local AI features require downloading verified Qwen3.5 weights and the `llama.cpp` (`b12110`) runtime via **Advanced Settings → Local Model → Download Model** (Hugging Face, `hf-mirror`, or ModelScope). The Windows full-offline release and LoRA release assets are unchanged.

| Platform | Asset | Install |
|---|---|---|
| Apple Silicon macOS | `Zhidian-v1.0.0-macos-arm64-lite.dmg` | Open DMG and drag `Zhidian.app` to Applications |
| Intel macOS | `Zhidian-v1.0.0-macos-x64-lite.dmg` | Open DMG and drag `Zhidian.app` to Applications |
| Ubuntu/Debian x86-64 | `Zhidian-v1.0.0-linux-x64-lite.deb` | `sudo apt install ./Zhidian-v1.0.0-linux-x64-lite.deb` |
| Ubuntu/Debian ARM64 | `Zhidian-v1.0.0-linux-arm64-lite.deb` | `sudo apt install ./Zhidian-v1.0.0-linux-arm64-lite.deb` |

macOS `.zip` files and Linux `.tar.gz` files are portable alternatives. Separate `SHA256SUMS-macos-*.txt` and `SHA256SUMS-linux-*.txt` files document the checksums, which are verified before upload.

**macOS security:** The app is ad-hoc signed for integrity but is **not Apple Developer ID-signed or notarized**. If blocked by Gatekeeper, after attempting to launch use **System Settings → Privacy & Security → Open Anyway**. Grant Screen Recording, Accessibility, and Automation permissions as needed for desktop context features.

**Feature limits:** Windows Explorer/Desktop icon-rectangle selection via Shell COM, Win32 `EnumWindows` stacked-layer switching, and native UIA Computer Use execution are **Windows-only**. macOS supports foreground/Finder selection context with permission, but not equivalent geometric icon binding or arbitrary window control. Linux foreground context uses **X11** and does not support Wayland or icon-region file binding. Use the application's explicit file chooser where native binding is unsupported. Native UI operation still needs end-user testing on the target systems.

Built on native GitHub Actions runners for macOS Intel, macOS Apple Silicon, Linux x64 and Linux arm64; each job runs the full Node unit suite, verifies the packaged executable architecture and Lite exclusions, and validates SHA-256 checksums before attaching to a Draft or existing release.
