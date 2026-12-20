#!/usr/bin/env python3
"""
KaraokePitch AI 4-Stem Splitter & Clean Vocal Remover
Uses Hybrid Transformer Demucs (htdemucs) on CUDA/CPU to cleanly split audio into:
  - vocals.wav (isolated voice stem)
  - drums.wav  (isolated drums stem)
  - bass.wav   (isolated bass stem)
  - other.wav  (isolated instruments / melody stem)
  - inst.wav   (clean sum of drums + bass + other, zero vocal-removal pumping/noise)
  - orig.wav   (original 44.1 kHz stereo reference)
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time

# Redirect all caches and external libs to D: drive
CACHE_ROOT = os.environ.get("KP_CACHE_DIR", r"D:\karaokepitch_cache")
TORCH_HOME = os.path.join(CACHE_ROOT, "torch")
HF_HOME = os.path.join(CACHE_ROOT, "hf")
PYLIBS_DIR = os.path.join(CACHE_ROOT, "pylibs")
STEMS_DIR = os.path.join(CACHE_ROOT, "stems")
TMP_DIR = os.path.join(CACHE_ROOT, "tmp")

os.environ["TORCH_HOME"] = TORCH_HOME
os.environ["HF_HOME"] = HF_HOME
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"
for d in (CACHE_ROOT, TORCH_HOME, HF_HOME, STEMS_DIR, TMP_DIR):
    os.makedirs(d, exist_ok=True)

if os.path.isdir(PYLIBS_DIR) and PYLIBS_DIR not in sys.path:
    sys.path.append(PYLIBS_DIR)

import numpy as np
import soundfile as sf
import torch
import imageio_ffmpeg
from demucs.pretrained import get_model
from demucs.apply import apply_model


def emit(progress: int, stage: str, **extra):
    payload = {"progress": int(progress), "stage": stage}
    payload.update(extra)
    print(json.dumps(payload), flush=True)


def get_ffmpeg():
    return imageio_ffmpeg.get_ffmpeg_exe()


def download_youtube_wav(video_id_or_url: str, out_wav: str):
    ffmpeg_exe = get_ffmpeg()
    ffmpeg_dir = os.path.dirname(ffmpeg_exe)
    url = video_id_or_url
    if len(video_id_or_url) == 11 and "://" not in video_id_or_url:
        url = f"https://www.youtube.com/watch?v={video_id_or_url}"

    emit(5, "Connecting to YouTube audio stream...")
    raw_base = os.path.splitext(out_wav)[0] + "_raw"
    parent = os.path.dirname(out_wav)
    for f in os.listdir(parent):
        if f.startswith(os.path.basename(raw_base)):
            try:
                os.remove(os.path.join(parent, f))
            except OSError:
                pass

    node_exe = shutil.which("node")
    js_rt = f"node:{node_exe}" if node_exe else "node"
    base_cmd = [
        "yt-dlp",
        "--no-playlist",
        "--no-part",
        "--newline",
        "--progress",
        "--socket-timeout", "15",
        "--retries", "2",
        "--js-runtimes", js_rt,
        "--remote-components", "ejs:github",
        "--ffmpeg-location", ffmpeg_dir,
        "-f", "bestaudio/best",
        "-o", raw_base + ".%(ext)s",
    ]

    attempts = [
        base_cmd + [url],
        base_cmd + ["--extractor-args", "youtube:player_client=android_vr,tv,web", url],
    ]

    last_pct = 5
    tail_lines = []
    pct_re = re.compile(r"\[download\]\s+(\d+(?:\.\d+)?)%")
    rc = 1
    for attempt_idx, cmd in enumerate(attempts):
        if attempt_idx > 0:
            emit(5, "Retrying YouTube download with alternate client...")
            tail_lines = []
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        if proc.stdout:
            for line in proc.stdout:
                s = line.strip()
                if s:
                    tail_lines.append(s)
                    if len(tail_lines) > 15:
                        tail_lines.pop(0)
                m = pct_re.search(s)
                if m:
                    dl_pct = float(m.group(1))
                    mapped = 5 + int(min(100.0, dl_pct) * 0.12)  # 5% -> 17%
                    if mapped > last_pct:
                        last_pct = mapped
                        emit(mapped, f"Downloading YouTube audio... {int(dl_pct)}%")
        rc = proc.wait()
        if rc == 0:
            break

    if rc != 0:
        raise RuntimeError(f"yt-dlp failed: {' | '.join(tail_lines[-4:])}")

    downloaded = None
    prefix = os.path.basename(raw_base) + "."
    for fname in os.listdir(parent):
        if fname.startswith(prefix):
            downloaded = os.path.join(parent, fname)
            break

    if not downloaded or not os.path.exists(downloaded):
        raise RuntimeError("Downloaded audio file not found.")

    emit(18, "Converting audio to 44.1 kHz stereo WAV...")
    ff_cmd = [
        ffmpeg_exe, "-y",
        "-i", downloaded,
        "-vn", "-ac", "2", "-ar", "44100",
        "-acodec", "pcm_s16le",
        out_wav,
    ]
    ff_res = subprocess.run(ff_cmd, capture_output=True, text=True, timeout=120)
    try:
        os.remove(downloaded)
    except OSError:
        pass
    if ff_res.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {ff_res.stderr.strip()[-300:]}")


def convert_to_wav(input_path: str, out_wav: str):
    ffmpeg_exe = get_ffmpeg()
    emit(12, "Preparing 44.1 kHz stereo WAV...")
    ff_cmd = [
        ffmpeg_exe, "-y",
        "-i", input_path,
        "-vn", "-ac", "2", "-ar", "44100",
        "-acodec", "pcm_s16le",
        out_wav,
    ]
    ff_res = subprocess.run(ff_cmd, capture_output=True, text=True, timeout=120)
    if ff_res.returncode != 0:
        raise RuntimeError(f"ffmpeg conversion failed: {ff_res.stderr.strip()[-300:]}")


def write_wav_atomic(path: str, tensor_2xN: torch.Tensor, sr: int):
    peak = float(tensor_2xN.abs().max())
    if peak > 0.98:
        tensor_2xN = tensor_2xN * (0.98 / peak)
    tmp = path + ".tmp.wav"
    sf.write(tmp, tensor_2xN.T.cpu().numpy(), sr, subtype="PCM_16")
    os.replace(tmp, path)


def separate_stems(wav_path: str, stem_paths: dict):
    t0 = time.time()
    use_cuda = torch.cuda.is_available()
    segment_sec = 6.5

    if use_cuda:
        try:
            free_bytes, _ = torch.cuda.mem_get_info()
            free_mb = free_bytes / (1024 ** 2)
            if free_mb < 900:
                use_cuda = False
            elif free_mb < 2000:
                segment_sec = 4.5
        except Exception:
            segment_sec = 4.5

    device = torch.device("cuda" if use_cuda else "cpu")
    if not use_cuda:
        segment_sec = 7.5

    emit(22, f"Loading Hybrid Transformer Demucs AI ({'CUDA GPU' if device.type == 'cuda' else 'CPU'})...")
    model = get_model("htdemucs")
    model.to(device)
    model.eval()
    sr = getattr(model, "samplerate", 44100)

    data, file_sr = sf.read(wav_path, dtype="float32", always_2d=True)
    if file_sr != sr:
        raise RuntimeError(f"Expected {sr} Hz WAV, got {file_sr} Hz")
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]

    # (1, 2, samples) on CPU; apply_model moves each segment to GPU safely
    waveform = torch.from_numpy(data.T).contiguous().unsqueeze(0)
    total_samples = waveform.shape[-1]

    overlap = 0.25
    stride_samples = max(1, int((1.0 - overlap) * segment_sec * sr))
    total_segments = max(1, (total_samples + stride_samples - 1) // stride_samples)
    done_state = {"count": 0, "last_pct": 28}

    def on_cb(info: dict):
        if info.get("state") == "end":
            done_state["count"] += 1
            pct = 28 + int(62 * min(1.0, done_state["count"] / total_segments))
            if pct > done_state["last_pct"]:
                done_state["last_pct"] = pct
                emit(pct, f"AI splitting 4 stems cleanly ({done_state['count']}/{total_segments})...")

    emit(28, f"AI splitting 4 stems (Vocals, Drums, Bass, Music) across {total_segments} segments...")

    try:
        estimates = apply_model(
            model,
            waveform,
            shifts=0,
            split=True,
            overlap=overlap,
            segment=segment_sec,
            device=device,
            callback=on_cb,
        )[0]  # (4, 2, samples)
    except RuntimeError as cuda_err:
        if device.type == "cuda":
            emit(30, "Low GPU VRAM — switching safely to CPU...")
            torch.cuda.empty_cache()
            device = torch.device("cpu")
            model = model.to(device)
            done_state["count"] = 0
            estimates = apply_model(
                model,
                waveform,
                shifts=0,
                split=True,
                overlap=overlap,
                segment=segment_sec,
                device=device,
                callback=on_cb,
            )[0]
        else:
            raise cuda_err

    sources_names = list(getattr(model, "sources", ["drums", "bass", "other", "vocals"]))
    try:
        del model
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass

    stems_map = {name: estimates[i] for i, name in enumerate(sources_names)}
    drums = stems_map["drums"]
    bass = stems_map["bass"]
    other = stems_map["other"]
    vocals = stems_map["vocals"]
    # Clean instrumental sum with NO Wiener post-filter pumping/noise
    inst_clean = drums + bass + other

    emit(93, "Saving pure stems (Instrumental, Vocals, Drums, Bass, Music)...")
    write_wav_atomic(stem_paths["inst"], inst_clean, sr)
    write_wav_atomic(stem_paths["vocals"], vocals, sr)
    write_wav_atomic(stem_paths["drums"], drums, sr)
    write_wav_atomic(stem_paths["bass"], bass, sr)
    write_wav_atomic(stem_paths["other"], other, sr)

    elapsed = round(time.time() - t0, 1)
    emit(100, f"4-Stem AI split finished in {elapsed}s! Zero vocal-removal noise.", done=True, duration=round(total_samples / sr, 2))


def main():
    parser = argparse.ArgumentParser(description="KaraokePitch AI 4-Stem Splitter & Clean Vocal Remover")
    parser.add_argument("--youtube", help="YouTube video ID or URL")
    parser.add_argument("--file", help="Local audio/video file path")
    parser.add_argument("--id", required=True, help="Output stem ID prefix")
    parser.add_argument("--force", action="store_true", help="Force re-separation even if cached")
    args = parser.parse_args()

    safe_id = "".join(c for c in args.id if c.isalnum() or c in "-_")
    if not safe_id:
        raise ValueError("Invalid stem id")

    stem_paths = {
        "inst": os.path.join(STEMS_DIR, f"{safe_id}_inst.wav"),
        "vocals": os.path.join(STEMS_DIR, f"{safe_id}_vocals.wav"),
        "drums": os.path.join(STEMS_DIR, f"{safe_id}_drums.wav"),
        "bass": os.path.join(STEMS_DIR, f"{safe_id}_bass.wav"),
        "other": os.path.join(STEMS_DIR, f"{safe_id}_other.wav"),
        "orig": os.path.join(STEMS_DIR, f"{safe_id}_orig.wav"),
    }

    required_ready = all(
        os.path.exists(stem_paths[k]) and os.path.getsize(stem_paths[k]) > 1024
        for k in ("inst", "vocals", "drums", "bass", "other")
    )
    if not args.force and required_ready:
        info = sf.info(stem_paths["inst"])
        emit(100, "Loaded cached 4-stem split & pure instrumental!", done=True, cached=True, duration=round(info.duration, 2))
        return

    tmp_wav = os.path.join(TMP_DIR, f"{safe_id}_input.wav")
    try:
        if args.youtube:
            download_youtube_wav(args.youtube, tmp_wav)
        elif args.file:
            convert_to_wav(args.file, tmp_wav)
        else:
            raise ValueError("Provide --youtube or --file")

        separate_stems(tmp_wav, stem_paths)
        if os.path.exists(tmp_wav):
            os.replace(tmp_wav, stem_paths["orig"])
    finally:
        if os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr, flush=True)
        sys.exit(1)
