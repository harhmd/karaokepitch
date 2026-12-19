#!/usr/bin/env python3
"""
KaraokePitch AI Stem Separator
Uses Hybrid Demucs (torchaudio.pipelines.HDEMUCS_HIGH_MUSDB_PLUS) on CUDA/CPU
to completely remove vocals (lead, backing harmonies, and vocal reverb)
leaving a clean 100% instrumental stem + separate vocals stem.
"""
import argparse
import json
import os
import subprocess
import sys
import time

# Redirect heavy caches and extra libs to D: drive
CACHE_ROOT = os.environ.get("KP_CACHE_DIR", r"D:\karaokepitch_cache")
TORCH_HOME = os.path.join(CACHE_ROOT, "torch")
PYLIBS_DIR = os.path.join(CACHE_ROOT, "pylibs")
STEMS_DIR = os.path.join(CACHE_ROOT, "stems")
TMP_DIR = os.path.join(CACHE_ROOT, "tmp")

os.environ["TORCH_HOME"] = TORCH_HOME
for d in (CACHE_ROOT, TORCH_HOME, STEMS_DIR, TMP_DIR):
    os.makedirs(d, exist_ok=True)

if os.path.isdir(PYLIBS_DIR) and PYLIBS_DIR not in sys.path:
    sys.path.append(PYLIBS_DIR)

import numpy as np
import soundfile as sf
import torch
import torchaudio
import imageio_ffmpeg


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

    emit(5, "Downloading YouTube audio stream...")
    raw_base = os.path.splitext(out_wav)[0] + "_raw"
    # Clean stale raw files
    for f in os.listdir(os.path.dirname(out_wav)):
        if f.startswith(os.path.basename(raw_base)):
            try:
                os.remove(os.path.join(os.path.dirname(out_wav), f))
            except OSError:
                pass

    cmd = [
        "yt-dlp",
        "--no-playlist",
        "--js-runtimes", "node",
        "--ffmpeg-location", ffmpeg_dir,
        "-f", "bestaudio/best",
        "-o", raw_base + ".%(ext)s",
        url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"yt-dlp failed: {res.stderr.strip() or res.stdout.strip()}")

    downloaded = None
    parent = os.path.dirname(out_wav)
    prefix = os.path.basename(raw_base) + "."
    for fname in os.listdir(parent):
        if fname.startswith(prefix):
            downloaded = os.path.join(parent, fname)
            break

    if not downloaded or not os.path.exists(downloaded):
        raise RuntimeError("Downloaded audio file not found.")

    emit(15, "Converting audio to 44.1 kHz stereo WAV...")
    ff_cmd = [
        ffmpeg_exe, "-y",
        "-i", downloaded,
        "-vn", "-ac", "2", "-ar", "44100",
        "-acodec", "pcm_s16le",
        out_wav,
    ]
    ff_res = subprocess.run(ff_cmd, capture_output=True, text=True)
    try:
        os.remove(downloaded)
    except OSError:
        pass
    if ff_res.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {ff_res.stderr.strip()}")


def convert_to_wav(input_path: str, out_wav: str):
    ffmpeg_exe = get_ffmpeg()
    emit(10, "Preparing 44.1 kHz stereo WAV...")
    ff_cmd = [
        ffmpeg_exe, "-y",
        "-i", input_path,
        "-vn", "-ac", "2", "-ar", "44100",
        "-acodec", "pcm_s16le",
        out_wav,
    ]
    ff_res = subprocess.run(ff_cmd, capture_output=True, text=True)
    if ff_res.returncode != 0:
        raise RuntimeError(f"ffmpeg conversion failed: {ff_res.stderr.strip()}")


