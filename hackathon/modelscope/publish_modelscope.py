#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Package and publish ZhiDian v1.0.0 GGUF LoRA adapters & ModelScope Studio to public ModelScope repositories.
Defaults to --dry-run (verifies SHA-256 digests against models/v06-adapters.json without remote writes).
Pass --stage-only to stage the exact 9-file ModelScope repo locally, or --execute with MODELSCOPE_API_TOKEN to publish.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

for _k in ("NO_PROXY", "no_proxy"):
    if _k in os.environ and "[::1]" in os.environ[_k]:
        os.environ[_k] = os.environ[_k].replace("[::1]", "::1")

REPO_ROOT = Path(__file__).resolve().parents[2]
MS_ROOT = REPO_ROOT / "hackathon" / "modelscope"
STAGE_DIR = REPO_ROOT / "hackathon" / ".staged-modelscope"
CANONICAL_MODEL_CARD = REPO_ROOT / "docs" / "model-cards" / "modelscope-README.md"

MODEL_ASSETS = [
    REPO_ROOT / "models" / "zhidian-v06-computer-use-lora.gguf",
    REPO_ROOT / "models" / "zhidian-v06-file-ops-lora.gguf",
    REPO_ROOT / "models" / "zhidian-v06-9b-computer-use-lora.gguf",
    REPO_ROOT / "models" / "zhidian-v06-9b-file-ops-lora.gguf",
    REPO_ROOT / "models" / "v06-adapters.json",
    REPO_ROOT / "models" / "LICENSE-Qwen.txt",
]

SHA256_MANIFEST_ORDER = [
    "zhidian-v06-computer-use-lora.gguf",
    "zhidian-v06-file-ops-lora.gguf",
    "zhidian-v06-9b-computer-use-lora.gguf",
    "zhidian-v06-9b-file-ops-lora.gguf",
    "v06-adapters.json",
    "LICENSE-Qwen.txt",
    "configuration.json",
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_pinned_adapters(model_dir: Path) -> dict[str, str]:
    manifest_path = REPO_ROOT / "models" / "v06-adapters.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing adapter manifest: {manifest_path}")
    registry = json.loads(manifest_path.read_text(encoding="utf-8"))
    verified: dict[str, str] = {}
    for slot, info in (registry.get("adapters") or {}).items():
        fname = info.get("file", "")
        expected_size = int(info.get("size") or 0)
        expected_sha = str(info.get("sha256") or "").lower()
        if expected_size <= 0 or len(expected_sha) != 64:
            continue
        target = model_dir / fname
        if not target.is_file():
            raise FileNotFoundError(f"Missing pinned adapter slot '{slot}': {target}")
        actual_size = target.stat().st_size
        if actual_size != expected_size:
            raise ValueError(
                f"Size mismatch for adapter slot '{slot}' ({fname}): got {actual_size}, expected {expected_size}"
            )
        actual_sha = sha256_file(target)
        if actual_sha != expected_sha:
            raise ValueError(
                f"SHA-256 mismatch for adapter slot '{slot}' ({fname}): got {actual_sha}, expected {expected_sha}"
            )
        verified[fname] = actual_sha
    return verified


def verify_and_write_sha256sums(staged_model: Path) -> Path:
    verified = verify_pinned_adapters(staged_model)
    cfg = staged_model / "configuration.json"
    if not cfg.is_file():
        raise FileNotFoundError(f"Missing ModelScope configuration.json in {staged_model}")

    lines: list[str] = []
    for fname in SHA256_MANIFEST_ORDER:
        fpath = staged_model / fname
        if not fpath.is_file():
            raise FileNotFoundError(f"Missing ModelScope manifest file: {fpath}")
        digest = verified.get(fname) or sha256_file(fpath)
        lines.append(f"{digest}  {fname}")

    sums_path = staged_model / "SHA256SUMS.txt"
    sums_path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    return sums_path


def redact_secret(text: str, secret: str) -> str:
    if secret:
        return text.replace(secret, "<REDACTED>")
    return text


def verify_source_bundle() -> dict[str, str]:
    verified = verify_pinned_adapters(REPO_ROOT / "models")
    cfg = MS_ROOT / "model-repo" / "configuration.json"
    if not cfg.is_file():
        raise FileNotFoundError(f"Missing ModelScope configuration.json at {cfg}")
    for asset in MODEL_ASSETS:
        if not asset.is_file():
            raise FileNotFoundError(f"Missing model asset: {asset}")
    return verified