def separate_stems(wav_path: str, inst_out: str, vocals_out: str, ultra_clean: bool = True):
    t0 = time.time()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    emit(22, f"Loading Hybrid Demucs AI model ({'CUDA GPU' if device.type == 'cuda' else 'CPU'})...")

    bundle = torchaudio.pipelines.HDEMUCS_HIGH_MUSDB_PLUS
    model = bundle.get_model().to(device)
    model.eval()
    sr = bundle.sample_rate  # 44100

    data, file_sr = sf.read(wav_path, dtype="float32", always_2d=True)
    if file_sr != sr:
        raise RuntimeError(f"Expected {sr} Hz WAV, got {file_sr} Hz")
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]

    # Shape: (2, samples)
    waveform = torch.from_numpy(data.T).contiguous()
    total_samples = waveform.shape[1]

    # Chunked overlap-add for low VRAM & smooth transitions
    segment_sec = 8.0 if device.type == "cuda" else 10.0
    overlap_sec = 1.0
    chunk_len = int(segment_sec * sr)
    overlap_len = int(overlap_sec * sr)
    step = chunk_len - overlap_len

    sources_names = getattr(model, "sources", ["drums", "bass", "other", "vocals"])
    vocal_idx = sources_names.index("vocals") if "vocals" in sources_names else 3

    inst_acc = torch.zeros((2, total_samples), dtype=torch.float32)
    vocals_acc = torch.zeros((2, total_samples), dtype=torch.float32)
    weight_acc = torch.zeros((1, total_samples), dtype=torch.float32)

    starts = list(range(0, max(1, total_samples), step))
    if len(starts) > 1 and starts[-1] + overlap_len >= total_samples:
        starts.pop()

    emit(30, f"AI removing vocals across {len(starts)} segments...")

    with torch.no_grad():
        for idx, start in enumerate(starts):
            end = min(start + chunk_len, total_samples)
            actual_len = end - start
            chunk = waveform[:, start:end]

            # Pad short final chunk to at least 1 second if very tiny
            pad_len = 0
            if actual_len < sr:
                pad_len = sr - actual_len
                chunk = torch.nn.functional.pad(chunk, (0, pad_len))

            ref = chunk.mean(0)
            mean = ref.mean()
            std = ref.std() + 1e-8
            norm_chunk = ((chunk - mean) / std).unsqueeze(0).to(device)

            stems = model(norm_chunk)[0]  # (num_sources, 2, samples)
            stems = (stems * std + mean).cpu()
            if pad_len > 0:
                stems = stems[:, :, :actual_len]

            voc = stems[vocal_idx]
            inst = stems.sum(dim=0) - voc

            # Tapered crossfade window for seamless overlap-add
            win = torch.ones((1, actual_len), dtype=torch.float32)
            if start > 0 and overlap_len < actual_len:
                fade_in = torch.linspace(0.0, 1.0, overlap_len)
                win[0, :overlap_len] = fade_in
            if end < total_samples and overlap_len < actual_len:
                fade_out = torch.linspace(1.0, 0.0, overlap_len)
                win[0, -overlap_len:] = fade_out

            inst_acc[:, start:end] += inst * win
            vocals_acc[:, start:end] += voc * win
            weight_acc[:, start:end] += win

            pct = 30 + int(60 * (idx + 1) / len(starts))
            emit(pct, f"AI separating stems ({idx + 1}/{len(starts)})...")

    weight_acc = torch.clamp(weight_acc, min=1e-8)
    inst_final = inst_acc / weight_acc
    vocals_final = vocals_acc / weight_acc

    if ultra_clean:
        emit(92, "Applying residual vocal-bleed Wiener suppression...")
        # Spectral post-filter: suppress tiny vocal reverb / bleed where vocal stem dominates
        n_fft = 2048
        hop = 512
        window = torch.hann_window(n_fft)
        inst_stft = torch.stft(inst_final, n_fft, hop_length=hop, window=window, return_complex=True)
        voc_stft = torch.stft(vocals_final, n_fft, hop_length=hop, window=window, return_complex=True)

        # Frequency mask covering core vocal fundamentals & formants (160 Hz - 9500 Hz)
        freqs = torch.fft.rfftfreq(n_fft, d=1.0 / sr)
        vocal_band = ((freqs >= 150.0) & (freqs <= 9500.0)).float().view(1, -1, 1)

        inst_pow = inst_stft.abs().pow(2)
        voc_pow = voc_stft.abs().pow(2)

        # Suppress residual center-bleed when vocals are strongly active in that bin
        # Also suppress faint center coherence in vocal band if vocal_pow > 0.35 * inst_pow
        ratio = voc_pow / (inst_pow + 1e-10)
        suppress_weight = torch.clamp((ratio - 0.35) * 0.85, min=0.0, max=2.5) * vocal_band
        wiener = inst_pow / (inst_pow + suppress_weight * voc_pow + 1e-10)
        # Smooth floor so pure music isn't choppy, while quiet background vocal tails are crushed
        wiener = torch.clamp(wiener, min=0.0, max=1.0)
        inst_stft = inst_stft * wiener

        inst_final = torch.istft(inst_stft, n_fft, hop_length=hop, window=window, length=total_samples)

    # Peak normalize safely if clipping occurred
    peak = float(inst_final.abs().max())
    if peak > 0.98:
        inst_final = inst_final * (0.98 / peak)
    v_peak = float(vocals_final.abs().max())
    if v_peak > 0.98:
        vocals_final = vocals_final * (0.98 / v_peak)

    emit(96, "Saving pure instrumental and vocals WAV stems...")
    sf.write(inst_out, inst_final.T.numpy(), sr, subtype="PCM_16")
    sf.write(vocals_out, vocals_final.T.numpy(), sr, subtype="PCM_16")

    elapsed = round(time.time() - t0, 1)
    emit(100, f"Complete vocal removal finished in {elapsed}s!", done=True, duration=round(total_samples / sr, 2))


def main():
    parser = argparse.ArgumentParser(description="KaraokePitch AI Complete Vocal Remover")
    parser.add_argument("--youtube", help="YouTube video ID or URL")
    parser.add_argument("--file", help="Local audio/video file path")
    parser.add_argument("--id", required=True, help="Output stem ID prefix")
    parser.add_argument("--force", action="store_true", help="Force re-separation even if cached")
    args = parser.parse_args()

    safe_id = "".join(c for c in args.id if c.isalnum() or c in "-_")
    if not safe_id:
        raise ValueError("Invalid stem id")

    inst_out = os.path.join(STEMS_DIR, f"{safe_id}_inst.wav")
    vocals_out = os.path.join(STEMS_DIR, f"{safe_id}_vocals.wav")

    if not args.force and os.path.exists(inst_out) and os.path.exists(vocals_out) and os.path.getsize(inst_out) > 1024:
        info = sf.info(inst_out)
        emit(100, "Loaded cached 100% voice-free instrumental!", done=True, cached=True, duration=round(info.duration, 2))
        return

    tmp_wav = os.path.join(TMP_DIR, f"{safe_id}_input.wav")
    try:
        if args.youtube:
            download_youtube_wav(args.youtube, tmp_wav)
        elif args.file:
            convert_to_wav(args.file, tmp_wav)
        else:
            raise ValueError("Provide --youtube or --file")

        separate_stems(tmp_wav, inst_out, vocals_out, ultra_clean=True)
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