def stage_bundles(include_studio: bool = False) -> tuple[Path, Path | None]:
    # Pre-verify pinned adapters, configuration.json, and all assets before creating STAGE_DIR.
    verify_source_bundle()

    if STAGE_DIR.exists():
        shutil.rmtree(STAGE_DIR)
    try:
        staged_model = STAGE_DIR / "model-repo"
        ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
        shutil.copytree(MS_ROOT / "model-repo", staged_model, ignore=ignore)

        if CANONICAL_MODEL_CARD.is_file():
            shutil.copy2(CANONICAL_MODEL_CARD, staged_model / "README.md")

        for asset in MODEL_ASSETS:
            if not asset.is_file():
                raise FileNotFoundError(f"Missing model asset: {asset}")
            shutil.copy2(asset, staged_model / asset.name)

        verify_and_write_sha256sums(staged_model)

        staged_studio: Path | None = None
        if include_studio:
            staged_studio = STAGE_DIR / "studio"
            shutil.copytree(MS_ROOT / "studio", staged_studio, ignore=ignore)
            runtime_dir = staged_studio / "runtime_assets"
            runtime_dir.mkdir(parents=True, exist_ok=True)
            llama_tar_env = os.environ.get("ZHIDIAN_LLAMA_TAR", "").strip()
            llama_tar_candidates = [
                Path(llama_tar_env) if llama_tar_env else None,
                REPO_ROOT / "dist" / "llama-b12110-bin-ubuntu-x64.tar.gz",
                Path.home() / ".cache" / "zhidian" / "llama-b12110-bin-ubuntu-x64.tar.gz",
            ]
            for cand in llama_tar_candidates:
                if cand and cand.exists() and cand.stat().st_size > 10_000_000:
                    shutil.copy2(cand, runtime_dir / "llama-b12110-bin-ubuntu-x64.tar.gz")
                    break

        return staged_model, staged_studio
    except Exception:
        shutil.rmtree(STAGE_DIR, ignore_errors=True)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description="Publish ZhiDian v1.0.0 LoRA GGUF suite to public ModelScope Hub")
    parser.add_argument("--token", default=os.environ.get("MODELSCOPE_API_TOKEN", ""), help="ModelScope SDK token")
    parser.add_argument("--owner", default=os.environ.get("MODELSCOPE_OWNER", ""), help="ModelScope owner/namespace")
    parser.add_argument("--model-name", default="ZhiDian-Qwen3.5-LoRA-GGUF", help="Public ModelScope model repo name")
    parser.add_argument("--studio-name", default="ZhiDian-Office-Agent", help="Optional public ModelScope Studio name")
    parser.add_argument("--include-studio", action="store_true", help="Also stage and deploy ModelScope Gradio Studio")
    parser.add_argument("--stage-only", action="store_true", help="Stage verified 9-file bundle locally without uploading")
    parser.add_argument("--dry-run", action="store_true", help="Verify SHA-256 digests and print upload plan without remote mutations (default)")
    parser.add_argument("--execute", action="store_true", help="Perform live ModelScope upload (requires --token / MODELSCOPE_API_TOKEN and --owner)")
    args = parser.parse_args()

    token = args.token.strip()

    if args.dry_run and (args.stage_only or args.execute):
        print("[ERROR] --dry-run cannot be combined with --stage-only or --execute.", file=sys.stderr)
        return 2
    if args.stage_only and args.execute:
        print("[ERROR] --stage-only cannot be combined with --execute.", file=sys.stderr)
        return 2

    if args.stage_only:
        try:
            staged_model, staged_studio = stage_bundles(include_studio=args.include_studio)
        except (ValueError, FileNotFoundError, OSError) as exc:
            print(f"[ERROR] {redact_secret(str(exc), token)}", file=sys.stderr)
            return 1
        staged_files = sorted(p.name for p in staged_model.iterdir() if p.is_file())
        print(f"[OK] Staged verified ModelScope model repo ({len(staged_files)} files): {staged_model}")
        print("     Files: " + ", ".join(staged_files))
        if staged_studio:
            print(f"[OK] Staged studio: {staged_studio}")
        return 0

    if not args.execute or args.dry_run:
        try:
            verified = verify_source_bundle()
        except (ValueError, FileNotFoundError, OSError) as exc:
            print(f"[ERROR] {redact_secret(str(exc), token)}", file=sys.stderr)
            return 1
        if CANONICAL_MODEL_CARD.is_file():
            repo_card = MS_ROOT / "model-repo" / "README.md"
            if not repo_card.is_file() or repo_card.read_text(encoding="utf-8").strip() != CANONICAL_MODEL_CARD.read_text(encoding="utf-8").strip():
                print("[WARN] hackathon/modelscope/model-repo/README.md differs from docs/model-cards/modelscope-README.md (staging will sync automatically).")
        owner_preview = args.owner.strip() or "<MODELSCOPE_OWNER>"
        print(f"[DRY-RUN] Verified {len(verified)} pinned GGUF LoRA adapter(s) against models/v06-adapters.json.")
        print(f"[DRY-RUN] Target ModelScope model repo: {owner_preview}/{args.model_name} (9 files incl. configuration.json, SHA256SUMS.txt, README.md)")
        if args.include_studio:
            print(f"[DRY-RUN] Target ModelScope Studio: {owner_preview}/{args.studio_name}")
        print("[DRY-RUN] No remote mutations performed. Pass --stage-only to stage locally or --execute to publish.")
        return 0

    if not token:
        print(
            "Missing ModelScope token! Set MODELSCOPE_API_TOKEN or pass --token.\n"
            "  PowerShell: $env:MODELSCOPE_API_TOKEN = '<your-token>'\n"
            "  Bash:       export MODELSCOPE_API_TOKEN='<your-token>'",
            file=sys.stderr,
        )
        return 2

    owner = args.owner.strip()
    if not owner:
        print("Missing ModelScope namespace! Pass --owner or set MODELSCOPE_OWNER.", file=sys.stderr)
        return 2

    try:
        from modelscope.hub.api import HubApi
    except ImportError:
        print("Missing modelscope SDK! Install with: pip install -U modelscope", file=sys.stderr)
        return 2

    try:
        verify_source_bundle()
    except (ValueError, FileNotFoundError, OSError) as exc:
        print(f"[ERROR] {redact_secret(str(exc), token)}", file=sys.stderr)
        return 1

    api = HubApi()
    try:
        api.login(token)
    except Exception as exc:
        print(f"[ERROR] ModelScope login failed: {redact_secret(str(exc), token)}", file=sys.stderr)
        return 1

    try:
        staged_model, staged_studio = stage_bundles(include_studio=args.include_studio)

        model_id = f"{owner}/{args.model_name}"
        print(f"[1/3] Publishing public ModelScope model repo: {model_id} ...")
        try:
            api.create_model(
                model_id,
                visibility=5,  # public
                license="Apache License 2.0",
                chinese_name="指点 ZhiDian v1.0 Qwen3.5 双档 GGUF LoRA 套件",
                original_model_id="Qwen/Qwen3.5-9B",
            )
        except Exception as exc:
            print(f"      (Model repo exists or create skipped: {type(exc).__name__})")

        api.upload_folder(
            repo_id=model_id,
            repo_type="model",
            folder_path=str(staged_model),
            commit_message="Release ZhiDian v1.0.0 Qwen3.5 4B/9B Computer-Use & File-Ops GGUF LoRA adapters",
        )
        print(f"      [OK] Model Hub: https://modelscope.cn/models/{model_id}")

        if args.include_studio and staged_studio:
            studio_id = f"{owner}/{args.studio_name}"
            print(f"[2/3] Publishing public ModelScope Studio: {studio_id} ...")
            try:
                api.create_repo(
                    studio_id,
                    repo_type="studio",
                    visibility="public",
                    license="Apache-2.0",
                    chinese_name="指点 ZhiDian 离线办公智能体体验台",
                    description="ZhiDian v1.0 offline desktop office workbench sandbox with synthetic fixtures",
                    sdk="gradio",
                )
            except Exception as exc:
                print(f"      (Studio exists or create skipped: {type(exc).__name__})")
            api.upload_folder(
                repo_id=studio_id,
                repo_type="studio",
                folder_path=str(staged_studio),
                commit_message="Deploy ZhiDian v1.0.0 Interactive Studio",
            )
            print(f"      [OK] Studio: https://modelscope.cn/studios/{studio_id}")
    except Exception as exc:
        print(f"[ERROR] ModelScope publish failed: {redact_secret(str(exc), token)}", file=sys.stderr)
        return 1
    finally:
        shutil.rmtree(STAGE_DIR, ignore_errors=True)

    print("[3/3] Cleanup complete.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
